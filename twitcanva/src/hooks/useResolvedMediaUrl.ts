/**
 * useResolvedMediaUrl.ts
 *
 * 把后端受保护媒体地址（`/api/v1/ai-canvas/assets/{key}/content`、
 * `/api/v1/files/{id}/content`）转换成带鉴权取回的 blob URL。
 *
 * 为什么需要这个 hook，而不是继续依赖全局的媒体观察器：
 * 观察器只能「事后替换」—— `<img src="/api/v1/...">` 已经先发了一次**不带
 * Authorization** 的请求，服务端 401，浏览器立刻判定图片加载失败。素材库的
 * onError 又会把 src 换成一张破图占位并解除 onerror，等 blob 回来时属性早已
 * 不是原地址，替换被竞态校验挡掉 —— 于是首次打开的素材库永远是破图，
 * 只有第二次打开（blob 已缓存、替换早于请求）才正常。
 *
 * 这里改成「先取字节、再给 src」：受保护地址在解析完成前不设置 src，
 * 浏览器根本不会发出无鉴权的请求。
 */

import { useEffect, useState } from 'react';
import { isProtectedMediaUrl, resolveMediaUrl } from '../services/apiClient';

interface ResolvedMedia {
    /** 可直接用于 src 的地址（blob URL / 原始 http(s) / data URL）；未就绪时为空串 */
    src: string;
    /** 受保护地址取流失败 */
    failed: boolean;
    /** 仍在取流 */
    loading: boolean;
}

export function useResolvedMediaUrl(url?: string | null): ResolvedMedia {
    /* 非受保护地址（公网直链、data:、blob:）无需异步，直接可用 */
    const [src, setSrc] = useState(() =>
        url && !isProtectedMediaUrl(url) ? url : '',
    );
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setFailed(false);

        if (!url) {
            setSrc('');
            return;
        }
        if (!isProtectedMediaUrl(url)) {
            setSrc(url);
            return;
        }

        /* 受保护地址：解析完成前不给 src，避免那次注定 401 的预请求 */
        setSrc('');
        resolveMediaUrl(url)
            .then((objectUrl) => {
                if (!cancelled) setSrc(objectUrl);
            })
            .catch(() => {
                if (!cancelled) {
                    setSrc('');
                    setFailed(true);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [url]);

    return { src, failed, loading: Boolean(url) && !src && !failed };
}
