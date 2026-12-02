<script setup lang="ts">
/**
 * 「调整视角」的三维取景器。
 *
 * 场景里不摆示意人偶，直接把上游图片贴到一块竖直画板上：鼠标拖动即环绕
 * 画板改变机位，组件实时把方位角 / 仰角 / 景别翻译成提示词回写给节点。
 *
 * 图片先走 `readCanvasImageBlob` 转成 blob 地址再加载：没有 CORS 头的上游图片
 * 会由后端同源代理取回，避免跨域图片污染 WebGL 纹理。拿不到图片时退化成只有
 * 地面网格的纯角度示意，不影响取景。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { readCanvasImageBlob } from '@/api/aiCanvas'

const props = withDefaults(
  defineProps<{
    /** 上游图片地址，作为取景器里的画板内容 */
    sourceUrl?: string
    /** 来源图片节点上已有的画面描述，作为「保持主体不变」的参照 */
    sourceHint?: string
    /** 节点上已有的提示词，用于回读上一次的机位 */
    prompt?: string
    /** panel：左侧工具栏里的创建面板；node：节点选中后的浮窗 */
    variant?: 'panel' | 'node'
  }>(),
  { sourceUrl: '', sourceHint: '', prompt: '', variant: 'panel' },
)

const emit = defineEmits<{
  create: [payload: { prompt: string; azimuth: number; elevation: number; distance: number }]
  'update:prompt': [value: string]
}>()

const host = ref<HTMLDivElement | null>(null)
const ready = ref(false)
const imageState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')

const DEFAULT_AZIMUTH = 0
const DEFAULT_ELEVATION = 14
const DEFAULT_DISTANCE = 9

/** 当前机位：方位角（正前为 0，顺时针为正）、仰角（正为俯视）、距离 */
const azimuth = ref(DEFAULT_AZIMUTH)
const elevation = ref(DEFAULT_ELEVATION)
const distance = ref(DEFAULT_DISTANCE)

/** 画板几何中心固定在世界原点，同时也是环绕的注视点 */
const subjectCenter = new THREE.Vector3(0, 0, 0)

const viewRef = shallowRef<{
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
} | null>(null)

/** 方位角文案：以画板正面（+Z）为基准，顺时针划分八个方向 */
function azimuthText(angle: number): string {
  const normalized = ((angle % 360) + 360) % 360
  const directions: Array<{ max: number; text: string }> = [
    { max: 22.5, text: '正面平视' },
    { max: 67.5, text: '右前方 45 度' },
    { max: 112.5, text: '正右侧 90 度' },
    { max: 157.5, text: '右后方 135 度' },
    { max: 202.5, text: '正背面 180 度' },
    { max: 247.5, text: '左后方 225 度' },
    { max: 292.5, text: '正左侧 270 度' },
    { max: 337.5, text: '左前方 315 度' },
  ]
  return directions.find((item) => normalized < item.max)?.text ?? '正面平视'
}

/** 仰角文案：+ 为俯视，- 为仰视 */
function elevationText(angle: number): string {
  if (angle >= 55) return '接近正上方的俯视（鸟瞰）'
  if (angle >= 30) return '高处俯视'
  if (angle >= 12) return '轻微俯视'
  if (angle > -12) return '与主体等高的平视'
  if (angle > -30) return '轻微仰视'
  if (angle > -55) return '低角度仰拍'
  return '接近地面的贴地仰拍'
}

/** 景别文案：由相机距离决定 */
function shotText(radius: number): string {
  if (radius <= 6.5) return '近景特写，主体占满画面'
  if (radius <= 10.5) return '中景，主体占据画面主要位置'
  if (radius <= 16) return '中远景，交代主体与周围环境'
  return '大远景，强调环境与空间关系'
}

const angleLabel = computed(() => ({
  azimuth: `${Math.round(azimuth.value)}°`,
  elevation: `${Math.round(elevation.value)}°`,
  distance: distance.value.toFixed(1),
}))

