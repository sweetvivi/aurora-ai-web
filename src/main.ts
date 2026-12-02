import { createApp } from 'vue'
import { createPinia } from 'pinia'
import 'remixicon/fonts/remixicon.css'
import 'virtual:uno.css'
import './assets/css/main.css'
import './assets/css/image-tools.css'
import './assets/css/motion.css'

// 手动 import 的 EP 反馈组件需要单独引入样式
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
/*
 * SessionPasswordDialog（全局「确认登录密码」）用的是 ElDialog + ElInput。
 *
 * 这两个样式**必须显式引入**：本项目没有全量引 `element-plus/dist/index.css`（按需加载），
 * 缺了它俩的样式，弹窗会失去 `.el-overlay` 的 `position: fixed`，直接按普通块级元素
 * 插进 body 的文档流 —— 表现是页面左上角冒出一行「确认登录密码」的标题加输入框，
 * 没有遮罩、不居中，看起来像个 Bug 而不是弹窗。
 *
 * overlay 是 dialog 的依赖（遮罩层），漏引它遮罩也不会出现，所以一并列出。
 */
import 'element-plus/es/components/overlay/style/css'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/input/style/css'
import 'element-plus/es/components/button/style/css'

import App from './App.vue'
import router from './router'

const app = createApp(App)

app.use(createPinia())
app.use(router)

app.mount('#app')
