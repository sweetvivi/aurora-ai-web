/**
 * NodeControls.tsx
 * 
 * Control panel for canvas nodes.
 * Handles prompt input, model selection, size/ratio settings, and generation button.
 * For Video nodes: includes Advanced Settings for frame-to-frame mode.
 */

import React, { useState, useRef, useEffect, useLayoutEffect, memo } from 'react';
import { Sparkles, Banana, Settings2, Check, ChevronDown, ChevronUp, GripVertical, Image as ImageIcon, Images, Film, Clock, Expand, Shrink, Monitor, Crop, HardDrive, AtSign } from 'lucide-react';
import { GenerateNodeOptions, NodeData, NodeStatus, NodeType } from '../../types';
import { OpenAIIcon, GoogleIcon, KlingIcon, HailuoIcon } from '../icons/BrandIcons';
import { useFaceDetection } from '../../hooks/useFaceDetection';
import { useCanvasModelCatalog } from '../../hooks/useCanvasModelCatalog';
import { groupModelsByProvider, providerLabel } from '../../services/modelCatalogService';
import { ChangeAnglePanel } from './ChangeAnglePanel';
import { LocalModel, getLocalModels } from '../../services/localModelService';
import {
    getRememberedImageGenerationCount,
    ImageGenerationCount,
    IMAGE_GENERATION_COUNT_OPTIONS,
    rememberImageGenerationCount
} from '../../utils/imageGenerationCount';
import { rememberImageModel } from '../../utils/imageModelMemory';
import { getFloatingUiScale } from '../../utils/floatingUiScale';
import { shouldDefaultToReferenceMode } from '../../utils/videoReferenceMode';

/**
 * 参考图模式下，模型没声明上限时最多送几张。xAI 的 reference_to_video 上限是 14 张
 * （grok-imagine-video-1.5），后端同样按 14 兜底，两边保持一致，避免前端放行后端拒。
 */
const DEFAULT_REFERENCE_LIMIT = 14;

/**
 * 提示词里 @ 出来的参考图叫什么。要换成上游那套写法（部分中转是「@图片1」）只改这里，
 * 选择器列出的标签和插入到提示词里的 token 会一起变。
 */
const REFERENCE_MENTION_PREFIX = '参考图';

/**
 * 当前模型一次能吃多少张参考图。优先用模型能力里声明的 maxReferenceImages，
 * 没声明就退回统一上限 —— 这个值决定画布上最多列几张、多出来的明确不送。
 */
const referenceImageLimit = (
    models: { id: string; maxReferenceImages?: number }[] | undefined,
    modelId?: string,
): number => {
    const model = models?.find(m => m.id === modelId) ?? models?.[0];
    const declared = model?.maxReferenceImages;
    return typeof declared === 'number' && declared > 0 ? declared : DEFAULT_REFERENCE_LIMIT;
};

/**
 * 光标前那个 @ 是不是「引用锚点」—— 是就返回它的下标，不是返回 -1。
 *
 * 判断只看两件事：
 * 1. @ 前面不能是字母 / 数字 / 邮箱常见符号。否则 `a@b.com`、`@username` 敲到一半就弹列表；
 * 2. @ 到光标之间不能有空白。有空白说明这个 @ 已经写完了，光标在后面的新词里。
 *
 * 注意不能要求「@ 前面必须是空白」：中文里用户就是贴着前一个字打 @（「在@」），
 * 那样第二个、第三个 @ 永远弹不出来 —— 第一个 @ 在句首所以看起来正常，很容易误判成正常行为。
 */
function findMentionAnchor(value: string, caret: number): number {
    const atIndex = value.lastIndexOf('@', caret - 1);
    if (atIndex === -1) {
        return -1;
    }
    const charBefore = atIndex > 0 ? value[atIndex - 1] : '';
    if (/[A-Za-z0-9._+-]/.test(charBefore)) {
        return -1;
    }
    if (/\s/.test(value.slice(atIndex + 1, caret))) {
        return -1;
    }
    return atIndex;
}

interface NodeControlsProps {
    data: NodeData;
    inputUrl?: string;
    isLoading: boolean;
    isSuccess: boolean;
    connectedImageNodes?: { id: string; url: string; type?: NodeType }[]; // Connected parent nodes
    onUpdate: (id: string, updates: Partial<NodeData>) => void;
    onGenerate: (id: string, options?: GenerateNodeOptions) => void;
    onChangeAngleGenerate?: (nodeId: string) => void;
    onSelect: (id: string) => void;
    zoom: number;
    canvasTheme?: 'dark' | 'light';
}

const IMAGE_RATIOS = [
    "Auto", "1:1", "9:16", "16:9", "3:4", "4:3", "3:2", "2:3", "5:4", "4:5", "21:9"
];

const VIDEO_RESOLUTIONS = [
    "Auto", "1080p", "768p", "720p", "512p"
];

// Video durations in seconds
const VIDEO_DURATIONS = [5, 6, 8, 10];

// Video model versions with metadata
// supportsTextToVideo: Can generate video from text prompt only
// supportsImageToVideo: Can use a single input image (start frame)
// supportsMultiImage: Can use multiple input images (frame-to-frame)
// durations: Supported video durations in seconds
// resolutions: Supported resolutions (model-specific)
// aspectRatios: Supported aspect ratios (most video models support 16:9 and 9:16)
const VIDEO_ASPECT_RATIOS = ["16:9", "9:16"];

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Build a prompt that includes angle transformation instructions
 * for generating the image from a different viewing angle
 */
function buildAnglePrompt(
    basePrompt: string,
    settings: { rotation: number; tilt: number; scale: number; wideAngle: boolean }
): string {
    const parts: string[] = [];

    // Base instruction
    parts.push('请从不同的镜头角度重新生成同一张图片。');

    // Rotation (horizontal)
    if (settings.rotation !== 0) {
        const direction = settings.rotation > 0 ? '右侧' : '左侧';
        parts.push(`镜头已向${direction}旋转 ${Math.abs(settings.rotation)}°。`);
    }

    // Tilt (vertical)
    if (settings.tilt !== 0) {
        const direction = settings.tilt > 0 ? '仰视' : '俯视';
        parts.push(`镜头已${direction}倾斜 ${Math.abs(settings.tilt)}°。`);
    }

    // Scale
    if (settings.scale !== 0) {
        if (settings.scale > 50) {
            parts.push('镜头更靠近被摄主体。');
        } else if (settings.scale < 50 && settings.scale > 0) {
            parts.push('镜头略微靠近被摄主体。');
        }
    }

    // Wide-angle lens
    if (settings.wideAngle) {
        parts.push('使用广角镜头视角，画面边缘可见畸变。');
    }

    // Add original prompt context if provided
    if (basePrompt.trim()) {
        parts.push(`原始场景描述：${basePrompt}`);
    }

    return parts.join(' ');
}

