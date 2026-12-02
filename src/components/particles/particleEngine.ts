/**
 * 粒子背景引擎（WebGL2）
 * ======================
 *
 * 移植自 React Bits 的 <Particles />（MIT）。原版核心是纯 WebGL2 着色器 + 原生 JS，
 * React 那层只是 `useRef` / `useEffect` 的壳，这里换成 `createParticles(host, getProps)`
 * 工厂函数 + 返回 destroy，Vue / 原生都能直接用，**零第三方依赖**（不需要 three.js）。
 *
 * 几个原版就做得不错、这里原样保留的细节：
 * - 页面滚出视口（IntersectionObserver）、标签页切走（visibilitychange）时停帧，不白耗 GPU；
 * - `prefers-reduced-motion` 时冻结动画（只渲染一帧静态图）；
 * - 设备像素比封顶 2，4K / Retina 屏不会按 3x 渲染；
 * - WebGL2 不可用（老浏览器、被禁用）时静默返回空函数，不白屏、不报错。
 *
 * 使用方需要保证 host 有尺寸（clientWidth/clientHeight 非 0）且自身 `position: relative`。
 */

/* ============================== 常量 ============================== */

const SHAPES = { circle: 0, square: 1, ring: 2, sparkle: 3 } as const
const EFFECTS = { parallax: 0, repel: 1, attract: 2 } as const
const DRIFTS = { none: 0, up: 1, down: 2, forward: 3 } as const

const MAX_COUNT = 20000
const MAX_LINKED = 900
const MAX_LINES = 9000
const MAX_BURSTS = 4
const DEPTH = 10
const FOCAL = 1 / Math.tan((7.5 * Math.PI) / 180)
const NEAR = 0.1
const FAR = 100
const INTRO_SECONDS = 1.8
const BURST_SECONDS = 1.5
const BURST_SPEED = 520
const BURST_WIDTH = 46

/* ============================== 着色器 ============================== */

const PARTICLE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec3 aPosition;
layout(location = 2) in vec4 aRandom;
layout(location = 3) in vec3 aColor;
uniform mat3 uRotation;
uniform vec3 uOffset;
uniform float uSpread;
uniform float uTime;
uniform float uCamera;
uniform float uAspect;
uniform vec2 uView;
uniform float uRatio;
uniform float uSize;
uniform float uRandomness;
uniform float uBlur;
uniform float uFocus;
uniform float uGlow;
uniform float uTwinkle;
uniform int uShape;
uniform int uDrift;
uniform float uTravel;
uniform vec4 uPointer;
uniform int uEffect;
uniform float uStrength;
uniform vec4 uBursts[${MAX_BURSTS}];
uniform int uBurstCount;
uniform float uReveal;
out vec2 vLocal;
out float vRadius;
out float vBlur;
out float vAlpha;
out float vHalo;
out float vSeed;
out vec3 vColor;

vec3 bob(vec4 r, float t) {
  return vec3(
    sin(t * r.z + 6.28 * r.w) * mix(0.1, 1.5, r.x),
    sin(t * r.y + 6.28 * r.x) * mix(0.1, 1.5, r.w),
    sin(t * r.w + 6.28 * r.y) * mix(0.1, 1.5, r.z)
  );
}

