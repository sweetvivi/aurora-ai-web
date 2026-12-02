/**
 * ExpandedMediaModal.tsx
 * 
 * Fullscreen media preview modal with mouse wheel zoom support.
 * Prevents browser window zoom while allowing image/video zoom.
 */

import React, { useState, useCallback, useRef, useEffect } from 'react';

// ============================================================================
// TYPES
// ============================================================================

interface ExpandedMediaModalProps {
    mediaUrl: string | null;
    /**
     * 媒体类型。节点侧知道自己是图片还是视频，必须显式传入。
     *
     * 生成结果地址是后端受保护资源（`/api/v1/ai-canvas/assets/{key}/content`，
     * 可能还带 `?t=` 缓存戳），既不含 "video" 也没有 `.mp4` 后缀，
     * 单靠地址猜类型会把视频渲染成 `<img>`，全屏预览就是一片空白。
     */
    mediaKind?: 'image' | 'video';
    onClose: () => void;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.15;

/** 常见视频后缀，用于兜底推断（优先信任调用方传入的 mediaKind） */
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'ogg', 'avi', 'mkv']);

/**
 * 地址兜底推断：去掉查询串 / hash 后再看后缀与路径。
 * 只作为 `mediaKind` 缺省时的后备，不要指望它能识别所有受保护地址。
 */
