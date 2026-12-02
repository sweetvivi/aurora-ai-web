/**
 * videoHelpers.ts
 * 
 * Utility functions for video processing and manipulation.
 * Handles video frame extraction and conversion operations.
 */

import { resolveMediaUrl } from '../services/apiClient';

/**
 * Extracts the last frame from a video URL as a base64 encoded image
 * 
 * @param videoUrl - URL of the video to extract from (can be data URI or HTTP URL)
 * @returns Promise resolving to base64 encoded PNG image
 * @throws Error if video fails to load or canvas context is unavailable
 * 
 * @example
 * const lastFrame = await extractVideoLastFrame(videoUrl);
 * // Returns: "data:image/png;base64,iVBORw0KGgo..."
 */
export const extractVideoLastFrame = async (videoUrl: string): Promise<string> => {
    // 受保护地址需带 Bearer，先转成 blob URL 再交给 <video>（否则会 401 / 画布被污染）。
    const resolvedUrl = await resolveMediaUrl(videoUrl);
    return new Promise((resolve, reject) => {
        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.src = resolvedUrl;

        video.onloadeddata = () => {
            // Seek to last frame once duration is known
            if (video.duration) {
                video.currentTime = video.duration;
            }
        };

        video.onseeked = () => {
            // Create canvas and draw current frame
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;

            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.drawImage(video, 0, 0);
                resolve(canvas.toDataURL('image/png'));
            } else {
                reject(new Error('无法获取画布上下文'));
            }
        };

        video.onerror = () => {
            reject(new Error('视频加载失败'));
        };
    });
};
