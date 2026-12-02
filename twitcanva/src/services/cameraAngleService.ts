/**
 * cameraAngleService.ts
 *
 * 镜头角度（Change Angle）生成。
 *
 * 有两条通道：
 * 1. `VITE_MODAL_CAMERA_ENDPOINT` 配置了专用的 Qwen Camera Angle 服务时，直接调它（效果最好）；
 * 2. 没配置时回退到画布后端 `POST /api/v1/ai-canvas/images/generations` 的图生图，
 *    把旋转/俯仰角度翻译成拍摄机位指令。
 *
 * 回退是必需的：本仓库的前端与后端都没有镜头角度能力，早先只写了第 1 条通道且
 * 环境变量从未配置，点「生成新角度」会在发请求前就抛「未配置镜头角度服务地址」。
 */

import { resolveMediaUrl } from './apiClient';
import { generateImage } from './generationService';
import { getCanvasModelCatalog } from './modelCatalogService';

// ============================================================================
// TYPES
// ============================================================================

interface CameraAngleRequest {
    image: string;      // base64-encoded image
    rotation: number;   // -180 to 180 degrees (horizontal)
    tilt: number;       // -90 to 90 degrees (vertical)
    zoom: number;       // 0-100 (close-up effect, mapped to 0-10 for API)
    seed?: number;      // optional reproducibility seed
    numSteps?: number;  // optional, default 4
}

interface CameraAngleResponse {
    image: string;           // base64-encoded result
    prompt: string;          // generated prompt
    seed: number;            // seed used
    inference_time_ms: number;
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const MODAL_ENDPOINT = import.meta.env.VITE_MODAL_CAMERA_ENDPOINT || '';

// Timeout for API calls (5 minutes for cold start)
const API_TIMEOUT_MS = 5 * 60 * 1000;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Convert a URL or blob URL to a base64-encoded string
 */
async function urlToBase64(url: string): Promise<string> {
    // Already base64
    if (url.startsWith('data:image')) {
        return url;
    }

    try {
        // 受保护地址（/api/...）先换成带 Bearer 的 blob URL 再读取
        const response = await fetch(await resolveMediaUrl(url));
        const blob = await response.blob();
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    } catch (error) {
        console.error('[CameraAngle] Error converting URL to base64:', error);
        throw new Error('图片加载失败');
    }
}

/**
 * Fetch with timeout support
 */
async function fetchWithTimeout(
    url: string,
    options: RequestInit,
    timeout: number
): Promise<Response> {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);

    try {
        const response = await fetch(url, {
            ...options,
            signal: controller.signal
        });
        clearTimeout(id);
        return response;
    } catch (error: any) {
        clearTimeout(id);
        if (error.name === 'AbortError') {
            throw new Error('请求超时。服务器可能正在冷启动，请稍后重试。');
        }
        throw error;
    }
}

// ============================================================================
// CANVAS BACKEND FALLBACK（无专用镜头角度服务时走图生图）
// ============================================================================

/** 把旋转 / 俯仰角度翻译成拍摄机位指令 */
export function buildCameraAnglePrompt(rotation: number, tilt: number, zoom: number = 0): string {
    const moves: string[] = [];

    if (rotation !== 0) {
        moves.push(`镜头水平向${rotation > 0 ? '右' : '左'}环绕主体 ${Math.abs(Math.round(rotation))}°`);
    }
    if (tilt !== 0) {
        moves.push(
            tilt > 0
                ? `镜头抬高 ${Math.abs(Math.round(tilt))}°（俯视）`
                : `镜头压低 ${Math.abs(Math.round(tilt))}°（仰视）`
        );
    }
    if (zoom > 0) {
        moves.push(`镜头推近、主体更近的景别`);
    }

    return [
        '以这张照片为原图，只改变拍摄机位，生成同一场景的另一个角度：',
        moves.join('，') + '。',
        '必须保持主体人物的五官、发型、服装、姿态和身份完全一致，保持原来的光线、色调、材质与背景环境，',
        '只允许视角变化带来的透视变化；不要重新构图、不要添加或删除画面元素、不要改变画风。',
        'Change only the camera viewpoint of this photo (orbit around the subject and/or raise or lower the camera). ' +
        'Keep the same subject identity, pose, clothing, lighting, colors and background; do not restyle or add elements.',
    ].join('\n');
}

/**
 * 选一个后端真实存在的图像模型（镜头角度节点没有模型选择器）。
 * 目录取不到时返回 undefined，让后端用默认模型。
 */
