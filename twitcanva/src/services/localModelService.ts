/**
 * localModelService.ts
 * 
 * Frontend service for discovering and managing locally installed AI models.
 * Communicates with backend API to scan model directories and get GPU info.
 *
 * 后端只提供 `GET /api/v1/ai-canvas/local-models` 与
 * `POST /api/v1/ai-canvas/local-models/generate`；旧的 GPU / 目录扫描 / 架构注册表
 * 接口在本后端不存在，这里统一降级为空值，避免请求 404。
 */

import { apiJson, apiSend } from './apiClient';

/** 后端本地模型目录项 */
interface ApiLocalModel {
    id: string;
    name?: string;
    type?: string;
    description?: string;
}

function normalizeModelType(type?: string): LocalModel['type'] {
    switch ((type || '').toLowerCase()) {
        case 'video':
            return 'video';
        case 'lora':
            return 'lora';
        case 'controlnet':
            return 'controlnet';
        default:
            return 'image';
    }
}

// ============================================================================
// TYPES
// ============================================================================

/**
 * Represents a locally installed AI model
 */
export interface LocalModel {
    id: string;              // Unique identifier (based on file path hash)
    name: string;            // Display name (derived from filename)
    path: string;            // Absolute path to model file
    type: 'image' | 'video' | 'lora' | 'controlnet';
    size: number;            // File size in bytes
    sizeFormatted: string;   // Human-readable size (e.g., "2.5 GB")
    architecture?: string;   // Model architecture (e.g., 'sd15', 'sdxl', 'qwen')
    lastModified: string;    // ISO date string
}

/**
 * GPU information for hardware warnings
 */
export interface GpuInfo {
    available: boolean;
    name?: string;
    vramTotal?: number;      // VRAM in bytes
    vramFree?: number;       // Free VRAM in bytes
    cudaVersion?: string;
    sufficient: boolean;     // Whether GPU meets minimum requirements
    warning?: string;        // Warning message if GPU is insufficient
}

/**
 * Model directory configuration
 */
export interface ModelDirectories {
    checkpoints: string;
    loras: string;
    controlnet: string;
    video: string;
}

// ============================================================================
// API FUNCTIONS
// ============================================================================

/**
 * Fetches all locally installed models
 * @returns Promise<LocalModel[]> Array of discovered models
 */
export const getLocalModels = async (): Promise<LocalModel[]> => {
    try {
        const models = await apiJson<ApiLocalModel[]>('/local-models');
        return models.map((model) => ({
            id: model.id,
            name: model.name || model.id,
            path: '',
            type: normalizeModelType(model.type),
            size: 0,
            sizeFormatted: '-',
            architecture: model.type,
            lastModified: '',
        }));
    } catch (error) {
        console.error('Error fetching local models:', error);
        return [];
    }
};

/**
 * Fetches models filtered by type
 * @param type - The type of models to fetch
 * @returns Promise<LocalModel[]> Filtered array of models
 */
export const getLocalModelsByType = async (
    type: LocalModel['type']
): Promise<LocalModel[]> => {
    const models = await getLocalModels();
    return models.filter((model) => model.type === type);
};

/**
 * Fetches detailed info about a specific model
 * @param modelId - The model ID to get info for
 * @returns Promise<LocalModel | null> Model info or null if not found
 */
export const getModelInfo = async (modelId: string): Promise<LocalModel | null> => {
    // 后端没有单模型详情接口，从目录里查找。
    const models = await getLocalModels();
    return models.find((model) => model.id === modelId) ?? null;
};

/**
 * Fetches GPU information for hardware detection
 * @returns Promise<GpuInfo> GPU availability and capabilities
 */
export const getGpuInfo = async (): Promise<GpuInfo> => {
    // 后端没有 GPU 探测接口：不阻塞本地模型选择，交由后端生成时校验。
    return { available: false, sufficient: true };
};

/**
 * Refreshes the model cache (rescans directories)
 * @returns Promise<LocalModel[]> Updated array of models
 */
export const refreshLocalModels = async (): Promise<LocalModel[]> => {
    // 后端目录是实时读取的，没有缓存刷新接口；直接重新拉取。
    return getLocalModels();
};

