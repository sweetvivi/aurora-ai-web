/**
 * ConnectionsLayer.tsx
 * 
 * Renders the SVG connections between nodes on the canvas.
 * Includes permanent connections and temporary drag connections.
 */

import React from 'react';
import { NodeData, Viewport } from '../../types';
import { calculateConnectionPath } from '../../utils/connectionHelpers';
import { getScaledNodeSize } from '../../utils/nodeDimensions';

interface Connection {
    parentId: string;
    childId: string;
}

interface ConnectionsLayerProps {
    nodes: NodeData[];
    viewport: Viewport;
    // Connection dragging state
    isDraggingConnection: boolean;
    connectionStart: { nodeId: string; handle: 'left' | 'right' } | null;
    tempConnectionEnd: { x: number; y: number } | null;
    // Selection
    selectedConnection: Connection | null;
    onEdgeClick: (e: React.MouseEvent, parentId: string, childId: string) => void;
    canvasTheme?: 'dark' | 'light';
}

export const ConnectionsLayer: React.FC<ConnectionsLayerProps> = ({
    nodes,
    viewport,
    isDraggingConnection,
    connectionStart,
    tempConnectionEnd,
    selectedConnection,
    onEdgeClick,
    canvasTheme = 'dark'
}) => {
    // Render permanent connections between nodes
    const connections: React.ReactNode[] = [];
    const getNodeSize = (node: NodeData, knownParent?: NodeData) => {
        const parentNode = knownParent || (
            node.parentIds?.length
                ? nodes.find(candidate => candidate.id === node.parentIds![0])
                : undefined
        );
        return getScaledNodeSize(node, parentNode);
    };

    nodes.forEach(node => {
        if (!node.parentIds || node.parentIds.length === 0) return;

        node.parentIds.forEach(parentId => {
            const parent = nodes.find(n => n.id === parentId);
            if (!parent) return;

            const parentSize = getNodeSize(parent);
            const childSize = getNodeSize(node, parent);
            const startX = parent.x + parentSize.width;
            const startY = parent.y + parentSize.height / 2;
            const endX = node.x;
            const endY = node.y + childSize.height / 2;

            const path = calculateConnectionPath(startX, startY, endX, endY, 'right');
            const isSelected = selectedConnection?.parentId === parentId && selectedConnection?.childId === node.id;

            connections.push(
                <g
                    key={`${parent.id}-${node.id}`}
                    onClick={(e) => onEdgeClick(e, parent.id, node.id)}
                    className="cursor-pointer group pointer-events-auto"
                >
                    <path d={path} stroke="transparent" strokeWidth="20" fill="none" />
                    <path
                        d={path}
                        stroke={isSelected
                            ? (canvasTheme === 'dark' ? '#fff' : '#2563eb')
                            : (canvasTheme === 'dark' ? '#444' : '#d1d5db')}
                        strokeWidth="2"
                        fill="none"
                        className={`transition-colors ${!isSelected ? (canvasTheme === 'dark' ? 'group-hover:stroke-neutral-300' : 'group-hover:stroke-neutral-500') : ''}`}
                    />
                </g>
            );
        });
    });

    // Render temporary drag connection
    let tempLine = null;
    if (isDraggingConnection && connectionStart && tempConnectionEnd) {
        const startNode = nodes.find(n => n.id === connectionStart.nodeId);
        if (startNode) {
            const startNodeSize = getNodeSize(startNode);
            const startX = connectionStart.handle === 'right'
                ? startNode.x + startNodeSize.width
                : startNode.x;
            const startY = startNode.y + startNodeSize.height / 2;
            const endX = (tempConnectionEnd.x - viewport.x) / viewport.zoom;
            const endY = (tempConnectionEnd.y - viewport.y) / viewport.zoom;

            const path = calculateConnectionPath(
                startX,
                startY,
                endX,
                endY,
                connectionStart.handle
            );

            tempLine = (
                <path
                    d={path}
                    stroke={canvasTheme === 'dark' ? '#fff' : '#2563eb'}
                    strokeWidth="2"
                    strokeDasharray="5,5"
                    fill="none"
                    className="pointer-events-none opacity-50"
                />
            );
        }
    }

    return (
        <>
            {connections}
            {tempLine}
        </>
    );
};
