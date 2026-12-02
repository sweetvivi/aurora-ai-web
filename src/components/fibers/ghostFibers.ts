/**
 * 幽灵光纤背景引擎（WebGL2）
 * ==========================
 *
 * 移植自 React Bits 的 <GhostFibers />（MIT）。原版就是纯 WebGL2 + 原生 JS，
 * React 那层只有 `useRef` / `useEffect` 的壳，这里换成 `createGhostFibers(host, getProps)`
 * 工厂函数 + 返回 destroy，Vue / 原生都能直接用，**零第三方依赖**。
 *
 * 渲染链路（原版设计，原样保留）：
 *   1. scene    —— 3 条 ribbon，每条 threads 根光纤，每根又拆成 dots 个点，全部实例化成四边形；
 *   2. bloom    —— 亮度提取 + 5 级降采样 + 加法回叠，做出光纤端点的泛光；
 *   3. composite —— 加胶片颗粒、暗角，`lightMode` 时把叠加光改成"彩墨"（浅底页面用）。
 *
 * 几处刻意的工程细节：
 * - 视口外（IntersectionObserver）/ 标签页切走（visibilitychange）停帧；
 * - `prefers-reduced-motion` 时冻结在入场完成后的静态帧；
 * - 渲染分辨率按最长边封顶 2400px、DPR 封顶 2，4K 屏不按 3x 渲染；
 * - 无 WebGL2 时静默返回空 destroy，不白屏、不抛错。
 *
 * 使用方需要保证 host 有非零尺寸且 `position: relative`（canvas 是 absolute inset:0）。
 */

/* ============================== 常量 ============================== */

const MAX_RENDER_DIM = 2400
const BLOOM_LEVELS = 5
const INTRO_SECONDS = 2.6
const CAMERA = 7.5
const FOV = 0.56
const RIBBON_LENGTH = 24

const HOVER_EFFECTS = { focus: 0, part: 1, none: 2 } as const
const FIBER_STYLES = { dots: 0, dashes: 0.45, lines: 1 } as const
const GRADIENTS = { depth: 0, along: 1, across: 2 } as const

const DEG = Math.PI / 180
const FOCAL = 1 / (2 * Math.tan(FOV / 2))

/** 三条 ribbon 的位置 [x, y, 沿长度的倾斜, 相位] */
const PLACEMENTS = [
  [0, 0, 0, 0],
  [1.9, -4.6, -0.08, 2.4],
  [-1.05, 2.0, 0.12, 4.1],
] as const

const RIBBON_GAIN = [1, 0.5, 0.55] as const
/** 每条 ribbon 的色调偏移，0 = 主色，1 = 辅色 */
const RIBBON_TINT = [0, 0.75, 0.35] as const

/* ============================== 着色器 ============================== */

const HEADER = `#version 300 es
precision highp float;
`

/** 三条 ribbon 的公共几何：把 (s, v, 法向偏移) 映射成 world 坐标 */
const SHAPE = `
uniform float uTime;
uniform float uTwist;
uniform float uRoll;
uniform float uWaves;
uniform float uWidth;
uniform float uRibbon;
uniform mat3 uOrient;
uniform float uScale;
uniform vec4 uPlace;
uniform float uVolume;

float hash11(float n) {
  return fract(sin(n * 91.3458) * 47453.5453);
}

vec3 centerLocal(float s) {
  float t = uTime;
  float ph = uPlace.w;
  float x = s * ${RIBBON_LENGTH.toFixed(1)};
  float y = uWaves * (0.52 * sin(x * 0.43 + t * 0.31 + ph) + 0.26 * sin(x * 0.79 - t * 0.23 + 1.3 + ph * 0.7)) + uPlace.x + x * uPlace.z;
  float z = uWaves * 0.65 * sin(x * 0.33 + t * 0.19 + 0.7 + ph * 1.3) + uPlace.y;
  return vec3(x, y, z);
}

float twistAt(float s, float layer) {
  float x = s * ${RIBBON_LENGTH.toFixed(1)};
  return uTwist * 0.483 * x + uRoll + uPlace.w * 0.6 + layer * uVolume * 0.42 + 0.5 * sin(x * 0.26 + uTime * 0.27 + uPlace.w);
}

vec3 ribbonPoint(float s, float v, float n, float layer, out vec3 normal) {
  vec3 c0 = centerLocal(s);
  vec3 c1 = centerLocal(s + 0.004);
  vec3 tangent = normalize(c1 - c0);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 n0 = normalize(up - tangent * dot(up, tangent));
  vec3 b0 = cross(tangent, n0);
  float th = twistAt(s, layer);
  vec3 across = cos(th) * n0 + sin(th) * b0;
  vec3 sheet = -sin(th) * n0 + cos(th) * b0;
  float halfWidth = uWidth * (0.78 + 0.22 * cos(s * 3.14159));
  vec3 local = c0 + across * v * halfWidth + sheet * (n + layer * uVolume * 0.16) * halfWidth;
  normal = uOrient * sheet;
  return uOrient * (local * uScale);
}
`

