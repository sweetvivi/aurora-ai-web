<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { adminLogin, getAdminApiKey } from '@/api/admin'
import { toUserMessage } from '@/utils/backendError'
import { resolveInternalRedirect } from '@/utils/internalRedirect'

const router = useRouter()
const route = useRoute()
const loading = ref(false)
const form = reactive({
  apiKey: getAdminApiKey(),
})

async function submit() {
  if (loading.value) return
  if (!form.apiKey.trim()) {
    ElMessage.warning('请输入管理密钥')
    return
  }
  loading.value = true
  try {
    await adminLogin(form.apiKey)
  } catch (e) {
    ElMessage.error(toUserMessage(e, 'auth'))
    return
  } finally {
    loading.value = false
  }

  // 密钥已生效：跳转失败不能再 toast「登录失败」。
  ElMessage.success('管理密钥验证通过')
  const target = resolveInternalRedirect(route.query.redirect, '/admin')
  try {
    await router.replace(target)
  } catch {
    if (target !== '/admin') await router.replace('/admin')
  }
}

onMounted(() => {
  if (route.query.reason === 'auth') {
    ElMessage.warning('管理密钥已失效，请重新输入')
  }
})
</script>

<template>
  <div class="admin-login">
    <div class="admin-login__panel">
      <div class="admin-login__brand">Aurora AI · 管理端</div>
      <h1>管理员登录</h1>
      <p>使用后端配置的管理密钥进入控制台。</p>
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="管理密钥">
          <el-input
            v-model="form.apiKey"
            type="password"
            show-password
            size="large"
            placeholder="请输入 X-Admin-Key"
            autocomplete="off"
          />
          <p class="admin-login__hint">
            管理密钥由后端启动配置
            <code>ADMIN_API_KEY</code> / <code>app.admin.api-key</code> 提供，请向部署管理员获取。
            登录会请求 <code>/api/admin/v1</code> 验证，密钥仅保存在当前标签页会话中。
          </p>
        </el-form-item>
        <el-button
          type="primary"
          size="large"
          native-type="submit"
          :loading="loading"
          style="width: 100%"
        >
          登录控制台
        </el-button>
      </el-form>
    </div>
  </div>
</template>

<style scoped>
.admin-login {
  min-height: 100%;
  display: grid;
  place-items: center;
  padding: 24px;
  background: linear-gradient(180deg, #eef1f6, #e5e9f2);
}

.admin-login__panel {
  width: min(420px, 100%);
  padding: 32px 28px;
  border-radius: 14px;
  background: #fff;
  border: 1px solid #e5e7eb;
  box-shadow: 0 12px 36px rgba(15, 23, 42, 0.08);
}

.admin-login__brand {
  font-size: 12px;
  letter-spacing: 0.14em;
  color: #8c8c8c;
  text-transform: uppercase;
}

.admin-login h1 {
  margin: 10px 0 6px;
  font-size: 24px;
  font-weight: 700;
}

.admin-login p {
  margin-bottom: 20px;
  color: #595959;
  font-size: 13px;
}

.admin-login__hint {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: #94a3b8;
}

.admin-login__hint code {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.18);
  font-size: 12px;
}
</style>