void main() {
  vec3 pos = aPosition * uSpread;
  pos.z *= ${DEPTH.toFixed(1)};
  vec3 wobble = bob(aRandom, uTime);
  vec3 world = uRotation * pos + uOffset + wobble;
  float edge = 1.0;
  if (uDrift == 1 || uDrift == 2) {
    float span = uSpread * 2.0 + 3.0;
    float k = mod(aRandom.w * span + uOffset.y + wobble.y + (uDrift == 1 ? uTravel : -uTravel), span);
    world.y = k - span * 0.5;
    edge = smoothstep(0.0, span * 0.12, k) * smoothstep(span, span * 0.88, k);
  } else if (uDrift == 3) {
    float span = uSpread * ${DEPTH.toFixed(1)} * 2.0 + 3.0;
    float k = mod(aRandom.y * span + uOffset.z + wobble.z + uTravel, span);
    world.z = k - span * 0.5;
    edge = smoothstep(0.0, span * 0.1, k);
  }
  vec3 view = world - vec3(0.0, 0.0, uCamera);
  float dist = length(view);
  float ahead = -view.z;
  if (ahead < ${NEAR.toFixed(2)} || ahead > ${FAR.toFixed(1)}) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  edge *= smoothstep(1.0, 4.0, ahead);
  vec2 ndc = vec2(view.x * ${FOCAL.toFixed(6)} / uAspect, view.y * ${FOCAL.toFixed(6)}) / ahead;
  vec2 screen = (ndc * 0.5 + 0.5) * uView;

  vec2 shift = vec2(0.0);
  float flash = 0.0;
  if (uEffect != 0 && uPointer.z > 0.001) {
    vec2 delta = screen - uPointer.xy;
    float reach = length(delta);
    float falloff = exp(-dot(delta, delta) / (uPointer.w * uPointer.w));
    vec2 away = reach > 0.001 ? delta / reach : vec2(0.0);
    shift += (uEffect == 1 ? away * uPointer.w * 0.5 : -delta * 0.6) * falloff * uStrength * uPointer.z;
  }
  for (int i = 0; i < ${MAX_BURSTS}; i++) {
    if (i >= uBurstCount) break;
    vec4 burst = uBursts[i];
    vec2 delta = screen - burst.xy;
    float reach = length(delta);
    float wave = exp(-pow((reach - burst.z * ${BURST_SPEED.toFixed(1)}) / ${BURST_WIDTH.toFixed(1)}, 2.0));
    vec2 away = reach > 0.001 ? delta / reach : vec2(0.0);
    float fade = (1.0 - burst.z) * (1.0 - burst.z) * burst.w;
    shift += away * wave * fade * 56.0 * smoothstep(0.0, 30.0, reach);
    flash += wave * fade;
  }
  screen += shift;

  float diameter = (uRandomness <= 0.0 ? uSize : uSize * (1.0 + uRandomness * (aRandom.x - 0.5)) / dist) * (1.0 + min(flash, 1.0) * 0.6);
  float device = diameter * uRatio;
  float radius = max(diameter, 1.0 / uRatio) * 0.5;
  float coverage = min(1.0, device * device);
  float blur = uBlur * max(uFocus - dist, 0.0) / max(dist, 1.0);
  float halo = uGlow > 0.0 ? radius * 2.5 + 2.0 : 0.0;
  float extent = radius * (uShape == 3 ? 1.6 : 1.0) + blur + halo + 1.5;

  float twinkle = 1.0 - uTwinkle * 0.6 * (0.5 + 0.5 * sin(uTime * (6.0 + aRandom.y * 14.0) + aRandom.w * 40.0));
  float far = smoothstep(${FAR.toFixed(1)}, ${(FAR * 0.9).toFixed(1)}, ahead);
  float focus = radius / (radius + blur);
  float reveal = clamp(uReveal * 1.6 - aRandom.z * 0.6, 0.0, 1.0);

  vLocal = aCorner * extent;
  vRadius = radius;
  vBlur = blur;
  vHalo = halo;
  vSeed = aRandom.y;
  vAlpha = min(1.0, coverage * twinkle * (1.0 + flash * 1.4)) * far * edge * max(focus, 0.35) * reveal * reveal;
  vColor = aColor;
  gl_Position = vec4((screen + aCorner * extent) / uView * 2.0 - 1.0, 0.0, 1.0);
}`

const PARTICLE_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform int uShape;
uniform float uGlow;
uniform float uRatio;
uniform float uTime;
uniform float uSoft;
uniform float uShimmer;
uniform float uOpacity;
in vec2 vLocal;
in float vRadius;
in float vBlur;
in float vAlpha;
in float vHalo;
in float vSeed;
in vec3 vColor;
out vec4 outColor;

float ray(vec2 q, float aa) {
  float width = 0.14 * max(0.0, 1.0 - q.x);
  return (1.0 - smoothstep(width - aa, width + aa, q.y)) * step(q.x, 1.0);
}

void main() {
  float soft = vBlur + 0.7 / uRatio + vRadius * uSoft;
  float d = length(vLocal);
  float shape;
  if (uShape == 1) {
    float box = max(abs(vLocal.x), abs(vLocal.y));
    shape = 1.0 - smoothstep(vRadius * 0.86 - soft, vRadius * 0.86 + soft, box);
  } else if (uShape == 2) {
    float edge = max(vRadius * 0.22, 0.6 / uRatio);
    shape = 1.0 - smoothstep(edge - soft, edge + soft, abs(d - vRadius * 0.8));
  } else if (uShape == 3) {
    float reach = vRadius * 1.6;
    vec2 q = abs(vLocal) / max(reach, 0.0001);
    float aa = soft / max(reach, 0.0001);
    shape = max(max(ray(q, aa), ray(q.yx, aa)), 1.0 - smoothstep(vRadius * 0.32 - soft, vRadius * 0.32 + soft, d));
  } else {
    shape = 1.0 - smoothstep(vRadius - soft, vRadius + soft, d);
  }
  float halo = vHalo > 0.0 ? exp(-d / (vHalo * 0.35)) * uGlow * 0.4 : 0.0;
  float alpha = clamp(shape + halo * (1.0 - shape), 0.0, 1.0) * vAlpha * uOpacity * (1.0 - uSoft);
  if (alpha < 0.002) discard;
  vec2 uv = vLocal / max(vRadius * 2.0, 0.0001) + 0.5;
  vec3 color = clamp(vColor + uShimmer * 0.2 * sin(uv.yxx + uTime + vSeed * 6.28), 0.0, 1.0);
  outColor = vec4(color * alpha, alpha);
}`

