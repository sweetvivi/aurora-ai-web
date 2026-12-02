/**
 * canvasOwner.ts
 *
 * 画布子站里「按账号分开存」的本地记录，统一用这里算出的归属标识做 key。
 *
 * 为什么需要：画布是 iframe 子站，本地缓存（当前工作流、正在跑的视频任务）
 * 都存在同一个 localStorage 里。换账号登录后如果不分键，会把上一个账号的
 * 任务当成自己的接着轮询，既可能串号，也会让「续跑」跑到别人的结果上。
 */

import { getAccessToken } from '../services/apiClient';

export const ANONYMOUS_OWNER = 'anonymous';

/**
 * 从访问令牌里解出用户标识；游客 / 令牌不可解析时统一退化为 `anonymous`。
 *
 * 这里只做本地分键用途，不做任何鉴权判断 —— 真正的授权永远由后端按 Bearer 决定。
 */
export function canvasOwnerId(): string {
  const token = getAccessToken();
  try {
    const payload = token.split('.')[1];
    if (!payload) return ANONYMOUS_OWNER;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const data = JSON.parse(atob(padded));
    return String(data.sub || data.userId || data.uid || ANONYMOUS_OWNER);
  } catch {
    return ANONYMOUS_OWNER;
  }
}
