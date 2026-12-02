/**
 * 管理端 · 站点默认对话模型
 * ==========================
 *
 * 只读写 `app_site_settings.default_model` 这一个值，但接口会同时返回
 * 「配置值」和「实际生效值」——两者不一致说明配置的 key 已经不在目录里，
 * 系统正用回退模型顶着，这时必须让运营看见。
 */

import { adminRequest } from '@/api/adminHttp'

export interface SiteDefaultModelSetting {
  siteKey: string
  /** 存下来的模型 key；null 表示未配置，跟随部署默认 */
  configured: string | null
  /** 实际生效的模型 key */
  effective: string
  /** 配置值已失效，当前生效值是回退来的 */
  fallbackUsed: boolean
  /** null 表示未配置；false 表示配置的 key 已经不可用 */
  configuredValid: boolean | null
}

export async function fetchSiteDefaultModel(): Promise<SiteDefaultModelSetting> {
  return adminRequest<SiteDefaultModelSetting>('/site-settings/default-model')
}

/** 传空字符串清除配置，回到部署默认 */
export async function updateSiteDefaultModel(modelKey: string): Promise<SiteDefaultModelSetting> {
  return adminRequest<SiteDefaultModelSetting>('/site-settings/default-model', {
    method: 'PUT',
    body: JSON.stringify({ modelKey }),
  })
}
