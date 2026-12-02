/**
 * NodeConnectors.tsx
 * 
 * Renders the left and right connector buttons for a node.
 * Handles pointer events for drag-to-connect functionality.
 */

import React from 'react';
import { Plus } from 'lucide-react';

interface NodeConnectorsProps {
    nodeId: string;
    onConnectorDown: (e: React.PointerEvent, id: string, side: 'left' | 'right') => void;
    canvasTheme?: 'dark' | 'light';
    selected?: boolean;
    isConnectionTarget?: boolean;
    connectionTargetSide?: 'left' | 'right' | null;
}

export const NodeConnectors: React.FC<NodeConnectorsProps> = ({
    nodeId,
    onConnectorDown,
    canvasTheme = 'dark',
    selected = false,
    isConnectionTarget = false,
    connectionTargetSide = null
}) => {
    const isDark = canvasTheme === 'dark';

    const getButtonClassName = (side: 'left' | 'right') => {
        const isActiveTarget = isConnectionTarget && connectionTargetSide === side;
        const visibilityClassName = selected || isConnectionTarget || isActiveTarget
            ? 'opacity-100'
            : 'opacity-0 group-hover/node:opacity-100';

        return `absolute w-10 h-10 rounded-full border flex items-center justify-center transition-all z-10 cursor-crosshair ${visibilityClassName} ${isActiveTarget
            ? 'ring-2 ring-blue-500 scale-110 border-blue-400 text-white bg-blue-500'
            : isDark
                ? 'border-neutral-700 bg-[#0f0f0f] text-neutral-400 hover:text-white hover:border-neutral-500'
                : 'border-neutral-300 bg-white text-neutral-500 hover:text-neutral-900 hover:border-neutral-400 shadow-sm'
            }`;
    };

    return (
        <>
            {/* Left Connector */}
            <button
                type="button"
                aria-label="从左侧连接节点"
                title="拖拽连接，点击添加节点"
                onPointerDown={(e) => {
                    e.stopPropagation();
                    onConnectorDown(e, nodeId, 'left');
                }}
                className={`-left-12 top-1/2 -translate-y-1/2 ${getButtonClassName('left')}`}
            >
                <Plus size={18} />
            </button>

            {/* Right Connector */}
            <button
                type="button"
                aria-label="从右侧连接节点"
                title="拖拽连接，点击添加节点"
                onPointerDown={(e) => {
                    e.stopPropagation();
                    onConnectorDown(e, nodeId, 'right');
                }}
                className={`-right-12 top-1/2 -translate-y-1/2 ${getButtonClassName('right')}`}
            >
                <Plus size={18} />
            </button>
        </>
    );
};
