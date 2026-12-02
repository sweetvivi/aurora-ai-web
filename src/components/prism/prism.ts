/**
 * 棱镜光束背景引擎（WebGL2）
 * ==========================
 *
 * 移植自 React Bits 的 `<Prism />`（MIT）。原版是纯 WebGL2 + 原生 JS（React 只负责挂载），
 * 所以这里几乎是一比一搬过来的：着色器字符串、旋转矩阵、节流策略、停止条件都没有改。
 *
 * 它在做什么：一个三角形的棱镜，沿视线方向做光线步进（最多 100 步），每一步按 `p.y + z`
 * 算相位，用 sin/cos 组合出彩虹色的带状光，最后 `exp` 映射成高光。
 * 画面是一张全屏三角形（vertex shader 里用 gl_VertexID 拼的），没有几何体。
 *
 * 移植时保留的几个工程细节（原版做得不错，别改）：
 * - **分辨率降到 0.5**：光斑本来就是软的，半分辨率肉眼看不出差别，但像素量少四倍。
 * - **只在"忙"的时候跑 rAF**：静止、悬停、intro 结束之后会自己停下来，不再空转。
 * - **IntersectionObserver + visibilitychange**：滚出视口或切到后台就停帧。
 * - `prefers-reduced-motion` 时冻结时间（但保留 intro 的静态帧，不会白屏）。
 * - 没有 WebGL2 时静默返回空 destroy，不白屏、不抛错。
 */

export type PrismAnimation = 'rotate' | '3drotate' | 'hover' | 'static'

export interface PrismProps {
  /** 棱镜从底到尖的高度 */
  height?: number
  /** 底面宽度 */
  baseWidth?: number
  /** 动画方式：原地旋转 / 立体翻滚 / 只朝光标转 / 静止 */
  animationType?: PrismAnimation
  /** 光的亮度 */
  glow?: number
  /** 像素偏移，x 向右 y 向下 */
  offset?: { x?: number; y?: number }
  /** 胶片颗粒，0–1 */
  noise?: number
  /** 屏幕上的尺寸，越大越贴近 */
  scale?: number
  /** 整体色相旋转，单位度 */
  hueShift?: number
  /** 光带颜色的变化频率，越大带越密 */
  colorFrequency?: number
  /** 自定义配色（最多 8 个），留空用原始光谱 */
  colors?: string[]
  /** 颜色强度，0 灰阶 / 2 过饱和 */
  saturation?: number
  /** 旋转速度，0 完全静止 */
  timeScale?: number
  /** 是否在所有动画模式下都朝光标倾斜 */
  interactive?: boolean
  /** 朝光标转动的幅度 */
  hoverStrength?: number
  /** 跟随光标的快慢，0.01 很慢 / 1 立即 */
  inertia?: number
  /** 挂载时淡入 */
  intro?: boolean
  /** 渲染分辨率占比，0.25–1 */
  resolution?: number
  /** 浅色页面：把光画成"色墨"而不是发光 */
  lightMode?: boolean
  /** 设备像素比上限，默认自动并封顶 2 */
  dpr?: number
}

const INTRO_SECONDS = 1.4
const PALETTE_SIZE = 64

/** BT.601 亮度权重，做色相旋转矩阵用 */
const HUE_W = [0.299, 0.587, 0.114, 0.299, 0.587, 0.114, 0.299, 0.587, 0.114]
const HUE_U = [0.701, -0.587, -0.114, -0.299, 0.413, -0.114, -0.3, -0.588, 0.886]
const HUE_V = [0.168, -0.331, 0.5, 0.328, 0.035, -0.5, -0.497, 0.296, 0.201]

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform mat3 uRay;
uniform float uGlow;
uniform vec2 uOffset;
uniform float uColorFreq;
uniform float uCenterShift;
uniform float uInvBaseHalf;
uniform float uInvHeight;
uniform float uMinAxis;
uniform float uPxScale;
uniform sampler2D uPalette;
uniform int uUsePalette;
uniform float uTime;
uniform float uNoise;
uniform float uSaturation;
uniform mat3 uHue;
uniform int uUseHue;
uniform float uLight;
uniform float uNeutral;
out vec4 outColor;

