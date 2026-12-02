/** 内置品牌图；后台配置的 Logo 仍可覆盖此默认值。 */
export const LOGO = `${import.meta.env.BASE_URL}brand/aurora-wave.svg`

export interface NavItem {
  name: string
  key: string
  icon: string
  tag?: string
  tagCls?: string
  /** 图片生成进行中：在菜单项上展示旋转图标与「生成中」徽标 */
  loading?: boolean
  page?: boolean
  /** 独立页面路由：page 为 true 时点击跳转到该路由 */
  route?: string
  active?: boolean
}

export interface NavSection {
  id: string
  title: string
  items: NavItem[]
}

export const navSections: NavSection[] = [
  {
    id: "main",
    title: "",
    items: [
      {
        name: "首页",
        key: "home",
        icon: "/nav-icons/home.svg",
      },
      {
        name: "GT-6 Astra",
        key: "astra",
        icon: "https://img.alicdn.com/imgextra/i3/1818153824/O1CN01vq04hz1e7RfMXMrLN_!!1818153824.png",
        tag: "旗舰模型",
        tagCls: "tag-num",
      },
      {
        name: "模型对话",
        key: "chat",
        icon: "/nav-icons/chat.svg",
        page: true,
        active: true,
      },
      {
        name: "AI绘画",
        key: "draw",
        icon: "/nav-icons/draw.svg",
        page: true,
        route: "/painting",
      },
      {
        name: "超级智能体",
        key: "agent",
        icon: "/nav-icons/agent.png",
        page: true,
        route: "/super-agent",
      },
      {
        name: "智能修图",
        key: "retouch",
        icon: "/nav-icons/retouch.svg",
        page: true,
        route: "/smart-editing",
      },
      {
        name: "图片生成",
        key: "imggen",
        icon: "/nav-icons/imggen.svg",
        page: true,
        route: "/image-generation",
      },
      {
        name: "股票分析",
        key: "stock",
        icon: "/nav-icons/stock.png",
      },
    ],
  },
  {
    id: "new-features",
    title: "新功能",
    items: [
      {
        name: "AI配音2.0",
        key: "voice",
        icon: "/nav-icons/voice.svg",
      },
      {
        name: "AI画布",
        key: "canvas",
        icon: "https://img.alicdn.com/imgextra/i1/1818153824/O1CN01QJQ3Nk1e7RfBBFoy0_!!1818153824.png",
        page: true,
        route: "/canvas",
      },
      {
        name: "图片处理",
        key: "image",
        icon: "https://img.alicdn.com/imgextra/i2/1818153824/O1CN01NGEfm71e7RfH0CfFQ_!!1818153824.png",
      },
      {
        name: "电商工具",
        key: "shop",
        icon: "https://img.alicdn.com/imgextra/i3/1818153824/O1CN017sUkf91e7RfGI9UAg_!!1818153824.png",
        page: true,
        route: "/e-commerce",
      },
      {
        name: "AI教育",
        key: "edu",
        icon: "https://img.alicdn.com/imgextra/i1/1818153824/O1CN01pClQgW1e7RfGvEVrL_!!1818153824.png",
        page: true,
        route: "/ai-education",
      },
      {
        name: "免费工具",
        key: "free",
        icon: "/nav-icons/free.png",
        page: true,
        route: "/free-tools",
      },
    ],
  },
  {
    id: "ai-media",
    title: "AI媒体",
    items: [
      {
        name: "3D 建模",
        key: "3d",
        icon: "https://img.alicdn.com/imgextra/i1/1818153824/O1CN01pClQgW1e7RfGvEVrL_!!1818153824.png",
        page: true,
        route: "/3d",
      },
      {
        name: "视频生成3.0",
        key: "video",
        icon: "/nav-icons/video.svg",
        page: true,
        route: "/video-generation",
      },
      {
        name: "Sound音乐",
        key: "sound",
        icon: "/nav-icons/sound.jpg",
      },
    ],
  },
  {
    id: "popular",
    title: "近期热门",
    items: [
      {
        name: "超级AI搜索",
        key: "search",
        icon: "/nav-icons/search.svg",
      },
      {
        name: "论文助手",
        key: "paper",
        icon: "https://static.ibiling.cn/static/2023/12/14/70f393/70f393d9c2e56fd76519ee9d14db6b05.png",
        page: true,
        route: "/thesis",
      },
      {
        name: "音频处理",
        key: "audio",
        icon: "/nav-icons/voice.svg",
      },
      {
        name: "AI 声音",
        key: "aisound",
        icon: "/nav-icons/aisound.svg",
      },
      {
        name: "文档处理",
        key: "doc",
        icon: "/nav-icons/doc.svg",
        page: true,
        route: "/doc-processing",
      },
    ],
  },
]
