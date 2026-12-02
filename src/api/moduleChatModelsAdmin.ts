import { adminRequest } from '@/api/adminHttp'

export const MODULE_CHAT_MODEL_KEYS = ['super-agent', 'ai-education', 'commerce'] as const
export type ModuleChatModelKey = (typeof MODULE_CHAT_MODEL_KEYS)[number]

export interface ModuleChatModels {
  'super-agent': string | null
  'ai-education': string | null
  commerce: string | null
}

export interface ModuleChatModelsResponse {
  configured: ModuleChatModels
}

export async function fetchModuleChatModels(): Promise<ModuleChatModelsResponse> {
  return adminRequest<ModuleChatModelsResponse>('/site-settings/module-chat-models')
}

export async function updateModuleChatModels(models: ModuleChatModels): Promise<ModuleChatModelsResponse> {
  return adminRequest<ModuleChatModelsResponse>('/site-settings/module-chat-models', {
    method: 'PUT',
    body: JSON.stringify({ models }),
  })
}
