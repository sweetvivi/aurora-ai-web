/**
 * useUserAvatar.ts
 *
 * 画布内展示当前登录用户的头像与名称。
 *
 * - 登录态与前台共用（同源 iframe 直接读 localStorage 的 `boundary_chat_token`）
 * - 资料来自 `GET /api/v1/auth/me`；`avatarUrl` 是需要 Bearer 的受保护地址，
 *   这里用 `resolveMediaUrl` 换成 blob URL 再交给 <img>，不然会 401
 * - 未登录 / 没有头像时返回 null，由调用方回退到默认图标
 */

import { useEffect, useState } from 'react';
import { apiJson, getAccessToken, resolveMediaUrl } from '../services/apiClient';

interface CanvasUserProfile {
    username?: string;
    nickname?: string;
    avatarUrl?: string | null;
}

export interface CanvasUser {
    /** 昵称优先，回退登录名；取不到为空串 */
    displayName: string;
    /** 可直接用于 <img src> 的地址（blob 或原始 URL），没有头像时为 null */
    avatarUrl: string | null;
}

export function useUserAvatar(): CanvasUser {
    const [displayName, setDisplayName] = useState('');
    const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

    useEffect(() => {
        if (!getAccessToken()) return;

        let cancelled = false;
        void (async () => {
            try {
                const profile = await apiJson<CanvasUserProfile>('/api/v1/auth/me');
                if (cancelled) return;

                setDisplayName((profile.nickname || profile.username || '').trim());
                if (!profile.avatarUrl) {
                    setAvatarUrl(null);
                    return;
                }
                const resolved = await resolveMediaUrl(profile.avatarUrl);
                if (!cancelled) setAvatarUrl(resolved || null);
            } catch {
                /* 匿名或网络异常：保持默认图标，不打断画布使用 */
            }
        })();

        return () => {
            cancelled = true;
        };
    }, []);

    return { displayName, avatarUrl };
}
