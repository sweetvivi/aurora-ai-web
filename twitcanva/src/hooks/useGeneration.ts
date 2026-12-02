/**
 * useGeneration.ts
 * 
 * Custom hook for handling AI content generation (images and videos).
 * Manages generation state, API calls, and error handling.
 */

import type { Dispatch, SetStateAction } from 'react';
import { GenerateNodeOptions, NodeData, NodeType, NodeStatus } from '../types';
import { generateImage, submitVideoGeneration, waitForVideoTask } from '../services/generationService';
import { forgetPendingVideoTask, markVideoTaskRunningLocally, clearVideoTaskRunningLocally, rememberPendingVideoTask } from '../services/videoTaskRegistry';
import { generateLocalImage } from '../services/localModelService';
import { resolveMediaUrl } from '../services/apiClient';
import { createUuid } from '../utils/uuid';
import { getScaledNodeSize } from '../utils/nodeDimensions';
import { getClosestAspectRatio } from '../utils/aspectRatio';
import { buildVideoResultPatch } from '../utils/videoResultPatch';
import { normalizeImageGenerationCount } from '../utils/imageGenerationCount';
import { shouldDefaultToReferenceMode } from '../utils/videoReferenceMode';
import { useCanvasModelCatalog } from './useCanvasModelCatalog';

/** 参考图模式的绝对上限，和后端 DTO 的校验保持一致（xAI reference_to_video 上限 14 张） */
const MAX_REFERENCE_IMAGES = 14;

interface UseGenerationProps {
    nodes: NodeData[];
    updateNode: (id: string, updates: Partial<NodeData>) => void;
    setNodes: Dispatch<SetStateAction<NodeData[]>>;
}

