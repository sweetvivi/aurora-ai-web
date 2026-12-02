/**
 * NodeContent.tsx
 * 
 * Displays the content area of a canvas node.
 * Handles result display (image/video) and placeholder states.
 */

import React, { useRef, useState, useEffect } from 'react';
import { Loader2, Maximize2, ImageIcon as ImageIcon, Film, Upload, Pencil, Video, GripVertical, Download, Expand, Shrink, HardDrive } from 'lucide-react';
import { NodeData, NodeStatus, NodeType } from '../../types';

interface NodeContentProps {
    data: NodeData;
    inputUrl?: string;
    /** 画布主题：内容区的底色/文字色跟着走，跟外层卡片保持一致 */
    canvasTheme?: 'dark' | 'light';
    selected: boolean;
    isIdle: boolean;
    isLoading: boolean;
    isSuccess: boolean;
    getAspectRatioStyle: () => { aspectRatio: string };
    onUpload?: (nodeId: string, imageDataUrl: string) => void;
    onExpand?: (imageUrl: string, kind?: 'image' | 'video') => void;
    onDragStart?: (nodeId: string, hasContent: boolean) => void;
    onDragEnd?: () => void;
    // Text node callbacks
    onWriteContent?: (nodeId: string) => void;
    onTextToVideo?: (nodeId: string) => void;
    onTextToImage?: (nodeId: string) => void;
    // Image node callbacks
    onImageToImage?: (nodeId: string) => void;
    onImageToVideo?: (nodeId: string) => void;
    onUpdate?: (nodeId: string, updates: Partial<NodeData>) => void;
    // Social sharing
    onPostToX?: (nodeId: string, mediaUrl: string, mediaType: 'image' | 'video') => void;
}