/** 由当前机位合成的提示词 */
const viewPrompt = computed(() => {
  const a = azimuth.value
  const e = elevation.value
  const d = distance.value
  const direction = azimuthText(a)
  const height = elevationText(e)
  const shot = shotText(d)
  return [
    '保持画面主体、外观和整体内容不变，只改变相机机位与视角。',
    `机位位于主体${direction}，水平方位角约 ${Math.round(a)}°。`,
    `相机${height}，俯仰角约 ${Math.round(e)}°。`,
    `镜头距离主体约 ${d.toFixed(1)} 个单位，${shot}。`,
    '透视关系和背景遮挡随新机位自然变化，不要改变主体的身份与风格。',
    props.sourceHint ? `原始画面参考：${props.sourceHint}` : '',
  ].join('')
})

/** 从已有提示词里回读机位，刷新页面后取景器不会跳回默认角度 */
function parsePrompt(text: string): { azimuth: number; elevation: number; distance: number } | null {
  if (!text) return null
  const a = text.match(/水平方位角约\s*(-?\d+(?:\.\d+)?)/)
  const e = text.match(/俯仰角约\s*(-?\d+(?:\.\d+)?)/)
  const d = text.match(/镜头距离主体约\s*(\d+(?:\.\d+)?)/)
  if (!a || !e || !d) return null
  return { azimuth: Number(a[1]), elevation: Number(e[1]), distance: Number(d[1]) }
}

/** 把球坐标换算成场景中的相机位置 */
function applyAngles(targetAzimuth: number, targetElevation: number, targetDistance: number) {
  const view = viewRef.value
  if (!view) return
  const phi = THREE.MathUtils.degToRad(90 - targetElevation)
  const theta = THREE.MathUtils.degToRad(targetAzimuth)
  const sinPhi = Math.sin(phi)
  view.camera.position.set(
    subjectCenter.x + targetDistance * sinPhi * Math.sin(theta),
    subjectCenter.y + targetDistance * Math.cos(phi),
    subjectCenter.z + targetDistance * sinPhi * Math.cos(theta),
  )
  view.camera.lookAt(subjectCenter)
  view.controls.update()
  syncAnglesFromCamera()
}

/** 读取相机实际位置，回写角度状态 */
function syncAnglesFromCamera() {
  const view = viewRef.value
  if (!view) return
  const offset = view.camera.position.clone().sub(subjectCenter)
  const radius = Math.max(0.001, offset.length())
  azimuth.value = (THREE.MathUtils.radToDeg(Math.atan2(offset.x, offset.z)) + 360) % 360
  elevation.value = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(offset.y / radius, -1, 1)))
  distance.value = radius
  schedulePrompt()
}

let emitFrame = 0
let allowEmit = false

/** 拖动过程中按帧节流回写提示词，避免每个指针事件都刷新整张画布 */
function schedulePrompt() {
  if (!allowEmit || emitFrame) return
  emitFrame = window.requestAnimationFrame(() => {
    emitFrame = 0
    emit('update:prompt', viewPrompt.value)
  })
}

let groundRig: THREE.Group | null = null

/** 构建示意场景：地面网格 + 朝向箭头，主体位置留给上游图片画板 */
function buildScene(): THREE.Scene {
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0b0e13)
  scene.fog = new THREE.Fog(0x0b0e13, 24, 54)

  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x0a0c10, 0.9))
  const key = new THREE.DirectionalLight(0xffffff, 1.2)
  key.position.set(6, 12, 8)
  scene.add(key)

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(16, 64),
    new THREE.MeshStandardMaterial({ color: 0x121722, roughness: 0.95, metalness: 0 }),
  )
  ground.rotation.x = -Math.PI / 2

  const grid = new THREE.GridHelper(32, 32, 0x2b3648, 0x1b2330)
  ;(grid.material as THREE.Material).transparent = true
  ;(grid.material as THREE.Material).opacity = 0.55
  grid.position.y = 0.01

  // 画板正面（+Z）的指示箭头，帮助判断「正面」在哪一侧
  const facingArrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0.04, 0),
    3.4,
    0x22d3ee,
    0.9,
    0.5,
  )

  // 地面整体跟随图片底边下移，避免图片中心放到原点后地面遮住下半张图。
  groundRig = new THREE.Group()
  groundRig.add(ground, grid, facingArrow)
  scene.add(groundRig)

  return scene
}

let subjectGroup: THREE.Group | null = null
let objectUrl = ''
let loadToken = 0