/** 光纤点：每个实例是沿纤维方向拉长的胶囊，靠 COC 做景深虚化 */
const DOT_VERTEX = `${HEADER}
${SHAPE}
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform vec2 uViewport;
uniform float uDpr;
uniform float uFibers;
uniform float uDots;
uniform float uFlow;
uniform float uSize;
uniform float uFocus;
uniform float uDof;
uniform float uMaxCoc;
uniform float uFocal;
uniform float uIntro;
uniform vec4 uPulse;
uniform vec4 uHover;
uniform float uPart;
uniform float uDotLength;
uniform float uSparkle;
uniform float uDepthSpread;
uniform float uGain;
uniform float uTips;
uniform float uTint;
uniform float uGradient;
uniform float uFold;

out vec2 vLocal;
out float vRadius;
out float vSegment;
out vec3 vLight;
out float vTint;

vec3 project(vec3 world, out float depth) {
  vec4 clip = uViewProj * vec4(world, 1.0);
  depth = clip.w;
  vec2 ndc = clip.xy / clip.w;
  return vec3((ndc * 0.5 + 0.5) * uViewport, clip.w);
}

vec2 part(vec2 px) {
  if (uPart <= 0.0 || uHover.w <= 0.0) return px;
  vec2 away = px - uHover.xy;
  float dist = length(away);
  float radius = uHover.z;
  float push = uPart * uHover.w * radius * 0.55 * exp(-dist * dist / (radius * radius));
  return px + away / max(dist, 1e-3) * push * smoothstep(0.0, radius * 0.25, dist);
}

void main() {
  int perFiber = int(uDots);
  int fiber = gl_InstanceID / perFiber;
  int bead = gl_InstanceID - fiber * perFiber;
  float fi = float(fiber);
  float fk = float(bead);

  float seed = hash11(fi * 1.731 + uRibbon * 17.0);
  float s = fract((fk + uFlow + seed * uDots) / uDots) - 0.5;
  float sNext = s + 1.0 / uDots;
  float layer = mod(fi, 3.0) - 1.0;
  float slot = floor(fi / 3.0);
  float perLayer = max(floor(uFibers / 3.0), 1.0);
  float v = ((slot + 0.5) / perLayer) * 2.0 - 1.0 + (hash11(fi * 3.113 + 4.0) - 0.5) * (1.6 / perLayer) + layer * 0.12 / perLayer;
  float depthOffset = (hash11(fi * 7.919 + 2.0) - 0.5) * uDepthSpread * (0.35 + 6.0 * s * s);

  vec3 normal;
  vec3 world = ribbonPoint(s, v, depthOffset, layer, normal);
  vec3 nextNormal;
  vec3 nextWorld = ribbonPoint(sNext, v, depthOffset, layer, nextNormal);

  float depth;
  vec3 p0 = project(world, depth);
  float nextDepth;
  vec3 p1 = project(nextWorld, nextDepth);
  vec2 px = part(p0.xy);
  vec2 pxNext = part(p1.xy);

  float baseRadius = max(0.5 * uSize * uDpr * uFocal / max(depth, 0.1), 0.45);
  float coc = min(uDof * abs(1.0 - uFocus / max(depth, 0.1)) * uViewport.y * 0.035, uMaxCoc * uDpr);
  float radius = baseRadius + coc;
  float spill = max(10.0 * uDpr, baseRadius);
  float energy = pow(baseRadius / min(radius, spill), 1.25) * pow(min(1.0, spill / radius), 2.0);

  vec3 toEye = normalize(uEye - world);
  float facing = abs(dot(normalize(normal), toEye));
  float focalPx = uViewport.y * ${FOCAL.toFixed(5)} / max(depth, 0.1);
  float widthPx = 2.0 * uWidth * uScale * focalPx;
  float stack = (widthPx * facing + 2.0 * baseRadius) / (widthPx + 2.0 * baseRadius);
  float spacingFace = length(nextWorld - world) * focalPx;
  float trail = (length(p1.xy - p0.xy) + 2.0 * baseRadius) / (spacingFace + 2.0 * baseRadius);
  float crowd = sqrt(clamp(stack * trail, 0.002, 1.0));
  float fold = pow(1.0 - facing, 6.0) * uFold;
  float endFade = smoothstep(0.5, 0.4, abs(s)) * smoothstep(1.6, 4.2, depth);
  float tipEnd = mix(0.6, 0.06 + 0.26 * hash11(fi * 9.137 + uPlace.w * 3.0), uTips);
  float tip = exp(-pow((s - tipEnd) / 0.0065, 2.0)) * uTips;
  endFade *= smoothstep(tipEnd + 0.003, tipEnd - 0.001, s);
  float appear = smoothstep(0.0, 0.12, uIntro * 1.3 - (s + 0.5) - seed * 0.12);
  float twinklePhase = hash11(fi * 13.7 + fk * 0.917 + uRibbon * 3.0);
  float twinkle = pow(max(sin(uTime * (1.2 + 2.6 * twinklePhase) * 3.0 + twinklePhase * 61.0), 0.0), 36.0) * uSparkle * (1.0 - 0.85 * uDotLength);
  float pulseGap = abs(s - uPulse.x) - uPulse.y * 0.42;
  float pulse = uPulse.z * exp(-pulseGap * pulseGap / 0.0018) * (abs(uPulse.w - uRibbon) < 0.5 ? 1.0 : 0.35);
  float strength = mix(0.45, 1.0, hash11(fi * 5.37 + 1.0)) * mix(1.0, 0.72, abs(layer) * uVolume);
  float intensity = energy * crowd * strength * endFade * appear * 0.8 * uGain * (1.0 + fold * 7.0 + twinkle * 5.0 + pulse * 4.0 + tip * 7.0);
  float highlight = clamp(fold * 0.55 + twinkle + pulse + tip, 0.0, 1.0);

  vec2 segment = (pxNext - px) * uDotLength;
  float segmentLength = length(segment);
  intensity *= mix(1.0, (2.0 * radius) / (segmentLength + 2.0 * radius) * 1.6, uDotLength);
  vec2 axis = segmentLength > 1e-3 ? segment / segmentLength : vec2(1.0, 0.0);
  vec2 perp = vec2(-axis.y, axis.x);
  vec2 corner = vec2(gl_VertexID == 1 || gl_VertexID == 3 ? 1.0 : 0.0, gl_VertexID >= 2 ? 1.0 : 0.0);
  float along = mix(-radius, segmentLength + radius, corner.x);
  float across = mix(-radius, radius, corner.y);
  vec2 position = px + axis * along + perp * across;

  vLocal = vec2(along, across);
  vRadius = radius;
  vSegment = segmentLength;
  vLight = vec3(intensity, highlight, coc / max(radius, 1e-3));
  float depthTint = clamp(uTint + smoothstep(uFocus, uFocus + 5.0, depth) * 0.5, 0.0, 1.0);
  vTint = uGradient < 0.5 ? depthTint : uGradient < 1.5 ? smoothstep(-0.42, 0.42, s) : clamp(v * 0.5 + 0.5, 0.0, 1.0);
  if (intensity < 0.0005) position = vec2(-1e4);
  gl_Position = vec4(position / uViewport * 2.0 - 1.0, 0.0, 1.0);
}`

