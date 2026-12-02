export interface Model3dSample {
  name: string
  src: string
}

export interface Model3dFeature {
  title: string
  body: string
  image: string
  alt: string
  reverse?: boolean
  accent?: 'green' | 'pink'
}

export interface Model3dGalleryItem {
  title: string
  subtitle: string
  video: string
  poster: string
}

export interface Model3dReview {
  name: string
  initial: string
  tone: 'green' | 'pink'
  text: string
}

export interface Model3dFaq {
  title: string
  body: string
}

export const model3dSamples: Model3dSample[] = [
  { name: '科幻角色', src: '/3d-model/sample-scifi.jpg' },
  { name: '魔法角色', src: '/3d-model/sample-magic.jpg' },
  { name: '机械角色', src: '/3d-model/sample-mech.jpg' },
]

export const model3dDensities = ['快速', '标准', '专业'] as const

export const model3dFeatures: Model3dFeature[] = [
  {
    title: '文本转 3D',
    body: 'Meshy 文本到 3D 可以帮助您构思，迭代和使用文本提示进行实验，以在几秒钟内创建 3D 模型。',
    image: '/3d-model/figure-a.webp',
    alt: 'AI 生成的奇幻战士 3D 模型',
    accent: 'green',
  },
  {
    title: '图像到 3D',
    body: '将您的照片或概念艺术图像在几秒钟内转化为具有惊人细节的 3D 模型。',
    image: '/3d-model/figure-b.webp',
    alt: 'AI 生成的彩色角色 3D 模型',
    reverse: true,
    accent: 'pink',
  },
]

export const model3dGallery: Model3dGalleryItem[] = Array.from({ length: 12 }, (_, index) => {
  const n = index + 1
  return {
    title: `角色 ${n}`,
    subtitle: '科技风格角色',
    video: `/3d-model/inspiration-${n}.webm`,
    poster: `/3d-model/inspiration-${n}.jpg`,
  }
})

export const model3dStats = [
  { value: '4.8 / 5.0', label: '评分' },
  { value: 'No.1', label: '最受欢迎的 3D AI 工具' },
  { value: '200,000+', label: '创建的模型' },
]

export const model3dReviewRowLeft: Model3dReview[] = [
  { name: 'Sarah Chen', initial: 'S', tone: 'green', text: '超越想象的建模工具！一键就能将我的概念变成精美的3D模型，节省了大量时间。' },
  { name: 'Michael Rodriguez', initial: 'M', tone: 'green', text: '作为一个游戏开发者，Meshy彻底改变了我的工作流程。快速、准确、令人惊叹。' },
  { name: 'Emma Wilson', initial: 'E', tone: 'green', text: '从未见过如此直观的3D创作工具，即使是初学者也能轻松上手。' },
  { name: 'David Park', initial: 'D', tone: 'green', text: 'AI驱动的建模技术真是太棒了，能精确捕捉我想要的每个细节。' },
  { name: 'Lisa Zhang', initial: 'L', tone: 'green', text: '超高的模型质量和惊人的生成速度，这就是未来的创作方式！' },
  { name: 'Tom Anderson', initial: 'T', tone: 'green', text: '作为一名建筑设计师，这个工具让我的概念验证变得异常轻松。' },
  { name: 'Anna Wang', initial: 'A', tone: 'green', text: '令人震撼的效果和效率，完全改变了我们工作室的创作流程。' },
  { name: 'Kevin Brown', initial: 'K', tone: 'green', text: '从草图到3D模型的转换非常准确，细节保留令人惊叹。' },
  { name: 'Nina Martinez', initial: 'N', tone: 'green', text: '作为动画师，这个工具让角色创作变得前所未有的简单。' },
  { name: 'Chris Taylor', initial: 'C', tone: 'green', text: '模型的品质和生成速度的平衡做得非常好，很适合快速迭代。' },
]

export const model3dReviewRowRight: Model3dReview[] = [
  { name: 'Alex Thompson', initial: 'A', tone: 'pink', text: '完美的工具！帮助我们团队显著提升了产品开发效率。' },
  { name: 'Maria Garcia', initial: 'M', tone: 'pink', text: '令人印象深刻的AI技术，生成的模型细节丰富，质量超乎预期。' },
  { name: 'James Lee', initial: 'J', tone: 'pink', text: '直观的界面设计和强大的功能，让3D创作变得如此简单。' },
  { name: 'Sophie Martin', initial: 'S', tone: 'pink', text: '太神奇了！几秒钟就能将我的创意变成现实，强烈推荐。' },
  { name: 'Ryan Wilson', initial: 'R', tone: 'pink', text: '专业级的3D模型质量，却有着令人难以置信的便捷性。' },
  { name: 'Emily Chen', initial: 'E', tone: 'pink', text: '作为教育工作者，这个工具让3D建模的教学变得更加生动有趣。' },
  { name: 'Lucas Kim', initial: 'L', tone: 'pink', text: '惊人的AI理解能力，几乎完美地捕捉到我想要的每个细节。' },
  { name: 'Rachel White', initial: 'R', tone: 'pink', text: '模型生成速度快得难以置信，而且质量始终如一。' },
  { name: 'Daniel Zhou', initial: 'D', tone: 'pink', text: '超出预期的用户体验，让3D创作变得轻松愉快。' },
  { name: 'Isabella Santos', initial: 'I', tone: 'pink', text: '强大的功能与简单的操作完美结合，真正的创新工具。' },
]

/** @deprecated use model3dReviewRowLeft / model3dReviewRowRight */
export const model3dReviews = [...model3dReviewRowLeft, ...model3dReviewRowRight]

export const model3dFaqs: Model3dFaq[] = [
  { title: '生成速度有多快？', body: '根据模型复杂度不同，通常在 30 秒到 2 分钟内即可完成一个完整的 3D 模型生成。' },
  { title: '收费标准如何？', body: '我们提供免费试用额度，之后采用阶梯式收费，可按次付费或购买月度套餐。' },
  { title: '支持哪些平台？', body: '完全基于云端，支持所有主流浏览器，无需下载安装，随时随地开始创作。' },
]