const NodeControlsComponent: React.FC<NodeControlsProps> = ({
    data,
    inputUrl,
    isLoading,
    isSuccess,
    connectedImageNodes = [],
    onUpdate,
    onGenerate,
    onChangeAngleGenerate,
    onSelect,
    zoom,
    canvasTheme = 'dark'
}) => {
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [showSizeDropdown, setShowSizeDropdown] = useState(false);
    const [showAspectRatioDropdown, setShowAspectRatioDropdown] = useState(false);
    const [showDurationDropdown, setShowDurationDropdown] = useState(false);
    /*
     * 时长滑块的拖动中间值（秒）。也用来判断「正在拖」以触发滑块和气泡的动效。
     * 拖动过程中只更新它、不写节点数据：滑一下会连发几十次 onUpdate，画布要跟着整体重渲染。
     * 松手（pointerup / 键盘抬起 / 面板关闭）时才把最终值落进节点。
     */
    const [durationDraftSeconds, setDurationDraftSeconds] = useState<number | null>(null);
    const [durationDragging, setDurationDragging] = useState(false);
    /*
     * 时长气泡的对位尺寸（px）。
     * 气泡要「钉在 thumb 正下方、箭头对准 thumb 圆心」，而 thumb 的像素位置取决于
     * 轨道宽度，气泡往两端挪时又会被面板边缘夹住 —— 纯 CSS 的百分比和 clamp 里
     * 各自的 100% 指向不同元素，算不出「箭头相对气泡该偏多少」。所以量一次实际宽度，
     * 后面全用像素算。
     */
    const durationTrackRef = useRef<HTMLInputElement>(null);
    const durationBubbleRef = useRef<HTMLDivElement>(null);
    const [durationTrackWidth, setDurationTrackWidth] = useState(0);
    const [durationBubbleWidth, setDurationBubbleWidth] = useState(0);
    const [showResolutionDropdown, setShowResolutionDropdown] = useState(false);
    const [showModelDropdown, setShowModelDropdown] = useState(false);
    const [showImageCountDropdown, setShowImageCountDropdown] = useState(false);
    const [imageGenerationCount, setImageGenerationCount] = useState<ImageGenerationCount>(
        getRememberedImageGenerationCount
    );
    const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
    const [localPrompt, setLocalPrompt] = useState(data.prompt || '');
    // 参考图模式下的 @ 选择器：filter 是 @ 后面已经敲的字，startPos 是 @ 在文本里的下标
    const [showMentionPicker, setShowMentionPicker] = useState(false);
    const [mentionFilter, setMentionFilter] = useState('');
    const [mentionIndex, setMentionIndex] = useState(0);
    const [mentionStartPos, setMentionStartPos] = useState(0);
    const promptRef = useRef<HTMLTextAreaElement>(null);
    const mentionPickerRef = useRef<HTMLDivElement>(null);
    // 提示词正文的彩色文字层：textarea 负责输入，这一层负责把 @参考图N 画成绿色
    const promptHighlightRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const aspectRatioDropdownRef = useRef<HTMLDivElement>(null);
    const durationDropdownRef = useRef<HTMLDivElement>(null);
    // 拖动中间值的镜像：面板关闭（点击外部）时要在事件回调里读到最新值，不能依赖 state 闭包
    const durationDraftRef = useRef<number | null>(null);
    const resolutionDropdownRef = useRef<HTMLDivElement>(null);
    const modelDropdownRef = useRef<HTMLDivElement>(null);
    const imageCountDropdownRef = useRef<HTMLDivElement>(null);
    const updateTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const lastSentPromptRef = useRef<string | undefined>(data.prompt); // Track what we sent

    // 模型目录来自后端 /api/v1/models，视频目录为空时回退到内置常量
    const {
        imageModels,
        videoModels,
        isLoading: isLoadingModelCatalog,
        videoFromApi,
    } = useCanvasModelCatalog();

    // Local model state for LOCAL_IMAGE_MODEL and LOCAL_VIDEO_MODEL nodes
    const [localModels, setLocalModels] = useState<LocalModel[]>([]);
    const [isLoadingLocalModels, setIsLoadingLocalModels] = useState(false);
    const isLocalModelNode = data.type === NodeType.LOCAL_IMAGE_MODEL || data.type === NodeType.LOCAL_VIDEO_MODEL;

    // Fetch local models when node is a local model type
    useEffect(() => {
        if (!isLocalModelNode) return;

        const fetchModels = async () => {
            setIsLoadingLocalModels(true);
            try {
                const models = await getLocalModels();
                // Filter based on node type
                const filtered = data.type === NodeType.LOCAL_VIDEO_MODEL
                    ? models.filter(m => m.type === 'video')
                    : models.filter(m => m.type === 'image' || m.type === 'lora' || m.type === 'controlnet');
                setLocalModels(filtered);
            } catch (error) {
                console.error('Error fetching local models:', error);
            } finally {
                setIsLoadingLocalModels(false);
            }
        };
        fetchModels();
    }, [isLocalModelNode, data.type]);

    // Face detection hook for Kling V1.5 Face mode
    const { detectFaces, isModelLoaded: isFaceModelLoaded } = useFaceDetection();

    // Trigger face detection when Face mode is selected
    useEffect(() => {
        const runFaceDetection = async () => {
            if (
                data.klingReferenceMode === 'face' &&
                data.faceDetectionStatus === 'loading' &&
                connectedImageNodes?.[0]?.url &&
                isFaceModelLoaded
            ) {
                try {
                    const faces = await detectFaces(connectedImageNodes[0].url);
                    onUpdate(data.id, {
                        detectedFaces: faces,
                        faceDetectionStatus: faces.length > 0 ? 'success' : 'error'
                    });
                } catch (err) {
                    console.error('Face detection failed:', err);
                    onUpdate(data.id, { detectedFaces: [], faceDetectionStatus: 'error' });
                }
            }
        };
        runFaceDetection();
    }, [data.klingReferenceMode, data.faceDetectionStatus, connectedImageNodes, isFaceModelLoaded, detectFaces, onUpdate, data.id]);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setShowSizeDropdown(false);
            }
            if (aspectRatioDropdownRef.current && !aspectRatioDropdownRef.current.contains(event.target as Node)) {
                setShowAspectRatioDropdown(false);
            }
            if (durationDropdownRef.current && !durationDropdownRef.current.contains(event.target as Node)) {
                setShowDurationDropdown(false);
            }
            if (modelDropdownRef.current && !modelDropdownRef.current.contains(event.target as Node)) {
                setShowModelDropdown(false);
            }
            if (resolutionDropdownRef.current && !resolutionDropdownRef.current.contains(event.target as Node)) {
                setShowResolutionDropdown(false);
            }
            if (imageCountDropdownRef.current && !imageCountDropdownRef.current.contains(event.target as Node)) {
                setShowImageCountDropdown(false);
            }
            if (mentionPickerRef.current && !mentionPickerRef.current.contains(event.target as Node)) {
                setShowMentionPicker(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Sync local prompt with data.prompt ONLY when it changes externally (not from our own update)
    useEffect(() => {
        if (data.prompt !== lastSentPromptRef.current) {
            setLocalPrompt(data.prompt || '');
            lastSentPromptRef.current = data.prompt;
        }
    }, [data.prompt]);

    // Cleanup timeout on unmount
    useEffect(() => {
        return () => {
            if (updateTimeoutRef.current) {
                clearTimeout(updateTimeoutRef.current);
            }
        };
    }, []);

    // Auto-open Advanced Settings when:
    // 1. 2+ images are connected to a video node (frame-to-frame)
    // 2. Kling 2.6 with an input image (has audio toggle)
    useEffect(() => {
        if (data.type === NodeType.VIDEO) {
            const shouldAutoExpand = connectedImageNodes.length >= 2 ||
                (data.videoModel === 'kling-v2-6' && connectedImageNodes.length > 0);
            if (shouldAutoExpand) {
                setShowAdvanced(true);
            }
        }
    }, [data.type, connectedImageNodes.length, data.videoModel]);

    // Handle prompt change with debounce
    const handlePromptChange = (value: string) => {
        setLocalPrompt(value); // Update local state immediately for responsive typing
        lastSentPromptRef.current = value; // Track that we're about to send this

        // Debounce the parent update
        if (updateTimeoutRef.current) {
            clearTimeout(updateTimeoutRef.current);
        }
        updateTimeoutRef.current = setTimeout(() => {
            onUpdate(data.id, { prompt: value });
        }, 300); // 300ms debounce - increased for smoother typing
    };

    const handleSizeSelect = (value: string) => {
        if (data.type === NodeType.VIDEO) {
            onUpdate(data.id, { resolution: value });
        } else {
            onUpdate(data.id, { aspectRatio: value });
        }
        setShowSizeDropdown(false);
    };

    const handleAspectRatioSelect = (value: string) => {
        onUpdate(data.id, { aspectRatio: value });
        setShowAspectRatioDropdown(false);
    };

    const handleImageCountSelect = (value: ImageGenerationCount) => {
        setImageGenerationCount(rememberImageGenerationCount(value));
        setShowImageCountDropdown(false);
    };

    const handleVideoModeChange = (mode: 'frame-to-frame' | 'reference') => {
        // 切模式要重算列表：首尾帧只认两张，参考图模式把连进来的图按顺序全带上（受模型上限约束）
        const limit = mode === 'reference'
            ? referenceImageLimit(videoModels, data.videoModel)
            : 2;
        const orderedIds = (data.frameInputs ?? [])
            .map(input => input.nodeId)
            .filter(id => connectedImageNodes.some(node => node.id === id));
        // 没排过序的节点补在后面：顺序与画布上连线顺序一致
        connectedImageNodes.forEach(node => {
            if (!orderedIds.includes(node.id)) orderedIds.push(node.id);
        });
        const initialFrameInputs = orderedIds.slice(0, limit).map((nodeId, idx) => ({
            nodeId,
            // 首尾帧用 start/end 表达先后；参考图模式的先后由数组顺序决定，order 只占位
            order: (mode === 'reference' || idx === 0 ? 'start' : 'end') as 'start' | 'end'
        }));
        onUpdate(data.id, { videoMode: mode, frameInputs: initialFrameInputs });
    };

    const handleFrameReorder = (fromIndex: number, toIndex: number) => {
        if (fromIndex === toIndex) return;

        const referenceMode = data.videoMode === 'reference';
        const limit = referenceMode
            ? referenceImageLimit(videoModels, data.videoModel)
            : 2;

        const orderedIds = (data.frameInputs ?? [])
            .map(input => input.nodeId)
            .filter(id => connectedImageNodes.some(node => node.id === id));
        connectedImageNodes.forEach(node => {
            if (!orderedIds.includes(node.id)) orderedIds.push(node.id);
        });

        const visible = orderedIds.slice(0, limit);
        if (fromIndex < 0 || toIndex < 0 || fromIndex >= visible.length || toIndex >= visible.length) return;

        // 拖动是「换位置」而不是「换首尾标注」：参考图可能十几张，只翻转 start/end 表达不了
        const [moved] = visible.splice(fromIndex, 1);
        visible.splice(toIndex, 0, moved);

        onUpdate(data.id, {
            frameInputs: visible.map((nodeId, idx) => ({
                nodeId,
                order: (referenceMode || idx === 0 ? 'start' : 'end') as 'start' | 'end'
            }))
        });
    };

    const currentSizeLabel = (data.type === NodeType.VIDEO || data.type === NodeType.LOCAL_VIDEO_MODEL)
        ? (data.resolution || "Auto")
        : (data.aspectRatio || "Auto");

    const selectedImageModel = imageModels.find(m => m.id === data.imageModel);
    const currentImageModel = selectedImageModel ?? (data.imageModel ? {
        id: data.imageModel,
        name: data.imageModel,
        provider: 'other',
        supportsImageToImage: true,
        supportsMultiImage: true,
        resolutions: imageModels[0]?.resolutions || [],
        aspectRatios: imageModels[0]?.aspectRatios || IMAGE_RATIOS,
    } : imageModels[0]);

    // For image nodes, use model-specific aspect ratios (sizeOptions for video computed later with availableResolutions)
    const currentImageModelForRatios = currentImageModel;
    const imageAspectRatioOptions = currentImageModelForRatios?.aspectRatios || IMAGE_RATIOS;
    const isVideoNode = data.type === NodeType.VIDEO || data.type === NodeType.LOCAL_VIDEO_MODEL;
    const isImageNode = data.type === NodeType.IMAGE || data.type === NodeType.LOCAL_IMAGE_MODEL;
    const supportsImageGenerationCount = data.type === NodeType.IMAGE;
    const hasConnectedImages = connectedImageNodes.length > 0;

    // Video model selection logic
    const currentVideoModel = videoModels.find(m => m.id === data.videoModel) || videoModels[0];
    const isFrameToFrame = data.videoMode === 'frame-to-frame';

    // Determine video generation mode based on inputs and settings
    // 1. Motion Control: If any parent is a video node
    // 2. Reference: 图当参考（用户显式选了参考图模式，或只连一张图时的默认）
    // 3. Frame-to-Frame: 两张及以上图片
    // 4. Image-to-Video: 一张图当首帧，或 inputUrl（上一段的尾帧）
    // 5. Text-to-Video: Otherwise
    const hasVideoParent = connectedImageNodes.some(n => n.type === NodeType.VIDEO);
    const imageInputCount = connectedImageNodes.filter(n => n.type === NodeType.IMAGE).length;

    // 参考图模式只在目录里存在支持 reference2video 的模型时出现，否则切了也生成不了
    const referenceModeAvailable = videoModels.some(model => model.supportsReferenceImages);
    // 当前模型自己支不支持参考图：不支持时硬切过去只会被上游忽略，还可能被下面那个
    // 「当前模型不在可用列表里」的 effect 顺手换掉用户刚选的模型。
    // 新建节点还没写 videoModel 时（addNode 不带这个字段），先看目录里有没有能用的模型：
    // 命中默认后 videoMode 变成参考图，下面的自动选型就会挑一个支持参考图的模型补上。
    const referenceCapableModel = data.videoModel
        ? currentVideoModel
        : videoModels.find(model => model.supportsReferenceImages);
    const currentModelSupportsReference = Boolean(referenceCapableModel?.supportsReferenceImages);
    // 一张图也默认当参考图：图在画布上基本都是素材（人设 / 场景 / 画风），
    // 想要「从这张图开始动」的用户可以点控制条上的「首帧」切回去
    const isReferenceMode = (data.videoMode === 'reference' || shouldDefaultToReferenceMode({
        hasVideoParent,
        videoMode: data.videoMode,
        imageInputCount,
        modelSupportsReference: currentModelSupportsReference,
    })) && imageInputCount >= 1 && referenceModeAvailable;

    const videoGenerationMode = hasVideoParent ? 'motion-control'
        : isReferenceMode ? 'reference-to-video'
            // 一张图即使带了 videoMode='frame-to-frame' 也只是「首帧」，不是首尾帧；
            // 首尾帧至少得有两张图，否则模型列表会按 supportsMultiImage 过滤，把图生视频的模型全滤掉
            : (imageInputCount >= 2) ? 'frame-to-frame'
                : (inputUrl || imageInputCount > 0) ? 'image-to-video'
                    : 'text-to-video';

    /*
     * 只连一张图时默认把模式写成参考图，让界面和后面真正发出去的请求对得上。
     *
     * 判定本身在 utils/videoReferenceMode 里，生成流程读的是同一个函数：
     * 只要 videoMode 还空着、且模型支持参考图，就替用户选好；
     * 用户点过「首帧」之后 videoMode 已有值，这里不会再把他的选择改回去。
     */
    useEffect(() => {
        if (data.type !== NodeType.VIDEO) return;
        if (data.videoMode) return;
        const shouldDefault = shouldDefaultToReferenceMode({
            hasVideoParent,
            videoMode: data.videoMode,
            imageInputCount,
            modelSupportsReference: currentModelSupportsReference,
        });
        if (!shouldDefault) return;
        onUpdate(data.id, { videoMode: 'reference' });
    }, [
        data.type, data.id, data.videoMode, hasVideoParent, imageInputCount,
        currentModelSupportsReference, onUpdate,
    ]);

    // Filter video models based on mode
    const availableVideoModels = videoModels.filter(model => {
        if (videoGenerationMode === 'motion-control') return model.id === 'kling-v2-6'; // Only Kling 2.6 for now
        if (videoGenerationMode === 'text-to-video') return model.supportsTextToVideo;
        if (videoGenerationMode === 'image-to-video') return model.supportsImageToVideo;
        if (videoGenerationMode === 'reference-to-video') return Boolean(model.supportsReferenceImages);
        return model.supportsMultiImage; // frame-to-frame
    });

    // Auto-select first available video model when current is no longer valid
    useEffect(() => {
        if (data.type !== NodeType.VIDEO) return;
        /*
         * 目录没从接口拿到时，这里是内置兜底列表（veo / kling / hailuo），
         * 里面没有 grok 这类后台新增模型。拿它当"可用模型"去覆盖用户的选择，
         * 会把节点上已经选好的 grok 悄悄改成 veo —— 表现为「改完代码后 Grok 没了」。
         * 兜底期间保持用户原选择不动，等目录拉回来自然恢复。
         */
        if (!videoFromApi) return;

        const isCurrentModelAvailable = availableVideoModels.some(m => m.id === data.videoModel);
        if (!isCurrentModelAvailable && availableVideoModels.length > 0) {
            onUpdate(data.id, { videoModel: availableVideoModels[0].id });
        }
    }, [videoGenerationMode, data.videoModel, data.type, data.id, availableVideoModels, onUpdate, videoFromApi]);

    const handleVideoModelChange = (modelId: string) => {
        const newModel = videoModels.find(m => m.id === modelId);
        const updates: Partial<typeof data> = { videoModel: modelId };

        // 换模型后时长要落在新模型的区间里；区间内的任意整数秒（滑块 1 秒步进）都保留
        if (newModel?.durations?.length && typeof data.videoDuration === 'number') {
            const min = Math.min(...newModel.durations);
            const max = Math.max(...newModel.durations);
            if (data.videoDuration < min || data.videoDuration > max) {
                updates.videoDuration = min;
            }
        }

        // Reset resolution if current resolution is not supported by new model
        // Normalize to lowercase for comparison
        if (newModel?.resolutions && data.resolution) {
            const currentRes = data.resolution.toLowerCase();
            const supportedRes = newModel.resolutions.map(r => r.toLowerCase());
            if (!supportedRes.includes(currentRes)) {
                updates.resolution = newModel.resolutions[0];
            }
        }

        onUpdate(data.id, updates);
        setShowModelDropdown(false);
    };

    /*
     * 时长范围 = 模型声明的 durations 的「最小 / 最大」。
     * 滑块两端就取这两个值，所以范围永远跟着模型走 ——
     * veo 是 4~8、grok 是 5~15、海螺只有 5 秒（此时滑块禁用）。
     * 中间按 1 秒一档连续可调（用户要求「一秒一停」），不再只停在声明的那几个档位上。
     */
    const availableDurations = Array.from(
        new Set((currentVideoModel?.durations || []).filter(d => Number.isFinite(d) && d > 0)),
    ).sort((a, b) => a - b);
    if (availableDurations.length === 0) availableDurations.push(...VIDEO_DURATIONS);

    const durationMin = availableDurations[0];
    const durationMax = availableDurations[availableDurations.length - 1];
    // 只有一档的模型（海螺 5s）没有可滑动的区间
    const durationSliderDisabled = durationMax <= durationMin;

    const currentDuration = data.videoDuration || durationMin;
    /** 超出模型范围的老数据先夹回区间，避免滑块跑到头还显示越界秒数 */
    const clampDuration = (value: number) =>
        Math.min(durationMax, Math.max(durationMin, Math.round(value)));

    /**
     * 把控件上「看起来已选中」的时长写进节点。
     *
     * 新建视频节点时 `addNode` 不带 `videoDuration`，而这里用 `|| availableDurations[0]` 兜底显示，
     * 于是界面上明明写着 5s，节点数据里却是 undefined：生成时 `duration: undefined` 会被
     * JSON.stringify 丢掉，后端就当没传，上游按自己的默认档位出片（常见是 8s）。
     * 时长以控件展示为准，落数据才能保证「看到的就是发出去的」。
     */
    useEffect(() => {
        if (data.type !== NodeType.VIDEO) return;
        // 模型还没进目录（例如目录仍在加载）时不要动节点：此时没有可信的档位表。
        if (!currentVideoModel) return;
        if (availableDurations.length === 0) return;
        // 区间内任意整数秒都是合法值（滑块按 1 秒步进），只有越界才拉回最小档
        if (
            typeof data.videoDuration === 'number' &&
            data.videoDuration >= durationMin &&
            data.videoDuration <= durationMax
        ) {
            return;
        }
        onUpdate(data.id, { videoDuration: durationMin });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentVideoModel, data.id, data.type, data.videoDuration, onUpdate, durationMin, durationMax]);

    // Get available resolutions for current model (considering duration for models with durationResolutionMap)
    const getAvailableResolutions = () => {
        const model = currentVideoModel as any;
        if (!model) return VIDEO_RESOLUTIONS;
        if (model.durationResolutionMap && currentDuration) {
            return model.durationResolutionMap[currentDuration] || model.resolutions || VIDEO_RESOLUTIONS;
        }
        return model.resolutions || VIDEO_RESOLUTIONS;
    };
    const availableResolutions = getAvailableResolutions();

    // sizeOptions: For video nodes use model-specific resolutions, for image nodes use aspect ratios
    const sizeOptions = (data.type === NodeType.VIDEO || data.type === NodeType.LOCAL_VIDEO_MODEL)
        ? availableResolutions
        : imageAspectRatioOptions;

    const handleDurationChange = (duration: number) => {
        const model = currentVideoModel as any;
        const updates: Partial<typeof data> = { videoDuration: duration };

        // If model has duration-specific resolutions, reset resolution if needed
        if (model.durationResolutionMap) {
            const allowedResolutions = model.durationResolutionMap[duration] || model.resolutions;
            if (data.resolution && !allowedResolutions.includes(data.resolution.toLowerCase())) {
                updates.resolution = allowedResolutions[0];
            }
        }

        onUpdate(data.id, updates);
        // 面板不在这里关：滑块松手后通常还要微调，关闭交给点击外部 / 再点一次按钮
    };

    /* ── 时长滑块 ─────────────────────────────────────────────────────────
     * 滑块直接在「秒」上滑：min / max 取模型声明的最小 / 最大时长，step=1（一秒一停）。
     * 两侧只写这两个边界值，当前值放在跟随滑块的气泡里。
     */
    const durationValue = clampDuration(durationDraftSeconds ?? currentDuration);
    const durationPercent = durationMax > durationMin
        ? ((durationValue - durationMin) / (durationMax - durationMin)) * 100
        : 0;

    /*
     * 气泡对位：把 thumb 的圆心换算成像素，再让气泡中心尽量压在圆心正上方。
     *
     * 为什么不用纯 CSS：气泡往两端挪时会被面板边缘夹住（clamp），夹住之后气泡中心
     * 就不再等于 thumb 位置，而小三角是相对气泡定位的 —— 它得知道「偏多少」才能
     * 重新对准。这段差值里同时有容器的百分比和气泡自身的百分比，CSS 的 calc 里
     * 两个 100% 指向不同元素，算不出来，只能量出实际宽度后用像素算。
     */
    useLayoutEffect(() => {
        if (!showDurationDropdown) return;
        const measure = () => {
            const track = durationTrackRef.current?.offsetWidth ?? 0;
            const bubble = durationBubbleRef.current?.offsetWidth ?? 0;
            setDurationTrackWidth(prev => (prev === track ? prev : track));
            setDurationBubbleWidth(prev => (prev === bubble ? prev : bubble));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        if (durationTrackRef.current) observer.observe(durationTrackRef.current);
        if (durationBubbleRef.current) observer.observe(durationBubbleRef.current);
        return () => observer.disconnect();
    }, [showDurationDropdown]);

    /** thumb 半径，对应 index.css 里 14px 的圆点 */
    const DURATION_THUMB_RADIUS = 7;

    // thumb 圆心：圆点在轨道内可移动的区间是 [半径, 轨道宽 - 半径]
    const durationThumbX = durationTrackWidth > 0
        ? DURATION_THUMB_RADIUS + (durationTrackWidth - DURATION_THUMB_RADIUS * 2) * (durationPercent / 100)
        : null;

    // 气泡中心：能贴住 thumb 就贴住，超出面板时夹回来（此时小三角单独偏出去对准 thumb）
    const durationBubbleLeft = durationThumbX !== null && durationBubbleWidth > 0
        ? (() => {
            const half = durationBubbleWidth / 2;
            const lo = Math.min(half, durationTrackWidth / 2);
            const hi = Math.max(durationTrackWidth - half, lo);
            return Math.min(Math.max(durationThumbX, lo), hi);
        })()
        : null;

    // 小三角在气泡内的横坐标 = thumb 圆心 - 气泡左边缘（气泡被夹住时它就贴着边缘）
    const durationArrowLeft = durationThumbX !== null && durationBubbleLeft !== null
        ? durationThumbX - (durationBubbleLeft - durationBubbleWidth / 2)
        : null;

    /** 拖动中：只改本地显示，不动节点数据 */
    const previewDuration = (seconds: number) => {
        const next = clampDuration(seconds);
        durationDraftRef.current = next;
        setDurationDraftSeconds(next);
    };

    /** 松手 / 关闭面板：把最终秒数写进节点 */
    const commitDuration = (seconds?: number) => {
        const target = typeof seconds === 'number' ? seconds : durationDraftRef.current;
        durationDraftRef.current = null;
        setDurationDraftSeconds(null);
        setDurationDragging(false);
        if (target === null || target === undefined) return;
        const next = clampDuration(target);
        if (next === data.videoDuration) return;
        handleDurationChange(next);
    };

    // 面板关闭（点外部 / 再点按钮）时补提交：拖动后直接点别处，值不能丢
    useEffect(() => {
        if (showDurationDropdown) return;
        if (durationDraftRef.current === null) return;
        const seconds = durationDraftRef.current;
        durationDraftRef.current = null;
        setDurationDraftSeconds(null);
        setDurationDragging(false);
        const next = clampDuration(seconds);
        if (next === data.videoDuration) return;
        handleDurationChange(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showDurationDropdown]);

    // Filter image models based on connected inputs
    // 0 inputs = all models, 1 input = needs supportsImageToImage, 2+ inputs = needs supportsMultiImage
    const inputCount = connectedImageNodes.length;
    const availableImageModels = imageModels.filter(model => {
        if (inputCount === 0) return true; // Text-to-image: all models work
        if (inputCount === 1) return model.supportsImageToImage; // Single ref: filter out V2.1
        return model.supportsMultiImage; // Multi-ref: filter out V1, V1.5, V2 New
    });

    // Auto-select first available model when current model is no longer valid for the mode
    useEffect(() => {
        if (data.type !== NodeType.IMAGE && data.type !== NodeType.IMAGE_EDITOR) return;
        if (isLoadingModelCatalog) return;

        if (!data.imageModel) {
            const firstAvailableModel = availableImageModels[0];
            if (firstAvailableModel) {
                rememberImageModel(firstAvailableModel.id);
                onUpdate(data.id, { imageModel: firstAvailableModel.id });
            }
            return;
        }

        const configuredModel = imageModels.find(m => m.id === data.imageModel);
        const isCurrentModelAvailable = availableImageModels.some(m => m.id === data.imageModel);

        // Preserve models that are not in the current catalog. A partial or failed
        // catalog response must not overwrite a model already saved on the node.
        if (configuredModel && !isCurrentModelAvailable && availableImageModels.length > 0) {
            const fallbackModel = availableImageModels[0];
            rememberImageModel(fallbackModel.id);
            onUpdate(data.id, { imageModel: fallbackModel.id });
        }
    }, [
        inputCount,
        data.imageModel,
        data.type,
        data.id,
        availableImageModels,
        imageModels,
        isLoadingModelCatalog,
        onUpdate,
    ]);

    // Determine current generation mode for display
    const imageGenerationMode = inputCount === 0 ? 'text-to-image'
        : inputCount === 1 ? 'image-to-image'
            : 'multi-image';

    const handleImageModelChange = (modelId: string) => {
        const newModel = imageModels.find(m => m.id === modelId);
        const updates: Partial<typeof data> = { imageModel: modelId };
        rememberImageModel(modelId);

        // Reset aspect ratio if current ratio is not supported by new model
        if (newModel?.aspectRatios && data.aspectRatio && !newModel.aspectRatios.includes(data.aspectRatio)) {
            updates.aspectRatio = 'Auto';
        }

        // Reset resolution if current resolution is not supported by new model
        if (newModel?.resolutions && data.resolution && !newModel.resolutions.includes(data.resolution)) {
            updates.resolution = newModel.resolutions[0] || 'Auto';
        }

        onUpdate(data.id, updates);
        setShowModelDropdown(false);
    };

    // Handle local model selection
    const handleLocalModelChange = (model: LocalModel) => {
        onUpdate(data.id, {
            localModelId: model.id,
            localModelPath: model.path,
            localModelType: model.type as NodeData['localModelType'],
            localModelArchitecture: model.architecture
        });
        setShowModelDropdown(false);
    };

    // Get selected local model for display
    const selectedLocalModel = localModels.find(m => m.id === data.localModelId);

    const handleResolutionSelect = (value: string) => {
        onUpdate(data.id, { resolution: value });
        setShowResolutionDropdown(false);
    };

    // 参考图模式一次最多几张：来自模型能力声明，画布列表和「超出多少张不送」的提示都用它
    const referenceLimit = referenceImageLimit(videoModels, data.videoModel);
    // 有视频父节点时走运动控制，那里只认「视频 + 角色图」，不按参考图列表渲染
    const referenceListActive = isReferenceMode && !hasVideoParent;

    // 参考图模式：按 frameInputs 排好的顺序把所有连进来的图列出来；首尾帧模式仍然只认两张
    const orderedReferenceNodes = (() => {
        const orderedIds = (data.frameInputs ?? [])
            .map(input => input.nodeId)
            .filter(id => connectedImageNodes.some(node => node.id === id));
        connectedImageNodes.forEach(node => {
            if (!orderedIds.includes(node.id)) orderedIds.push(node.id);
        });
        return orderedIds
            .map(id => connectedImageNodes.find(node => node.id === id))
            .filter((node): node is { id: string; url: string; type?: NodeType } => Boolean(node));
    })();

    const frameInputsWithUrls = (referenceListActive
        ? orderedReferenceNodes.slice(0, referenceLimit)
        : connectedImageNodes.slice(0, 2))
        .map((node, idx) => {
            // Check if there's an explicit order from user reordering
            const existingInput = data.frameInputs?.find(f => f.nodeId === node.id);
            return {
                nodeId: node.id,
                url: node.url,
                type: node.type,
                order: existingInput?.order || (idx === 0 ? 'start' : 'end') as 'start' | 'end'
            };
        }).sort((a, b) => {
            // 参考图模式下所有项 order 都是 start，排序保持数组顺序（即用户排好的参考图 1、2…）
            if (a.order === b.order) return 0;
            if (a.order === 'start' && b.order === 'end') return -1;
            if (a.order === 'end' && b.order === 'start') return 1;
            return 0;
        });

    /*
     * 提示词里已经 @ 过的参考图编号（从 1 开始）。再敲 @ 弹列表时要靠它给用过的项换个颜色，
     * 否则一排缩略图长得一样，用户分不清哪些已经写进提示词了。
     * 编号后面不能紧跟数字，避免「参考图1」把「参考图10」也算成已用。
     */
    const mentionedReferenceNumbers = (() => {
        const numbers = new Set<number>();
        if (!localPrompt) return numbers;
        const pattern = new RegExp(`@${REFERENCE_MENTION_PREFIX}(\\d+)(?!\\d)`, 'g');
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(localPrompt)) !== null) {
            numbers.add(Number(match[1]));
        }
        return numbers;
    })();
    /** 面板里的第 position 张（0 起）是否已经在提示词里 @ 过 */
    const isReferenceMentioned = (position: number) => mentionedReferenceNumbers.has(position + 1);

    /*
     * 正文里的 @ 也要上色，否则只有弹窗和列表变了，写进提示词又变回普通黑字。
     * textarea 没法给局部文字改色，所以叠一层透明文字：覆盖层按同样排版画出彩色文本，
     * textarea 自己把文字设为透明，只留光标和选区。两层的字号、字重、行高、换行规则
     * 必须完全一致，所以这里只改颜色和底色，不加粗、不换字号，避免和底层文字错位。
     *
     * 所有 @ 用同一套强调色，包括刚敲下、还没选到具体图的裸 @：
     * 用户在意的「这个 @ 到底生效没有」靠颜色回答，不要分出第二种颜色让他再判断一次。
     */
    const renderPromptWithMentions = (text: string): React.ReactNode => {
        if (!referenceListActive || !text) return text;
        const mentionClass = isDark
            ? 'text-emerald-300 bg-emerald-400/20 rounded-[2px]'
            : 'text-emerald-700 bg-emerald-100 rounded-[2px]';
        // 整段正好是 token 才算：split 出来的普通片段也可能以 @ 开头（例如 "@abc 这段"）
        const fullToken = new RegExp(`^@${REFERENCE_MENTION_PREFIX}\\d+$`);
        return text
            // 裸 @ 排除后面紧跟字母 / 汉字的情况，免得把邮箱之类的普通文本也点亮
            .split(new RegExp(`(@${REFERENCE_MENTION_PREFIX}\\d+(?!\\d)|@(?![\\w\\u4e00-\\u9fa5]))`, 'g'))
            .map((part, index) => (part === '@' || fullToken.test(part)
                ? <span key={index} className={mentionClass}>{part}</span>
                : <React.Fragment key={index}>{part}</React.Fragment>)
            );
    };

    /*
     * 参考图模式的 @ 提及：连进来的图在提示词里没有名字，用户想说「让 @参考图2 里的人转身」
     * 就没法指认。给每张图一个和面板列表一致的编号（参考图 1、2…），敲 @ 弹出缩略图供选。
     */
    const mentionCandidates = referenceListActive
        ? frameInputsWithUrls.map((input, position) => ({
            nodeId: input.nodeId,
            url: input.url,
            position,
            label: `${REFERENCE_MENTION_PREFIX}${position + 1}`,
            mentioned: isReferenceMentioned(position)
        }))
        : [];

    const filteredMentionCandidates = (() => {
        if (!mentionFilter) return mentionCandidates;
        const keyword = mentionFilter.toLowerCase();
        return mentionCandidates.filter(item =>
            item.label.toLowerCase().includes(keyword) || String(item.position + 1) === keyword
        );
    })();

    /** 把正在输入的 @xxx 替换成选中的参考图，光标落到 token 后面 */
    const insertReferenceMention = (candidate: { nodeId: string; position: number }) => {
        const textarea = promptRef.current;
        const value = textarea ? textarea.value : localPrompt;
        const caret = textarea ? textarea.selectionStart : value.length;
        const token = `${REFERENCE_MENTION_PREFIX}${candidate.position + 1}`;
        // @ 后面已经敲的过滤字要一起替换掉；光标若被挪到 @ 前面，用 mentionStartPos 兜底
        const replaceEnd = Math.max(caret, mentionStartPos + 1 + mentionFilter.length);
        const nextValue = `${value.slice(0, mentionStartPos)}@${token} ${value.slice(replaceEnd)}`;
        handlePromptChange(nextValue);
        setShowMentionPicker(false);
        setMentionFilter('');
        const nextCaret = mentionStartPos + token.length + 2; // @ + 名字 + 空格
        requestAnimationFrame(() => {
            if (!textarea) return;
            /* preventScroll：这个输入框常被面板顶到视口边缘，默认聚焦会把整个画布文档滚一下，
               底板离开视口后中键平移就失效了（同 NodeContent 里的 autoFocus 问题） */
            textarea.focus({ preventScroll: true });
            textarea.setSelectionRange(nextCaret, nextCaret);
        });
    };

    /** 提示词输入：先判断 @ 要不要弹选择器，再交给原来的防抖更新 */
    const handlePromptInput = (value: string, caret: number | null) => {
        handlePromptChange(value);

        if (mentionCandidates.length === 0) {
            if (showMentionPicker) setShowMentionPicker(false);
            return;
        }

        const cursor = caret ?? value.length;
        const atIndex = findMentionAnchor(value, cursor);

        if (atIndex === -1) {
            if (showMentionPicker) setShowMentionPicker(false);
            return;
        }

        setShowMentionPicker(true);
        setMentionFilter(value.slice(atIndex + 1, cursor));
        setMentionStartPos(atIndex);
        setMentionIndex(0);
    };

    const handlePromptKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (!showMentionPicker || filteredMentionCandidates.length === 0) return;
        const count = filteredMentionCandidates.length;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setMentionIndex(index => (index + 1) % count);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setMentionIndex(index => (index - 1 + count) % count);
        } else if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            insertReferenceMention(filteredMentionCandidates[Math.min(mentionIndex, count - 1)]);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            setShowMentionPicker(false);
        }
    };

    // 提示词面板与节点同宽，跟随画布缩放；缩得很小时保底 0.8 的可读尺寸
    const minEffectiveScale = 0.8;
    const effectiveScale = Math.max(zoom, minEffectiveScale);
    const localScale = effectiveScale / zoom;

    // 镜头角度面板属于悬浮对话框：屏幕上保持恒定尺寸，不随画布缩放无限放大/缩小
    const floatingUiScale = getFloatingUiScale(zoom);

    // Theme helper
    const isDark = canvasTheme === 'dark';

    /*
     * 面板里的按钮 / 下拉原先整段写死深色（#252525 底、白字、neutral-700 边框），
     * 浅色主题只把头部的输入框变白了，下面这一整排控件还是黑的。这里按主题统一取类名，
     * 后面所有下拉按钮、菜单、列表项都复用，避免再出现一处漏改。
     */
    const chipClass = isDark
        ? 'bg-[#252525] hover:bg-[#333] border border-neutral-700 text-white'
        : 'bg-white hover:bg-neutral-100 border border-neutral-300 text-neutral-800';
    const chipIconClass = isDark ? 'text-white' : 'text-neutral-900';
    const menuSurfaceClass = isDark
        ? 'bg-[#252525] border border-neutral-700'
        : 'bg-white border border-neutral-200';
    const menuHeaderClass = isDark
        ? 'bg-[#1a1a1a] text-neutral-400 border-neutral-700'
        : 'bg-neutral-50 text-neutral-500 border-neutral-200';
    const menuItemHoverClass = isDark ? 'hover:bg-[#333]' : 'hover:bg-neutral-100';
    const menuItemIdleClass = isDark ? 'text-neutral-300' : 'text-neutral-700';
    const dividerClass = isDark ? 'border-neutral-800' : 'border-neutral-200';
    /* 分段开关（首尾帧/参考图、主体/人脸）：浅色下用「浅灰槽 + 白底选中」，深色保持原样 */
    const segmentedTrackClass = isDark ? 'bg-neutral-800' : 'bg-neutral-200/70';
    const segmentedActiveClass = isDark
        ? 'bg-neutral-700 text-white'
        : 'bg-white text-neutral-900 shadow-sm';
    const segmentedIdleClass = isDark
        ? 'text-neutral-400 hover:text-white'
        : 'text-neutral-500 hover:text-neutral-900';
    /* 面板里的浅底小卡片（音频开关、运动控制缩略卡、已连接帧列表） */
    const subtleSurfaceClass = isDark ? 'bg-neutral-800/50' : 'bg-neutral-100';
    const listRowClass = isDark ? 'bg-neutral-800' : 'bg-neutral-50';

    // Handle angle mode generate - creates a new connected node
    const handleAngleGenerate = () => {
        if (onChangeAngleGenerate) {
            onChangeAngleGenerate(data.id);
        }
    };

    // If in angle mode for Image nodes with result, show ChangeAnglePanel
    if (data.angleMode && data.type === NodeType.IMAGE && isSuccess && data.resultUrl) {
        return (
            <div
                style={{
                    transform: `scale(${floatingUiScale})`,
                    transformOrigin: 'top center',
                    transition: 'transform 0.1s ease-out'
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onSelect(data.id)}
            >
                <ChangeAnglePanel
                    imageUrl={data.resultUrl}
                    settings={data.angleSettings || { rotation: 0, tilt: 0, scale: 0, wideAngle: false }}
                    onSettingsChange={(settings) => onUpdate(data.id, { angleSettings: settings })}
                    onClose={() => onUpdate(data.id, { angleMode: false })}
                    onGenerate={handleAngleGenerate}
                    isLoading={isLoading}
                    canvasTheme={canvasTheme}
                />
            </div>
        );
    }

    return (
        <div
            className={`p-4 rounded-2xl shadow-2xl cursor-default w-full transition-colors duration-300 ${isDark ? 'bg-[#1a1a1a] border border-neutral-800' : 'bg-white border border-neutral-200'}`}
            style={{
                transform: `scale(${localScale})`,
                transformOrigin: 'top center',
                transition: 'transform 0.1s ease-out'
            }}
            onPointerDown={(e) => e.stopPropagation()} // Allow selecting text/interacting without dragging
            onClick={() => onSelect(data.id)} // Ensure clicking here selects the node
        >
            {/* Prompt Textarea with Expand Button - Hidden for storyboard-generated scenes */}
            {!(data.prompt && data.prompt.startsWith('Extract panel #')) && (
                <div className="mb-3">
                    <div className="relative">
                        {/*
                          彩色文字层：内容、字号、字重、行高、换行都和下面的 textarea 对齐，
                          被 textarea 的透明文字盖住，只露出颜色。滚动由 textarea 的 onScroll 同步。
                        */}
                        {referenceListActive && (
                            <div
                                ref={promptHighlightRef}
                                aria-hidden="true"
                                className={`absolute inset-0 overflow-hidden pointer-events-none whitespace-pre-wrap break-words text-sm font-light ${isDark ? 'text-white' : 'text-neutral-900'}`}
                            >
                                {renderPromptWithMentions(localPrompt)}
                                {/* 末行是换行符时，textarea 会多出一行，这里补位保证行数一致 */}
                                {'\u200b'}
                            </div>
                        )}
                        {/* 文字透明后拼写检查的红波浪线会浮在彩色层上，看着像乱码，参考图模式先关掉 */}
                        <textarea
                            ref={promptRef}
                            className={`relative block w-full bg-transparent text-sm outline-none resize-none font-light break-words [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${referenceListActive
                                ? `text-transparent ${isDark ? 'caret-white' : 'caret-neutral-900'}`
                                : isDark ? 'text-white' : 'text-neutral-900'} ${isDark ? 'placeholder-neutral-600' : 'placeholder-neutral-400'}`}
                            placeholder={
                                data.type === NodeType.VIDEO && isReferenceMode
                                    ? "描述参考图里的人物 / 场景要怎么动起来...（输入 @ 可引用具体某张参考图）"
                                    : data.type === NodeType.VIDEO && isFrameToFrame && currentVideoModel?.provider === 'kling'
                                        ? "Kling 首尾帧模式下提示词可选..."
                                        : data.type === NodeType.VIDEO && inputUrl
                                            ? "描述如何让这一帧动起来..."
                                            : "描述你想要生成的内容..."
                            }
                            rows={data.isPromptExpanded ? 12 : 4}
                            spellCheck={!referenceListActive}
                            value={localPrompt}
                            onChange={(e) => handlePromptInput(e.target.value, e.target.selectionStart)}
                            onKeyDown={handlePromptKeyDown}
                            onWheel={(e) => e.stopPropagation()}
                            onScroll={(e) => {
                                const layer = promptHighlightRef.current;
                                if (!layer) return;
                                layer.scrollTop = e.currentTarget.scrollTop;
                                layer.scrollLeft = e.currentTarget.scrollLeft;
                            }}
                            onBlur={() => {
                                // Ensure final value is saved on blur
                                if (updateTimeoutRef.current) {
                                    clearTimeout(updateTimeoutRef.current);
                                }
                                if (localPrompt !== data.prompt) {
                                    onUpdate(data.id, { prompt: localPrompt });
                                }
                            }}
                        />

                        {/* @ 参考图选择器：只在参考图模式、且真有图连进来时出现 */}
                        {showMentionPicker && filteredMentionCandidates.length > 0 && (
                            <div
                                ref={mentionPickerRef}
                                // 用 mousedown 拦一下，避免点选项时 textarea 先失焦、选择器被关掉
                                onMouseDown={(e) => e.preventDefault()}
                                className={`absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border shadow-xl overflow-hidden animate-in fade-in zoom-in-95 duration-100 ${isDark ? 'bg-[#252525] border-neutral-700' : 'bg-white border-neutral-200'}`}
                            >
                                <div className={`px-2 py-1 text-[10px] font-bold uppercase tracking-wider border-b flex items-center gap-1.5 ${isDark ? 'bg-[#1a1a1a] text-neutral-400 border-neutral-700' : 'bg-neutral-50 text-neutral-500 border-neutral-200'}`}>
                                    <Images size={10} />
                                    插入参考图
                                </div>
                                <div className="max-h-52 overflow-y-auto">
                                    {filteredMentionCandidates.map((candidate, index) => (
                                        <button
                                            key={candidate.nodeId}
                                            onMouseEnter={() => setMentionIndex(index)}
                                            onClick={() => insertReferenceMention(candidate)}
                                            className={`w-full flex items-center gap-2 px-2 py-1.5 text-left transition-colors ${index === mentionIndex
                                                ? (isDark ? 'bg-neutral-700/70' : 'bg-neutral-100')
                                                : ''
                                                }`}
                                        >
                                            <img
                                                src={candidate.url}
                                                alt={candidate.label}
                                                className={`w-8 h-8 rounded object-cover bg-black/40 ${candidate.mentioned ? 'ring-2 ring-emerald-500/70' : ''}`}
                                            />
                                            <span className={`text-xs ${candidate.mentioned
                                                ? isDark ? 'text-emerald-400 font-medium' : 'text-emerald-600 font-medium'
                                                : isDark ? 'text-neutral-200' : 'text-neutral-800'}`}>
                                                {candidate.label}
                                            </span>
                                            {/* 已经 @ 过的项换个颜色，避免重复插入同一张图 */}
                                            {candidate.mentioned && (
                                                <span className={`ml-auto flex items-center gap-0.5 text-[9px] px-1 py-0.5 rounded ${isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-100 text-emerald-700'}`}>
                                                    <AtSign size={9} />
                                                    已@
                                                </span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                    {/* Expand/Shrink Button - Below textarea */}
                    <div className="flex justify-end mt-1">
                        <button
                            onClick={() => onUpdate(data.id, { isPromptExpanded: !data.isPromptExpanded })}
                            className={`flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded transition-colors ${isDark ? 'text-neutral-500 hover:text-white hover:bg-neutral-700' : 'text-neutral-500 hover:text-neutral-900 hover:bg-neutral-200'}`}
                            title={data.isPromptExpanded ? '收起提示词' : '展开提示词'}
                        >
                            {data.isPromptExpanded ? <Shrink size={12} /> : <Expand size={12} />}
                            <span>{data.isPromptExpanded ? '收起' : '展开'}</span>
                        </button>
                    </div>
                </div>
            )}

            {data.errorMessage && (
                <div className="text-red-400 text-xs mb-2 p-1 bg-red-900/20 rounded border border-red-900/50">
                    {data.errorMessage}
                </div>
            )}

            {/* Motion Control Warning - when motion mode detected but no character image */}
            {isVideoNode && videoGenerationMode === 'motion-control' && imageInputCount === 0 && (
                <div className="text-amber-400 text-xs mb-2 p-2 bg-amber-900/20 rounded border border-amber-700/50 flex items-start gap-2">
                    <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <span>
                        <strong>运动控制</strong>需要一张人物图片。请连接一个图片节点来定义人物外观。
                    </span>
                </div>
            )}

            {/*
              图片连到视频节点时，「钉成首帧」和「当参考图」是两种不同意图：
              以前只能按首尾帧跑，这里给用户一个显式开关。
              一张图也放出来 —— 一张图 + 文字默认就是参考图，用户想改回首帧得能点回去。
            */}
            {isVideoNode && !hasVideoParent && imageInputCount >= 1 && (
                <div className="mb-2 flex items-center gap-2">
                    <span className="text-[10px] text-neutral-500 uppercase tracking-wider whitespace-nowrap">
                        {imageInputCount >= 2 ? '两张图' : '一张图'}
                    </span>
                    <div className={`flex p-0.5 ${segmentedTrackClass} rounded-lg`}>
                        <button
                            onClick={() => handleVideoModeChange('frame-to-frame')}
                            className={`px-2 py-1 text-[11px] rounded-md transition-colors ${!isReferenceMode
                                ? segmentedActiveClass
                                : segmentedIdleClass
                                }`}
                            title={imageInputCount >= 2
                                ? '第一张作为起始帧，第二张作为结束帧'
                                : '把这张图作为视频起始帧，画面会从它开始'}
                        >
                            {imageInputCount >= 2 ? '首尾帧' : '首帧'}
                        </button>
                        <button
                            onClick={() => handleVideoModeChange('reference')}
                            disabled={!referenceModeAvailable}
                            className={`px-2 py-1 text-[11px] rounded-md transition-colors ${isReferenceMode
                                ? segmentedActiveClass
                                : referenceModeAvailable
                                    ? segmentedIdleClass
                                    : 'text-neutral-400/70 cursor-not-allowed'
                                }`}
                            title={referenceModeAvailable
                                ? (imageInputCount >= 2
                                    ? '两张图都作为参考图（人物 / 场景 / 风格），不锁首尾'
                                    : '把这张图作为参考（人物 / 场景 / 风格），不锁第一帧')
                                : '当前视频模型不支持参考图模式，请在模型列表里换一个支持多图参考的模型'}
                        >
                            参考图
                        </button>
                    </div>
                </div>
            )}

            {/* Controls - Hidden for storyboard-generated scenes */}
            {!(data.prompt && data.prompt.startsWith('Extract panel #')) && (
                <div className="flex items-center justify-between relative">
                    <div className="flex items-center gap-2">
                        {/* Model Selector - Local, Video, and Image nodes get different dropdowns */}
                        {isLocalModelNode ? (
                            <div className="relative" ref={modelDropdownRef}>
                                <button
                                    onClick={() => setShowModelDropdown(!showModelDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                >
                                    <HardDrive size={12} className="text-purple-400" />
                                    <span className="font-medium">{selectedLocalModel?.name || '选择模型'}</span>
                                    <ChevronDown size={12} className="ml-0.5 opacity-50" />
                                </button>

                                {/* Local Model Dropdown Menu */}
                                {showModelDropdown && (
                                    <div className={`absolute top-full mt-1 left-0 w-56 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100 max-h-64 overflow-y-auto`}>
                                        {/* Header */}
                                        <div className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass} border-b flex items-center gap-1.5`}>
                                            <HardDrive size={10} />
                                            本地模型
                                        </div>

                                        {isLoadingLocalModels ? (
                                            <div className="px-3 py-4 text-xs text-neutral-500 text-center">加载模型中...</div>
                                        ) : localModels.length === 0 ? (
                                            <div className="px-3 py-4 text-xs text-neutral-500 text-center">
                                                <p>未找到模型</p>
                                                <p className="text-[10px] mt-1">将 .safetensors 文件放入 models/ 目录</p>
                                            </div>
                                        ) : (
                                            localModels.map(model => (
                                                <button
                                                    key={model.id}
                                                    onClick={() => handleLocalModelChange(model)}
                                                    className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${data.localModelId === model.id ? 'text-purple-400' : menuItemIdleClass}`}
                                                >
                                                    <span className="flex flex-col items-start gap-0.5">
                                                        <span className="flex items-center gap-2">
                                                            <HardDrive size={12} className="text-purple-400" />
                                                            {model.name}
                                                            {model.architecture && model.architecture !== 'unknown' && (
                                                                <span className="text-[9px] px-1 py-0.5 bg-purple-600/30 text-purple-400 rounded">{model.architecture.toUpperCase()}</span>
                                                            )}
                                                        </span>
                                                        <span className="text-[10px] text-neutral-500 ml-5">{model.sizeFormatted}</span>
                                                    </span>
                                                    {data.localModelId === model.id && <Check size={12} />}
                                                </button>
                                            ))
                                        )}
                                    </div>
                                )}
                            </div>
                        ) : data.type === NodeType.VIDEO ? (
                            <div className="relative" ref={modelDropdownRef}>
                                <button
                                    onClick={() => setShowModelDropdown(!showModelDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                >
                                    {currentVideoModel?.id === 'veo-3.1' ? (
                                        <GoogleIcon size={12} className={chipIconClass} />
                                    ) : currentVideoModel?.provider === 'kling' ? (
                                        <KlingIcon size={14} />
                                    ) : currentVideoModel?.provider === 'hailuo' ? (
                                        <HailuoIcon size={14} />
                                    ) : (
                                        <Film size={12} className="text-cyan-400" />
                                    )}
                                    <span className="font-medium">{currentVideoModel?.name || '未选择模型'}</span>
                                    <ChevronDown size={12} className="ml-0.5 opacity-50" />
                                </button>

                                {/* Model Dropdown Menu */}
                                {showModelDropdown && (
                                    <div className={`absolute top-full mt-1 left-0 w-52 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100`}>
                                        {/* Mode indicator */}
                                        <div className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass} border-b flex items-center gap-1.5`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${videoGenerationMode === 'text-to-video' ? 'bg-blue-400' :
                                                videoGenerationMode === 'image-to-video' ? 'bg-green-400' :
                                                    videoGenerationMode === 'motion-control' ? 'bg-orange-400' :
                                                        videoGenerationMode === 'reference-to-video' ? 'bg-cyan-400' : 'bg-purple-400'
                                                }`} />
                                            {videoGenerationMode === 'text-to-video' ? '文本 → 视频' :
                                                videoGenerationMode === 'image-to-video' ? '图片 → 视频' :
                                                    videoGenerationMode === 'motion-control' ? '运动控制' :
                                                        videoGenerationMode === 'reference-to-video' ? '参考图 → 视频' :
                                                            '首尾帧'}
                                        </div>
                                        {availableVideoModels.length === 0 && (
                                            <div className="px-3 py-2 text-[11px] text-neutral-500">当前输入模式下暂无可用模型</div>
                                        )}
                                        {/* 模型按后端返回的厂商动态分组 */}
                                        {groupModelsByProvider(availableVideoModels).map(([provider, models], groupIndex) => (
                                            <React.Fragment key={provider}>
                                                <div className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass} ${groupIndex > 0 ? 'border-t' : ''}`}>
                                                    {providerLabel(provider, models[0]?.company)}
                                                </div>
                                                {models.map(model => (
                                                    <button
                                                        key={model.id}
                                                        onClick={() => handleVideoModelChange(model.id)}
                                                        className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${currentVideoModel?.id === model.id ? 'text-blue-400' : menuItemIdleClass
                                                            }`}
                                                    >
                                                        <span className="flex items-center gap-2">
                                                            {model.provider === 'google' || model.id === 'veo-3.1' ? (
                                                                <GoogleIcon size={12} className={chipIconClass} />
                                                            ) : model.provider === 'kling' ? (
                                                                <KlingIcon size={14} />
                                                            ) : model.provider === 'hailuo' ? (
                                                                <HailuoIcon size={14} />
                                                            ) : (
                                                                <Film size={12} className="text-cyan-400" />
                                                            )}
                                                            {model.name}
                                                            {model.recommended && (
                                                                <span className="text-[9px] px-1 py-0.5 bg-green-600/30 text-green-400 rounded">REC</span>
                                                            )}
                                                        </span>
                                                        {currentVideoModel?.id === model.id && <Check size={12} />}
                                                    </button>
                                                ))}
                                            </React.Fragment>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="relative" ref={modelDropdownRef}>
                                <button
                                    onClick={() => setShowModelDropdown(!showModelDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                >
                                    {currentImageModel?.id === 'google-veo' ? ( // Keeping consistency if there was one, but mainly checking provider
                                        <GoogleIcon size={12} className={chipIconClass} />
                                    ) : currentImageModel?.id === 'gemini-pro' ? (
                                        <Banana size={12} className="text-yellow-400" />
                                    ) : currentImageModel?.provider === 'openai' ? (
                                        <OpenAIIcon size={12} className="text-green-400" />
                                    ) : currentImageModel?.provider === 'kling' ? (
                                        <KlingIcon size={14} />
                                    ) : (
                                        <ImageIcon size={12} className="text-cyan-400" />
                                    )}
                                    <span className="font-medium">{currentImageModel?.name || '未选择模型'}</span>
                                    <ChevronDown size={12} className="ml-0.5 opacity-50" />
                                </button>

                                {/* Image Model Dropdown Menu */}
                                {showModelDropdown && (
                                    <div className={`absolute top-full mt-1 left-0 w-48 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100`}>
                                        {/* Mode indicator */}
                                        <div className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass} border-b flex items-center gap-1.5`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${imageGenerationMode === 'text-to-image' ? 'bg-blue-400' :
                                                imageGenerationMode === 'image-to-image' ? 'bg-green-400' : 'bg-purple-400'
                                                }`} />
                                            {imageGenerationMode === 'text-to-image' ? '文本 → 图片' :
                                                imageGenerationMode === 'image-to-image' ? `图片 → 图片` :
                                                    `${inputCount} 张图片 → 图片`}
                                        </div>
                                        {availableImageModels.length === 0 && (
                                            <div className="px-3 py-2 text-[11px] text-neutral-500">当前输入模式下暂无可用模型</div>
                                        )}
                                        {/* 模型按后端返回的厂商动态分组 */}
                                        {groupModelsByProvider(availableImageModels).map(([provider, models], groupIndex) => (
                                            <React.Fragment key={provider}>
                                                <div className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass} ${groupIndex > 0 ? 'border-t' : ''}`}>
                                                    {providerLabel(provider, models[0]?.company)}
                                                </div>
                                                {models.map(model => (
                                                    <button
                                                        key={model.id}
                                                        onClick={() => handleImageModelChange(model.id)}
                                                        className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${currentImageModel?.id === model.id ? 'text-blue-400' : menuItemIdleClass
                                                            }`}
                                                    >
                                                        <span className="flex items-center gap-2">
                                                            {model.provider === 'openai' ? (
                                                                <OpenAIIcon size={12} className="text-green-400" />
                                                            ) : model.id === 'gemini-pro' ? (
                                                                <Banana size={12} className="text-yellow-400" />
                                                            ) : model.provider === 'google' ? (
                                                                <GoogleIcon size={12} className={chipIconClass} />
                                                            ) : model.provider === 'kling' ? (
                                                                <KlingIcon size={14} />
                                                            ) : (
                                                                <ImageIcon size={12} className="text-cyan-400" />
                                                            )}
                                                            {model.name}
                                                            {model.recommended && (
                                                                <span className="text-[9px] px-1 py-0.5 bg-green-600/30 text-green-400 rounded">REC</span>
                                                            )}
                                                        </span>
                                                        {currentImageModel?.id === model.id && <Check size={12} />}
                                                    </button>
                                                ))}
                                            </React.Fragment>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        {/* Unified Size/Ratio Dropdown (hidden for video nodes in motion-control mode) */}
                        {!(isVideoNode && videoGenerationMode === 'motion-control') && (
                            <div className="relative" ref={dropdownRef}>
                                <button
                                    onClick={() => setShowSizeDropdown(!showSizeDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                >
                                    {isVideoNode && <Monitor size={12} className="text-green-400" />}
                                    {!isVideoNode && <Crop size={12} className="text-blue-400" />}
                                    {isVideoNode && currentSizeLabel === 'Auto' ? '自动' : currentSizeLabel}
                                </button>

                                {/* Dropdown Menu */}
                                {showSizeDropdown && (
                                    <div
                                        className={`absolute bottom-full mb-2 right-0 w-32 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100 flex flex-col max-h-60 overflow-y-auto`}
                                        onWheel={(e) => e.stopPropagation()}
                                    >
                                        <div className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass}`}>
                                            {isVideoNode ? '分辨率' : '宽高比'}
                                        </div>
                                        {sizeOptions.map(option => (
                                            <button
                                                key={option}
                                                onClick={() => handleSizeSelect(option)}
                                                className={`flex items-center justify-between px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${currentSizeLabel === option ? 'text-blue-400' : menuItemIdleClass
                                                    }`}
                                            >
                                                <span>{option}</span>
                                                {currentSizeLabel === option && <Check size={12} />}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Image Resolution Dropdown - Only for Image nodes */}
                        {!isVideoNode && currentImageModel?.resolutions && (
                            <div className="relative" ref={resolutionDropdownRef}>
                                <button
                                    onClick={() => setShowResolutionDropdown(!showResolutionDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                >
                                    <Monitor size={12} className="text-green-400" />
                                    {data.resolution || '自动'}
                                </button>

                                {/* Dropdown Menu */}
                                {showResolutionDropdown && (
                                    <div
                                        className={`absolute bottom-full mb-2 right-0 w-24 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100`}
                                        onWheel={(e) => e.stopPropagation()}
                                    >
                                        <div className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass}`}>
                                            画质
                                        </div>
                                        {currentImageModel.resolutions.map((res: string) => (
                                            <button
                                                key={res}
                                                onClick={() => handleResolutionSelect(res)}
                                                className={`flex items-center justify-between w-full px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${(data.resolution || 'Auto') === res ? 'text-blue-400' : menuItemIdleClass}`}
                                            >
                                                <span>{res}</span>
                                                {(data.resolution || 'Auto') === res && <Check size={12} />}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Image Count Dropdown - Only for standard image nodes */}
                        {supportsImageGenerationCount && (
                            <div className="relative" ref={imageCountDropdownRef}>
                                <button
                                    onClick={() => setShowImageCountDropdown(!showImageCountDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                    title="生成张数"
                                >
                                    <Images size={12} className="text-amber-400" />
                                    {imageGenerationCount}张
                                </button>

                                {showImageCountDropdown && (
                                    <div
                                        className={`absolute bottom-full mb-2 right-0 w-24 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100`}
                                        onWheel={(e) => e.stopPropagation()}
                                    >
                                        <div className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass}`}>
                                            生成张数
                                        </div>
                                        {IMAGE_GENERATION_COUNT_OPTIONS.map(option => (
                                            <button
                                                key={option}
                                                onClick={() => handleImageCountSelect(option)}
                                                className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${imageGenerationCount === option ? 'text-blue-400' : menuItemIdleClass}`}
                                            >
                                                <span>{option} 张</span>
                                                {imageGenerationCount === option && <Check size={12} />}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Video Aspect Ratio Dropdown - Only for video nodes (hidden in motion-control mode) */}
                        {isVideoNode && videoGenerationMode !== 'motion-control' && (
                            <div className="relative" ref={aspectRatioDropdownRef}>
                                <button
                                    onClick={() => setShowAspectRatioDropdown(!showAspectRatioDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                >
                                    <Film size={12} className="text-purple-400" />
                                    {data.aspectRatio || '16:9'}
                                </button>

                                {/* Aspect Ratio Dropdown Menu */}
                                {showAspectRatioDropdown && (
                                    <div className={`absolute bottom-full mb-2 right-0 w-28 ${menuSurfaceClass} rounded-lg shadow-xl overflow-hidden z-50 animate-in fade-in zoom-in-95 duration-100`}>
                                        <div className={`px-3 py-2 text-[10px] font-bold uppercase tracking-wider ${menuHeaderClass}`}>
                                            尺寸
                                        </div>
                                        {(currentVideoModel?.aspectRatios || VIDEO_ASPECT_RATIOS).map((option: string) => (
                                            <button
                                                key={option}
                                                onClick={() => handleAspectRatioSelect(option)}
                                                className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left ${menuItemHoverClass} transition-colors ${data.aspectRatio === option ? 'text-blue-400' : menuItemIdleClass}`}
                                            >
                                                <span>{option}</span>
                                                {data.aspectRatio === option && <Check size={12} />}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* 时长：滑动选择（仅视频节点；运动控制模式隐藏） */}
                        {isVideoNode && videoGenerationMode !== 'motion-control' && availableDurations.length > 0 && (
                            <div className="relative" ref={durationDropdownRef}>
                                <button
                                    onClick={() => setShowDurationDropdown(!showDurationDropdown)}
                                    className={`flex items-center gap-1.5 text-xs font-medium ${chipClass} px-2.5 py-1.5 rounded-lg transition-colors`}
                                    title={durationSliderDisabled
                                        ? `该模型固定 ${durationMin} 秒`
                                        : `时长 ${durationMin}~${durationMax} 秒`}
                                >
                                    <Clock size={12} className="text-cyan-400" />
                                    {/* 固定宽度：拖动时 9s→10s 不会把旁边按钮顶开 */}
                                    <span className="inline-block min-w-[22px] text-center tabular-nums">{durationValue}s</span>
                                </button>

                                {showDurationDropdown && (
                                    <div className={`absolute bottom-full mb-2 right-0 w-60 ${menuSurfaceClass} rounded-xl shadow-xl z-50 p-3 animate-in fade-in zoom-in-95 duration-100`}>
                                        {/* 标题只留「时长」：范围由下方两端的 min / max 表达，不重复 */}
                                        <div className="mb-2.5">
                                            <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                                时长
                                            </span>
                                        </div>

                                        {/* 轨道 + 跟随滑块的气泡 */}
                                        <div className="relative pb-7">
                                            <input
                                                ref={durationTrackRef}
                                                type="range"
                                                min={durationMin}
                                                max={durationMax}
                                                step={1}
                                                value={durationValue}
                                                disabled={durationSliderDisabled}
                                                onChange={(e) => previewDuration(Number(e.target.value))}
                                                onPointerDown={() => setDurationDragging(true)}
                                                onPointerUp={() => commitDuration()}
                                                onPointerCancel={() => commitDuration()}
                                                onKeyDown={() => setDurationDragging(true)}
                                                onKeyUp={() => commitDuration()}
                                                onBlur={() => commitDuration()}
                                                className={`duration-range ${durationDragging ? 'is-dragging' : ''}`}
                                                style={{
                                                    // 已选段用强调色铺到当前秒数，剩下的是轨道底色
                                                    background: (() => {
                                                        const accent = isDark ? '#22d3ee' : '#0891b2';
                                                        const track = isDark ? '#404040' : '#e5e5e5';
                                                        return `linear-gradient(to right, ${accent} 0%, ${accent} ${durationPercent}%, ${track} ${durationPercent}%, ${track} 100%)`;
                                                    })(),
                                                    // thumb 的颜色 / 缺口环 / 拖动光晕由 index.css 的 .duration-range 读取
                                                    ['--duration-accent' as string]: isDark ? '#22d3ee' : '#0891b2',
                                                    ['--duration-ring' as string]: isDark ? '#252525' : '#ffffff',
                                                    ['--duration-glow' as string]: isDark ? 'rgba(34, 211, 238, 0.22)' : 'rgba(8, 145, 178, 0.18)',
                                                } as React.CSSProperties}
                                                aria-label="视频时长"
                                                aria-valuetext={`${durationValue} 秒`}
                                            />

                                            {/*
                                             * 当前时长气泡：钉在滑块正下方，跟着滑块走。
                                             * 拖动时整体放大约 10%，数字换值时再轻微弹一下，
                                             * 让「正在调时长」这件事有手感。
                                             *
                                             * ref 挂在这层（不是里面 keyed 的秒数）：秒数换值会重建 DOM，
                                             * 观察一个随时被替换的节点会让 ResizeObserver 失效。
                                             */}
                                            <div
                                                ref={durationBubbleRef}
                                                className={`absolute top-3 -translate-x-1/2 pointer-events-none origin-top transition-transform duration-150 ease-out ${durationDragging ? 'scale-110' : 'scale-100'}`}
                                                style={{
                                                    left: durationBubbleLeft !== null
                                                        ? `${durationBubbleLeft}px`
                                                        : `clamp(18px, ${durationPercent}%, calc(100% - 18px))`,
                                                }}
                                            >
                                                <span
                                                    className={`absolute -top-1 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[1px] ${isDark ? 'bg-cyan-400' : 'bg-cyan-700'}`}
                                                    style={{ left: durationArrowLeft !== null ? `${durationArrowLeft}px` : '50%' }}
                                                    aria-hidden="true"
                                                />
                                                <span
                                                    key={durationValue}
                                                    className={`duration-bubble-pop relative flex min-w-[26px] items-center justify-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-4 tabular-nums shadow-sm ${isDark ? 'bg-cyan-400 text-neutral-900' : 'bg-cyan-700 text-white'}`}
                                                >
                                                    {durationValue}s
                                                </span>
                                            </div>
                                        </div>

                                        {/* 两端只写最小 / 最大值 */}
                                        <div className={`flex items-center justify-between text-[10px] tabular-nums ${isDark ? 'text-neutral-500' : 'text-neutral-400'}`}>
                                            <span>{durationMin}s</span>
                                            <span>{durationMax}s</span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Generate Button - Active even after success to allow re-generation */}
                        {!isLoading && (() => {
                            // Check if generation is blocked due to no face detected in Face mode
                            const isFaceModeBlocked = !isVideoNode &&
                                data.imageModel === 'kling-v1-5' &&
                                data.klingReferenceMode === 'face' &&
                                (data.faceDetectionStatus === 'error' || data.faceDetectionStatus === 'loading');

                            return (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (isFaceModeBlocked) {
                                            // Show a warning - this is handled by the warning component
                                            return;
                                        }
                                        onGenerate(
                                            data.id,
                                            supportsImageGenerationCount
                                                ? { imageCount: imageGenerationCount }
                                                : undefined
                                        );
                                    }}
                                    disabled={isFaceModeBlocked}
                                    className={`group w-9 h-9 rounded-full flex items-center justify-center transition-all duration-200 ${isFaceModeBlocked
                                        ? 'bg-neutral-700/50 cursor-not-allowed opacity-50'
                                        : isDark
                                            ? 'bg-white text-neutral-900 hover:bg-neutral-100 active:scale-95'
                                            : 'bg-neutral-900 text-white hover:bg-neutral-800 active:scale-95'
                                        }`}
                                    title={isFaceModeBlocked ? '无法生成：参考图中未检测到人脸' : '生成'}
                                >
                                    <svg
                                        viewBox="0 0 24 24"
                                        className="w-4 h-4 transition-transform duration-200"
                                        fill="currentColor"
                                    >
                                        <polygon points="5 3 19 12 5 21 5 3" />
                                    </svg>
                                </button>
                            );
                        })()}
                    </div>
                </div>
            )}

            {/* Kling V1.5 Reference Settings - For Image nodes with connected input */}
            {!isVideoNode && data.imageModel === 'kling-v1-5' && connectedImageNodes.length > 0 && (
                <div className={`mt-3 pt-3 border-t ${dividerClass}`}>
                    <div className="text-[10px] text-neutral-500 uppercase tracking-wider mb-2">参考设置</div>

                    {/* Mode Tabs */}
                    <div className={`flex gap-1 mb-3 p-1 ${segmentedTrackClass} rounded-lg`}>
                        <button
                            onClick={() => onUpdate(data.id, { klingReferenceMode: 'subject', detectedFaces: undefined, faceDetectionStatus: undefined })}
                            className={`flex-1 px-3 py-1.5 text-xs rounded-md transition-colors font-medium ${(data.klingReferenceMode || 'subject') === 'subject'
                                ? segmentedActiveClass
                                : segmentedIdleClass
                                }`}
                        >
                            主体
                        </button>
                        <button
                            onClick={() => {
                                // Just switch mode, face detection will be triggered by effect
                                onUpdate(data.id, { klingReferenceMode: 'face', faceDetectionStatus: 'loading', detectedFaces: undefined });
                            }}
                            className={`flex-1 px-3 py-1.5 text-xs rounded-md transition-colors font-medium ${data.klingReferenceMode === 'face'
                                ? segmentedActiveClass
                                : segmentedIdleClass
                                }`}
                        >
                            人脸
                        </button>
                    </div>

                    {/* Reference Image Preview with Face Detection Overlay */}
                    {connectedImageNodes[0]?.url && (
                        <div className="mb-3">
                            {/* Main image with face highlight */}
                            <div className="rounded-lg overflow-hidden bg-black relative flex items-center justify-center" style={{ maxHeight: '200px' }}>
                                <div className="relative">
                                    <img
                                        src={connectedImageNodes[0].url}
                                        alt="参考图"
                                        className="max-h-[200px] w-auto h-auto block object-contain"
                                    />
                                    {/* Face detection corner brackets - Kling style */}
                                    {data.klingReferenceMode === 'face' && data.faceDetectionStatus === 'success' && data.detectedFaces && data.detectedFaces.length > 0 && (
                                        <>
                                            {data.detectedFaces.map((face, idx) => (
                                                <div
                                                    key={idx}
                                                    className="absolute pointer-events-none"
                                                    style={{
                                                        left: `${face.x}%`,
                                                        top: `${face.y}%`,
                                                        width: `${face.width}%`,
                                                        height: `${face.height}%`,
                                                    }}
                                                >
                                                    {/* Corner brackets - larger with glow */}
                                                    <div className="absolute -top-1 -left-1 w-8 h-8 border-t-4 border-l-4 border-green-400 rounded-tl-xl" style={{ filter: 'drop-shadow(0 0 4px rgba(74, 222, 128, 0.8))' }} />
                                                    <div className="absolute -top-1 -right-1 w-8 h-8 border-t-4 border-r-4 border-green-400 rounded-tr-xl" style={{ filter: 'drop-shadow(0 0 4px rgba(74, 222, 128, 0.8))' }} />
                                                    <div className="absolute -bottom-1 -left-1 w-8 h-8 border-b-4 border-l-4 border-green-400 rounded-bl-xl" style={{ filter: 'drop-shadow(0 0 4px rgba(74, 222, 128, 0.8))' }} />
                                                    <div className="absolute -bottom-1 -right-1 w-8 h-8 border-b-4 border-r-4 border-green-400 rounded-br-xl" style={{ filter: 'drop-shadow(0 0 4px rgba(74, 222, 128, 0.8))' }} />
                                                </div>
                                            ))}
                                        </>
                                    )}
                                    {/* Loading indicator */}
                                    {data.klingReferenceMode === 'face' && data.faceDetectionStatus === 'loading' && (
                                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                                            <div className="text-xs text-white">正在检测人脸...</div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Face thumbnail below - Kling style */}
                            {data.klingReferenceMode === 'face' && data.faceDetectionStatus === 'success' && data.detectedFaces && data.detectedFaces.length > 0 && (
                                <div className="flex justify-center mt-3">
                                    <div className="w-14 h-14 rounded-lg border-2 border-green-400 overflow-hidden bg-black">
                                        <img
                                            src={connectedImageNodes[0].url}
                                            alt="检测到的人脸"
                                            className="w-full h-full object-cover"
                                            style={{
                                                objectPosition: `${data.detectedFaces[0].x + data.detectedFaces[0].width / 2}% ${data.detectedFaces[0].y + data.detectedFaces[0].height / 2}%`,
                                                transform: `scale(${100 / Math.max(data.detectedFaces[0].width, data.detectedFaces[0].height) * 0.8})`
                                            }}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* No Face Detected Warning */}
                    {data.klingReferenceMode === 'face' && data.faceDetectionStatus === 'error' && (
                        <div className="mb-3 p-2 bg-amber-900/20 border border-amber-700/50 rounded-lg">
                            <div className="flex items-start gap-2 text-amber-400 text-xs">
                                <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                </svg>
                                <span>未检测到人脸。请使用面部更清晰的参考图。</span>
                            </div>
                        </div>
                    )}

                    {/* Subject Mode: Show BOTH Face Reference and Subject Reference sliders */}
                    {(data.klingReferenceMode || 'subject') === 'subject' && (
                        <>
                            <div className="space-y-1 mb-3">
                                <div className="flex justify-between text-[10px]">
                                    <span className="text-neutral-400">人脸参考</span>
                                    <span className={`font-medium ${isDark ? 'text-white' : 'text-neutral-900'}`}>{data.klingFaceIntensity ?? 65}</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="100"
                                    value={data.klingFaceIntensity ?? 65}
                                    onChange={(e) => onUpdate(data.id, { klingFaceIntensity: parseInt(e.target.value) })}
                                    className={`w-full h-1.5 ${isDark ? 'bg-neutral-700' : 'bg-neutral-300'} rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 ${isDark ? '[&::-webkit-slider-thumb]:bg-white' : '[&::-webkit-slider-thumb]:bg-neutral-800'} [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-md`}
                                />
                            </div>
                            <div className="space-y-1">
                                <div className="flex justify-between text-[10px]">
                                    <span className="text-neutral-400">主体参考</span>
                                    <span className={`font-medium ${isDark ? 'text-white' : 'text-neutral-900'}`}>{data.klingSubjectIntensity ?? 50}</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="100"
                                    value={data.klingSubjectIntensity ?? 50}
                                    onChange={(e) => onUpdate(data.id, { klingSubjectIntensity: parseInt(e.target.value) })}
                                    className={`w-full h-1.5 ${isDark ? 'bg-neutral-700' : 'bg-neutral-300'} rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 ${isDark ? '[&::-webkit-slider-thumb]:bg-white' : '[&::-webkit-slider-thumb]:bg-neutral-800'} [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-md`}
                                />
                            </div>
                        </>
                    )}

                    {/* Face Mode: Show single Reference Strength slider */}
                    {data.klingReferenceMode === 'face' && data.faceDetectionStatus === 'success' && (
                        <div className="space-y-1">
                            <div className="flex justify-between text-[10px]">
                                <span className="text-neutral-400">参考强度</span>
                                <span className={`font-medium ${isDark ? 'text-white' : 'text-neutral-900'}`}>{data.klingFaceIntensity ?? 42}</span>
                            </div>
                            <input
                                type="range"
                                min="0"
                                max="100"
                                value={data.klingFaceIntensity ?? 42}
                                onChange={(e) => onUpdate(data.id, { klingFaceIntensity: parseInt(e.target.value) })}
                                className="w-full h-1.5 bg-neutral-700 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-md"
                            />
                        </div>
                    )}
                </div>
            )}

            {/* Advanced Settings Drawer - Only for Video nodes */}
            {
                isVideoNode && (
                    <div className={`mt-2 pt-2 border-t ${dividerClass}`}>
                        <button
                            onClick={() => setShowAdvanced(!showAdvanced)}
                            className="w-full flex items-center justify-center gap-1 cursor-pointer"
                        >
                            <span className="text-[10px] text-neutral-600 uppercase tracking-widest hover:text-neutral-400">
                                高级设置
                            </span>
                            {showAdvanced ? (
                                <ChevronUp size={12} className="text-neutral-600" />
                            ) : (
                                <ChevronDown size={12} className="text-neutral-600" />
                            )}
                        </button>

                        {/* Advanced Settings Content - Only for Video nodes */}
                        {showAdvanced && isVideoNode && (
                            <div className="mt-3 space-y-3">
                                {/* Audio Toggle - Only for Kling 2.6 (Veo 3.1 SDK doesn't support generateAudio yet) */}
                                {data.videoModel === 'kling-v2-6' && (
                                    <div className={`inline-flex items-center gap-2 px-2.5 py-1.5 ${subtleSurfaceClass} rounded-lg w-fit`}>
                                        <svg className="w-3.5 h-3.5 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                                        </svg>
                                        <span className={`text-[11px] ${menuItemIdleClass}`}>音频</span>
                                        <button
                                            onClick={() => onUpdate(data.id, { generateAudio: !(data.generateAudio !== false) })}
                                            className={`relative w-8 h-4 rounded-full transition-colors ${data.generateAudio !== false ? 'bg-cyan-600' : 'bg-neutral-700'}`}
                                        >
                                            <span
                                                className={`absolute top-0.5 w-3 h-3 bg-white rounded-full transition-transform shadow-md ${data.generateAudio !== false ? 'left-4' : 'left-0.5'}`}
                                            />
                                        </button>
                                    </div>
                                )}

                                {/* Frame Inputs - Show when 2+ nodes are connected, or when a single image is used as reference */}
                                {(connectedImageNodes.length >= 2 || isReferenceMode) && (
                                    <div className="space-y-2">
                                        <label className="text-[10px] text-neutral-500 uppercase tracking-wider">
                                            {videoGenerationMode === 'motion-control'
                                                ? '输入参考'
                                                : isReferenceMode
                                                    ? `参考图 ${frameInputsWithUrls.length}/${referenceLimit}`
                                                    : '已连接帧'}
                                            {videoGenerationMode !== 'motion-control' && <span className="text-neutral-600"> （可拖动排序）</span>}
                                        </label>

                                        {frameInputsWithUrls.length === 0 ? (
                                            <div className="text-xs text-neutral-600 italic py-2">
                                                {videoGenerationMode === 'motion-control'
                                                    ? '连接视频和图片节点作为参考'
                                                    : isReferenceMode ? '连接图片节点作为参考图' : '连接图片节点作为起始/结束帧'}
                                            </div>
                                        ) : videoGenerationMode === 'motion-control' ? (
                                            /* Horizontal layout for Motion Control */
                                            <div className="flex gap-2">
                                                {frameInputsWithUrls.map((input, index) => (
                                                    <div
                                                        key={input.nodeId}
                                                        className={`flex-1 flex flex-col items-center gap-2 p-2 ${listRowClass} rounded-lg border ${isDark ? 'border-neutral-700/50' : 'border-neutral-200'}`}
                                                    >
                                                        <div className="relative w-full aspect-video overflow-hidden rounded bg-black flex items-center justify-center">
                                                            {input.url ? (
                                                                <img
                                                                    src={input.url}
                                                                    alt={input.type === NodeType.VIDEO ? '运动参考' : '角色参考'}
                                                                    className="w-full h-full object-contain"
                                                                />
                                                            ) : (
                                                                <div className="text-[10px] text-neutral-600">无预览</div>
                                                            )}
                                                            <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                                                            <div className="absolute bottom-1 left-1 right-1">
                                                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded block text-center truncate ${input.type === NodeType.VIDEO
                                                                    ? 'bg-purple-600/80 text-white'
                                                                    : 'bg-blue-600/80 text-white'
                                                                    }`}>
                                                                    {input.type === NodeType.VIDEO ? '运动参考' : '角色参考'}
                                                                </span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            /* Vertical draggable layout for Frame-to-Frame */
                                            <div className="space-y-2">
                                                {frameInputsWithUrls.map((input, index) => (
                                                    <div
                                                        key={input.nodeId}
                                                        draggable
                                                        onDragStart={() => setDraggedIndex(index)}
                                                        onDragOver={(e) => e.preventDefault()}
                                                        onDrop={() => {
                                                            if (draggedIndex !== null) {
                                                                handleFrameReorder(draggedIndex, index);
                                                                setDraggedIndex(null);
                                                            }
                                                        }}
                                                        onDragEnd={() => setDraggedIndex(null)}
                                                        className={`flex items-center gap-2 p-2 rounded-lg border cursor-grab active:cursor-grabbing transition-all ${isReferenceMode && isReferenceMentioned(index)
                                                            ? isDark
                                                                ? 'bg-emerald-500/10 border-emerald-500/40'
                                                                : 'bg-emerald-50 border-emerald-300'
                                                            : `${listRowClass} ${isDark ? 'border-transparent' : 'border-neutral-200'}`} ${draggedIndex === index ? 'opacity-50 scale-95' : ''
                                                            }`}
                                                    >
                                                        <GripVertical size={14} className="text-neutral-600" />
                                                        <img
                                                            src={input.url}
                                                            alt={isReferenceMode ? `参考图 ${index + 1}` : `帧 ${index + 1}`}
                                                            className={`w-12 h-12 object-cover rounded ${isReferenceMode && isReferenceMentioned(index) ? 'ring-2 ring-emerald-500/70' : ''}`}
                                                        />
                                                        <div className="flex-1 flex items-center gap-1.5">
                                                            <span className={`text-xs font-medium px-2 py-0.5 rounded ${isDark
                                                                ? (isReferenceMode
                                                                    ? (isReferenceMentioned(index) ? 'bg-emerald-600/30 text-emerald-300' : 'bg-cyan-600/30 text-cyan-400')
                                                                    : input.order === 'start'
                                                                        ? 'bg-green-600/30 text-green-400'
                                                                        : 'bg-orange-600/30 text-orange-400')
                                                                : (isReferenceMode
                                                                    ? (isReferenceMentioned(index) ? 'bg-emerald-100 text-emerald-700' : 'bg-cyan-100 text-cyan-700')
                                                                    : input.order === 'start'
                                                                        ? 'bg-green-100 text-green-700'
                                                                        : 'bg-orange-100 text-orange-700')
                                                                }`}>
                                                                {isReferenceMode
                                                                    ? `参考图 ${index + 1}`
                                                                    : input.order === 'start' ? '起始' : '结束'}
                                                            </span>
                                                            {/* 这张已经在提示词里 @ 过，标出来免得重复拖进来 */}
                                                            {isReferenceMode && isReferenceMentioned(index) && (
                                                                <span className={`flex items-center gap-0.5 text-[9px] px-1 py-0.5 rounded ${isDark ? 'bg-emerald-500/15 text-emerald-400' : 'bg-emerald-100 text-emerald-700'}`}>
                                                                    <AtSign size={9} />
                                                                    已@
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {connectedImageNodes.length > frameInputsWithUrls.length && (
                                            <div className={`text-xs mt-1 ${referenceListActive ? 'text-amber-500/90' : 'text-neutral-500'}`}>
                                                {referenceListActive
                                                    ? `还有 ${connectedImageNodes.length - frameInputsWithUrls.length} 张超出上限，不会送出（当前模型最多 ${referenceLimit} 张）`
                                                    : `还有 ${connectedImageNodes.length - frameInputsWithUrls.length} 个可用输入`}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )
            }
        </div >
    );
};

// Memoize to prevent re-renders when parent state changes
export const NodeControls = memo(NodeControlsComponent);