/** 浮尘：ribbon 周围的散点，同样的 COC 虚化，但更松散 */
const DUST_VERTEX = `${HEADER}
uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform float uDpr;
uniform float uTime;
uniform float uSize;
uniform float uFocus;
uniform float uDof;
uniform float uMaxCoc;
uniform float uFocal;
uniform float uIntro;
uniform float uSparkle;
uniform float uScale;
uniform float uGradient;
uniform float uGain;

out vec2 vLocal;
out float vRadius;
out float vSegment;
out vec3 vLight;
out float vTint;

float hash11(float n) {
  return fract(sin(n * 91.3458) * 47453.5453);
}

void main() {
  float id = float(gl_InstanceID);
  vec3 seed = vec3(hash11(id * 1.37 + 0.3), hash11(id * 2.91 + 1.7), hash11(id * 4.17 + 2.9));
  vec3 box = vec3(9.0, 5.4, 6.0);
  vec3 p = (seed - 0.5) * box;
  p.z -= 0.6;
  p += 0.18 * vec3(sin(uTime * 0.21 + seed.x * 40.0), sin(uTime * 0.17 + seed.y * 40.0), sin(uTime * 0.13 + seed.z * 40.0));
  p *= mix(1.0, uScale, 0.5);
  vec4 clip = uViewProj * vec4(p, 1.0);
  float depth = clip.w;
  vec2 px = (clip.xy / clip.w * 0.5 + 0.5) * uViewport;
  float size = uSize * mix(0.5, 1.4, hash11(id * 7.7));
  float baseRadius = max(0.5 * size * uDpr * uFocal / max(depth, 0.1), 0.45);
  float coc = min(uDof * abs(1.0 - uFocus / max(depth, 0.1)) * uViewport.y * 0.035, uMaxCoc * uDpr * 1.6);
  float radius = baseRadius + coc;
  float spill = max(10.0 * uDpr, baseRadius);
  float energy = pow(baseRadius / min(radius, spill), 0.9) * pow(min(1.0, spill / radius), 2.0);
  float twinkle = pow(max(sin(uTime * (0.8 + 1.6 * seed.y) * 2.0 + seed.z * 50.0), 0.0), 8.0);
  float intensity = energy * (0.35 + 0.65 * twinkle) * mix(0.4, 1.0, seed.x) * smoothstep(0.3, 1.0, uIntro) * (depth > 0.2 ? 1.0 : 0.0);
  vec2 corner = vec2(gl_VertexID == 1 || gl_VertexID == 3 ? 1.0 : 0.0, gl_VertexID >= 2 ? 1.0 : 0.0) * 2.0 - 1.0;
  vec2 position = px + corner * radius;
  vLocal = corner * radius;
  vRadius = radius;
  vSegment = 0.0;
  vLight = vec3(intensity * 0.8 * uGain, 0.3 + 0.6 * twinkle * uSparkle, coc / max(radius, 1e-3));
  vTint = uGradient < 0.5 ? 0.45 + 0.55 * seed.y : seed.y;
  gl_Position = vec4(position / uViewport * 2.0 - 1.0, 0.0, 1.0);
}`

/** 点的着色：焦内是锐利的 core，焦外过渡成 bokeh 圆盘 */
const DOT_FRAGMENT = `${HEADER}
uniform vec3 uGlowColor;
uniform vec3 uLineColor;
uniform vec3 uSecondaryColor;
in vec2 vLocal;
in float vRadius;
in float vSegment;
in vec3 vLight;
in float vTint;
out vec4 outColor;
void main() {
  float along = clamp(vLocal.x, 0.0, vSegment);
  float d = length(vec2(vLocal.x - along, vLocal.y));
  float rho = d / max(vRadius, 1e-3);
  if (rho > 1.0) discard;
  float soft = clamp(2.6 / max(vRadius, 1e-3), 0.14, 1.0);
  float disk = 1.0 - smoothstep(1.0 - soft, 1.0, rho);
  float bokeh = disk * (0.94 + 0.08 * smoothstep(0.55, 0.95, rho));
  float core = exp(-rho * rho * 3.2);
  float shape = mix(core, bokeh, smoothstep(0.25, 0.7, vLight.z));
  vec3 color = mix(mix(uGlowColor, uSecondaryColor, vTint), uLineColor, vLight.y);
  outColor = vec4(color * shape * vLight.x, shape * vLight.x);
}`

const FULLSCREEN = `${HEADER}
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`

const BRIGHT_FRAGMENT = `${HEADER}
uniform sampler2D uSource;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
vec3 pick(vec2 uv) {
  vec3 c = texture(uSource, uv).rgb;
  float peak = max(max(c.r, c.g), c.b);
  return c * smoothstep(0.35, 1.2, peak);
}
void main() {
  vec2 o = uTexel;
  vec3 c = pick(vUv + vec2(-o.x, -o.y)) + pick(vUv + vec2(o.x, -o.y)) + pick(vUv + vec2(-o.x, o.y)) + pick(vUv + vec2(o.x, o.y));
  outColor = vec4(c * 0.25, 1.0);
}`

const DOWN_FRAGMENT = `${HEADER}
uniform sampler2D uSource;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 o = uTexel;
  vec3 c = texture(uSource, vUv).rgb * 4.0;
  c += texture(uSource, vUv + vec2(-o.x, -o.y)).rgb;
  c += texture(uSource, vUv + vec2(o.x, -o.y)).rgb;
  c += texture(uSource, vUv + vec2(-o.x, o.y)).rgb;
  c += texture(uSource, vUv + vec2(o.x, o.y)).rgb;
  outColor = vec4(c / 8.0, 1.0);
}`

const UP_FRAGMENT = `${HEADER}
uniform sampler2D uSource;
uniform vec2 uTexel;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 o = uTexel;
  vec3 c = texture(uSource, vUv + vec2(-o.x * 2.0, 0.0)).rgb;
  c += texture(uSource, vUv + vec2(-o.x, o.y)).rgb * 2.0;
  c += texture(uSource, vUv + vec2(0.0, o.y * 2.0)).rgb;
  c += texture(uSource, vUv + vec2(o.x, o.y)).rgb * 2.0;
  c += texture(uSource, vUv + vec2(o.x * 2.0, 0.0)).rgb;
  c += texture(uSource, vUv + vec2(o.x, -o.y)).rgb * 2.0;
  c += texture(uSource, vUv + vec2(0.0, -o.y * 2.0)).rgb;
  c += texture(uSource, vUv + vec2(-o.x, -o.y)).rgb * 2.0;
  outColor = vec4(c / 12.0, 1.0);
}`

/**
 * 合成：dark 模式是「发光叠加」，lightMode 是「彩墨」——
 * 浅底页面上加色叠加会被白底吃掉，所以改成按 alpha 累积墨量再上色。
 */