function guessMediaKind(url: string): 'image' | 'video' {
    const clean = url.split('?')[0].split('#')[0].toLowerCase();
    if (clean.startsWith('data:video/')) return 'video';
    if (clean.startsWith('data:image/')) return 'image';
    const ext = clean.slice(clean.lastIndexOf('.') + 1);
    if (VIDEO_EXTENSIONS.has(ext)) return 'video';
    if (/\/videos?\//.test(clean) || /(^|[/_.-])video([/_.-]|$)/.test(clean)) return 'video';
    return 'image';
}

// ============================================================================
// COMPONENT
// ============================================================================

export const ExpandedMediaModal: React.FC<ExpandedMediaModalProps> = ({
    mediaUrl,
    mediaKind,
    onClose
}) => {
    // --- State ---
    const [zoom, setZoom] = useState(1);
    const [position, setPosition] = useState({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    /** 媒体自身加载失败时给出明确提示，而不是留一块黑屏让人以为「打不开」 */
    const [loadError, setLoadError] = useState(false);

    const containerRef = useRef<HTMLDivElement>(null);

    // --- Reset zoom and position when media changes ---
    useEffect(() => {
        setZoom(1);
        setPosition({ x: 0, y: 0 });
        setLoadError(false);
    }, [mediaUrl]);

    // --- Wheel handler to zoom in/out ---
    const handleWheel = useCallback((e: React.WheelEvent) => {
        // Note: preventDefault is handled by the native event listener with { passive: false }
        // React synthetic wheel events are passive by default, so we can't call preventDefault here
        e.stopPropagation();

        // Calculate new zoom level
        const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
        setZoom(prev => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev + delta)));
    }, []);

    // --- Native wheel event handler to prevent browser zoom ---
    useEffect(() => {
        const container = containerRef.current;
        if (!container || !mediaUrl) return;

        const handleNativeWheel = (e: WheelEvent) => {
            // Prevent browser zoom when using Ctrl+Wheel
            e.preventDefault();
        };

        // Use passive: false to allow preventDefault
        container.addEventListener('wheel', handleNativeWheel, { passive: false });

        return () => {
            container.removeEventListener('wheel', handleNativeWheel);
        };
    }, [mediaUrl]);

    // --- Drag to pan when zoomed ---
    const handlePointerDown = useCallback((e: React.PointerEvent) => {
        if (zoom > 1) {
            e.preventDefault();
            setIsDragging(true);
            setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }
    }, [zoom, position]);

    const handlePointerMove = useCallback((e: React.PointerEvent) => {
        if (isDragging) {
            setPosition({
                x: e.clientX - dragStart.x,
                y: e.clientY - dragStart.y
            });
        }
    }, [isDragging, dragStart]);

    const handlePointerUp = useCallback((e: React.PointerEvent) => {
        if (isDragging) {
            setIsDragging(false);
            (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        }
    }, [isDragging]);

    // --- Close on backdrop click (only if not dragging and at default zoom) ---
    const handleBackdropClick = useCallback((e: React.MouseEvent) => {
        if (e.target === e.currentTarget && !isDragging) {
            onClose();
        }
    }, [onClose, isDragging]);

    // --- Reset zoom to 1x ---
    const handleResetZoom = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
        setZoom(1);
        setPosition({ x: 0, y: 0 });
    }, []);

    // --- Keyboard shortcuts ---
    useEffect(() => {
        if (!mediaUrl) return;

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onClose();
            } else if (e.key === '0') {
                // Reset zoom with '0' key
                setZoom(1);
                setPosition({ x: 0, y: 0 });
            } else if (e.key === '+' || e.key === '=') {
                setZoom(prev => Math.min(MAX_ZOOM, prev + ZOOM_STEP));
            } else if (e.key === '-') {
                setZoom(prev => Math.max(MIN_ZOOM, prev - ZOOM_STEP));
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [mediaUrl, onClose]);

    // Don't render if no media URL
    if (!mediaUrl) return null;

    const isVideo = mediaKind ? mediaKind === 'video' : guessMediaKind(mediaUrl) === 'video';

    return (
        <div
            ref={containerRef}
            className="fixed inset-0 bg-black/90 backdrop-blur-sm flex items-center justify-center z-[100]"
            onClick={handleBackdropClick}
            onWheel={handleWheel}
            style={{ cursor: zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'pointer' }}
        >
            {/* Close Button */}
            <button
                className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors z-10"
                onClick={onClose}
            >
                <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 18L18 6M6 6l12 12" />
                </svg>
            </button>

            {/* Zoom Controls */}
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-3 bg-black/60 backdrop-blur-sm rounded-full px-4 py-2 z-10">
                <button
                    className="p-1 text-white/80 hover:text-white transition-colors"
                    onClick={(e) => { e.stopPropagation(); setZoom(prev => Math.max(MIN_ZOOM, prev - ZOOM_STEP)); }}
                >
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M5 12h14" />
                    </svg>
                </button>
                <span className="text-white/90 text-sm font-medium min-w-[50px] text-center">
                    {Math.round(zoom * 100)}%
                </span>
                <button
                    className="p-1 text-white/80 hover:text-white transition-colors"
                    onClick={(e) => { e.stopPropagation(); setZoom(prev => Math.min(MAX_ZOOM, prev + ZOOM_STEP)); }}
                >
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 5v14M5 12h14" />
                    </svg>
                </button>
                {zoom !== 1 && (
                    <button
                        className="ml-2 px-2 py-0.5 text-xs text-white/80 hover:text-white bg-white/10 hover:bg-white/20 rounded transition-colors"
                        onClick={handleResetZoom}
                    >
                        重置
                    </button>
                )}
            </div>

            {/* Zoom Hint */}
            <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white/50 text-sm pointer-events-none">
                滚轮缩放 • 放大后可拖动平移
            </div>

            {/* Media Content */}
            <div
                className="max-w-[90vw] max-h-[90vh] select-none"
                style={{
                    transform: `translate(${position.x}px, ${position.y}px) scale(${zoom})`,
                    transformOrigin: 'center center',
                    transition: isDragging ? 'none' : 'transform 0.1s ease-out',
                    cursor: zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'default'
                }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onClick={(e) => e.stopPropagation()}
            >
                {loadError ? (
                    <div className="flex flex-col items-center gap-2 px-8 py-10 text-center text-white/70">
                        <svg className="w-8 h-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <circle cx="12" cy="12" r="9" />
                            <path d="M12 8v5M12 16h.01" />
                        </svg>
                        <p className="text-sm">{isVideo ? '视频加载失败，请关闭后重试' : '图片加载失败，请关闭后重试'}</p>
                    </div>
                ) : isVideo ? (
                    <video
                        src={mediaUrl}
                        controls
                        autoPlay
                        playsInline
                        preload="auto"
                        onError={() => setLoadError(true)}
                        className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
                        draggable={false}
                    />
                ) : (
                    <img
                        src={mediaUrl}
                        alt="全屏预览"
                        onError={() => setLoadError(true)}
                        className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
                        draggable={false}
                    />
                )}
            </div>
        </div>
    );
};
