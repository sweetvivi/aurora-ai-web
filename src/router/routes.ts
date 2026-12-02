import type { RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/login/index.vue'),
    meta: {
      title: '登录 - Aurora AI',
      description: '登录Aurora AI，使用 AI 对话、智能写作、绘画和图片生成等一站式创作工具。',
      keywords: 'Aurora AI登录,AI创作平台,AI对话',
      noIndex: true,
      public: true,
    },
  },
  {
    path: '/register',
    name: 'Register',
    component: () => import('@/views/register/index.vue'),
    meta: {
      title: '注册 - Aurora AI',
      description: '注册Aurora AI账号，使用 AI 对话、智能写作、绘画和图片生成等一站式创作工具。',
      keywords: 'Aurora AI注册,创建账号,AI创作平台',
      noIndex: true,
      public: true,
    },
  },
  {
    path: '/admin/login',
    name: 'AdminLogin',
    component: () => import('@/views/admin/AdminLogin.vue'),
    meta: {
      title: '管理端登录 - Aurora AI',
      description: 'Aurora AI 管理端登录。',
      noIndex: true,
      public: true,
      admin: true,
    },
  },
  {
    path: '/admin',
    component: () => import('@/views/admin/AdminLayout.vue'),
    meta: { admin: true, noIndex: true },
    children: [
      {
        path: '',
        name: 'AdminDashboard',
        component: () => import('@/views/admin/DashboardView.vue'),
        meta: { title: '数据概览 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'users',
        name: 'AdminUsers',
        component: () => import('@/views/admin/UserManageView.vue'),
        meta: { title: '用户管理 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'navigation',
        name: 'AdminNavigation',
        component: () => import('@/views/admin/NavigationManageView.vue'),
        meta: { title: '前台页面 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'branding',
        name: 'AdminBranding',
        component: () => import('@/views/admin/BrandLogoManageView.vue'),
        meta: { title: '站点 Logo - Aurora AI 管理端', admin: true },
      },
      {
        path: 'notifications',
        name: 'AdminNotifications',
        component: () => import('@/views/admin/NotificationManageView.vue'),
        meta: { title: '消息通知 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'feedback',
        name: 'AdminFeedback',
        component: () => import('@/views/admin/FeedbackManageView.vue'),
        meta: { title: '意见反馈 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'support',
        name: 'AdminSupportConfig',
        component: () => import('@/views/admin/SupportConfigView.vue'),
        meta: { title: '客服机器人 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'support/knowledge',
        name: 'AdminSupportKnowledge',
        component: () => import('@/views/admin/SupportKnowledgeView.vue'),
        meta: { title: '客服知识库 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'support/live',
        name: 'AdminSupportLive',
        component: () => import('@/views/admin/SupportLiveInboxView.vue'),
        meta: { title: '人工客服 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'support/conversations',
        name: 'AdminSupportConversations',
        component: () => import('@/views/admin/SupportConversationsView.vue'),
        meta: { title: '客服会话 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'support/handoffs',
        name: 'AdminSupportHandoffs',
        component: () => import('@/views/admin/SupportHandoffManageView.vue'),
        meta: { title: '转人工工单 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'providers',
        name: 'AdminProviders',
        redirect: { path: '/admin/providers/language' },
        meta: { admin: true },
      },
      {
        path: 'providers/language',
        name: 'AdminProvidersLanguage',
        component: () => import('@/views/admin/ProviderLanguageView.vue'),
        meta: { title: '语言模型供应商 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'providers/image',
        name: 'AdminProvidersImage',
        component: () => import('@/views/admin/ProviderImageView.vue'),
        meta: { title: '绘画模型供应商 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'providers/video',
        name: 'AdminProvidersVideo',
        component: () => import('@/views/admin/ProviderVideoView.vue'),
        meta: { title: '视频模型供应商 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'providers/audio',
        name: 'AdminProvidersAudio',
        component: () => import('@/views/admin/ProviderAudioView.vue'),
        meta: { title: '语音模型供应商 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'models',
        name: 'AdminModels',
        component: () => import('@/views/admin/ModelManageView.vue'),
        meta: { title: '模型管理 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'model-brands',
        name: 'AdminModelBrands',
        component: () => import('@/views/admin/ModelBrandManageView.vue'),
        meta: { title: '模型厂商 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'model-fallbacks',
        name: 'AdminModelFallbacks',
        component: () => import('@/views/admin/ModelFallbackManageView.vue'),
        meta: { title: '模型降级管理 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'module-chat-models',
        name: 'AdminModuleChatModels',
        component: () => import('@/views/admin/ModuleChatModelsManageView.vue'),
        meta: { title: '模块默认模型 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'agents',
        name: 'AdminAgents',
        component: () => import('@/views/admin/AgentManageView.vue'),
        /*
         * 菜单里这一项叫「超级智能体」（它挂在「智能体管理」分组下），但页面管的
         * 是**全部**智能体，包含超级智能体执行体与各角色智能体 —— 标题别把范围写小。
         */
        props: {
          pageTitle: '超级智能体',
          pageDescription:
            '管理全部智能体与超级智能体执行体：提示词、能力授予、引用的工具、上架与排序。',
        },
        meta: { title: '超级智能体 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'education-agents',
        name: 'AdminEducationAgents',
        component: () => import('@/views/admin/EducationAgentManageView.vue'),
        meta: { title: 'AI 教育智能体 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'banners',
        name: 'AdminBanners',
        component: () => import('@/views/admin/BannerManageView.vue'),
        meta: { title: '顶部 Banner - Aurora AI 管理端', admin: true },
      },
      {
        path: 'commerce',
        name: 'AdminCommerce',
        component: () => import('@/views/admin/CommerceManageView.vue'),
        props: { fixedScene: 'commerce' },
        meta: { title: '电商工具管理 - Aurora AI 管理端', admin: true },
      },
      {
        /*
         * 绘画工具与电商工具共用一张表（`commerce_tools.scene`），也共用同一个组件，
         * 但后台是两个页面：一个页面里靠下拉切场景，运营容易在错误的场景里建工具，
         * 分类下拉也会互相污染。
         */
        path: 'painting-tools',
        name: 'AdminPaintingTools',
        component: () => import('@/views/admin/PaintingToolManageView.vue'),
        props: { fixedScene: 'painting' },
        meta: { title: '绘画工具管理 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'conversations',
        name: 'AdminConversations',
        component: () => import('@/views/admin/ChatManageView.vue'),
        meta: { title: '对话管理 - Aurora AI 管理端', admin: true },
      },
      {
        path: 'tasks',
        name: 'AdminTasks',
        component: () => import('@/views/admin/TaskManageView.vue'),
        meta: { title: '生图任务 - Aurora AI 管理端', admin: true },
      },
      {
        /*
         * 运行日志：访问日志（request_logs）与审计日志（audit_logs）合并成一个页面，
         * 靠 Tab 切换。两者用 traceId 关联，排查时从「余额被改」直接跳到那次请求的完整记录。
         */
        path: 'logs',
        name: 'AdminLogs',
        component: () => import('@/views/admin/RuntimeLogView.vue'),
        meta: { title: '运行日志 - Aurora AI 管理端', admin: true },
      },
    ],
  },
  {
    path: '/',
    name: 'NewChat',
    component: () => import('@/views/chat/index.vue'),
    meta: {
      title: 'Aurora AI - AI 对话、AI 写作与 AI 绘画生成平台',
      description:
        'Aurora AI 是一站式 AI 创作平台，支持 AI 对话、智能写作、AI 绘画、图片生成、智能修图和超级智能体，帮助高效完成内容创作与视觉设计。',
      keywords: 'Aurora AI,AI对话,AI写作,AI绘画,AI图片生成,智能修图,AI智能体,AI创作平台',
    },
  },

  {
    path: '/3d',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'Model3d',
        component: () => import('@/views/model3d/Model3dView.vue'),
        meta: {
          title: '3D 建模 - AI 文本/图像转 3D 模型 - Aurora AI',
          description:
            'Aurora AI 3D 建模支持文本转 3D、图像转 3D，快速生成角色与场景模型，适用于游戏、动画与产品设计。',
          keywords: '3D建模,AI建模,文本转3D,图像转3D,3D角色,Aurora AI',
          public: true,
        },
      },
    ],
  },
  {
    /*
     * 论文助手：站点导航「近期热门 → 论文助手」(key=paper) 的唯一入口。
     * 沿用 ToolsShell 外壳，左侧全局导航与其它栏目页保持一致。
     * 生成大纲是公开能力（游客可试），保存稿件与全文解锁才要求登录，所以这里 public: true，
     * 由页面内部按需引导登录，而不是一进页面就被弹去 /login。
     */
    path: '/thesis',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'ThesisAssistant',
        component: () => import('@/views/thesis/ThesisView.vue'),
        meta: {
          title: '论文助手 - AI 生成论文大纲与全文 - Aurora AI',
          description:
            '输入论文题目与学历层次，AI 自动生成符合高校规范的三级大纲，支持在线编辑、导出 Word 与全文生成。',
          keywords: '论文助手,AI论文,论文大纲生成,毕业论文,开题报告,Aurora AI',
          public: true,
        },
      },
    ],
  },
  {
    path: '/painting',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'Painting',
        component: () => import('@/views/painting/PaintingView.vue'),
        meta: {
          title: 'AI绘画 - 在线生成插画、海报与商业视觉 - Aurora AI',
          description:
            '使用Aurora AI 绘画工具，输入文字描述即可在线生成插画、海报、电商视觉、壁纸和头像，支持多种画风与尺寸。',
          keywords: 'AI绘画,AI画图,文字生成图片,插画生成,海报生成,Aurora AI绘画',
          public: true,
        },
      },
    ],
  },
  {
    path: '/image-generation',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'ImageGeneration',
        component: () => import('@/views/image-generation/ImageGenerationView.vue'),
        meta: {
          title: 'AI图片生成 - 文生图与创意图片制作 - Aurora AI',
          description:
            'Aurora AI 图片生成器支持文生图和创意图片制作，快速生成头像、插画、海报、产品图和社交媒体配图。',
          keywords: 'AI图片生成,文生图,AI生图,创意图片,图片制作,Aurora AI生图',
          public: true,
        },
      },
    ],
  },
  {
    /* 视频创作：左侧模型栏 + 中间创作面板 + 右侧作品流，复用通用栏目外壳 */
    path: '/video-generation',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'VideoGeneration',
        component: () => import('@/views/video-generation/VideoGenerationView.vue'),
        meta: { title: '视频创作 - Aurora AI', public: true },
      },
    ],
  },
  {
    /*
     * AI 画布：新版子页，内嵌 TwitCanva 静态子站（`public/twitcanva/`，TwitCanva 项目）。
     * 复用通用栏目外壳（左侧全局导航 + 右侧画布）。旧版页面见 `/canvas/old`。
     *
     * 画布允许匿名浏览，登录校验在画布内的实际编辑、生成和保存操作中触发。
     * 子站会自行读取前台令牌；未登录时仍可查看画布工作区。
     */
    path: '/canvas',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { shell: 'tools', noIndex: true },
    children: [
      {
        path: '',
        name: 'AiCanvas',
        component: () => import('@/views/ai-canvas/TwitCanvaView.vue'),
        meta: { title: 'AI 画布 - Aurora AI' },
      },
      {
        /* 旧版 AI 画布，标记为 old：仅作回退 / 对照入口保留 */
        path: 'old',
        name: 'AiCanvasOld',
        component: () => import('@/views/ai-canvas/AiCanvasOldView.vue'),
        meta: { title: 'AI 画布（旧版）- Aurora AI', old: true },
      },
    ],
  },
  {
    path: '/free-tools',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'FreeTools',
        component: () => import('@/views/free-tools/FreeToolsView.vue'),
        meta: {
          title: '免费AI工具 - 在线图片、视频与文本工具 - Aurora AI',
          description:
            'Aurora AI 免费工具集合，提供图片处理、视频处理、格式转换、文本工具和开发辅助等在线工具。',
          keywords: '免费AI工具,在线工具,图片处理,视频工具,格式转换,Aurora AI',
          public: true,
        },
      },
    ],
  },
  {
    /*
     * 文档处理：站点导航「近期热门 → 文档处理」(key=doc) 的唯一入口。
     * 页面本体是 `public/doc-tools/` 下的独立静态站（纯前端，不请求后端），
     * 因此沿用 ToolsShell 外壳后以 iframe 内嵌，保证左侧全局导航不变。
     * 无需登录即可试用，故 public: true；登录校验留给后续接入真实处理接口时再补。
     */
    path: '/doc-processing',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'DocProcessing',
        component: () => import('@/views/doc-processing/DocProcessingView.vue'),
        meta: {
          title: '文档处理 - PDF/Word/Excel/TXT 在线转换与 AI 处理 - Aurora AI',
          description:
            '上传 PDF、Word、Excel、TXT 文档，完成格式转换、内容提取、AI 总结、摘要生成、翻译与文档问答，单文件上限 30MB。',
          keywords: '文档处理,PDF转换,Word转PDF,文档提取,AI总结,文档翻译,文档问答,Aurora AI',
          public: true,
        },
      },
    ],
  },
  {
    /*
     * 电商工具允许匿名浏览工具目录和配置。
     * 上传、生成与下载等实际功能在操作入口触发登录校验。
     */
    path: '/e-commerce',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { shell: 'tools', noIndex: true },
    children: [
      {
        path: '',
        name: 'ECommerce',
        component: () => import('@/views/e-commerce/ECommerceView.vue'),
        meta: {
          title: '电商工具 - 商品图替换、换背景与试穿 - Aurora AI',
          description:
            'Aurora AI 电商工具覆盖商品替换、商品换背景、模特试衣、主图优化与商品精修，上传商品图即可生成电商成片。',
          keywords: '电商工具,商品图,主图生成,商品换背景,虚拟试穿,Aurora AI',
          noIndex: true,
        },
      },
    ],
  },
  {
    /* AI 教育与电商工具平行的领域工作台，数据仍来自超级智能体目录。 */
    path: '/ai-education',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'AiEducation',
        component: () => import('@/views/ai-education/AiEducationView.vue'),
        meta: {
          title: 'AI 教育 - 备课、出题与作业批改 - Aurora AI',
          description:
            'Aurora AI AI 教育工作台聚合备课、出题、作业批改、学情分析等教育智能体，帮助教师和家长更高效地完成教学任务。',
          keywords: 'AI教育,智能备课,试题生成,作业批改,学情分析,教育智能体',
          public: true,
        },
      },
      {
        path: 'history',
        name: 'AiEducationHistory',
        component: () => import('@/views/ai-education/AiEducationHistoryView.vue'),
        meta: {
          title: 'AI 教育历史记录 - Aurora AI',
          description: '查看并继续 AI 教育工作台中的历史对话。',
          noIndex: true,
          public: true,
        },
      },
      {
        path: ':agentId',
        name: 'AiEducationAgentChat',
        component: () => import('@/views/agent/AgentChatView.vue'),
        meta: {
          title: 'AI 教育智能体 - Aurora AI',
          description: '在 AI 教育工作台中使用教育智能体。',
          noIndex: true,
          public: true,
        },
      },
    ],
  },
  {
    path: '/super-agent',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'SuperAgent',
        component: () => import('@/views/agent/AgentView.vue'),
        meta: {
          title: '超级智能体 - AI 助手与专业工作流 - Aurora AI',
          description:
            '探索Aurora AI 超级智能体，覆盖写作、编程、数据分析、营销和效率办公等场景，也可以创建专属 AI 助手。',
          keywords: 'AI智能体,超级智能体,AI助手,AI工作流,智能体平台,Aurora AI',
          public: true,
        },
      },
      {
        path: 'create',
        name: 'SuperAgentCreate',
        component: () => import('@/views/agent/AgentCreateView.vue'),
        meta: {
          title: '创建智能体 - Aurora AI',
          description: '在Aurora AI 创建专属智能体，配置提示词、模型与欢迎语。',
          noIndex: true,
          public: true,
        },
      },
      {
        path: ':agentId',
        name: 'SuperAgentChat',
        component: () => import('@/views/agent/AgentChatView.vue'),
        meta: {
          title: '智能体对话 - Aurora AI',
          description: '与Aurora AI 智能体进行对话。',
          noIndex: true,
          public: true,
        },
      },
    ],
  },
  {
    path: '/smart-editing',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools' },
    children: [
      {
        path: '',
        name: 'SmartEditing',
        component: () => import('@/views/smart-editing/SmartEditEditorView.vue'),
        meta: {
          title: '智能修图 - AI 抠图、消除与图片编辑 - Aurora AI',
          description:
            'Aurora AI 智能修图支持 AI 抠图、物体消除、局部重绘和自然语言修图，快速完成电商图片与创意视觉编辑。',
          keywords: '智能修图,AI抠图,AI消除,图片编辑,局部重绘,在线修图,Aurora AI',
          public: true,
        },
      },
      {
        path: 'remove-bg',
        name: 'SmartEditingRemoveBg',
        component: () => import('@/views/smart-editing/RemoveBgView.vue'),
        meta: {
          title: 'AI智能抠图 - 一键去除图片背景 - Aurora AI',
          description:
            '使用Aurora AI 智能抠图，一键识别主体并去除图片背景，适用于商品图、人像、头像和设计素材。',
          keywords: 'AI抠图,智能抠图,一键去背景,图片去背景,商品图抠图,Aurora AI',
          public: true,
        },
      },
      {
        path: 'remove-object',
        name: 'SmartEditingRemoveObject',
        component: () => import('@/views/smart-editing/RemoveObjectView.vue'),
        meta: {
          title: 'AI消除 - 智能去除图片中的人物与物体 - Aurora AI',
          description:
            'Aurora AI 消除工具可以智能识别并去除图片中的人物、杂物和水印，自动补全背景，获得自然干净的画面。',
          keywords: 'AI消除,图片消除,去除物体,去除人物,照片修复,Aurora AI',
          public: true,
        },
      },
    ],
  },
  {
    path: '/notifications',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { shell: 'tools', noIndex: true },
    children: [
      {
        path: '',
        name: 'NotificationCenter',
        component: () => import('@/views/notifications/NotificationCenterView.vue'),
        meta: { title: '消息通知 - Aurora AI', noIndex: true },
      },
    ],
  },
  {
    /*
     * 意见反馈：左侧栏「意见反馈」的落地页（入口在「当前余额」按钮上方）。
     * 不挂登录门：游客卡在登录/注册环节时正是最需要提反馈的人，登录只是可选补充。
     */
    path: '/feedback',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { public: true, shell: 'tools', noIndex: true },
    children: [
      {
        path: '',
        name: 'Feedback',
        component: () => import('@/views/feedback/FeedbackView.vue'),
        meta: { title: '意见反馈 - Aurora AI', public: true, noIndex: true },
      },
    ],
  },
  {
    /*
     * 个人中心：外层仍是通用外壳（左侧能力侧栏 + 右侧内容区），
     * 因此从对话页 / 绘画页点顶栏头像进来时，通用侧边栏保持不变。
     * 内层再套一个带「个人中心」二级导航的壳，二级导航在子页间切换时同样保持不动。
     */
    path: '/user-center',
    component: () => import('@/views/tools/ToolsShell.vue'),
    meta: { shell: 'tools', noIndex: true },
    children: [
      {
        path: '',
        component: () => import('@/views/user-center/UserCenterView.vue'),
        children: [
          {
            path: '',
            name: 'UserCenterProfile',
            component: () => import('@/views/user-center/sections/ProfileSection.vue'),
            meta: { title: '个人中心 - Aurora AI' },
          },
          {
            path: 'points',
            redirect: { name: 'UserCenterBalance' },
          },
          {
            path: 'balance',
            name: 'UserCenterBalance',
            component: () => import('@/views/user-center/sections/BalanceSection.vue'),
            meta: { title: '余额 - Aurora AI' },
          },
          {
            path: 'account',
            name: 'UserCenterAccount',
            component: () => import('@/views/user-center/sections/AccountSection.vue'),
            meta: { title: '我的账号 - Aurora AI' },
          },
          {
            path: 'security',
            name: 'UserCenterSecurity',
            component: () => import('@/views/user-center/sections/SecuritySection.vue'),
            meta: { title: '账号安全 - Aurora AI' },
          },
          {
            path: 'agreements',
            name: 'UserCenterAgreements',
            component: () => import('@/views/user-center/sections/EmptySection.vue'),
            props: { title: '协议中心', description: '查看平台服务协议与隐私政策' },
            meta: { title: '协议中心 - Aurora AI' },
          },
          {
            path: 'settings',
            name: 'UserCenterSettings',
            component: () => import('@/views/user-center/sections/EmptySection.vue'),
            props: { title: '其他设置', description: '管理通用偏好，如语言、通知与显示设置' },
            meta: { title: '其他设置 - Aurora AI' },
          },
        ],
      },
    ],
  },
]

export default routes