const COMPOSITE_FRAGMENT = `${HEADER}
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uGlow;
uniform float uBrightness;
uniform float uLightMode;
uniform float uGrain;
uniform float uVignette;
uniform float uFrame;
uniform vec2 uView;
uniform float uDpr;
in vec2 vUv;
out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float smoother(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

void main() {
  vec4 scene = texture(uScene, vUv);
  vec3 bloom = texture(uBloom, vUv).rgb;
  vec3 light = (scene.rgb + bloom * uGlow) * uBrightness;
  float reach = max(uVignette * 0.3, 1e-4);
  float mask = uVignette > 0.0 ? smoother(vUv.x / reach) * smoother((1.0 - vUv.x) / reach) * smoother(vUv.y / reach) * smoother((1.0 - vUv.y) / reach) : 1.0;
  vec2 cell = floor(vUv * uView / max(uDpr, 1.0));
  float grain = hash(cell + uFrame * 17.31) + hash(cell * 1.31 + uFrame * 3.7 + 9.1) - 1.0;
  if (uLightMode > 0.5) {
    float amount = scene.a * uBrightness;
    float ink = (1.0 - exp(-amount * 1.5)) * mask;
    ink = clamp(ink * (1.0 + grain * uGrain * 2.0), 0.0, 1.0);
    vec3 hue = clamp(scene.rgb / max(scene.a, 1e-4), 0.0, 1.0);
    vec3 tone = hue * mix(1.0, 0.72, clamp(amount * 0.35, 0.0, 1.0));
    outColor = vec4(tone * ink, ink);
    return;
  }
  vec3 color = (1.0 - exp(-light * 1.25)) * mask;
  float peak = max(color.r, max(color.g, color.b));
  color = max(color + grain * uGrain * (0.25 + 0.75 * sqrt(peak)), 0.0);
  outColor = vec4(color, max(color.r, max(color.g, color.b)));
}`

/* ============================== uniform 名表 ============================== */

const SHAPE_UNIFORMS = [
  'uTime',
  'uTwist',
  'uRoll',
  'uWaves',
  'uWidth',
  'uRibbon',
  'uOrient',
  'uScale',
  'uPlace',
  'uVolume',
] as const

const DOT_UNIFORMS = [
  ...SHAPE_UNIFORMS,
  'uViewProj',
  'uEye',
  'uViewport',
  'uDpr',
  'uFibers',
  'uDots',
  'uFlow',
  'uSize',
  'uFocus',
  'uDof',
  'uMaxCoc',
  'uFocal',
  'uIntro',
  'uPulse',
  'uHover',
  'uPart',
  'uDotLength',
  'uSparkle',
  'uDepthSpread',
  'uGain',
  'uTips',
  'uTint',
  'uGradient',
  'uFold',
  'uGlowColor',
  'uLineColor',
  'uSecondaryColor',
] as const

const DUST_UNIFORMS = [
  'uViewProj',
  'uViewport',
  'uDpr',
  'uTime',
  'uSize',
  'uFocus',
  'uDof',
  'uMaxCoc',
  'uFocal',
  'uIntro',
  'uSparkle',
  'uScale',
  'uGradient',
  'uGain',
  'uGlowColor',
  'uLineColor',
  'uSecondaryColor',
] as const

const PASS_UNIFORMS = ['uSource', 'uTexel'] as const

const COMPOSITE_UNIFORMS = [
  'uScene',
  'uBloom',
  'uGlow',
  'uBrightness',
  'uLightMode',
  'uGrain',
  'uVignette',
  'uFrame',
  'uView',
  'uDpr',
] as const

/* ============================== 类型 ============================== */

type Vec3 = [number, number, number]
type Vec4 = [number, number, number, number]
type Mat3 = [number, number, number, number, number, number, number, number, number]
type Mat4 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

type UniformNames = readonly string[]
type UniformMap<T extends UniformNames> = Record<T[number], WebGLUniformLocation | null>

interface LinkedProgram<T extends UniformNames> {
  program: WebGLProgram
  uniforms: UniformMap<T>
}

interface Target {
  texture: WebGLTexture | null
  framebuffer: WebGLFramebuffer | null
  width: number
  height: number
}

export interface GhostFiberProps {
  /** 光纤主色 */
  glowColor?: string
  /** 高光折痕 / 火花 / 端点的颜色，留空用主色的浅色调 */
  lineColor?: string
  /** 渐变第二色，留空用主色的暗色调 */
  secondaryColor?: string
  /** 两色混合方式：按距离 / 沿长度 / 横跨宽度 */
  gradient?: keyof typeof GRADIENTS
  /** ribbon 数量，1–3 */
  layers?: number
  /** 起伏强度，0 是直线 */
  waves?: number
  /** 沿长度翻面的次数 */
  twist?: number
  /** 每条 ribbon 的厚度，0 是单张平面 */
  volume?: number
  /** ribbon 宽度 */
  spread?: number
  /** 整体尺寸 */
  scale?: number
  /** 整体倾斜角度 */
  rotation?: number
  /** 透视纵深，0 侧视、1 强烈后退 */
  perspective?: number
  /** 每条 ribbon 的光纤数 */
  threads?: number
  /** 每根光纤上的点数 */
  density?: number
  /** 点的大小 */
  thickness?: number
  /** 光纤形态：点阵 / 短横 / 连续线 */
  fiberStyle?: keyof typeof FIBER_STYLES
  /** 截断光纤并点亮端头的比例，像光纤灯 */
  tips?: number
  /** 折痕处受光的亮度 */
  foldGlow?: number
  /** 起伏与翻面的速度，0 静止 */
  speed?: number
  /** 点沿纤维流动的速度，负值反向 */
  flow?: number
  /** ribbon 绕自身滚动的速度 */
  rollSpeed?: number
  /** 景深虚化强度，0 全清晰 */
  depthOfField?: number
  /** 对焦距离偏移，负值更近、正值更远 */
  focusDepth?: number
  /** 浮尘密度 */
  particles?: number
  /** 单个点闪烁的频率 */
  sparkle?: number
  /** 泛光强度 */
  glow?: number
  /** 整体亮度 */
  brightness?: number
  /** 边缘暗角，0–1 */
  vignette?: number
  /** 胶片颗粒 */
  grain?: number
  /** 跟随光标微移并开启 hover 效果 */
  mouseInteraction?: boolean
  /** hover 行为：对焦到光标下的 ribbon / 把光纤推开 / 无 */
  hoverEffect?: keyof typeof HOVER_EFFECTS
  /** hover 效果强度 */
  mouseStrength?: number
  /** 点击时沿 ribbon 打一道光 */
  pulseOnClick?: boolean
  /** 首次出现时从一端画出来 */
  intro?: boolean
  /** 浅色背景用彩墨模式 */
  lightMode?: boolean
  /** 冻结动画 */
  paused?: boolean
  /** 最大设备像素比，封顶 2 */
  dpr?: number
}

/* ============================== 小工具 ============================== */

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// ArrayLike 而非 readonly T[]：getImageData().data 是 Uint8ClampedArray，
// TS 6 起它带 ArrayBuffer 泛型，不再被推断成 readonly unknown[]，只能收窄到下标访问。
function at<T>(list: ArrayLike<T>, index: number): T {
  const value = list[index]
  if (value === undefined) throw new Error(`ghostFibers: 下标 ${index} 越界`)
  return value
}

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  gl.deleteShader(shader)
  return null
}