const vec4 PHASE_COS = vec4(1.0, 0.5403023058681398, -0.4161468365471424, -0.9899924966004454);
const vec4 PHASE_SIN = vec4(0.0, 0.8414709848078965, 0.9092974268256817, 0.1411200080598672);

float rand(vec2 co) {
  return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453123);
}

float pyramid(vec3 p) {
  vec3 q = vec3(abs(p.x) * uInvBaseHalf, abs(p.y) * uInvHeight, abs(p.z) * uInvBaseHalf);
  return max((q.x + q.y + q.z - 1.0) * uMinAxis * 0.5773502691896258, -p.y);
}

vec3 grade(vec3 col, vec2 seed) {
  col += (rand(seed) - 0.5) * uNoise;
  col = clamp(col, 0.0, 1.0);
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = clamp(mix(vec3(L), col, uSaturation), 0.0, 1.0);
  if (uUseHue == 1) col = clamp(uHue * col, 0.0, 1.0);
  return col;
}

void main() {
  vec2 f = (gl_FragCoord.xy - 0.5 * uResolution - uOffset) * uPxScale;
  vec3 origin = uRay * vec3(f, 0.0);
  vec3 axis = uRay[2];
  float z = 5.0;
  vec4 o = vec4(0.0);
  for (int i = 0; i < 100; i++) {
    vec3 p = origin + axis * z;
    float d = 0.1 + 0.2 * abs(pyramid(p + vec3(0.0, uCenterShift, 0.0)));
    z -= d;
    float phase = (p.y + z) * uColorFreq;
    vec4 band = sin(phase) * PHASE_COS + cos(phase) * PHASE_SIN + 1.0;
    if (uUsePalette == 1) band.rgb = texture(uPalette, vec2(phase * 0.15915494309189535, 0.5)).rgb * 2.0;
    o += band / d;
  }
  vec4 raw = o * o * uGlow / 1e5;
  vec4 e = exp(2.0 * raw);
  vec4 mapped = (e - 1.0) / (e + 1.0);
  vec2 seed = gl_FragCoord.xy + vec2(uTime);
  if (uLight > 0.5) {
    float peak = max(raw.r, max(raw.g, raw.b));
    vec3 hue = grade(raw.rgb / max(peak, 1e-6), seed);
    vec3 ink = pow(hue, vec3(1.5)) * mix(0.86, 0.32, uNeutral);
    float strength = max(mapped.r, max(mapped.g, mapped.b)) * mapped.a;
    float cover = clamp(strength * 0.95 + (rand(seed.yx) - 0.5) * uNoise * 0.5, 0.0, 1.0);
    outColor = vec4(ink * cover, cover);
  } else {
    outColor = vec4(grade(mapped.rgb, seed) * mapped.a, mapped.a);
  }
}`

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** 3×3 矩阵用长度 9 的普通数组，列主序（和 WebGL 的 uniformMatrix3fv 一致） */
type Mat3 = number[]

const compile = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null => {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
  gl.deleteShader(shader)
  return null
}

interface LinkedProgram {
  program: WebGLProgram
  uniforms: Record<string, WebGLUniformLocation | null>
}

const link = (gl: WebGL2RenderingContext): LinkedProgram | null => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX)
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT)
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
  // 一次性把 uniform location 抓出来：每帧 getUniformLocation 是明显的浪费
  const uniforms: Record<string, WebGLUniformLocation | null> = {}
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i)
    if (info) uniforms[info.name] = gl.getUniformLocation(program, info.name)
  }
  return { program, uniforms }
}

const rotation = (yaw: number, pitch: number, roll: number): Mat3 => {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cx = Math.cos(pitch)
  const sx = Math.sin(pitch)
  const cz = Math.cos(roll)
  const sz = Math.sin(roll)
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

const multiply = (a: Mat3, b: Mat3): Mat3 => {
  const out: Mat3 = new Array(9)
  for (let c = 0; c < 3; c++) {
    for (let r = 0; r < 3; r++) {
      out[c * 3 + r] =
        (a[r] ?? 0) * (b[c * 3] ?? 0) +
        (a[3 + r] ?? 0) * (b[c * 3 + 1] ?? 0) +
        (a[6 + r] ?? 0) * (b[c * 3 + 2] ?? 0)
    }
  }
  return out
}

/** 把 props 收拢成一份带合法范围的快照 */
const resolveSettings = (props: PrismProps) => ({
  height: Math.max(0.1, props.height ?? 3.5),
  baseWidth: Math.max(0.1, props.baseWidth ?? 5.5),
  animationType: props.animationType ?? 'rotate',
  glow: Math.max(0, props.glow ?? 1),
  offsetX: props.offset?.x ?? 0,
  offsetY: props.offset?.y ?? 0,
  noise: Math.max(0, props.noise ?? 0),
  scale: Math.max(0.1, props.scale ?? 3.6),
  hueShift: (((props.hueShift ?? 0) * Math.PI) / 180) as number,
  colorFrequency: Math.max(0, props.colorFrequency ?? 1),
  colors: (props.colors ?? []).filter(Boolean).slice(0, 8),
  saturation: Math.max(0, props.saturation ?? 1.5),
  timeScale: Math.max(0, props.timeScale ?? 0.5),
  interactive: props.interactive ?? true,
  hoverStrength: Math.max(0, props.hoverStrength ?? 2),
  inertia: clamp(props.inertia ?? 0.05, 0.001, 1),
  intro: props.intro ?? true,
  resolution: clamp(props.resolution ?? 0.5, 0.25, 1),
  lightMode: props.lightMode ?? false,
  dpr: props.dpr,
})

type Settings = ReturnType<typeof resolveSettings>

/**
 * @param host 挂载容器（引擎自己往里塞 canvas）
 * @param getProps 每帧读取一次参数，页面里改 props 下一帧就生效
 * @returns 销毁函数；WebGL2 / 着色器不可用时是一个空函数
 */
export function createPrism(host: HTMLElement, getProps: () => PrismProps): () => void {
  const canvas = document.createElement('canvas')
  canvas.className = 'prism-canvas'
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

  const shader = link(gl)
  if (!shader) {
    canvas.remove()
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return () => {}
  }

  const u = shader.uniforms
  // 索引签名在 noUncheckedIndexedAccess 下会带 undefined，而 uniform 传参只接受
  // WebGLUniformLocation | null，所以统一在这里收口
  const uni = (name: string): WebGLUniformLocation | null => u[name] ?? null
  const vao = gl.createVertexArray()
  const paletteTexture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, paletteTexture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, PALETTE_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)

  // 用 2D canvas 的 fillStyle 解析颜色字符串：省掉手写 hex/rgb 解析，还能顺便支持任意 CSS 颜色
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const parseColor = (value: string): [number, number, number] => {
    if (!probe) return [255, 255, 255]
    probe.clearRect(0, 0, 1, 1)
    probe.fillStyle = '#000000'
    probe.fillStyle = value
    probe.fillRect(0, 0, 1, 1)
    const data = probe.getImageData(0, 0, 1, 1).data
    return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]
  }

  let paletteKey = ''
  /** 配色越"灰"，lightMode 下的墨越深——中性色在白底上要压得住 */
  let neutral = 0

  const syncPalette = (colors: string[]) => {
    const key = colors.join(',')
    if (key === paletteKey) return
    paletteKey = key
    neutral = 0
    if (!colors.length) return
    const stops = colors.map(parseColor)
    neutral =
      1 -
      stops.reduce((sum, [r, g, b]) => {
        const top = Math.max(r, g, b)
        return sum + (top > 0 ? (top - Math.min(r, g, b)) / top : 0)
      }, 0) /
        stops.length

    // 把若干色标插值成一张 64 像素宽的调色板贴图，采样时按相位取色
    const data = new Uint8Array(PALETTE_SIZE * 4)
    for (let i = 0; i < PALETTE_SIZE; i++) {
      const position = (i / PALETTE_SIZE) * stops.length
      const index = Math.floor(position)
      const a = stops[index % stops.length] ?? [255, 255, 255]
      const b = stops[(index + 1) % stops.length] ?? a
      const t = position - index
      const k = t * t * (3 - 2 * t)
      for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round((a[c] ?? 0) + ((b[c] ?? 0) - (a[c] ?? 0)) * k)
      data[i * 4 + 3] = 255
    }
    gl.bindTexture(gl.TEXTURE_2D, paletteTexture)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, PALETTE_SIZE, 1, gl.RGBA, gl.UNSIGNED_BYTE, data)
  }

  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  const view = { width: 1, height: 1, scale: 1 }
  const pose = { yaw: 0, pitch: 0, roll: 0 }
  const pointer = { x: 0, y: 0, inside: false }
  let time = 0
  let introClock = (getProps().intro ?? true) && !reduce ? 0 : 1
  let raf = 0
  let last = 0
  let visible = true
  let alive = true

  const orientation = (s: Settings): Mat3 => {
    const tilt = rotation(pose.yaw, pose.pitch, pose.roll)
    if (s.animationType === 'rotate') {
      const t = time * s.timeScale
      const c0 = Math.cos(t)
      const c1 = Math.cos(t + 33)
      const c2 = Math.cos(t + 11)
      return multiply(tilt, [c0, 0, c2, 0, 1, 0, c1, 0, c0])
    }
    if (s.animationType === '3drotate') {
      const t = time * s.timeScale
      return multiply(
        tilt,
        rotation(t * 0.55, Math.sin(t * 0.6 + 0.6) * 0.6, Math.sin(t * 0.35 + 1.9) * 0.5),
      )
    }
    return tilt
  }

  const draw = () => {
    const s = resolveSettings(getProps())
    syncPalette(s.colors)
    const half = s.baseWidth * 0.5
    // intro 用 smoothstep 的平方，起步更慢，像"灯丝烧起来"
    const ignite = introClock * introClock * (3 - 2 * introClock)
    const c = Math.cos(s.hueShift)
    const sn = Math.sin(s.hueShift)

    gl.bindVertexArray(vao)
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(shader.program)
    gl.uniform2f(uni('uResolution'), canvas.width, canvas.height)
    gl.uniformMatrix3fv(uni('uRay'), false, orientation(s))
    gl.uniform1f(uni('uGlow'), s.glow * ignite * ignite)
    gl.uniform2f(uni('uOffset'), s.offsetX * view.scale, -s.offsetY * view.scale)
    gl.uniform1f(uni('uColorFreq'), s.colorFrequency)
    gl.uniform1f(uni('uCenterShift'), s.height * 0.25)
    gl.uniform1f(uni('uInvBaseHalf'), 1 / half)
    gl.uniform1f(uni('uInvHeight'), 1 / s.height)
    gl.uniform1f(uni('uMinAxis'), Math.min(half, s.height))
    // 用 CSS 高度而不是 canvas.height（设备像素）：原版这里除以设备像素，
    // 于是 DPR 和 resolution 都会改变构图 —— retina 上看到的是一枚棱镜，
    // DPR=1 的机器上会怼到它内部变成一团色块。按 CSS 尺寸算，换屏不改构图。
    gl.uniform1f(uni('uPxScale'), 1 / (view.height * 0.1 * s.scale))
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, paletteTexture)
    gl.uniform1i(uni('uPalette'), 0)
    gl.uniform1i(uni('uUsePalette'), s.colors.length ? 1 : 0)
    gl.uniform1f(uni('uTime'), time)
    gl.uniform1f(uni('uNoise'), s.noise)
    gl.uniform1f(uni('uSaturation'), s.saturation)
    gl.uniformMatrix3fv(
      uni('uHue'),
      false,
      HUE_W.map((w, i) => (w ?? 0) + (HUE_U[i] ?? 0) * c + (HUE_V[i] ?? 0) * sn),
    )
    gl.uniform1i(uni('uUseHue'), Math.abs(s.hueShift) > 0.0001 ? 1 : 0)
    gl.uniform1f(uni('uLight'), s.lightMode ? 1 : 0)
    gl.uniform1f(uni('uNeutral'), neutral)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  const resize = () => {
    const s = resolveSettings(getProps())
    view.width = Math.max(1, host.clientWidth)
    view.height = Math.max(1, host.clientHeight)
    view.scale = Math.min(s.dpr || window.devicePixelRatio || 1, 2) * s.resolution
    canvas.width = Math.max(1, Math.round(view.width * view.scale))
    canvas.height = Math.max(1, Math.round(view.height * view.scale))
    draw()
    wake()
  }

  const frame = (now: number) => {
    raf = 0
    if (!alive || !visible || document.hidden) return
    const s = resolveSettings(getProps())
    const target =
      Math.round(view.width * Math.min(s.dpr || window.devicePixelRatio || 1, 2) * s.resolution) || 1
    if (target !== canvas.width) {
      resize()
      return
    }
    // dt 封顶 50ms：切标签页回来时不会因为超大 dt 让姿态瞬间跳过去
    const dt = last ? clamp((now - last) / 1000, 0.001, 0.05) : 1 / 60
    last = now
    if (!reduce) time += dt
    if (introClock < 1) introClock = Math.min(1, introClock + dt / INTRO_SECONDS)

    const hover = s.animationType === 'hover'
    const aim = pointer.inside && !reduce && (hover || s.interactive)
    const reach = (hover ? 0.6 : 0.09) * s.hoverStrength
    const yaw = aim ? -pointer.x * reach : 0
    const pitch = aim ? pointer.y * reach : 0
    // 用指数收敛而不是线性插值：不同帧率下跟随手感一致
    const follow = 1 - Math.pow(1 - s.inertia, dt * 60)
    pose.yaw += (yaw - pose.yaw) * follow
    pose.pitch += (pitch - pose.pitch) * follow
    pose.roll += (0 - pose.roll) * (1 - Math.pow(0.9, dt * 60))
    draw()

    const settling = Math.abs(yaw - pose.yaw) + Math.abs(pitch - pose.pitch) + Math.abs(pose.roll) > 1e-4
    const spinning = !reduce && !hover && s.animationType !== 'static' && s.timeScale > 0
    const busy = spinning || settling || introClock < 1 || (!reduce && s.noise > 0)
    if (busy) raf = requestAnimationFrame(frame)
    else last = 0
  }

  function wake() {
    if (!raf && alive && visible && !document.hidden) raf = requestAnimationFrame(frame)
  }

  const onPointerMove = (event: PointerEvent) => {
    const rect = host.getBoundingClientRect()
    const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
    const y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1
    pointer.inside = Math.abs(x) <= 1 && Math.abs(y) <= 1
    pointer.x = clamp(x, -1, 1)
    pointer.y = clamp(y, -1, 1)
    const s = resolveSettings(getProps())
    if (s.interactive || s.animationType === 'hover') wake()
  }

  const onPointerLeave = () => {
    pointer.inside = false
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
  window.addEventListener('blur', onPointerLeave)
  document.documentElement.addEventListener('pointerleave', onPointerLeave)
  document.addEventListener('visibilitychange', onVisibility)
  resize()

  return () => {
    alive = false
    cancelAnimationFrame(raf)
    resizeObserver.disconnect()
    intersection.disconnect()
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('blur', onPointerLeave)
    document.documentElement.removeEventListener('pointerleave', onPointerLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    gl.deleteTexture(paletteTexture)
    gl.deleteVertexArray(vao)
    gl.deleteProgram(shader.program)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    canvas.remove()
  }
}
