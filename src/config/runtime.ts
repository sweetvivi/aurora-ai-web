/**
 * 运行时登录策略。
 *
 * 生产环境必须显式要求登录；开发或演示环境如需免登录，必须同时提供
 * VITE_AUTO_LOGIN_USERNAME / VITE_AUTO_LOGIN_PASSWORD，不再内置任何默认口令。
 */
export const REQUIRE_LOGIN = import.meta.env.VITE_REQUIRE_LOGIN === 'true'

const autoLoginUsername = String(import.meta.env.VITE_AUTO_LOGIN_USERNAME || '').trim()
const autoLoginPassword = String(import.meta.env.VITE_AUTO_LOGIN_PASSWORD || '')

/** 仅在明确配置了完整账号口令时启用静默登录 */
export const AUTO_LOGIN_USERNAME = autoLoginUsername
export const AUTO_LOGIN_PASSWORD = autoLoginPassword
export const AUTO_LOGIN_ENABLED = Boolean(autoLoginUsername && autoLoginPassword)