function link<T extends UniformNames>(
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
  names: T,
): LinkedProgram<T> | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource)
  const program = gl.createProgram()
  if (!vertex || !fragment || !program) return null
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return null
  }
  const uniforms = {} as UniformMap<T>
  for (const name of names) {
    uniforms[name as T[number]] = gl.getUniformLocation(program, name)
  }
  return { program, uniforms }
}

const frustum = (fov: number, aspect: number, near: number, far: number): Mat4 => {
  const f = 1 / Math.tan(fov / 2)
  const nf = 1 / (near - far)
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]
}

const multiply = (a: Mat4, b: Mat4): Mat4 => {
  const out: Mat4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (let col = 0; col < 4; col += 1) {
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        at(a, row) * at(b, col * 4) +
        at(a, 4 + row) * at(b, col * 4 + 1) +
        at(a, 8 + row) * at(b, col * 4 + 2) +
        at(a, 12 + row) * at(b, col * 4 + 3)
    }
  }
  return out
}

const orientation = (yaw: number, pitch: number, roll: number): Mat3 => {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const cr = Math.cos(roll)
  const sr = Math.sin(roll)
  const ry: Mat3 = [cy, 0, -sy, 0, 1, 0, sy, 0, cy]
  const rx: Mat3 = [1, 0, 0, 0, cp, sp, 0, -sp, cp]
  const rz: Mat3 = [cr, sr, 0, -sr, cr, 0, 0, 0, 1]
  const mul = (a: Mat3, b: Mat3): Mat3 => {
    const out: Mat3 = [0, 0, 0, 0, 0, 0, 0, 0, 0]
    for (let col = 0; col < 3; col += 1) {
      for (let row = 0; row < 3; row += 1) {
        out[col * 3 + row] =
          at(a, row) * at(b, col * 3) + at(a, 3 + row) * at(b, col * 3 + 1) + at(a, 6 + row) * at(b, col * 3 + 2)
      }
    }
    return out
  }
  return mul(rz, mul(rx, ry))
}

const applyMat3 = (m: Mat3, v: Vec3): Vec3 => [
  at(m, 0) * at(v, 0) + at(m, 3) * at(v, 1) + at(m, 6) * at(v, 2),
  at(m, 1) * at(v, 0) + at(m, 4) * at(v, 1) + at(m, 7) * at(v, 2),
  at(m, 2) * at(v, 0) + at(m, 5) * at(v, 1) + at(m, 8) * at(v, 2),
]

/** 把外部 props 收敛成一组带默认值、范围可靠的内部参数 */
function resolveSettings(raw: GhostFiberProps) {
  return {
    glowColor: String(raw.glowColor ?? '#8b5cf6'),
    lineColor: raw.lineColor ? String(raw.lineColor) : '',
    secondaryColor: raw.secondaryColor ? String(raw.secondaryColor) : '',
    gradient: GRADIENTS[raw.gradient ?? 'depth'] ?? 0,
    speed: Math.max(0, raw.speed ?? 0.5),
    scale: clamp(raw.scale ?? 1, 0.3, 3),
    rotation: (raw.rotation ?? 18) * DEG,
    rollSpeed: raw.rollSpeed ?? 0.15,
    layers: clamp(Math.round(raw.layers ?? 3), 1, 3),
    waves: Math.max(0, raw.waves ?? 1),
    twist: Math.max(0, raw.twist ?? 1.2),
    threads: clamp(Math.round(raw.threads ?? 72), 6, 180),
    volume: clamp(raw.volume ?? 0.7, 0, 2),
    spread: clamp(raw.spread ?? 1, 0.2, 3),
    density: clamp(raw.density ?? 1, 0.2, 3),
    thickness: clamp(raw.thickness ?? 1, 0.2, 4),
    flow: raw.flow ?? 0.4,
    dotLength: FIBER_STYLES[raw.fiberStyle ?? 'dots'] ?? 0,
    tips: clamp(raw.tips ?? 0, 0, 1),
    foldGlow: clamp(raw.foldGlow ?? 1, 0, 3),
    perspective: clamp(raw.perspective ?? 0.65, 0, 1),
    depthOfField: clamp(raw.depthOfField ?? 0.85, 0, 2),
    focusDepth: clamp(raw.focusDepth ?? 0, -1, 1),
    particles: clamp(raw.particles ?? 0.5, 0, 2),
    sparkle: clamp(raw.sparkle ?? 0.5, 0, 2),
    glow: Math.max(0, raw.glow ?? 0.8),
    brightness: Math.max(0, raw.brightness ?? 1),
    vignette: clamp(raw.vignette ?? 0.3, 0, 1),
    grain: Math.max(0, raw.grain ?? 0.06),
    mouseInteraction: raw.mouseInteraction ?? true,
    hover: HOVER_EFFECTS[raw.hoverEffect ?? 'focus'] ?? 0,
    mouseStrength: Math.max(0, raw.mouseStrength ?? 1),
    pulseOnClick: raw.pulseOnClick ?? true,
    intro: raw.intro ?? true,
    lightMode: raw.lightMode ?? false,
    paused: raw.paused ?? false,
    dpr: raw.dpr,
  }
}

type Settings = ReturnType<typeof resolveSettings>

/* ============================== 引擎 ============================== */

/**
 * 在 host 里挂一块 canvas 并把光纤画上去。
 * 每帧通过 `getProps()` 读参数，所以调用方改 props 会即时生效，不需要重建。
 */