export const NodeContent: React.FC<NodeContentProps> = ({
    data,
    inputUrl,
    canvasTheme = 'dark',
    selected,
    isIdle,
    isLoading,
    isSuccess,
    getAspectRatioStyle,
    onUpload,
    onExpand,
    onDragStart,
    onDragEnd,
    onWriteContent,
    onTextToVideo,
    onTextToImage,
    onImageToImage,
    onImageToVideo,
    onUpdate,
    onPostToX
}) => {
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Theme helper：内容区自有底色，和 CanvasNode 外卡片的 isDark 判断保持一致
    const isDark = canvasTheme === 'dark';

    // 文本节点容器
    const textCardClass = isDark ? 'bg-[#1a1a1a]' : 'bg-neutral-50';
    // 图片/视频空状态容器
    const emptyCardClass = isDark ? 'bg-[#141414]' : 'bg-neutral-100';
    // 空状态虚线边框（仅选中时出现）
    const emptyDashedBorderClass = isDark ? 'border-neutral-800' : 'border-neutral-300';
    // 文本编辑区的文字与占位符
    const textEditClass = isDark
        ? 'text-white placeholder:text-neutral-600'
        : 'text-neutral-900 placeholder:text-neutral-400';
    // 「尝试：」等次要文案
    const subtleTextClass = 'text-neutral-500';
    // 空状态中央图标（暗色下比底色亮一档，浅色下比底色暗一档）
    const emptyIconClass = isDark ? 'text-neutral-700' : 'text-neutral-300';
    // 上传按钮
    const uploadBtnClass = isDark
        ? 'bg-neutral-800/80 hover:bg-neutral-700 text-white'
        : 'bg-white hover:bg-neutral-50 text-neutral-800 border border-neutral-200 shadow-sm';
    // 展开/缩小按钮
    const expandBtnClass = isDark
        ? 'text-neutral-500 hover:text-white hover:bg-neutral-700'
        : 'text-neutral-500 hover:text-neutral-900 hover:bg-neutral-200';

    // Local state for text node textarea to prevent lag
    const [localPrompt, setLocalPrompt] = useState(data.prompt || '');
    const updateTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const lastSentPromptRef = useRef<string | undefined>(data.prompt); // Track what we sent
    const textAreaRef = useRef<HTMLTextAreaElement>(null);

    /**
     * 文本节点进入编辑态时聚焦，但**不允许它拖动文档**。
     *
     * 原来这里是 JSX 上的 `autoFocus`。画布是「固定视口 + transform 平移」，节点经常在视口外
     * （恢复工作流时尤其常见），浏览器为了露出刚聚焦的元素会把整个 <html> 滚下去一两千像素：
     * 画布底板 #canvas-background（absolute inset-0）随之离开视口，空白处的 pointerdown
     * 目标变成 <html>，中键平移与左键框选一起静默失效；而 body 隐藏了滚动条、顶栏是 fixed，
     * 用户根本看不出页面被滚过。
     * `preventScroll: true` 只聚焦、不滚动，文档位置纹丝不动。
     */
    useEffect(() => {
        if (data.type !== NodeType.TEXT || data.textMode !== 'editing') return;
        textAreaRef.current?.focus({ preventScroll: true });
    }, [data.type, data.textMode]);

    // Helper: Check if node is image-type (includes local image model)
    const isImageType = data.type === NodeType.IMAGE || data.type === NodeType.LOCAL_IMAGE_MODEL;
    // Helper: Check if node is video-type (includes local video model)
    const isVideoType = data.type === NodeType.VIDEO || data.type === NodeType.LOCAL_VIDEO_MODEL;
    // Helper: Check if node is local model
    const isLocalModel = data.type === NodeType.LOCAL_IMAGE_MODEL || data.type === NodeType.LOCAL_VIDEO_MODEL;
    // Helper: 参考图模式（视频节点连了图，且当前按参考图跑而不是首帧 / 首尾帧）
    const isReferenceMode = data.videoMode === 'reference';

    // Sync local state ONLY when data.prompt changes externally (not from our own update)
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

    const handleTextChange = (value: string) => {
        setLocalPrompt(value); // Update local state immediately
        lastSentPromptRef.current = value; // Track that we're about to send this

        // Debounce parent update
        if (updateTimeoutRef.current) {
            clearTimeout(updateTimeoutRef.current);
        }
        updateTimeoutRef.current = setTimeout(() => {
            onUpdate?.(data.id, { prompt: value });
        }, 150);
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !onUpload) return;

        const reader = new FileReader();
        reader.onloadend = () => {
            onUpload(data.id, reader.result as string);
        };
        reader.readAsDataURL(file);
    };

    return (
        <div className={`transition-all duration-200 ${!selected ? 'p-0 rounded-2xl overflow-hidden' : 'p-1'}`}>
            {/* Hidden File Input - Always rendered for upload functionality (image types only) */}
            {isImageType && onUpload && (
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleFileChange}
                />
            )}

            {/* Result View - Show when successful OR when regenerating (loading with existing content) */}
            {(isSuccess || isLoading) && data.resultUrl ? (
                <div
                    className={`relative w-full bg-black group/image ${!selected ? '' : 'rounded-xl overflow-hidden'}`}
                    style={getAspectRatioStyle()}
                >
                    {isVideoType ? (
                        <video src={data.resultUrl} controls loop className="w-full h-full object-cover" />
                    ) : (
                        <img src={data.resultUrl} alt="生成结果" className="w-full h-full object-cover pointer-events-none" />
                    )}

                    {/* Regenerating Overlay - Shows when loading with existing content */}
                    {isLoading && (
                        <div className="absolute inset-0 bg-black/60 backdrop-blur-sm flex flex-col items-center justify-center z-20">
                            <Loader2 size={40} className="animate-spin text-blue-400" />
                            <span className="mt-3 text-sm text-white font-medium">正在重新生成...</span>
                        </div>
                    )}
                </div>
            ) : data.type === NodeType.TEXT ? (
                /* Text Node - Menu or Editing Mode */
                <div className={`relative w-full ${textCardClass} rounded-2xl overflow-hidden ${selected ? 'ring-1 ring-blue-500/30' : ''}`}>
                    {data.textMode === 'editing' ? (
                        /* Editing Mode - Text Area */
                        <div className="p-4">
                            <textarea
                                ref={textAreaRef}
                                value={localPrompt}
                                onChange={(e) => handleTextChange(e.target.value)}
                                onPointerDown={(e) => e.stopPropagation()}
                                onWheel={(e) => e.stopPropagation()}
                                onBlur={() => {
                                    // Ensure final value is saved on blur
                                    if (updateTimeoutRef.current) {
                                        clearTimeout(updateTimeoutRef.current);
                                    }
                                    if (localPrompt !== data.prompt) {
                                        onUpdate?.(data.id, { prompt: localPrompt });
                                    }
                                }}
                                placeholder="在此输入文本内容..."
                                className={`w-full bg-transparent text-sm resize-none outline-none ${textEditClass}`}
                                style={{ minHeight: data.isPromptExpanded ? '300px' : '150px' }}
                            />
                            {/* Expand/Shrink Button */}
                            <div className="flex justify-end mt-2">
                                <button
                                    onClick={() => onUpdate?.(data.id, { isPromptExpanded: !data.isPromptExpanded })}
                                    onPointerDown={(e) => e.stopPropagation()}
                                    className={`flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded transition-colors ${expandBtnClass}`}
                                    title={data.isPromptExpanded ? '缩小文本区域' : '展开文本区域'}
                                >
                                    {data.isPromptExpanded ? <Shrink size={12} /> : <Expand size={12} />}
                                    <span>{data.isPromptExpanded ? '缩小' : '展开'}</span>
                                </button>
                            </div>
                        </div>
                    ) : (
                        /* Menu Mode - Show Options */
                        <div className="p-5 flex flex-col gap-4">
                            {/* Header */}
                            <div className={`${subtleTextClass} text-sm font-medium`}>
                                尝试：
                            </div>

                            {/* Menu Options */}
                            <div className="flex flex-col gap-1">
                                <TextNodeMenuItem
                                    icon={<Pencil size={16} />}
                                    label="自己编写内容"
                                    onClick={() => onWriteContent?.(data.id)}
                                    isDark={isDark}
                                />
                                <TextNodeMenuItem
                                    icon={<Video size={16} />}
                                    label="文本生成视频"
                                    onClick={() => onTextToVideo?.(data.id)}
                                    isDark={isDark}
                                />
                                <TextNodeMenuItem
                                    icon={<ImageIcon size={16} />}
                                    label="文本生成图片"
                                    onClick={() => onTextToImage?.(data.id)}
                                    isDark={isDark}
                                />
                            </div>
                        </div>
                    )}
                </div>
            ) : (
                /* Placeholder / Empty State for Image/Video */
                <div className={`relative w-full aspect-[4/3] ${emptyCardClass} flex flex-col items-center justify-center gap-3 overflow-hidden
            ${isLoading ? 'animate-pulse' : ''} 
            ${!selected ? 'rounded-2xl' : `rounded-xl border border-dashed ${emptyDashedBorderClass}`}`
                }>
                    {/* Input Image Preview for Video Nodes */}
                    {isVideoType && inputUrl && (
                        <div className="absolute inset-0 z-0">
                            <img
                                src={inputUrl}
                                alt={isReferenceMode ? '参考图' : '输入帧'}
                                className="w-full h-full object-cover opacity-30 blur-sm"
                            />
                            <div className="absolute inset-0 bg-black/40" />
                            {/* 角标跟着模式走：参考图模式下去掉「输入帧」的说法，免得和面板里的「参考图 1/2」对不上 */}
                            <div className="absolute top-2 left-2 px-2 py-1 bg-black/60 rounded text-[10px] text-white font-medium flex items-center gap-1">
                                <ImageIcon size={10} />
                                {isReferenceMode ? '参考图' : '输入帧'}
                            </div>
                        </div>
                    )}

                    {isLoading ? (
                        <div className="relative z-10 flex flex-col items-center gap-2">
                            <Loader2 size={32} className="animate-spin text-blue-400" />
                            <span className="text-xs text-neutral-500 font-medium">生成中...</span>
                        </div>
                    ) : (
                        <div className="relative z-10 flex flex-col items-center gap-3">
                            {/* Upload Button for Image Nodes (including local image models) */}
                            {isImageType && onUpload && (
                                <>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        onChange={handleFileChange}
                                    />
                                    <button
                                        onClick={() => fileInputRef.current?.click()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${uploadBtnClass}`}
                                    >
                                        <Upload size={16} />
                                        上传
                                    </button>
                                </>
                            )}

                            <div className={emptyIconClass}>
                                {isVideoType ? (
                                    isLocalModel ? <><Film size={40} /><HardDrive size={16} className="absolute -bottom-1 -right-1 text-purple-400" /></> : <Film size={40} />
                                ) : (
                                    isLocalModel ? <><ImageIcon size={40} /><HardDrive size={16} className="absolute -bottom-1 -right-1 text-purple-400" /></> : <ImageIcon size={40} />
                                )}
                            </div>
                            {selected && (
                                <>
                                    <div className={`${subtleTextClass} text-sm font-medium`}>
                                        {isVideoType && inputUrl
                                            ? "已就绪，可生成动画"
                                            : isVideoType
                                                ? "等待输入..."
                                                : isLocalModel
                                                    ? "选择模型并输入提示词"
                                                    : "尝试："
                                        }
                                    </div>
                                    {!isVideoType && !isLocalModel && (
                                        <div className="flex flex-col gap-1 w-full px-2">
                                            <TextNodeMenuItem
                                                icon={<ImageIcon size={16} />}
                                                label="图片生成图片"
                                                onClick={() => onImageToImage?.(data.id)}
                                                isDark={isDark}
                                            />
                                            <TextNodeMenuItem
                                                icon={<Film size={16} />}
                                                label="图片生成视频"
                                                onClick={() => onImageToVideo?.(data.id)}
                                                isDark={isDark}
                                            />
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

// ============================================================================
// HELPER COMPONENTS
// ============================================================================

interface TextNodeMenuItemProps {
    icon: React.ReactNode;
    label: string;
    onClick?: () => void;
    /** 画布主题：浅色模式下菜单项文字/悬浮底色也要跟着变 */
    isDark?: boolean;
}

/**
 * Menu item component for Text node options
 */
const TextNodeMenuItem: React.FC<TextNodeMenuItemProps> = ({ icon, label, onClick, isDark = true }) => (
    <button
        className={`flex items-center gap-3 w-full p-2.5 rounded-lg text-left transition-colors ${isDark
            ? 'text-neutral-400 hover:bg-[#252525] hover:text-white'
            : 'text-neutral-600 hover:bg-neutral-200/70 hover:text-neutral-900'
            }`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onClick}
    >
        <span className="text-neutral-500">{icon}</span>
        <span className="text-sm font-medium">{label}</span>
    </button>
);
