import React, { useRef } from 'react';
import { MoveDiagonal2 } from 'lucide-react';
import {
    clampNodeScale,
    MAX_NODE_SCALE,
    MIN_NODE_SCALE
} from '../../utils/nodeDimensions';

interface NodeResizeHandleProps {
    selected: boolean;
    scale: number;
    zoom: number;
    canvasTheme?: 'dark' | 'light';
    onPreviewScale: (scale: number) => void;
    onCommitScale: (scale: number) => void;
}

interface ResizeDragState {
    pointerId: number;
    startClientX: number;
    startScale: number;
    baseWidth: number;
    currentScale: number;
}

export const NodeResizeHandle: React.FC<NodeResizeHandleProps> = ({
    selected,
    scale,
    zoom,
    canvasTheme = 'dark',
    onPreviewScale,
    onCommitScale
}) => {
    const dragRef = useRef<ResizeDragState | null>(null);
    const isDark = canvasTheme === 'dark';

    if (!selected) return null;

    const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;

        event.preventDefault();
        event.stopPropagation();

        const renderedWidth = event.currentTarget.parentElement?.getBoundingClientRect().width;
        const safeScale = Math.max(scale, MIN_NODE_SCALE);
        const baseWidth = renderedWidth && zoom > 0
            ? renderedWidth / (safeScale * zoom)
            : 365;

        dragRef.current = {
            pointerId: event.pointerId,
            startClientX: event.clientX,
            startScale: scale,
            baseWidth,
            currentScale: scale
        };
        event.currentTarget.setPointerCapture(event.pointerId);
    };

    const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;

        event.preventDefault();
        event.stopPropagation();

        const deltaScale = (event.clientX - drag.startClientX) / (drag.baseWidth * zoom);
        const nextScale = clampNodeScale(drag.startScale + deltaScale);
        drag.currentScale = nextScale;
        onPreviewScale(nextScale);
    };

    const finishResize = (event: React.PointerEvent<HTMLButtonElement>) => {
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;

        event.preventDefault();
        event.stopPropagation();
        dragRef.current = null;

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }

        onCommitScale(drag.currentScale);
    };

    return (
        <button
            type="button"
            aria-label="拖拽缩放节点"
            title={`拖拽缩放节点（${Math.round(MIN_NODE_SCALE * 100)}%-${MAX_NODE_SCALE * 100}%）`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
            className={`absolute -bottom-2.5 -right-2.5 z-30 flex h-6 w-6 cursor-nwse-resize touch-none items-center justify-center rounded-full border shadow-lg transition-colors ${isDark
                ? 'border-blue-400/70 bg-neutral-900 text-blue-300 hover:bg-neutral-800'
                : 'border-blue-500/60 bg-white text-blue-600 hover:bg-blue-50'
                }`}
        >
            <MoveDiagonal2 size={13} strokeWidth={2.2} />
        </button>
    );
};