export function createGhostFibers(host: HTMLElement, getProps: () => GhostFiberProps): () => void {
  const canvas = document.createElement('canvas')
  canvas.className = 'ghost-fibers-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  host.appendChild(canvas)

  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  })
  if (!gl) {
    canvas.remove()
    return () => {}
  }

  const floatTargets = !!gl.getExtension('EXT_color_buffer_float')
  const dots = link(gl, DOT_VERTEX, DOT_FRAGMENT, DOT_UNIFORMS)
  const dust = link(gl, DUST_VERTEX, DOT_FRAGMENT, DUST_UNIFORMS)
  const bright = link(gl, FULLSCREEN, BRIGHT_FRAGMENT, PASS_UNIFORMS)
  const down = link(gl, FULLSCREEN, DOWN_FRAGMENT, PASS_UNIFORMS)
  const up = link(gl, FULLSCREEN, UP_FRAGMENT, PASS_UNIFORMS)
  const composite = link(gl, FULLSCREEN, COMPOSITE_FRAGMENT, COMPOSITE_UNIFORMS)
  if (!dots || !dust || !bright || !down || !up || !composite) {
    canvas.remove()
    return () => {}
  }

  const format = floatTargets ? gl.RGBA16F : gl.RGBA8
  const makeTarget = (): Target => ({
    texture: null,
    framebuffer: gl.createFramebuffer(),
    width: 0,
    height: 0,
  })
  const allocate = (target: Target, width: number, height: number) => {
    if (target.texture && target.width === width && target.height === height) return
    if (target.texture) gl.deleteTexture(target.texture)
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    target.texture = texture
    target.width = width
    target.height = height
  }

  const scene = makeTarget()
  const chain: Target[] = Array.from({ length: BLOOM_LEVELS }, makeTarget)
  const vao = gl.createVertexArray()

  // 1x1 画布只为把颜色字符串解析成 rgb，避免自己写一套颜色解析
  const probe = document.createElement('canvas')
  probe.width = 1
  probe.height = 1
  const probeContext = probe.getContext('2d', { willReadFrequently: true })
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

  const state = {
    time: 0,
    roll: 0,
    flow: 0,
    frame: 0,
    intro: (getProps().intro ?? true) && !reduce ? 0 : INTRO_SECONDS,
    width: 1,
    height: 1,
    fit: 1,
    colorKey: '',
    glow: [0.55, 0.36, 0.96] as Vec3,
    line: [1, 0.85, 0.98] as Vec3,
    secondary: [0.44, 0.29, 0.77] as Vec3,
    pointer: { x: 0, y: 0, inside: false },
    hover: { x: 0, y: 0, presence: 0, placed: false },
    look: { x: 0, y: 0, vx: 0, vy: 0 },
    focus: CAMERA,
    pulse: { s: 0, age: 9, strength: 0, ribbon: 0 },
    camera: null as { eye: Vec3; viewProj: Mat4; orient: Mat3 } | null,
  }

  let raf = 0
  let last = 0
  let visible = true
  let alive = true
  let wake = () => {}

  const toRgb = (value: string, fallback: Vec3): Vec3 => {
    if (!probeContext || !value) return fallback
    const css = /^[0-9a-f]{3,8}$/i.test(value) ? `#${value}` : value
    probeContext.clearRect(0, 0, 1, 1)
    probeContext.fillStyle = '#000000'
    probeContext.fillStyle = css
    probeContext.fillRect(0, 0, 1, 1)
    const data = probeContext.getImageData(0, 0, 1, 1).data
    return [at(data, 0) / 255, at(data, 1) / 255, at(data, 2) / 255]
  }

  const resolveColors = (s: Settings) => {
    const key = `${s.glowColor}|${s.lineColor}|${s.secondaryColor}|${s.lightMode}`
    if (key === state.colorKey) return
    state.colorKey = key
    const glow = toRgb(s.glowColor, [0.55, 0.36, 0.96])
    state.glow = glow
    state.secondary = s.secondaryColor
      ? toRgb(s.secondaryColor, glow)
      : [at(glow, 0) * 0.8, at(glow, 1) * 0.8, at(glow, 2) * 0.8]
    if (s.lineColor) state.line = toRgb(s.lineColor, glow)
    else if (s.lightMode) state.line = glow
    else state.line = [at(glow, 0) + (1 - at(glow, 0)) * 0.72, at(glow, 1) + (1 - at(glow, 1)) * 0.72, at(glow, 2) + (1 - at(glow, 2)) * 0.72]
  }

  const centerLocal = (s: number, t: number, ribbon: number, waves: number): Vec3 => {
    const place = at(PLACEMENTS, ribbon)
    const ph = at(place, 3)
    const x = s * RIBBON_LENGTH
    const y =
      waves * (0.52 * Math.sin(x * 0.43 + t * 0.31 + ph) + 0.26 * Math.sin(x * 0.79 - t * 0.23 + 1.3 + ph * 0.7)) +
      at(place, 0) +
      x * at(place, 2)
    const z = waves * 0.65 * Math.sin(x * 0.33 + t * 0.19 + 0.7 + ph * 1.3) + at(place, 1)
    return [x, y, z]
  }

  const cameraFor = (s: Settings) => {
    const aspect = state.width / Math.max(state.height, 1)
    const eye: Vec3 = [0, 0, CAMERA]
    const projection = frustum(FOV, aspect, 0.1, 60)
    const view: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -at(eye, 0), -at(eye, 1), -at(eye, 2), 1]
    const orient = orientation(
      s.perspective * 0.85 + state.look.x * 0.22,
      0.12 - state.look.y * 0.14,
      s.rotation,
    )
    return { eye, viewProj: multiply(projection, view), orient }
  }

  const screenOf = (camera: { viewProj: Mat4 }, world: Vec3) => {
    const m = camera.viewProj
    const x = at(m, 0) * at(world, 0) + at(m, 4) * at(world, 1) + at(m, 8) * at(world, 2) + at(m, 12)
    const y = at(m, 1) * at(world, 0) + at(m, 5) * at(world, 1) + at(m, 9) * at(world, 2) + at(m, 13)
    const w = at(m, 3) * at(world, 0) + at(m, 7) * at(world, 1) + at(m, 11) * at(world, 2) + at(m, 15)
    return { x: ((x / w) * 0.5 + 0.5) * state.width, y: (0.5 - (y / w) * 0.5) * state.height, depth: w }
  }

  /** 在屏幕坐标附近找最近的一条 ribbon，hover 对焦和点击脉冲都靠它 */
  const nearestOnRibbon = (s: Settings, px: number, py: number) => {
    const camera = state.camera
    if (!camera) return null
    let best: { gap: number; s: number; ribbon: number; depth: number } | null = null
    for (let ribbon = 0; ribbon < s.layers; ribbon += 1) {
      for (let i = 0; i <= 96; i += 1) {
        const u = i / 96 - 0.5
        const local = centerLocal(u, state.time, ribbon, s.waves)
        const world = applyMat3(camera.orient, [
          at(local, 0) * s.scale * state.fit,
          at(local, 1) * s.scale * state.fit,
          at(local, 2) * s.scale * state.fit,
        ])
        const screen = screenOf(camera, world)
        const gap = Math.hypot(screen.x - px, screen.y - py)
        if (!best || gap < best.gap) best = { gap, s: u, ribbon, depth: screen.depth }
      }
    }
    return best
  }

  const drawPass = (
    pass: LinkedProgram<typeof PASS_UNIFORMS>,
    target: Target,
    source: Target,
    texel: [number, number],
  ) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.useProgram(pass.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, source.texture)
    gl.uniform1i(pass.uniforms.uSource, 0)
    gl.uniform2f(pass.uniforms.uTexel, at(texel, 0), at(texel, 1))
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const render = () => {
    const s = resolveSettings(getProps())
    resolveColors(s)
    const camera = cameraFor(s)
    state.camera = camera
    const ratio = canvas.height / Math.max(state.height, 1)
    const intro = s.paused || reduce ? 1 : clamp(state.intro / INTRO_SECONDS, 0, 1)
    const introEase = 1 - (1 - intro) * (1 - intro) * (1 - intro)

    allocate(scene, canvas.width, canvas.height)
    gl.bindVertexArray(vao)
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.framebuffer)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)

    const dotsPerFiber = Math.round(260 * s.density)
    const blurCap = 22 * clamp(Math.sqrt(56000 / (s.threads * dotsPerFiber * s.layers)), 0.45, 1)
    const area = Math.max(0.8 * s.thickness, 0.45) ** 2 / 0.64
    const load = Math.pow((s.threads / 72) * s.density * area, -0.75)

    gl.useProgram(dots.program)
    const u = dots.uniforms
    gl.uniform1f(u.uTime, state.time)
    gl.uniform1f(u.uTwist, s.twist)
    gl.uniform1f(u.uRoll, state.roll)
    gl.uniform1f(u.uWaves, s.waves)
    gl.uniform1f(u.uWidth, 0.62 * s.spread)
    gl.uniformMatrix3fv(u.uOrient, false, camera.orient)
    gl.uniform1f(u.uScale, s.scale * state.fit)
    gl.uniformMatrix4fv(u.uViewProj, false, camera.viewProj)
    gl.uniform3f(u.uEye, at(camera.eye, 0), at(camera.eye, 1), at(camera.eye, 2))
    gl.uniform2f(u.uViewport, canvas.width, canvas.height)
    gl.uniform1f(u.uDpr, ratio)
    gl.uniform1f(u.uFibers, s.threads)
    gl.uniform1f(u.uDots, dotsPerFiber)
    gl.uniform1f(u.uFlow, state.flow)
    gl.uniform1f(u.uSize, 1.6 * s.thickness)
    gl.uniform1f(u.uFocus, state.focus)
    gl.uniform1f(u.uDof, s.depthOfField)
    gl.uniform1f(u.uMaxCoc, blurCap)
    gl.uniform1f(u.uFocal, CAMERA)
    gl.uniform1f(u.uIntro, introEase)
    gl.uniform4f(u.uPulse, state.pulse.s, state.pulse.age, state.pulse.strength, state.pulse.ribbon)
    gl.uniform4f(
      u.uHover,
      state.hover.x * ratio,
      (state.height - state.hover.y) * ratio,
      140 * ratio,
      state.hover.presence * s.mouseStrength,
    )
    gl.uniform1f(u.uPart, s.hover === 1 ? 1 : 0)
    gl.uniform1f(u.uDotLength, s.dotLength)
    gl.uniform1f(u.uSparkle, s.sparkle)
    gl.uniform1f(u.uDepthSpread, 0.12)
    gl.uniform1f(u.uVolume, s.volume)
    gl.uniform3f(u.uGlowColor, at(state.glow, 0), at(state.glow, 1), at(state.glow, 2))
    gl.uniform3f(u.uLineColor, at(state.line, 0), at(state.line, 1), at(state.line, 2))
    gl.uniform3f(u.uSecondaryColor, at(state.secondary, 0), at(state.secondary, 1), at(state.secondary, 2))
    gl.uniform1f(u.uTips, s.tips)
    gl.uniform1f(u.uGradient, s.gradient)
    gl.uniform1f(u.uFold, s.foldGlow)
    for (let ribbon = 0; ribbon < s.layers; ribbon += 1) {
      const place = at(PLACEMENTS, ribbon)
      gl.uniform1f(u.uRibbon, ribbon)
      gl.uniform4f(u.uPlace, at(place, 0), at(place, 1), at(place, 2), at(place, 3))
      gl.uniform1f(u.uGain, at(RIBBON_GAIN, ribbon) * load)
      gl.uniform1f(u.uTint, at(RIBBON_TINT, ribbon))
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.threads * dotsPerFiber)
    }

    const dustCount = Math.round(420 * s.particles)
    if (dustCount > 0) {
      gl.useProgram(dust.program)
      const d = dust.uniforms
      gl.uniformMatrix4fv(d.uViewProj, false, camera.viewProj)
      gl.uniform2f(d.uViewport, canvas.width, canvas.height)
      gl.uniform1f(d.uDpr, ratio)
      gl.uniform1f(d.uTime, state.time)
      gl.uniform1f(d.uSize, 2.2 * s.thickness)
      gl.uniform1f(d.uFocus, state.focus)
      gl.uniform1f(d.uDof, s.depthOfField)
      gl.uniform1f(d.uMaxCoc, 22)
      gl.uniform1f(d.uFocal, CAMERA)
      gl.uniform1f(d.uIntro, introEase)
      gl.uniform1f(d.uSparkle, s.sparkle)
      gl.uniform1f(d.uScale, s.scale * state.fit)
      gl.uniform1f(d.uGradient, s.gradient)
      gl.uniform1f(d.uGain, 1 / s.thickness)
      gl.uniform3f(d.uGlowColor, at(state.glow, 0), at(state.glow, 1), at(state.glow, 2))
      gl.uniform3f(d.uLineColor, at(state.line, 0), at(state.line, 1), at(state.line, 2))
      gl.uniform3f(d.uSecondaryColor, at(state.secondary, 0), at(state.secondary, 1), at(state.secondary, 2))
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, dustCount)
    }
    gl.disable(gl.BLEND)

    const blooming = s.glow > 0.001 && !s.lightMode
    gl.bindVertexArray(vao)
    if (blooming) {
      for (let index = 0; index < BLOOM_LEVELS; index += 1) {
        const target = at(chain, index)
        allocate(
          target,
          Math.max(1, Math.round(canvas.width / 2 ** (index + 1))),
          Math.max(1, Math.round(canvas.height / 2 ** (index + 1))),
        )
      }
      drawPass(bright, at(chain, 0), scene, [0.5 / scene.width, 0.5 / scene.height])
      for (let index = 1; index < BLOOM_LEVELS; index += 1) {
        const previous = at(chain, index - 1)
        drawPass(down, at(chain, index), previous, [1 / previous.width, 1 / previous.height])
      }
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE)
      for (let index = BLOOM_LEVELS - 1; index > 0; index -= 1) {
        const source = at(chain, index)
        drawPass(up, at(chain, index - 1), source, [0.5 / source.width, 0.5 / source.height])
      }
      gl.disable(gl.BLEND)
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(composite.program)
    const c = composite.uniforms
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, scene.texture)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, blooming ? at(chain, 0).texture : scene.texture)
    gl.uniform1i(c.uScene, 0)
    gl.uniform1i(c.uBloom, 1)
    gl.uniform1f(c.uGlow, blooming ? s.glow : 0)
    gl.uniform1f(c.uBrightness, s.brightness)
    gl.uniform1f(c.uLightMode, s.lightMode ? 1 : 0)
    gl.uniform1f(c.uGrain, s.grain)
    gl.uniform1f(c.uVignette, s.vignette)
    gl.uniform1f(c.uFrame, state.frame % 977)
    gl.uniform2f(c.uView, canvas.width, canvas.height)
    gl.uniform1f(c.uDpr, ratio)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.bindVertexArray(null)
  }

  const resize = () => {
    const s = resolveSettings(getProps())
    const width = Math.max(1, host.clientWidth)
    const height = Math.max(1, host.clientHeight)
    const baseDpr = Math.min(s.dpr || window.devicePixelRatio || 1, 2)
    const longest = Math.max(width, height) * baseDpr
    const ratio = longest > MAX_RENDER_DIM ? (baseDpr * MAX_RENDER_DIM) / longest : baseDpr
    const pixelWidth = Math.max(1, Math.round(width * ratio))
    const pixelHeight = Math.max(1, Math.round(height * ratio))
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
    }
    state.width = width
    state.height = height
    state.fit = clamp(width / height / 1.5, 0.6, 1)
    render()
  }

  const frame = (now: number) => {
    raf = 0
    if (!alive || !visible || document.hidden) return
    const s = resolveSettings(getProps())
    const elapsed = last ? (now - last) / 1000 : 1 / 60
    const dt = Math.min(0.05, elapsed)
    last = now
    const moving = !s.paused && !reduce
    if (moving) {
      state.frame += 1
      state.time += dt * s.speed
      state.roll += dt * s.speed * s.rollSpeed
      state.flow += dt * s.flow * 12
      state.intro += Math.min(elapsed, 1)
    } else if (state.intro < INTRO_SECONDS) {
      state.intro = INTRO_SECONDS
    }
    state.pulse.age += dt
    state.pulse.strength = Math.max(0, 1 - state.pulse.age / 1.8) ** 2

    const { pointer, hover, look } = state
    const active = s.mouseInteraction && pointer.inside && !reduce
    if (active && !hover.placed) {
      hover.x = pointer.x
      hover.y = pointer.y
      hover.placed = true
    }
    hover.x += (pointer.x - hover.x) * (1 - Math.exp(-dt / 0.08))
    hover.y += (pointer.y - hover.y) * (1 - Math.exp(-dt / 0.08))
    const goal = active ? 1 : 0
    hover.presence += (goal - hover.presence) * (1 - Math.exp(-dt / (goal > hover.presence ? 0.3 : 0.6)))
    if (!active && hover.presence < 0.001) hover.placed = false
    const lookX = active ? (pointer.x / state.width - 0.5) * 0.5 : 0
    const lookY = active ? (0.5 - pointer.y / state.height) * 0.5 : 0
    look.vx += (30 * (lookX - look.x) - 11 * look.vx) * dt
    look.vy += (30 * (lookY - look.y) - 11 * look.vy) * dt
    look.x += look.vx * dt
    look.y += look.vy * dt

    const resting = CAMERA + s.focusDepth * 3
    let focusGoal = resting
    if (active && s.hover === 0) {
      const near = nearestOnRibbon(s, hover.x, hover.y)
      if (near) focusGoal = resting + (near.depth - resting) * hover.presence * Math.min(1, s.mouseStrength)
    }
    state.focus += (focusGoal - state.focus) * (1 - Math.exp(-dt / 0.35))

    render()

    // 参数静止 + 光标不动 + 脉冲结束就停帧，别一直空转 GPU
    const settling =
      Math.abs(goal - hover.presence) > 0.002 ||
      Math.abs(lookX - look.x) > 0.0002 ||
      Math.abs(lookY - look.y) > 0.0002 ||
      Math.abs(focusGoal - state.focus) > 0.001 ||
      state.pulse.strength > 0.001
    if (moving || settling) raf = requestAnimationFrame(frame)
    else last = 0
  }

  wake = () => {
    if (!raf && alive && visible && !document.hidden) raf = requestAnimationFrame(frame)
  }

  const onPointerMove = (event: PointerEvent) => {
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    state.pointer.x = x
    state.pointer.y = y
    state.pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height
    wake()
  }

  const onPointerDown = (event: PointerEvent) => {
    const s = resolveSettings(getProps())
    if (!s.mouseInteraction || !s.pulseOnClick || event.button !== 0 || reduce) return
    // 点在链接 / 按钮 / 输入框上时让位给交互本身，否则会把点击吃掉
    if (
      event.target instanceof Element &&
      event.target.closest('a, button, input, textarea, select, label, [role="button"]')
    ) {
      return
    }
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return
    const near = nearestOnRibbon(s, x, y)
    if (near) state.pulse = { s: near.s, age: 0, strength: 1, ribbon: near.ribbon }
    wake()
  }

  const onPointerLeave = () => {
    state.pointer.inside = false
    wake()
  }

  const onVisibility = () => {
    last = 0
    wake()
  }

  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host)
  const intersection = new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting)
    if (visible) {
      last = 0
      wake()
    }
  })
  intersection.observe(host)
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('pointerdown', onPointerDown)
  document.documentElement.addEventListener('pointerleave', onPointerLeave)
  document.addEventListener('visibilitychange', onVisibility)
  resize()
  wake()

  return () => {
    alive = false
    cancelAnimationFrame(raf)
    resizeObserver.disconnect()
    intersection.disconnect()
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerdown', onPointerDown)
    document.documentElement.removeEventListener('pointerleave', onPointerLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    if (vao) gl.deleteVertexArray(vao)
    for (const target of [scene, ...chain]) {
      if (target.texture) gl.deleteTexture(target.texture)
      if (target.framebuffer) gl.deleteFramebuffer(target.framebuffer)
    }
    for (const entry of [dots, dust, bright, down, up, composite]) {
      if (entry) gl.deleteProgram(entry.program)
    }
    canvas.remove()
  }
}
