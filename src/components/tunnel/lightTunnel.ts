/**
 * 光隧道背景引擎（WebGL2）
 * ========================
 *
 * 移植自 React Bits 的 <LightTunnel />（MIT）。原版是一个全屏 fragment shader：
 * 每个像素反解出"隧道深度"，再在极坐标里逐条判断光纤、脉冲和泛光，
 * 所以没有几何体、没有多 pass，**一次 drawArrays 画完**，比 GhostFibers 轻得多。
 *
 * 保留的原版行为：
 * - 滚出视口 / 标签页切走停帧；`prefers-reduced-motion` 时冻结（time 不推进）；
 * - DP 比封顶 2；无 WebGL2 时静默降级；
 * - `lightMode` 把加色光改成"墨线"，浅底页面用这个才看得见；
 * - 点击沿隧道打一圈光环（clickSurge），鼠标把远端拽向光标（mouseInteraction）。
 */

/* ============================== 常量 ============================== */

const INTRO_SECONDS = 1.8

/* ============================== 着色器 ============================== */

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uScale;
uniform float uRatio;
uniform float uTime;
uniform float uDrift;
uniform vec2 uSteer;
uniform float uBend;
uniform float uCount;
uniform float uSwing;
uniform float uWave;
uniform float uWidth;
uniform float uPulseWidth;
uniform float uHead;
uniform float uTail;
uniform float uChance;
uniform float uSpacing;
uniform float uPulseSpeed;
uniform float uFlow;
uniform float uHalo;
uniform float uGlow;
uniform float uBrightness;
uniform float uVariance;
uniform float uBody;
uniform float uFadeNear;
uniform float uFadeFar;
uniform vec3 uCable;
uniform vec3 uPulse;
uniform vec3 uTunnel;
uniform vec3 uSurge;
uniform float uReveal;
uniform float uGrain;
uniform float uSeed;
uniform float uLight;
uniform float uOpacity;
out vec4 outColor;

const float TAU = 6.2831853;

vec3 inkOf(vec3 color, float depthOfInk) {
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  float peak = max(color.r, max(color.g, color.b));
  float chroma = (peak - min(color.r, min(color.g, color.b))) / max(peak, 0.001);
  return color * min(1.0, mix(depthOfInk, depthOfInk * 1.7, chroma) / max(luma, 0.001));
}

float hash(float n) {
  return fract(sin(n * 127.1 + uSeed * 311.7) * 43758.5453);
}