function disposeSubject() {
  const view = viewRef.value
  if (subjectGroup && view) view.scene.remove(subjectGroup)
  subjectGroup?.traverse((object) => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose?.()
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined
    const list = Array.isArray(material) ? material : material ? [material] : []
    list.forEach((item) => {
      ;(item as THREE.MeshBasicMaterial).map?.dispose?.()
      item.dispose()
    })
  })
  subjectGroup = null
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('image load failed'))
    image.src = src
  })
}

/** 用上游图片铺一块竖直画板，尺寸按图片比例自适应 */
function buildSubject(image: HTMLImageElement) {
  const view = viewRef.value
  if (!view) return
  const aspect = (image.naturalWidth || 1) / (image.naturalHeight || 1)
  let height = 2.8
  let width = height * aspect
  if (width > 4.2) {
    width = 4.2
    height = width / aspect
  }

  const texture = new THREE.Texture(image)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true

  const frame = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.14, height + 0.14),
    new THREE.MeshBasicMaterial({ color: 0x1b2330, transparent: true, opacity: 0.92 }),
  )
  frame.position.z = -0.012

  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, toneMapped: false }),
  )

  const group = new THREE.Group()
  group.add(frame, board)
  // PlaneGeometry 本身以中心为原点；组也保持零位移，确保图片几何中心为 (0,0,0)。
  group.position.set(0, 0, 0)
  if (groundRig) groundRig.position.y = -height / 2 - 0.02
  view.scene.add(group)
  subjectGroup = group

  subjectCenter.copy(group.position)
  view.controls.target.copy(subjectCenter)
  view.controls.minDistance = Math.max(2.5, width * 0.85)
  view.controls.maxDistance = 30
  applyAngles(azimuth.value, elevation.value, distance.value)
}

async function loadSubject() {
  const view = viewRef.value
  if (!view) return
  const token = ++loadToken
  disposeSubject()
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl)
    objectUrl = ''
  }

  const url = props.sourceUrl
  if (!url) {
    imageState.value = 'error'
    return
  }

  imageState.value = 'loading'
  const blob = await readCanvasImageBlob(url)
  if (!blob) {
    imageState.value = 'error'
    return
  }
  objectUrl = URL.createObjectURL(blob)

  try {
    const image = await loadImageElement(objectUrl)
    if (token !== loadToken || !viewRef.value) return
    buildSubject(image)
    imageState.value = 'ready'
  } catch {
    if (token !== loadToken) return
    imageState.value = 'error'
  }
}

let resizeObserver: ResizeObserver | null = null

function mountScene() {
  const container = host.value
  if (!container) return

  const scene = buildScene()
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200)

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(container.clientWidth, Math.max(1, container.clientHeight), false)
  container.appendChild(renderer.domElement)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.09
  controls.enablePan = false
  controls.minDistance = 3
  controls.maxDistance = 30
  // 限制在地面以上：低于地面会把示意场景压在视平面以下，看起来像黑板
  controls.minPolarAngle = THREE.MathUtils.degToRad(6)
  controls.maxPolarAngle = THREE.MathUtils.degToRad(155)
  controls.target.copy(subjectCenter)
  controls.addEventListener('change', syncAnglesFromCamera)

  viewRef.value = { renderer, scene, camera, controls }

  const saved = parsePrompt(props.prompt)
  if (saved) {
    azimuth.value = saved.azimuth
    elevation.value = saved.elevation
    distance.value = saved.distance
  }
  applyAngles(azimuth.value, elevation.value, distance.value)

  let frame = 0
  const renderLoop = () => {
    const view = viewRef.value
    if (!view) return
    view.controls.update()
    view.renderer.render(view.scene, view.camera)
    frame = window.requestAnimationFrame(renderLoop)
  }
  frame = window.requestAnimationFrame(renderLoop)

  resizeObserver = new ResizeObserver(() => {
    const view = viewRef.value
    if (!view || !container.clientWidth) return
    const width = container.clientWidth
    const height = Math.max(1, container.clientHeight)
    view.camera.aspect = width / height
    view.camera.updateProjectionMatrix()
    view.renderer.setSize(width, height, false)
  })
  resizeObserver.observe(container)

  ready.value = true
  void loadSubject().then(() => {
    allowEmit = true
    // 新建的视角节点还没有提示词时，先把默认机位的描述写进去
    if (props.variant === 'node' && !props.prompt.trim()) emit('update:prompt', viewPrompt.value)
  })

  onBeforeUnmount(() => {
    window.cancelAnimationFrame(frame)
    if (emitFrame) window.cancelAnimationFrame(emitFrame)
    resizeObserver?.disconnect()
    controls.dispose()
    disposeSubject()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
    renderer.dispose()
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      mesh.geometry?.dispose?.()
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(material)) material.forEach((item) => item.dispose())
      else material?.dispose?.()
    })
    renderer.domElement.remove()
    viewRef.value = null
  })
}