const LINE_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aEnds;
layout(location = 2) in vec4 aTint;
uniform vec2 uView;
uniform float uRatio;
uniform float uWidth;
out float vAcross;
out float vHalf;
out vec4 vTint;

void main() {
  vec2 a = aEnds.xy;
  vec2 b = aEnds.zw;
  vec2 along = b - a;
  float span = max(length(along), 0.0001);
  vec2 normal = vec2(-along.y, along.x) / span;
  float reach = uWidth * 0.5 + 1.0 / uRatio;
  vec2 point = mix(a, b, aCorner.x * 0.5 + 0.5) + normal * aCorner.y * reach;
  vAcross = aCorner.y * reach;
  vHalf = uWidth * 0.5;
  vTint = aTint;
  gl_Position = vec4(point / uView * 2.0 - 1.0, 0.0, 1.0);
}`

const LINE_FRAGMENT = `#version 300 es
precision highp float;
uniform float uRatio;
uniform float uOpacity;
in float vAcross;
in float vHalf;
in vec4 vTint;
out vec4 outColor;

void main() {
  float edge = 0.6 / uRatio;
  float cover = 1.0 - smoothstep(vHalf - edge, vHalf + edge, abs(vAcross));
  float alpha = cover * vTint.a * uOpacity;
  outColor = vec4(vTint.rgb * alpha, alpha);
}`

/* ============================== 工具函数 ============================== */

const clamp01 = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  gl.deleteShader(shader)
  return null
}

type LinkedProgram = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> }

const link = (
  gl: WebGL2RenderingContext,
  vertexSource: string,
  fragmentSource: string,
): LinkedProgram | null => {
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
  const uniforms: Record<string, WebGLUniformLocation | null> = {}
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i)
    if (info) uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(program, info.name)
  }
  return { program, uniforms }
}

/** 固定种子的伪随机：同一 variation 每次生成同一片星云，翻页回来不会「换一批」 */
const seeded = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t, 0, 1), 3)
const wrap = (value: number, span: number) => ((value % span) + span) % span

/**
 * 稠密数值缓冲的读取。
 *
 * tsconfig 开了 `noUncheckedIndexedAccess`，`Float32Array[i]` 会被推成 `number | undefined`。
 * 这里所有下标都由 `i * 步长 + 偏移` 现算、缓冲长度在分配时已确定，不存在越界；
 * 逐处写 `?? 0` 只会把真正的判空淹掉，也不利于看出这是热点循环。
 */
const at = (buffer: Float32Array, index: number): number => buffer[index] ?? 0

/** 3×3 旋转矩阵，按下标展平（用定长元组而不是 number[]，避免每条取值都要判空） */
type Mat3 = [number, number, number, number, number, number, number, number, number]

/* ============================== 参数 ============================== */

export interface ParticleProps {
  /** 粒子数量 */
  particleCount?: number
  /** 粒子从中心向外铺开的范围 */
  particleSpread?: number
  /** 漂浮 / 闪烁 / 旋转的整体速度 */
  speed?: number
  /** 颜色池，粒子从中随机取色 */
  particleColors?: string[]
  /** 是否响应鼠标 */
  moveParticlesOnHover?: boolean
  /** 鼠标影响强度 */
  particleHoverFactor?: number
  /** 柔边粒子（略微半透明） */
  alphaParticles?: boolean
  /** 粒子基础尺寸 */
  particleBaseSize?: number
  /** 尺寸随机程度，0 表示全部等大 */
  sizeRandomness?: number
  /** 相机距离，越小越贴近、层次越强 */
  cameraDistance?: number
  /** 关闭整体缓慢旋转 */
  disableRotation?: boolean
  /** 设备像素比上限，默认跟随屏幕并封顶 2 */
  pixelRatio?: number
  shape?: keyof typeof SHAPES
  /** 柔光强度 */
  glow?: number
  /** 闪烁强度 0–1 */
  twinkle?: number
  /** 景深模糊（近处虚化成光斑） */
  depthOfField?: number
  /** 星座连线 */
  connections?: boolean
  connectionDistance?: number
  hoverEffect?: keyof typeof EFFECTS
  hoverRadius?: number
  /** 点击爆裂 */
  clickBurst?: boolean
  drift?: keyof typeof DRIFTS
  driftSpeed?: number
  variation?: number
  /** 挂载时从远处飞入 */
  intro?: boolean
  opacity?: number
  /** 浅色背景模式：把颜色当墨色压深，避免深色粒子在浅底上发灰 */
  lightMode?: boolean
  paused?: boolean
}

const normalizeSettings = (props: ParticleProps) => {
  const palette = (Array.isArray(props.particleColors) ? props.particleColors : [props.particleColors])
    .filter(Boolean)
    .map(String)
  return {
    count: clamp01(Math.round(props.particleCount ?? 200), 1, MAX_COUNT),
    spread: Math.max(0.1, props.particleSpread ?? 10),
    speed: props.speed ?? 0.1,
    colors: palette.length ? palette : ['#ffffff'],
    mouse: props.moveParticlesOnHover ?? true,
    hoverFactor: Math.max(0, props.particleHoverFactor ?? 1),
    soft: props.alphaParticles ?? false,
    size: Math.max(0, props.particleBaseSize ?? 100),
    randomness: Math.max(0, props.sizeRandomness ?? 1),
    camera: Math.max(1, props.cameraDistance ?? 20),
    rotate: !(props.disableRotation ?? false),
    dpr: props.pixelRatio,
    shape: SHAPES[props.shape ?? 'circle'] ?? 0,
    glow: Math.max(0, props.glow ?? 0.5),
    twinkle: clamp01(props.twinkle ?? 0.3, 0, 1),
    depthOfField: Math.max(0, props.depthOfField ?? 0),
    connections: props.connections ?? false,
    connectionDistance: Math.max(10, props.connectionDistance ?? 110),
    hoverEffect: EFFECTS[props.hoverEffect ?? 'parallax'] ?? 0,
    hoverRadius: Math.max(20, props.hoverRadius ?? 140),
    clickBurst: props.clickBurst ?? true,
    drift: DRIFTS[props.drift ?? 'none'] ?? 0,
    driftSpeed: props.driftSpeed ?? 1,
    variation: Math.max(0, Math.round(props.variation ?? 0)),
    intro: props.intro ?? true,
    opacity: clamp01(props.opacity ?? 1, 0, 1),
    lightMode: props.lightMode ?? false,
    paused: props.paused ?? false,
  }
}

type Settings = ReturnType<typeof normalizeSettings>

/* ============================== 引擎 ============================== */

/**
 * 在 host 里挂一个全尺寸 canvas 并开始渲染。
 *
 * @param host      容器元素，必须已有尺寸
 * @param getProps  每次取参数的回调（允许外部随时改参数，引擎下一帧自动生效）
 * @returns 销毁函数；WebGL2 不可用时是空函数
 */
export function createParticles(host: HTMLElement, getProps: () => ParticleProps): () => void {
  const canvas = document.createElement('canvas')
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

  const dots = link(gl, PARTICLE_VERTEX, PARTICLE_FRAGMENT)
  const lines = link(gl, LINE_VERTEX, LINE_FRAGMENT)
  if (!dots || !lines) {
    canvas.remove()
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return () => {}
  }

  /* ---------- 顶点缓冲 ---------- */

  const corners = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, corners)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)

  const positionBuffer = gl.createBuffer()
  const randomBuffer = gl.createBuffer()
  const colorBuffer = gl.createBuffer()
  const dotVao = gl.createVertexArray()
  gl.bindVertexArray(dotVao)
  gl.bindBuffer(gl.ARRAY_BUFFER, corners)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const attach = (buffer: WebGLBuffer | null, location: number, width: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.enableVertexAttribArray(location)
    gl.vertexAttribPointer(location, width, gl.FLOAT, false, 0, 0)
    gl.vertexAttribDivisor(location, 1)
  }
  attach(positionBuffer, 1, 3)
  attach(randomBuffer, 2, 4)
  attach(colorBuffer, 3, 3)

  const lineBuffer = gl.createBuffer()
  const lineData = new Float32Array(MAX_LINES * 8)
  const lineVao = gl.createVertexArray()
  gl.bindVertexArray(lineVao)
  gl.bindBuffer(gl.ARRAY_BUFFER, corners)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, lineData.byteLength, gl.DYNAMIC_DRAW)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0)
  gl.vertexAttribDivisor(1, 1)
  gl.enableVertexAttribArray(2)
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16)
  gl.vertexAttribDivisor(2, 1)
  gl.bindVertexArray(null)

  /* ---------- 颜色解析 ---------- */

  // 用一张 1×1 的 canvas 把任意 CSS 颜色（含 #rgb / rgba / currentColor 之外的写法）转成 rgb
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const cache = new Map<string, [number, number, number]>()
  const parse = (value: string): [number, number, number] => {
    const hit = cache.get(value)
    if (hit) return hit
    let rgb: [number, number, number] = [1, 1, 1]
    if (probe) {
      probe.clearRect(0, 0, 1, 1)
      probe.fillStyle = '#ffffff'
      probe.fillStyle = value
      probe.fillRect(0, 0, 1, 1)
      const px = probe.getImageData(0, 0, 1, 1).data
      rgb = [(px[0] ?? 0) / 255, (px[1] ?? 0) / 255, (px[2] ?? 0) / 255]
    }
    cache.set(value, rgb)
    return rgb
  }
  // 浅色模式：按亮度把颜色压深成「墨」，否则浅底上的粒子会糊成一片灰
  const ink = (rgb: [number, number, number]): [number, number, number] => {
    const linear = rgb.map((v) => Math.pow(v, 2.2)) as [number, number, number]
    const tone = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    const depth = Math.min(1, 0.06 / Math.max(tone, 0.0001))
    return linear.map((v) => Math.pow(v * depth, 1 / 2.2)) as [number, number, number]
  }

  /* ---------- 运行时状态 ---------- */

  const view = { width: 1, height: 1, ratio: 1 }
  const pointer = { x: 0, y: 0, sx: 0, sy: 0, nx: 0, ny: 0, inside: false, active: 0 }
  const state = { clock: 0, spin: 0, travel: 0, offsetX: 0, offsetY: 0, reveal: 0 }
  const bursts: { x: number; y: number; age: number }[] = []
  const packedBursts = new Float32Array(MAX_BURSTS * 4)
  const cloud = {
    key: '',
    count: 0,
    positions: new Float32Array(0),
    randoms: new Float32Array(0),
    colors: new Float32Array(0),
  }
  const screen = {
    x: new Float32Array(0),
    y: new Float32Array(0),
    ahead: new Float32Array(0),
    alpha: new Float32Array(0),
  }
  let raf = 0
  let last = 0
  let visible = true

  /* ---------- 粒子云生成（参数变化时才重建） ---------- */

  const rebuild = (s: Settings) => {
    const key = `${s.count}|${s.variation}|${s.colors.join(',')}|${s.lightMode ? 1 : 0}`
    if (key === cloud.key) return
    cloud.key = key
    const next = seeded(s.variation * 7919 + 1)
    const total = s.count
    const positions = new Float32Array(total * 3)
    const randoms = new Float32Array(total * 4)
    const tints = new Float32Array(total * 3)
    const swatches = s.colors.map((value) => (s.lightMode ? ink(parse(value)) : parse(value)))
    for (let i = 0; i < total; i++) {
      // 球体内均匀撒点：先取立方体随机方向，再用 cbrt 修正半径分布，避免堆在球心
      let x: number
      let y: number
      let z: number
      let len: number
      do {
        x = next() * 2 - 1
        y = next() * 2 - 1
        z = next() * 2 - 1
        len = x * x + y * y + z * z
      } while (len > 1 || len === 0)
      const r = Math.cbrt(next())
      positions.set([x * r, y * r, z * r], i * 3)
      randoms.set([next(), next(), next(), next()], i * 4)
      tints.set(swatches[Math.floor(next() * swatches.length)] ?? [1, 1, 1], i * 3)
    }
    cloud.count = total
    cloud.positions = positions
    cloud.randoms = randoms
    cloud.colors = tints
    const linked = Math.min(total, MAX_LINKED)
    screen.x = new Float32Array(linked)
    screen.y = new Float32Array(linked)
    screen.ahead = new Float32Array(linked)
    screen.alpha = new Float32Array(linked)
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, randomBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, randoms, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, tints, gl.STATIC_DRAW)
  }

  /* ---------- 每帧计算 ---------- */

  const rotationOf = (s: Settings): Mat3 => {
    const elapsed = state.clock * 1000
    const x = s.rotate ? Math.sin(elapsed * 0.0002) * 0.1 : 0
    const y = s.rotate ? Math.cos(elapsed * 0.0005) * 0.15 : 0
    const z = s.rotate ? state.spin : 0
    const [sx, cx, sy, cy, sz, cz] = [
      Math.sin(x),
      Math.cos(x),
      Math.sin(y),
      Math.cos(y),
      Math.sin(z),
      Math.cos(z),
    ]
    return [
      cy * cz + sy * sx * sz,
      cx * sz,
      -sy * cz + cy * sx * sz,
      -cy * sz + sy * sx * cz,
      cx * cz,
      sy * sz + cy * sx * cz,
      sy * cx,
      -sx,
      cy * cx,
    ]
  }

  const offsetOf = (): [number, number, number] => [
    state.offsetX,
    state.offsetY,
    -(1 - easeOut(state.reveal)) * 70,
  ]

  const project = (s: Settings, matrix: Mat3) => {
    const total = Math.min(cloud.count, MAX_LINKED)
    const [ox, oy, oz] = offsetOf()
    const aspect = view.width / view.height
    const time = state.clock
    const radius = s.hoverRadius
    const active = s.hoverEffect !== 0 ? pointer.active : 0
    const spanY = s.spread * 2 + 3
    const spanZ = s.spread * DEPTH * 2 + 3
    for (let i = 0; i < total; i++) {
      const b3 = i * 3
      const b4 = i * 4
      const px = at(cloud.positions, b3) * s.spread
      const py = at(cloud.positions, b3 + 1) * s.spread
      const pz = at(cloud.positions, b3 + 2) * s.spread * DEPTH
      const r0 = at(cloud.randoms, b4)
      const r1 = at(cloud.randoms, b4 + 1)
      const r2 = at(cloud.randoms, b4 + 2)
      const r3 = at(cloud.randoms, b4 + 3)
      const bobX = Math.sin(time * r2 + 6.28 * r3) * (0.1 + 1.4 * r0)
      const bobY = Math.sin(time * r1 + 6.28 * r0) * (0.1 + 1.4 * r3)
      const bobZ = Math.sin(time * r3 + 6.28 * r1) * (0.1 + 1.4 * r2)
      const wx = matrix[0] * px + matrix[3] * py + matrix[6] * pz + ox + bobX
      let wy = matrix[1] * px + matrix[4] * py + matrix[7] * pz + oy + bobY
      let wz = matrix[2] * px + matrix[5] * py + matrix[8] * pz + oz + bobZ
      let edge = 1
      if (s.drift === 1 || s.drift === 2) {
        const k = wrap(
          r3 * spanY + oy + bobY + (s.drift === 1 ? state.travel : -state.travel),
          spanY,
        )
        wy = k - spanY / 2
        const low = clamp01(k / (spanY * 0.12), 0, 1)
        const high = clamp01((spanY - k) / (spanY * 0.12), 0, 1)
        edge = low * low * (3 - 2 * low) * high * high * (3 - 2 * high)
      } else if (s.drift === 3) {
        const k = wrap(r1 * spanZ + oz + bobZ + state.travel, spanZ)
        wz = k - spanZ / 2
        const fresh = clamp01(k / (spanZ * 0.1), 0, 1)
        edge = fresh * fresh * (3 - 2 * fresh)
      }
      const ahead = s.camera - wz
      if (ahead < NEAR || ahead > FAR) {
        screen.alpha[i] = 0
        continue
      }
      const close = clamp01((ahead - 1) / 3, 0, 1)
      edge *= close * close * (3 - 2 * close)
      let sx = ((wx * FOCAL) / aspect / ahead) * 0.5 * view.width + view.width / 2
      let sy = ((wy * FOCAL) / ahead) * 0.5 * view.height + view.height / 2
      let dx = 0
      let dy = 0
      // repel / attract：按到光标的距离做高斯衰减，近处推、远处不动
      if (active > 0.001) {
        const ex = sx - pointer.sx
        const ey = sy - pointer.sy
        const reach = Math.hypot(ex, ey)
        const falloff = Math.exp(-(ex * ex + ey * ey) / (radius * radius)) * s.hoverFactor * active
        if (s.hoverEffect === 1 && reach > 0.001) {
          dx += (ex / reach) * radius * 0.5 * falloff
          dy += (ey / reach) * radius * 0.5 * falloff
        } else if (s.hoverEffect === 2) {
          dx -= ex * 0.6 * falloff
          dy -= ey * 0.6 * falloff
        }
      }
      for (const burst of bursts) {
        const progress = burst.age / BURST_SECONDS
        const ex = sx - burst.x
        const ey = sy - burst.y
        const reach = Math.hypot(ex, ey)
        if (reach < 0.001) continue
        const wave = Math.exp(-Math.pow((reach - progress * BURST_SPEED) / BURST_WIDTH, 2))
        const ramp = clamp01(reach / 30, 0, 1)
        const push = wave * (1 - progress) * (1 - progress) * 56 * ramp * ramp * (3 - 2 * ramp)
        dx += (ex / reach) * push
        dy += (ey / reach) * push
      }
      sx += dx
      sy += dy
      const far = clamp01((FAR - ahead) / (FAR - FAR * 0.9), 0, 1)
      const reveal = clamp01(state.reveal * 1.6 - r2 * 0.6, 0, 1)
      screen.x[i] = sx
      screen.y[i] = sy
      screen.ahead[i] = ahead
      screen.alpha[i] = far * far * (3 - 2 * far) * edge * reveal * reveal
    }
    return total
  }

  const buildLines = (s: Settings, matrix: Mat3) => {
    const total = project(s, matrix)
    const reach = s.connectionDistance
    // 空间哈希分桶，只比对邻近 8 格，避免 900 颗粒子两两 O(n²)
    const columns = Math.max(1, Math.ceil(view.width / reach) + 2)
    const buckets = new Map<number, number[]>()
    for (let i = 0; i < total; i++) {
      if (at(screen.alpha, i) < 0.02) continue
      const key =
        (Math.floor(at(screen.y, i) / reach) + 1) * columns + Math.floor(at(screen.x, i) / reach) + 1
      const bucket = buckets.get(key)
      if (bucket) bucket.push(i)
      else buckets.set(key, [i])
    }
    let lineCount = 0
    const limit = reach * reach
    for (const [key, members] of buckets) {
      for (const offset of [0, 1, columns - 1, columns, columns + 1]) {
        const others = offset === 0 ? members : buckets.get(key + offset)
        if (!others) continue
        for (let a = 0; a < members.length; a++) {
          const i = members[a] ?? 0
          for (let b = offset === 0 ? a + 1 : 0; b < others.length; b++) {
            const j = others[b] ?? 0
            const dx = at(screen.x, i) - at(screen.x, j)
            const dy = at(screen.y, i) - at(screen.y, j)
            const gap = dx * dx + dy * dy
            if (gap > limit) continue
            // 深度差太大的不连，否则前后两层会连成一片糊
            const layer = clamp01(1 - Math.abs(at(screen.ahead, i) - at(screen.ahead, j)) / 18, 0, 1)
            if (layer <= 0) continue
            if (lineCount >= MAX_LINES) return lineCount
            const fade = 1 - Math.sqrt(gap) / reach
            const base = lineCount * 8
            lineData[base] = at(screen.x, i)
            lineData[base + 1] = at(screen.y, i)
            lineData[base + 2] = at(screen.x, j)
            lineData[base + 3] = at(screen.y, j)
            lineData[base + 4] = (at(cloud.colors, i * 3) + at(cloud.colors, j * 3)) / 2
            lineData[base + 5] = (at(cloud.colors, i * 3 + 1) + at(cloud.colors, j * 3 + 1)) / 2
            lineData[base + 6] = (at(cloud.colors, i * 3 + 2) + at(cloud.colors, j * 3 + 2)) / 2
            lineData[base + 7] =
              fade * fade * layer * 0.7 * Math.min(at(screen.alpha, i), at(screen.alpha, j))
            lineCount++
          }
        }
      }
    }
    return lineCount
  }

  /* ---------- 绘制 ---------- */

  const render = () => {
    const s = normalizeSettings(getProps())
    rebuild(s)
    const matrix = rotationOf(s)
    const [ox, oy, oz] = offsetOf()
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    if (s.connections) {
      const lineCount = buildLines(s, matrix)
      if (lineCount) {
        gl.useProgram(lines.program)
        gl.bindVertexArray(lineVao)
        gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, lineData.subarray(0, lineCount * 8))
        gl.uniform2f(lines.uniforms.uView ?? null, view.width, view.height)
        gl.uniform1f(lines.uniforms.uRatio ?? null, view.ratio)
        gl.uniform1f(lines.uniforms.uWidth ?? null, 1)
        gl.uniform1f(lines.uniforms.uOpacity ?? null, s.opacity)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lineCount)
      }
    }

    const u = dots.uniforms
    let burstCount = 0
    for (let i = bursts.length - 1; i >= 0 && burstCount < MAX_BURSTS; i--) {
      const burst = bursts[i]
      if (!burst) continue
      packedBursts.set([burst.x, burst.y, burst.age / BURST_SECONDS, 1], burstCount * 4)
      burstCount++
    }
    gl.useProgram(dots.program)
    gl.bindVertexArray(dotVao)
    gl.uniformMatrix3fv(u.uRotation ?? null, false, matrix)
    gl.uniform3f(u.uOffset ?? null, ox, oy, oz)
    gl.uniform1f(u.uSpread ?? null, s.spread)
    gl.uniform1f(u.uTime ?? null, state.clock)
    gl.uniform1f(u.uCamera ?? null, s.camera)
    gl.uniform1f(u.uAspect ?? null, view.width / view.height)
    gl.uniform2f(u.uView ?? null, view.width, view.height)
    gl.uniform1f(u.uRatio ?? null, view.ratio)
    gl.uniform1f(u.uSize ?? null, s.size)
    gl.uniform1f(u.uRandomness ?? null, s.randomness)
    gl.uniform1f(u.uBlur ?? null, s.depthOfField * 14)
    gl.uniform1f(u.uFocus ?? null, s.camera + 14)
    gl.uniform1f(u.uGlow ?? null, s.lightMode ? s.glow * 0.3 : s.glow)
    gl.uniform1f(u.uTwinkle ?? null, s.twinkle)
    gl.uniform1i(u.uShape ?? null, s.shape)
    gl.uniform1i(u.uDrift ?? null, s.drift)
    gl.uniform1f(u.uTravel ?? null, state.travel)
    gl.uniform4f(u.uPointer ?? null, pointer.sx, pointer.sy, pointer.active, s.hoverRadius)
    gl.uniform1i(u.uEffect ?? null, s.hoverEffect)
    gl.uniform1f(u.uStrength ?? null, s.hoverFactor)
    gl.uniform4fv(u.uBursts ?? null, packedBursts)
    gl.uniform1i(u.uBurstCount ?? null, burstCount)
    gl.uniform1f(u.uReveal ?? null, state.reveal)
    gl.uniform1f(u.uSoft ?? null, s.soft ? 0.2 : 0)
    gl.uniform1f(u.uShimmer ?? null, s.lightMode ? 0 : 1)
    gl.uniform1f(u.uOpacity ?? null, s.opacity)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cloud.count)
    gl.bindVertexArray(null)
  }

  /* ---------- 帧循环 ---------- */

  const frame = (now: number) => {
    raf = 0
    // 不可见 / 切到后台就彻底停帧，下次 wake() 再续
    if (!visible || document.hidden) return
    const s = normalizeSettings(getProps())
    // dt 封顶 50ms：切回来时不会因为累积时间让粒子瞬移一大段
    const dt = last ? clamp01((now - last) / 1000, 0.0005, 0.05) : 1 / 60
    last = now
    if (s.paused) {
      state.reveal = 1
      render()
      last = 0
      return
    }
    const motion = reduce ? 0 : 1
    const pace = dt * s.speed * motion
    state.clock += pace
    if (s.rotate) state.spin += pace * 0.6
    state.travel += dt * s.driftSpeed * motion * (s.drift === 3 ? 6 : 0.9)

    const engaged = s.mouse && pointer.inside && !reduce
    const follow = 1 - Math.exp(-dt / 0.35)
    const parallax = engaged && s.hoverEffect === 0 ? s.hoverFactor : 0
    state.offsetX += (-pointer.nx * parallax - state.offsetX) * follow
    state.offsetY += (-pointer.ny * parallax - state.offsetY) * follow
    pointer.sx += (pointer.x - pointer.sx) * (1 - Math.exp(-dt / 0.06))
    pointer.sy += (pointer.y - pointer.sy) * (1 - Math.exp(-dt / 0.06))
    pointer.active += ((engaged ? 1 : 0) - pointer.active) * (1 - Math.exp(-dt / 0.2))

    for (let i = bursts.length - 1; i >= 0; i--) {
      const burst = bursts[i]
      if (!burst) continue
      burst.age += dt
      if (burst.age >= BURST_SECONDS) bursts.splice(i, 1)
    }

    if (!s.intro || reduce) state.reveal = 1
    else if (state.reveal < 1) state.reveal = Math.min(1, state.reveal + dt / INTRO_SECONDS)

    render()
    raf = requestAnimationFrame(frame)
  }

  const wake = () => {
    if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame)
  }

  const resize = () => {
    const s = normalizeSettings(getProps())
    const width = Math.max(1, host.clientWidth)
    const height = Math.max(1, host.clientHeight)
    const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2)
    view.width = width
    view.height = height
    canvas.width = Math.max(1, Math.round(width * ratio))
    canvas.height = Math.max(1, Math.round(height * ratio))
    view.ratio = canvas.width / width
    render()
    wake()
  }

  /* ---------- 交互 ---------- */

  // canvas 是 pointer-events: none 的，所以事件挂在 window 上、用 rect 判断是否落在容器内
  const locate = (event: PointerEvent) => {
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const wasInside = pointer.inside
    pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height
    pointer.x = x
    pointer.y = rect.height - y // WebGL 的 y 轴朝上
    pointer.nx = (x / Math.max(1, rect.width)) * 2 - 1
    pointer.ny = -((y / Math.max(1, rect.height)) * 2 - 1)
    if (pointer.inside && !wasInside) {
      pointer.sx = pointer.x
      pointer.sy = pointer.y
    }
  }

  const onPointerMove = (event: PointerEvent) => {
    locate(event)
    if (!normalizeSettings(getProps()).paused) wake()
  }

  const onPointerDown = (event: PointerEvent) => {
    const s = normalizeSettings(getProps())
    locate(event)
    if (!pointer.inside || !s.clickBurst || s.paused || reduce) return
    bursts.push({ x: pointer.x, y: pointer.y, age: 0 })
    if (bursts.length > MAX_BURSTS) bursts.shift()
    wake()
  }

  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') pointer.inside = false
  }

  const onPointerLeave = () => {
    pointer.inside = false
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
  window.addEventListener('pointerdown', onPointerDown, { passive: true })
  window.addEventListener('pointerup', onPointerUp, { passive: true })
  window.addEventListener('pointercancel', onPointerUp, { passive: true })
  document.documentElement.addEventListener('pointerleave', onPointerLeave)
  document.addEventListener('visibilitychange', onVisibility)
  resize()

  /* ---------- 销毁 ---------- */

  return () => {
    cancelAnimationFrame(raf)
    resizeObserver.disconnect()
    intersection.disconnect()
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    document.documentElement.removeEventListener('pointerleave', onPointerLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    gl.deleteProgram(dots.program)
    gl.deleteProgram(lines.program)
    ;[corners, positionBuffer, randomBuffer, colorBuffer, lineBuffer].forEach((buffer) =>
      gl.deleteBuffer(buffer),
    )
    gl.deleteVertexArray(dotVao)
    gl.deleteVertexArray(lineVao)
    // 显式丢上下文：反复进出页面时不会一直累积 WebGL context（浏览器上限约 16 个）
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    canvas.remove()
  }
}