/**
 * Model registry configuration
 */
export interface ModelRegistry {
    version: string;
    architectures: Record<string, ArchitectureConfig>;
    defaultArchitecture: string;
    detectionOrder: string[];
}

export interface ArchitectureConfig {
    name: string;
    pipeline: string;
    type: 'image' | 'video';
    supported: boolean;
    defaults: {
        steps?: number;
        guidance?: number;
        width?: number;
        height?: number;
        scheduler?: string;
    };
    resolutions?: Record<string, [number, number]>;
    note?: string;
}

/**
 * Fetches the full model registry
 * @returns Promise<ModelRegistry | null> Registry config or null if not available
 */
export const getModelRegistry = async (): Promise<ModelRegistry | null> => {
    // 后端未提供架构注册表接口。
    return null;
};

/**
 * Fetches configuration for a specific architecture
 * @param key - Architecture key (e.g., 'sd15', 'sdxl')
 * @returns Promise<ArchitectureConfig | null> Architecture config or null
 */
export const getArchitectureConfig = async (key: string): Promise<ArchitectureConfig | null> => {
    // 后端未提供架构配置接口。
    void key;
    return null;
};

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Formats file size to human-readable string
 * @param bytes - Size in bytes
 * @returns Formatted string (e.g., "2.5 GB")
 */
export const formatFileSize = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

/**
 * Gets a user-friendly model type label
 * @param type - The model type
 * @returns Display label
 */
export const getModelTypeLabel = (type: LocalModel['type']): string => {
    const labels: Record<LocalModel['type'], string> = {
        'image': '图片生成',
        'video': '视频生成',
        'lora': 'LoRA 适配器',
        'controlnet': 'ControlNet'
    };
    return labels[type] || type;
};

/**
 * Checks if a model meets minimum VRAM requirements
 * @param model - The model to check
 * @param availableVram - Available VRAM in bytes
 * @returns Whether the model can run
 */
export const canRunModel = (model: LocalModel, availableVram: number): boolean => {
    // Rough VRAM requirements by architecture
    const vramRequirements: Record<string, number> = {
        'sd15': 4 * 1024 * 1024 * 1024,      // 4 GB
        'sdxl': 8 * 1024 * 1024 * 1024,      // 8 GB
        'qwen': 12 * 1024 * 1024 * 1024,     // 12 GB
        'default': 6 * 1024 * 1024 * 1024    // 6 GB default
    };

    const required = vramRequirements[model.architecture || 'default'] || vramRequirements['default'];
    return availableVram >= required;
};

// ============================================================================
// GENERATION FUNCTIONS
// ============================================================================

/**
 * Generate image params for local model
 */
export interface GenerateLocalImageParams {
    modelId?: string;
    modelPath?: string;
    prompt: string;
    negativePrompt?: string;
    aspectRatio?: string;
    resolution?: string;
    steps?: number;
    guidanceScale?: number;
    seed?: number;
}

/**
 * Generate an image using a local model
 * @param params - Generation parameters
 * @returns Promise<{success: boolean, resultUrl?: string, error?: string}>
 */
export const generateLocalImage = async (params: GenerateLocalImageParams): Promise<{
    success: boolean;
    resultUrl?: string;
    error?: string;
    modelType?: string;
    device?: string;
}> => {
    try {
        // 后端只接受 { model, prompt, aspectRatio, resolution }，结果地址在 `url`。
        const result = await apiSend<{
            status?: string;
            url?: string;
            videoUrl?: string;
        }>('/local-models/generate', 'POST', {
            model: params.modelId || params.modelPath,
            prompt: params.prompt,
            aspectRatio: params.aspectRatio,
            resolution: params.resolution,
        });

        const resultUrl = result.url || result.videoUrl;
        if (!resultUrl) {
            return { success: false, error: '服务端未返回生成结果' };
        }
        return { success: true, resultUrl };
    } catch (error) {
        console.error('Error generating with local model:', error);
        return {
            success: false,
            error: (error as Error).message || '生成图片失败'
        };
    }
};