watch(
  () => props.sourceUrl,
  () => {
    if (ready.value) void loadSubject()
  },
)

onMounted(mountScene)
</script>

<template>
  <div class="angle-finder" :class="{ 'is-compact': variant === 'node' }">
    <div ref="host" class="angle-finder-stage" @wheel.stop>
      <span v-if="!ready" class="angle-finder-loading">正在准备取景器…</span>
      <span v-else-if="imageState === 'loading'" class="angle-finder-loading">正在载入上游图片…</span>
      <span v-else-if="imageState === 'error'" class="angle-finder-loading">
        当前节点与上游都没有图片，仅按角度示意
      </span>
      <div class="angle-finder-badge">
        <i class="ri-drag-move-2-line" aria-hidden="true" />
        <span>拖动改变机位</span>
      </div>
      <button
        type="button"
        class="angle-finder-reset"
        title="回到正面平视"
        @click="applyAngles(0, 14, 9)"
      >
        <i class="ri-restart-line" aria-hidden="true" />
      </button>
    </div>

    <div class="angle-finder-readout">
      <span>方位 <b>{{ angleLabel.azimuth }}</b></span>
      <span>仰角 <b>{{ angleLabel.elevation }}</b></span>
      <span>距离 <b>{{ angleLabel.distance }}</b></span>
    </div>

    <!-- 浮窗形态不展示提示词，只保留机位读数；文生图仍由角度合成提示词 -->
    <div v-if="variant === 'panel'" class="angle-finder-prompt">
      <span class="angle-finder-prompt-label">
        <i class="ri-quill-pen-line" aria-hidden="true" />
        生成时使用这段提示词
      </span>
      <p>{{ viewPrompt }}</p>
    </div>

    <button
      v-if="variant === 'panel'"
      type="button"
      class="btn btn--primary btn--block"
      @click="emit('create', { prompt: viewPrompt, azimuth, elevation, distance })"
    >
      <i class="ri-camera-lens-line" aria-hidden="true" />
      按当前机位创建节点
    </button>
  </div>
</template>

<style scoped>
.angle-finder {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.angle-finder-stage {
  position: relative;
  height: 260px;
  overflow: hidden;
  border: 1px solid var(--canvas-line);
  border-radius: 10px;
  background: #0b0e13;
}

.angle-finder.is-compact .angle-finder-stage {
  height: 210px;
}

.angle-finder-stage canvas {
  display: block;
  height: 100%;
  width: 100%;
  cursor: grab;
}

.angle-finder-stage canvas:active {
  cursor: grabbing;
}

.angle-finder-loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 12px;
  text-align: center;
  font-size: 12px;
  color: var(--canvas-muted);
  pointer-events: none;
}

.angle-finder-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 6px;
  background: rgb(8 11 16 / 0.72);
  padding: 3px 7px;
  font-size: 11px;
  color: rgb(226 232 240 / 0.85);
  pointer-events: none;
}

.angle-finder-reset {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  height: 24px;
  width: 24px;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--canvas-line);
  border-radius: 6px;
  background: rgb(8 11 16 / 0.72);
  color: rgb(226 232 240 / 0.85);
  cursor: pointer;
}

.angle-finder-reset:hover {
  border-color: rgb(34 211 238 / 0.7);
  color: rgb(34 211 238);
}

.angle-finder-readout {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--canvas-muted);
}

.angle-finder-readout span {
  border: 1px solid var(--canvas-line);
  border-radius: 6px;
  background: var(--canvas-input-bg);
  padding: 3px 7px;
}

.angle-finder-readout b {
  color: var(--canvas-text);
  font-weight: 600;
}

.angle-finder-prompt {
  border: 1px solid var(--canvas-line);
  border-radius: 8px;
  background: var(--canvas-input-bg);
  padding: 7px 9px;
}

.angle-finder-prompt-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--canvas-muted);
}

.angle-finder-prompt p {
  margin: 5px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--canvas-text);
  word-break: break-word;
}
</style>