vec2 bendAt(float depth) {
  float reach = 1.0 - exp(-max(depth, 0.0) * 0.55);
  vec2 wobble = vec2(sin(uDrift * 0.37 + depth * 0.31), cos(uDrift * 0.29 + depth * 0.23)) * uBend;
  return (wobble + uSteer) * reach;
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uResolution - uCenter) / uScale;
  float depth = -log(max(length(p), 1e-5));
  vec2 q = p;
  for (int i = 0; i < 4; i++) {
    q = p - bendAt(depth);
    depth = -log(max(length(q), 1e-5));
  }
  float r = length(q);
  float px = r * uScale;
  float turn = atan(q.y, q.x) / TAU;
  float s = turn - uSwing - uWave * sin(depth * 1.2 + uDrift * 0.5);
  float cell = floor(s * uCount);
  float spacing = TAU * px / uCount;
  float near = smoothstep(0.55, 1.25, r);
  float width = uWidth * (1.0 + near * 1.2);
  float soft = uRatio * (0.55 + near * 0.9);
  float tight = uRatio * uHalo * (1.0 + near);
  float wide = tight * 4.5;

  float lines = 0.0;
  float body = 0.0;
  vec3 glow = vec3(0.0);
  float strokes = 0.0;
  for (int k = -3; k <= 3; k++) {
    float i = cell + float(k);
    float id = mod(i, uCount);
    float h1 = hash(id);
    float h2 = hash(id + 17.0);
    float h3 = hash(id + 41.0);
    float h4 = hash(id + 73.0);
    float center = (i + 0.5 + (h1 - 0.5) * 0.55) / uCount;
    center += 0.12 * sin(depth * (0.8 + h2 * 0.9) + uDrift * (0.4 + h3 * 0.5) + h4 * TAU) / uCount;
    float d = abs(s - center) * TAU * px;
    float shade = 1.0 + uVariance * (h3 - 0.5) * 0.9;
    float reach = smoothstep(spacing * 2.4, spacing * 1.4, d);

    lines += smoothstep(width + soft, width - soft, d) * shade;
    body += exp(-d / max(spacing * 0.22, 0.001)) * shade * reach;

    float x = depth * uSpacing + uTime * uPulseSpeed * (0.55 + h2 * 0.6) * uFlow + h4 * 7.0;
    float lead = (fract(x) - 0.5) / uSpacing * uFlow;
    float lit = step(hash(id * 3.7 + floor(x) * 13.1), uChance);
    float limit = 0.5 / uSpacing;
    float head = exp(-pow(max(-lead, 0.0) / uHead, 2.0)) * smoothstep(-limit, -limit * 0.8, lead);
    float tail = exp(-max(lead, 0.0) / uTail) * smoothstep(limit, limit * 0.55, lead);
    float pulse = (lead < 0.0 ? head : tail) * lit;
    float ring = uSurge.y * exp(-pow((depth - uSurge.x) / uSurge.z, 2.0));
    pulse = max(pulse, ring);
    float hot = pulse * (lead < 0.0 ? 1.0 : exp(-max(lead, 0.0) / (uTail * 0.35)));

    float core = uPulseWidth * width + 0.35 * uRatio;
    float stroke = smoothstep(core + soft, core - soft, d);
    float bloom = (exp(-d / tight) * 0.7 + exp(-d / wide) * 0.18) * uGlow * reach;
    vec3 tint = mix(uPulse, vec3(1.0), hot * 0.55 * (1.0 - uLight));
    glow += tint * pulse * (stroke * 1.5 + bloom) * shade;
    strokes += pulse * stroke * shade;
  }

  float lod = smoothstep(4.0, 1.2, spacing);
  float average = min(2.0 * uWidth / max(spacing, 0.001), 1.0);
  lines = mix(lines, average, lod);
  glow = mix(glow, uPulse * average * 0.6 * uChance, lod);
  strokes = mix(strokes, average * 0.6 * uChance, lod);
  body = mix(body, 1.0, lod) * uBody;

  float rr = r * 0.25;
  float fade = smoothstep(0.0, uFadeNear, rr) * smoothstep(uFadeFar, uFadeFar * 0.55, rr);
  fade *= smoothstep(uReveal - 0.6, uReveal, depth);

  float grain = 1.0;
  if (uGrain > 0.0) {
    grain += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + uTime * 7.0) * 43758.5453) - 0.5) * uGrain * 4.0;
  }

  if (uLight > 0.5) {
    float hairline = clamp(lines * 0.26 + body * 0.2, 0.0, 1.0);
    float stroke = clamp(strokes * 1.6, 0.0, 1.0);
    float haze = clamp(length(glow) * 0.12, 0.0, 0.25);
    float ink = clamp(hairline + stroke + haze, 0.0, 1.0) * fade * uOpacity * grain;
    vec3 tone = mix(inkOf(uCable, 0.3), inkOf(uPulse, 0.16), clamp(stroke + haze * 2.0, 0.0, 1.0));
    tone = mix(tone, inkOf(uTunnel, 0.3), clamp(body * uBody, 0.0, 1.0) * 0.5);
    outColor = vec4(tone * ink, ink);
    return;
  }

  vec3 light = (uCable * lines * 0.12 + uTunnel * body * 0.35 + glow) * uBrightness * fade * grain;
  vec3 mapped = (1.0 - exp(-light * 1.4)) * uOpacity;
  outColor = vec4(mapped, max(mapped.r, max(mapped.g, mapped.b)));
}`

/* ============================== uniform 名表 ============================== */

const UNIFORMS = [
  'uResolution',
  'uCenter',
  'uScale',
  'uRatio',
  'uTime',
  'uDrift',
  'uSteer',
  'uBend',
  'uCount',
  'uSwing',
  'uWave',
  'uWidth',
  'uPulseWidth',
  'uHead',
  'uTail',
  'uChance',
  'uSpacing',
  'uPulseSpeed',
  'uFlow',
  'uHalo',
  'uGlow',
  'uBrightness',
  'uVariance',
  'uBody',
  'uFadeNear',
  'uFadeFar',
  'uCable',
  'uPulse',
  'uTunnel',
  'uSurge',
  'uReveal',
  'uGrain',
  'uSeed',
  'uLight',
  'uOpacity',
] as const

/* ============================== 类型 ============================== */

type Vec3 = [number, number, number]

type UniformMap = Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>

interface LinkedProgram {
  program: WebGLProgram
  uniforms: UniformMap
}

export interface LightTunnelProps {
  /** 光纤颜色 */
  cableColor?: string
  /** 光脉冲颜色 */
  pulseColor?: string
  /** 隧道壁柔光的颜色，`tunnelOpacity` > 0 时可见 */
  tunnelColor?: string
  /** 隧道壁柔光强度，0–1 */
  tunnelOpacity?: number
  /** 整体速度 */
  speed?: number
  /** 脉冲朝隧道里跑，还是朝你冲出来 */
  flowDirection?: 'inward' | 'outward'
  /** 脉冲速度 */
  pulseSpeed?: number
  /** 每个脉冲及其拖尾的长度 */
  pulseLength?: number
  /** 脉冲的柔和程度：0 是干脆的火花，1 是长长的拖影 */
  pulseBlend?: number
  /** 脉冲相对光纤的宽度 */
  pulseWidth?: number
  /** 同时有多少脉冲在跑，0–1 */
  pulseDensity?: number
  /** 隧道一圈的光纤数量 */
  cableCount?: number
  /** 光纤粗细 */
  thickness?: number
  /** 脉冲周围泛光扩散的范围 */
  rimWidth?: number
  /** 光纤沿隧道扭动的幅度 */
  waviness?: number
  /** 隧道整体缓慢摆动的幅度 */
  sway?: number
  /** 远端漂移弯曲的程度 */
  bend?: number
  /** 整体缩放 */
  size?: number
  /** 隧道中心的横向偏移 */
  centerX?: number
  /** 隧道中心的纵向偏移 */
  centerY?: number
  /** 脉冲泛光强度 */
  glow?: number
  /** 中心开始淡入的距离，越大中间越空 */
  fadeNear?: number
  /** 边缘淡出的距离 */
  fadeFar?: number
  /** 整体亮度 */
  brightness?: number
  /** 每根光纤亮度略有差异 */
  colorVariance?: boolean
  /** 加细胶片颗粒 */
  grain?: boolean
  /** 颗粒强度 */
  grainIntensity?: number
  /** 整体不透明度 */
  opacity?: number
  /** 远端跟随光标偏转 */
  mouseInteraction?: boolean
  /** 光标牵引强度 */
  mouseStrength?: number
  /** 点击时沿隧道打一圈光环 */
  clickSurge?: boolean
  /** 挂载时从中心长出来 */
  intro?: boolean
  /** 换一套光纤与脉冲的排布 */
  variation?: number
  /** 浅色背景用墨线模式 */
  lightMode?: boolean
  /** 最大设备像素比，封顶 2 */
  dpr?: number
}

/* ============================== 小工具 ============================== */

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

// ArrayLike 而非 readonly T[]：getImageData().data 是 Uint8ClampedArray，
// TS 6 起它带 ArrayBuffer 泛型，不再被推断成 readonly unknown[]，只能收窄到下标访问。
function at<T>(list: ArrayLike<T>, index: number): T {
  const value = list[index]
  if (value === undefined) throw new Error(`lightTunnel: 下标 ${index} 越界`)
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

function link(gl: WebGL2RenderingContext): LinkedProgram | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
  const program = gl.createProgram()
  if (!vertex || !fragment || !program) return null
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.bindAttribLocation(program, 0, 'aPosition')
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return null
  }
  const uniforms = {} as UniformMap
  for (const name of UNIFORMS) {
    uniforms[name] = gl.getUniformLocation(program, name)
  }
  return { program, uniforms }
}

/** 把 props 收敛成带默认值、范围可靠的内部参数 */
function resolveSettings(raw: LightTunnelProps) {
  return {
    cableColor: String(raw.cableColor ?? '#ffffff'),
    pulseColor: String(raw.pulseColor ?? '#ffffff'),
    tunnelColor: String(raw.tunnelColor ?? '#ffffff'),
    tunnelOpacity: clamp(raw.tunnelOpacity ?? 0, 0, 1),
    speed: Math.max(0, raw.speed ?? 0.1),
    flow: raw.flowDirection === 'outward' ? 1 : -1,
    pulseSpeed: Math.max(0, raw.pulseSpeed ?? 2),
    pulseLength: clamp(raw.pulseLength ?? 0.28, 0.02, 1),
    pulseBlend: clamp(raw.pulseBlend ?? 0.6, 0, 1),
    pulseWidth: clamp(raw.pulseWidth ?? 1, 0.1, 3),
    pulseDensity: clamp(raw.pulseDensity ?? 0.5, 0, 1),
    cableCount: clamp(Math.round(raw.cableCount ?? 56), 4, 200),
    thickness: clamp(raw.thickness ?? 0.35, 0.05, 2),
    rimWidth: clamp(raw.rimWidth ?? 0.15, 0, 1),
    waviness: Math.max(0, raw.waviness ?? 0.3),
    sway: Math.max(0, raw.sway ?? 0.5),
    bend: Math.max(0, raw.bend ?? 0.4),
    size: Math.max(0.05, raw.size ?? 1),
    centerX: raw.centerX ?? 0,
    centerY: raw.centerY ?? 0,
    glow: Math.max(0, raw.glow ?? 1),
    fadeNear: Math.max(0.001, raw.fadeNear ?? 0.5),
    fadeFar: Math.max(0.01, raw.fadeFar ?? 2),
    brightness: Math.max(0, raw.brightness ?? 1),
    colorVariance: raw.colorVariance ?? true,
    grain: raw.grain ?? false,
    grainIntensity: Math.max(0, raw.grainIntensity ?? 0.05),
    opacity: clamp(raw.opacity ?? 1, 0, 1),
    mouseInteraction: raw.mouseInteraction ?? true,
    mouseStrength: Math.max(0, raw.mouseStrength ?? 0.1),
    clickSurge: raw.clickSurge ?? true,
    intro: raw.intro ?? true,
    variation: raw.variation ?? 0,
    lightMode: raw.lightMode ?? false,
    dpr: raw.dpr,
  }
}

type Settings = ReturnType<typeof resolveSettings>

/* ============================== 引擎 ============================== */

/**
 * 在 host 里挂一块 canvas 画光隧道。
 * 每帧通过 `getProps()` 读参数，调用方改 props 下一帧即生效。
 */
export function createLightTunnel(host: HTMLElement, getProps: () => LightTunnelProps): () => void {
  const canvas = document.createElement('canvas')
  canvas.className = 'light-tunnel-canvas'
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

  const program = link(gl)
  if (!program) {
    canvas.remove()
    return () => {}
  }
  const u = program.uniforms

  const buffer = gl.createBuffer()
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  // 1x1 画布只用来把颜色字符串解析成 rgb，省得自己写颜色解析
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const cache = new Map<string, Vec3>()
  const parse = (value: string, fallback: Vec3): Vec3 => {
    if (!value) return fallback
    const cached = cache.get(value)
    if (cached) return cached
    let rgb = fallback
    if (probe) {
      probe.clearRect(0, 0, 1, 1)
      probe.fillStyle = '#000000'
      probe.fillStyle = value
      probe.fillRect(0, 0, 1, 1)
      const data = probe.getImageData(0, 0, 1, 1).data
      rgb = [at(data, 0) / 255, at(data, 1) / 255, at(data, 2) / 255]
    }
    cache.set(value, rgb)
    return rgb
  }

  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const pointer = { x: 0, y: 0, inside: false }
  const steer = { x: 0, y: 0 }
  const surge = { age: 10 }
  let time = 0
  let drift = 0
  let reveal = (getProps().intro ?? true) && !reduce ? 0 : 1
  let raf = 0
  let last = 0
  let visible = true
  let alive = true
  let wake = () => {}

  const render = () => {
    const s = resolveSettings(getProps())
    const width = canvas.width
    const height = canvas.height
    const ratio = width / Math.max(1, host.clientWidth)
    const minSide = Math.min(width, height)
    const flow = s.flow
    const span = 3.4
    const travel = surge.age * 2.6
    const surgeDepth = flow > 0 ? span - travel : -0.6 + travel
    const surgeLevel = surge.age < 2.4 ? Math.min(1, surge.age / 0.12) * Math.exp(-surge.age * 1.1) : 0
    const eased = reveal * reveal * (3 - 2 * reveal)

    gl.viewport(0, 0, width, height)
    gl.useProgram(program.program)
    gl.bindVertexArray(vao)
    gl.uniform2f(u.uResolution, width, height)
    gl.uniform2f(u.uCenter, s.centerX * minSide, s.centerY * minSide)
    gl.uniform1f(u.uScale, minSide * 0.5 * s.size)
    gl.uniform1f(u.uRatio, ratio)
    gl.uniform1f(u.uTime, time)
    gl.uniform1f(u.uDrift, drift)
    gl.uniform2f(u.uSteer, steer.x, steer.y)
    gl.uniform1f(u.uBend, s.bend * 0.45)
    gl.uniform1f(u.uCount, s.cableCount)
    gl.uniform1f(u.uSwing, (Math.sin(drift * 0.9) * s.sway * 0.5) / (Math.PI * 2))
    gl.uniform1f(u.uWave, s.waviness * 0.15)
    gl.uniform1f(u.uWidth, (0.25 + s.thickness * 1.5) * ratio)
    gl.uniform1f(u.uPulseWidth, 0.6 + s.pulseWidth * 0.9)
    const length = s.pulseLength * 1.2
    gl.uniform1f(u.uHead, length * (0.08 + s.pulseBlend * 0.22))
    gl.uniform1f(u.uTail, length * (0.5 + s.pulseBlend * 0.7))
    gl.uniform1f(u.uChance, s.pulseDensity)
    gl.uniform1f(u.uSpacing, 0.4)
    gl.uniform1f(u.uPulseSpeed, s.pulseSpeed * 4)
    gl.uniform1f(u.uFlow, flow)
    gl.uniform1f(u.uHalo, 1.2 + s.rimWidth * 8)
    gl.uniform1f(u.uGlow, s.glow)
    gl.uniform1f(u.uBrightness, s.brightness)
    gl.uniform1f(u.uVariance, s.colorVariance ? 1 : 0)
    gl.uniform1f(u.uBody, s.tunnelOpacity)
    gl.uniform1f(u.uFadeNear, s.fadeNear)
    gl.uniform1f(u.uFadeFar, s.fadeFar)
    gl.uniform3fv(u.uCable, parse(s.cableColor, [1, 1, 1]))
    gl.uniform3fv(u.uPulse, parse(s.pulseColor, [1, 1, 1]))
    gl.uniform3fv(u.uTunnel, parse(s.tunnelColor, [1, 1, 1]))
    gl.uniform3f(u.uSurge, surgeDepth, surgeLevel, 0.22)
    gl.uniform1f(u.uReveal, 1.7 - eased * 3.6)
    gl.uniform1f(u.uGrain, s.grain ? s.grainIntensity : 0)
    gl.uniform1f(u.uSeed, s.variation)
    gl.uniform1f(u.uLight, s.lightMode ? 1 : 0)
    gl.uniform1f(u.uOpacity, s.opacity)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const frame = (now: number) => {
    raf = 0
    if (!alive || !visible || document.hidden) return
    const s = resolveSettings(getProps())
    const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60
    last = now
    const motion = reduce ? 0 : 1
    time += dt * s.speed * motion
    drift += dt * (s.speed + 0.2) * motion
    surge.age += dt
    if (s.intro && !reduce && reveal < 1) reveal = Math.min(1, reveal + dt / INTRO_SECONDS)
    else if (!s.intro || reduce) reveal = 1

    const engaged = s.mouseInteraction && pointer.inside && !reduce
    const reach = s.mouseStrength * 2.5
    const targetX = engaged ? pointer.x * reach : 0
    const targetY = engaged ? pointer.y * reach : 0
    const follow = 1 - Math.exp(-dt / 0.6)
    steer.x += (targetX - steer.x) * follow
    steer.y += (targetY - steer.y) * follow

    render()

    const settled = Math.abs(targetX - steer.x) < 0.0005 && Math.abs(targetY - steer.y) < 0.0005
    const busy = motion > 0 || !settled || reveal < 1 || surge.age < 2.4
    if (busy) raf = requestAnimationFrame(frame)
    else last = 0
  }

  wake = () => {
    if (!raf && alive && visible && !document.hidden) raf = requestAnimationFrame(frame)
  }

  const resize = () => {
    const s = resolveSettings(getProps())
    const width = Math.max(1, host.clientWidth)
    const height = Math.max(1, host.clientHeight)
    const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2)
    canvas.width = Math.max(1, Math.round(width * ratio))
    canvas.height = Math.max(1, Math.round(height * ratio))
    render()
    wake()
  }

  const locate = (event: PointerEvent) => {
    const rect = host.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height
    const scale = Math.min(rect.width, rect.height) * 0.5
    pointer.x = (x - rect.width / 2) / Math.max(1, scale)
    pointer.y = (rect.height / 2 - y) / Math.max(1, scale)
  }

  const onPointerMove = (event: PointerEvent) => {
    locate(event)
    wake()
  }

  const onPointerDown = (event: PointerEvent) => {
    locate(event)
    if (!pointer.inside || !resolveSettings(getProps()).clickSurge || reduce) return
    surge.age = 0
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

  return () => {
    alive = false
    cancelAnimationFrame(raf)
    resizeObserver.disconnect()
    intersection.disconnect()
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('pointerup', onPointerUp)
    window.removeEventListener('pointercancel', onPointerUp)
    document.documentElement.removeEventListener('pointerleave', onPointerLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    gl.deleteProgram(program.program)
    gl.deleteBuffer(buffer)
    gl.deleteVertexArray(vao)
    // 主动丢上下文，避免路由来回切时堆积 WebGL context 把老的挤掉
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    canvas.remove()
  }
}