export const useGeneration = ({ nodes, updateNode, setNodes }: UseGenerationProps) => {
    /*
     * 生成时也要知道模型能力：「一张图 + 文字」默认当参考图这件事，
     * 控件和请求两条路径必须用同一份模型目录判断，否则会出现界面显示参考图、
     * 实际却按首帧发出去的静默分歧。目录本身有模块级缓存，这里再取一次不会多发请求。
     */
    const { videoModels } = useCanvasModelCatalog();

    // ============================================================================
    // HELPERS
    // ============================================================================

    /**
     * Detect the actual aspect ratio of an image
     * @param imageUrl - URL or base64 of the image
     * @returns Promise with resultAspectRatio (exact) and aspectRatio (closest standard)
     */
    const getImageAspectRatio = async (imageUrl: string): Promise<{ resultAspectRatio: string; aspectRatio: string }> => {
        // 受保护地址需带 Bearer，先转成 blob URL，否则读取宽高会失败并回退默认比例。
        const resolvedUrl = await resolveMediaUrl(imageUrl);
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const resultAspectRatio = `${img.naturalWidth}/${img.naturalHeight}`;
                const aspectRatio = getClosestAspectRatio(img.naturalWidth, img.naturalHeight);
                resolve({ resultAspectRatio, aspectRatio });
            };
            img.onerror = () => {
                resolve({ resultAspectRatio: '16/9', aspectRatio: '16:9' });
            };
            img.src = resolvedUrl;
        });
    };

    // ============================================================================
    // GENERATION HANDLER
    // ============================================================================

    /**
     * Handles content generation for a node
     * Supports image and video generation with parent node chaining
     * 
     * @param id - ID of the node to generate content for
     */
    const handleGenerate = async (id: string, options: GenerateNodeOptions = {}) => {
        const node = nodes.find(n => n.id === id);
        if (!node) return;

        // Get prompts from connected TEXT nodes (if any)
        const getTextNodePrompts = (): string[] => {
            if (!node.parentIds) return [];
            return node.parentIds
                .map(pid => nodes.find(n => n.id === pid))
                .filter(n => n?.type === NodeType.TEXT && n.prompt)
                .map(n => n!.prompt);
        };

        // Combine prompts: TEXT node prompts + node's own prompt
        const textNodePrompts = getTextNodePrompts();
        const combinedPrompt = [...textNodePrompts, node.prompt].filter(Boolean).join('\n\n');

        // Check if prompt is required
        // For Kling frame-to-frame with both start and end frames, prompt is optional
        const isKlingFrameToFrame =
            node.type === NodeType.VIDEO &&
            node.videoModel?.startsWith('kling-') &&
            (node.parentIds && node.parentIds.length >= 2);

        if (!combinedPrompt && !isKlingFrameToFrame) return;

        updateNode(id, { status: NodeStatus.LOADING, generationStartTime: Date.now() });

        try {
            if (node.type === NodeType.IMAGE || node.type === NodeType.IMAGE_EDITOR) {
                // Collect reference images for multi-input generation. Existing results are
                // included so regenerating an image keeps its current image as an input.
                const imageBase64s: string[] = [];
                const addImageReference = (url?: string) => {
                    if (url && imageBase64s.length < 14 && !imageBase64s.includes(url)) {
                        imageBase64s.push(url);
                    }
                };

                addImageReference(node.resultUrl);

                // Get images from all direct parents (excluding TEXT nodes)
                if (node.parentIds && node.parentIds.length > 0) {
                    for (const parentId of node.parentIds) {
                        let currentId: string | undefined = parentId;

                        // Traverse up the chain to find an image source (skip TEXT nodes)
                        while (currentId && imageBase64s.length < 14) { // Gemini 3 Pro limit
                            const parent = nodes.find(n => n.id === currentId);
                            // Skip TEXT nodes - they provide prompts, not images
                            if (parent?.type === NodeType.TEXT) {
                                break;
                            }
                            if (parent?.resultUrl) {
                                addImageReference(parent.resultUrl);
                                break; // Found image for this parent chain
                            } else {
                                // Continue up this chain
                                currentId = parent?.parentIds?.[0];
                            }
                        }
                    }
                }

                // Add character reference URLs from storyboard nodes (for maintaining character consistency)
                if (node.characterReferenceUrls && node.characterReferenceUrls.length > 0) {
                    for (const charUrl of node.characterReferenceUrls) {
                        addImageReference(charUrl);
                    }
                }

                const requestCount = node.type === NodeType.IMAGE
                    ? normalizeImageGenerationCount(options.imageCount)
                    : 1;
                const requests = Array.from({ length: requestCount }, () => (
                    generateImage({
                        prompt: combinedPrompt,
                        aspectRatio: node.aspectRatio,
                        resolution: node.resolution,
                        imageBase64: imageBase64s.length > 0 ? imageBase64s : undefined,
                        imageModel: node.imageModel,
                        nodeId: id,
                        // Kling V1.5 reference settings
                        klingReferenceMode: node.klingReferenceMode,
                        klingFaceIntensity: node.klingFaceIntensity,
                        klingSubjectIntensity: node.klingSubjectIntensity
                    })
                ));
                const settledRequests = await Promise.allSettled(requests);
                const failedRequests = settledRequests.filter(
                    (result): result is PromiseRejectedResult => result.status === 'rejected'
                );
                const successfulResults = await Promise.all(
                    settledRequests
                        .filter((result): result is PromiseFulfilledResult<string> => result.status === 'fulfilled')
                        .map(async (result, index) => {
                            // Add cache-busting parameter so regenerated images refresh in the browser.
                            const resultUrl = `${result.value}?t=${Date.now()}-${index}`;
                            const { resultAspectRatio } = await getImageAspectRatio(resultUrl);
                            return { resultUrl, resultAspectRatio };
                        })
                );

                if (successfulResults.length === 0) {
                    throw failedRequests[0]?.reason || new Error('图片生成失败');
                }

                if (failedRequests.length > 0) {
                    console.warn(
                        `[Generation] ${failedRequests.length}/${requestCount} image requests failed.`,
                        failedRequests.map(result => result.reason)
                    );
                }

                const [primaryResult, ...additionalResults] = successfulResults;
                setNodes(previousNodes => {
                    const currentNode = previousNodes.find(candidate => candidate.id === id);
                    if (!currentNode) return previousNodes;

                    const parentNode = currentNode.parentIds?.length
                        ? previousNodes.find(candidate => candidate.id === currentNode.parentIds![0])
                        : undefined;
                    const updatedCurrentNode: NodeData = {
                        ...currentNode,
                        status: NodeStatus.SUCCESS,
                        resultUrl: primaryResult.resultUrl,
                        resultAspectRatio: primaryResult.resultAspectRatio,
                        errorMessage: undefined,
                        generationStartTime: undefined
                    };
                    const currentSize = getScaledNodeSize(updatedCurrentNode, parentNode);
                    const siblingX = updatedCurrentNode.x + currentSize.width + 100;
                    let siblingY = updatedCurrentNode.y + currentSize.height + 40;
                    const siblingNodes: NodeData[] = [];

                    additionalResults.forEach((result, index) => {
                        const siblingNode: NodeData = {
                            ...currentNode,
                            id: createUuid(),
                            x: siblingX,
                            y: siblingY,
                            status: NodeStatus.SUCCESS,
                            resultUrl: result.resultUrl,
                            resultAspectRatio: result.resultAspectRatio,
                            errorMessage: undefined,
                            generationStartTime: undefined,
                            title: currentNode.title
                                ? `${currentNode.title} ${index + 2}`
                                : undefined
                        };
                        siblingNodes.push(siblingNode);
                        siblingY += getScaledNodeSize(siblingNode, parentNode).height + 40;
                    });

                    return previousNodes
                        .map(candidate => candidate.id === id ? updatedCurrentNode : candidate)
                        .concat(siblingNodes);
                });


            } else if (node.type === NodeType.LOCAL_IMAGE_MODEL) {
                // --- LOCAL MODEL GENERATION ---
                // Check if model is selected
                if (!node.localModelId && !node.localModelPath) {
                    updateNode(id, {
                        status: NodeStatus.ERROR,
                errorMessage: '未选择本地模型，请先选择一个模型。'
                    });
                    return;
                }

                // Get parent images if any
                const imageBase64s: string[] = [];
                if (node.parentIds && node.parentIds.length > 0) {
                    for (const parentId of node.parentIds) {
                        const parent = nodes.find(n => n.id === parentId);
                        if (parent?.type !== NodeType.TEXT && parent?.resultUrl) {
                            imageBase64s.push(parent.resultUrl);
                        }
                    }
                }

                // Call local generation API
                const result = await generateLocalImage({
                    modelId: node.localModelId,
                    modelPath: node.localModelPath,
                    prompt: combinedPrompt,
                    aspectRatio: node.aspectRatio,
                    resolution: node.resolution || '512'
                });

                if (result.success && result.resultUrl) {
                    // Add cache-busting parameter
                    const resultUrl = `${result.resultUrl}?t=${Date.now()}`;

                    // Detect actual image dimensions
                    const { resultAspectRatio } = await getImageAspectRatio(resultUrl);

                    updateNode(id, {
                        status: NodeStatus.SUCCESS,
                        resultUrl,
                        resultAspectRatio,
                        errorMessage: undefined
                    });
                } else {
                    throw new Error(result.error || '本地模型生成失败');
                }

            } else if (node.type === NodeType.VIDEO) {
                // Get first parent image for video generation (start frame)
                let imageBase64: string | undefined;
                let lastFrameBase64: string | undefined;
                /** 参考图模式：按画布上的顺序（参考图 1、2…）一起送给模型 */
                let referenceImages: string[] | undefined;

                // Get non-TEXT parent nodes (image sources only)
                const imageParentIds = node.parentIds?.filter(pid => {
                    const parent = nodes.find(n => n.id === pid);
                    return parent?.type !== NodeType.TEXT;
                }) || [];

                /*
                 * 图片连接时有两种意图：
                 * - 首帧 / 首尾帧：图钉在时间轴上（开头，或开头 + 结尾）
                 * - 参考图：图当参考（人物 / 场景 / 风格），不锁首尾
                 * 具体走哪个由 `videoMode` 决定；「只连一张图默认参考图」这条规则
                 * 和控件共用 utils/videoReferenceMode，避免界面和请求各判一套。
                 * 参考图模式只认图片节点：视频节点是动作参考，送进 reference_images 上游也读不了。
                 */
                const imageOnlyParentIds = imageParentIds.filter(pid => {
                    const parent = nodes.find(n => n.id === pid);
                    return parent?.type === NodeType.IMAGE
                        || parent?.type === NodeType.LOCAL_IMAGE_MODEL;
                });

                // Check for frame-to-frame mode (explicit or auto-detected from 2+ image parents)
                const hasMultipleInputs = imageParentIds.length >= 2;
                const hasExplicitFrameInputs = node.frameInputs && node.frameInputs.length >= 2;

                // Motion Reference logic (Kling 2.6)
                let motionReferenceUrl: string | undefined;
                let isMotionControl = false;
                if (node.videoModel === 'kling-v2-6') {
                    // Find a parent video node that has a result
                    const videoParent = node.parentIds
                        ?.map(pid => nodes.find(n => n.id === pid))
                        .find(n => n?.type === NodeType.VIDEO && n.resultUrl);

                    if (videoParent) {
                        motionReferenceUrl = videoParent.resultUrl;
                        isMotionControl = true;
                    }
                }

                // 模型是否声明支持 reference2video：不支持时不能把图当参考图发出去
                const modelSupportsReference = Boolean(
                    videoModels.find(model => model.id === node.videoModel)?.supportsReferenceImages,
                );

                // 显式选了参考图，或命中「只连一张图」的默认；两种都至少要有 1 张图
                const isReferenceMode = !isMotionControl
                    && imageOnlyParentIds.length >= 1
                    && (node.videoMode === 'reference' || shouldDefaultToReferenceMode({
                        hasVideoParent: false,
                        videoMode: node.videoMode,
                        imageInputCount: imageOnlyParentIds.length,
                        modelSupportsReference,
                    }));

                // Only evaluate as frame-to-frame if NOT in motion control or reference mode
                const isFrameToFrame = !isMotionControl && !isReferenceMode
                    && (node.videoMode === 'frame-to-frame' || hasMultipleInputs || hasExplicitFrameInputs);

                if (isReferenceMode) {
                    /*
                     * 参考图可以是很多张（xAI 上限 14 张），所以不能只取 frameInputs 里排过序的那几条：
                     * frameInputs 是用户在画布上排好的顺序，之后新连进来的图不在里面，要按连接顺序补在末尾，
                     * 否则「连了 5 张只送 2 张」这种问题又要靠用户自己发现。
                     */
                    const orderedIds = [...(node.frameInputs ?? [])]
                        .sort((a, b) => (a.order === b.order ? 0 : a.order === 'start' ? -1 : 1))
                        .map(input => input.nodeId)
                        .filter(pid => imageOnlyParentIds.includes(pid));
                    imageOnlyParentIds.forEach(pid => {
                        if (!orderedIds.includes(pid)) orderedIds.push(pid);
                    });
                    referenceImages = orderedIds
                        .map(pid => nodes.find(n => n.id === pid)?.resultUrl)
                        .filter((url): url is string => Boolean(url))
                        .slice(0, MAX_REFERENCE_IMAGES);
                } else if (isFrameToFrame && imageParentIds.length >= 2) {
                    // Get start and end frames from frameInputs (if user reordered) or default order
                    const parent1 = nodes.find(n => n.id === imageParentIds[0]);
                    const parent2 = nodes.find(n => n.id === imageParentIds[1]);

                    // Check if user has explicitly set frame order
                    if (node.frameInputs && node.frameInputs.length >= 2) {
                        const startFrameInput = node.frameInputs.find(f => f.order === 'start');
                        const endFrameInput = node.frameInputs.find(f => f.order === 'end');

                        if (startFrameInput) {
                            const startNode = nodes.find(n => n.id === startFrameInput.nodeId);
                            if (startNode?.resultUrl) {
                                imageBase64 = startNode.resultUrl;
                            }
                        }

                        if (endFrameInput) {
                            const endNode = nodes.find(n => n.id === endFrameInput.nodeId);
                            if (endNode?.resultUrl) {
                                lastFrameBase64 = endNode.resultUrl;
                            }
                        }
                    } else {
                        // Default: first parent = start, second parent = end
                        if (parent1?.resultUrl) imageBase64 = parent1.resultUrl;
                        if (parent2?.resultUrl) lastFrameBase64 = parent2.resultUrl;
                    }
                } else if (imageParentIds.length > 0) {
                    // Standard mode or Motion Control: get character reference or first parent image
                    if (isMotionControl) {
                        // For Motion Control, look specifically for an IMAGE parent as character reference
                        const characterParent = node.parentIds
                            ?.map(pid => nodes.find(n => n.id === pid))
                            .find(n => n?.type === NodeType.IMAGE && n.resultUrl);

                        if (characterParent?.resultUrl) {
                            imageBase64 = characterParent.resultUrl;
                        }
                    } else {
                        // Standard mode: get first parent image or video last frame
                        // Use imageParentIds (filtered to exclude TEXT nodes) instead of raw parentIds
                        const parent = nodes.find(n => n.id === imageParentIds[0]);

                        if (parent?.type === NodeType.VIDEO && parent.lastFrame) {
                            // Use last frame from parent video
                            imageBase64 = parent.lastFrame;
                        } else if (parent?.resultUrl) {
                            // Use parent image directly
                            imageBase64 = parent.resultUrl;
                        }
                    }
                }

                /*
                 * 视频是异步任务：先提交拿 taskId，再轮询任务状态。
                 *
                 * 拿到 taskId 的第一时间就登记（`videoTaskRegistry`），因为画布
                 * iframe 随时可能被切页销毁 —— 登记晚一步，回来就只剩一个查不回来
                 * 的 loading 节点。轮询本身交给 `waitForVideoTask`，切页回来时
                 * `useGenerationRecovery` 会拿同一个 taskId 接着轮询。
                 */
                markVideoTaskRunningLocally(id);
                const submitted = await submitVideoGeneration({
                    prompt: combinedPrompt,
                    imageBase64,
                    lastFrameBase64,
                    referenceImages,
                    aspectRatio: node.aspectRatio,
                    resolution: node.resolution,
                    duration: node.videoDuration,
                    videoModel: node.videoModel,
                    motionReferenceUrl,
                    generateAudio: node.generateAudio, // For Kling 2.6 and Veo 3.1 native audio
                    nodeId: id
                });

                if (submitted.taskId) {
                    rememberPendingVideoTask({
                        nodeId: id,
                        taskId: submitted.taskId,
                        prompt: combinedPrompt
                    });
                }

                const rawResultUrl = submitted.url
                    ?? await waitForVideoTask(submitted.taskId as string);

                // 结果已落到节点，登记可以撤了；缓存戳 / 尾帧 / 画幅统一交给共用工具算
                forgetPendingVideoTask(id);
                clearVideoTaskRunningLocally(id);
                const resultPatch = await buildVideoResultPatch(rawResultUrl);

                updateNode(id, {
                    status: NodeStatus.SUCCESS,
                    ...resultPatch,
                    errorMessage: undefined // Clear any previous error
                });


            }
        } catch (error: any) {
            // 任务已经结束（失败 / 超时 / 抛错），别再让下次打开画布续跑它
            forgetPendingVideoTask(id);
            clearVideoTaskRunningLocally(id);

            // Handle errors
            const msg = error.toString().toLowerCase();
            let errorMessage = error.message || '生成失败';

            if (msg.includes('permission_denied') || msg.includes('403')) {
                errorMessage = '权限不足，请检查 API Key 配置。';
            } else if (msg.includes('unable to process input image') || msg.includes('invalid_argument')) {
                errorMessage = '输入图片不兼容。Veo 要求 JPEG 格式，且宽高比为 16:9 或 9:16。请更换图片，或不使用输入图片重新生成。';
            }

            updateNode(id, { status: NodeStatus.ERROR, errorMessage });
            console.error('Generation failed:', error);
        }
    };

    // ============================================================================
    // RETURN
    // ============================================================================

    return {
        handleGenerate
    };
};