async function pickImageModel(): Promise<string | undefined> {
    try {
        const catalog = await getCanvasModelCatalog();
        if (!catalog.imageFromApi || catalog.imageModels.length === 0) {
            return undefined;
        }
        const model = catalog.imageModels.find((item) => item.supportsImageToImage !== false)
            ?? catalog.imageModels[0];
        return model?.id;
    } catch {
        return undefined;
    }
}

/**
 * 走画布后端 `/api/v1/ai-canvas/images/generations` 的图生图。
 * `generateImage` 会把受保护的 `/api/...` 地址转成 `referenceUrls` 交给后端读回字节。
 */
async function generateViaCanvasBackend(
    imageUrl: string,
    rotation: number,
    tilt: number,
    zoom: number,
    aspectRatio?: string
): Promise<{ imageUrl: string; seed: number; inferenceTimeMs: number }> {
    const prompt = buildCameraAnglePrompt(rotation, tilt, zoom);
    const imageModel = await pickImageModel();
    console.log('[CameraAngle] 未配置 VITE_MODAL_CAMERA_ENDPOINT，回退到画布图生图:', { imageModel, prompt });

    const startTime = Date.now();
    const resultUrl = await generateImage({
        prompt,
        imageBase64: imageUrl,
        imageModel,
        aspectRatio: aspectRatio && aspectRatio !== 'Auto' ? aspectRatio : undefined,
    });

    return {
        imageUrl: resultUrl,
        seed: 0,
        inferenceTimeMs: Date.now() - startTime,
    };
}

// ============================================================================
// API FUNCTIONS
// ============================================================================

/**
 * Generate a camera-angle-adjusted version of an image.
 *
 * @param imageUrl - URL or base64 of the source image
 * @param rotation - Horizontal rotation in degrees (-180 to 180)
 * @param tilt - Vertical tilt in degrees (-90 to 90)
 * @param zoom - Zoom level (0-100, will be scaled to 0-10 for the Modal API)
 * @param aspectRatio - Optional output aspect ratio, defaults to the source ratio
 * @returns Promise with the resulting image URL
 */
export async function generateCameraAngle(
    imageUrl: string,
    rotation: number,
    tilt: number,
    zoom: number,
    aspectRatio?: string
): Promise<{ imageUrl: string; seed: number; inferenceTimeMs: number }> {
    // If no change, return original image
    if (rotation === 0 && tilt === 0 && zoom === 0) {
        console.log('[CameraAngle] No change requested, returning original');
        return { imageUrl, seed: 0, inferenceTimeMs: 0 };
    }

    // 没有专用镜头角度服务时，回退到画布后端的图生图能力
    if (!MODAL_ENDPOINT) {
        return generateViaCanvasBackend(imageUrl, rotation, tilt, zoom, aspectRatio);
    }

    console.log('[CameraAngle] Generating with:', { rotation, tilt, zoom });

    // Convert image to base64
    const imageBase64 = await urlToBase64(imageUrl);

    // Strip data URL prefix if present for API
    const base64Data = imageBase64.includes(',')
        ? imageBase64.split(',')[1]
        : imageBase64;

    // Build request
    const request: CameraAngleRequest = {
        image: base64Data,
        rotation,
        tilt,
        zoom: zoom / 10, // Scale 0-100 to 0-10 for API
    };

    console.log('[CameraAngle] Calling Modal API...');
    const startTime = Date.now();

    try {
        const response = await fetchWithTimeout(
            MODAL_ENDPOINT,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(request),
            },
            API_TIMEOUT_MS
        );

        if (!response.ok) {
            const errorText = await response.text();
            console.error('[CameraAngle] API error:', response.status, errorText);
        throw new Error(`镜头角度接口错误：${response.status} - ${errorText}`);
        }

        const result: CameraAngleResponse = await response.json();
        const totalTime = Date.now() - startTime;

        console.log('[CameraAngle] Success!', {
            inferenceTimeMs: result.inference_time_ms,
            totalTimeMs: totalTime,
            seed: result.seed
        });

        // Return as data URL
        return {
            imageUrl: `data:image/png;base64,${result.image}`,
            seed: result.seed,
            inferenceTimeMs: result.inference_time_ms
        };
    } catch (error: any) {
        console.error('[CameraAngle] Request failed:', error);
        throw error;
    }
}

/**
 * Check if the Modal endpoint is configured
 */
export function isEndpointConfigured(): boolean {
    return !!MODAL_ENDPOINT;
}
