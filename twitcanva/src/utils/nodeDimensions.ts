import { NodeData, NodeStatus, NodeType } from '../types';

export const MIN_NODE_SCALE = 0.5;
export const MAX_NODE_SCALE = 2;

const hasVisibleResult = (node?: NodeData): node is NodeData => Boolean(
    node?.resultUrl &&
    (node.status === NodeStatus.SUCCESS || node.status === NodeStatus.LOADING)
);

const parseAspectRatio = (ratio?: string, separator: '/' | ':' = '/'): number | null => {
    if (!ratio) return null;

    const parts = ratio.split(separator);
    if (parts.length !== 2) return null;

    const width = Number.parseFloat(parts[0]);
    const height = Number.parseFloat(parts[1]);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        return null;
    }

    return width / height;
};

export const clampNodeScale = (scale: number): number => (
    Math.min(Math.max(scale, MIN_NODE_SCALE), MAX_NODE_SCALE)
);

export const getNodeScale = (node: NodeData): number => {
    const scale = node.scale;
    return Number.isFinite(scale) ? clampNodeScale(scale as number) : 1;
};

/**
 * Returns the unscaled card width. Node scaling is applied separately through
 * the node wrapper transform so text, media, controls and connectors stay in sync.
 */
export const getNodeWidth = (node: NodeData, parentNode?: NodeData): number => {
    if (node.type === NodeType.IMAGE_EDITOR) {
        const inputNode = hasVisibleResult(parentNode)
            ? parentNode
            : hasVisibleResult(node)
                ? node
                : undefined;

        if (!inputNode) return 340;

        const aspectRatio = parseAspectRatio(inputNode.resultAspectRatio);
        if (aspectRatio && aspectRatio < 1) {
            return 500 * aspectRatio;
        }

        return 500;
    }

    if (node.type === NodeType.VIDEO_EDITOR) {
        const hasInput = hasVisibleResult(parentNode) || hasVisibleResult(node);
        return hasInput ? 500 : 340;
    }

    if (node.type === NodeType.VIDEO || node.type === NodeType.LOCAL_VIDEO_MODEL) {
        return 385;
    }
    if (node.type === NodeType.CAMERA_ANGLE) return 340;

    return 365;
};

/**
 * Estimates the unscaled card height for connection endpoints, selection boxes
 * and viewport navigation. The card content currently fills the whole node.
 */
export const getNodeHeight = (node: NodeData, parentNode?: NodeData): number => {
    const baseWidth = getNodeWidth(node, parentNode);

    if (node.type === NodeType.IMAGE_EDITOR) {
        const inputNode = hasVisibleResult(parentNode)
            ? parentNode
            : hasVisibleResult(node)
                ? node
                : undefined;

        if (!inputNode) return 380;

        const aspectRatio = parseAspectRatio(inputNode.resultAspectRatio);
        if (!aspectRatio) return 380;

        return aspectRatio < 1 ? 500 : 500 / aspectRatio;
    }

    if (node.type === NodeType.VIDEO_EDITOR) {
        const hasInput = hasVisibleResult(parentNode) || hasVisibleResult(node);
        return hasInput ? 500 / (16 / 9) : 380;
    }

    if (node.type === NodeType.CAMERA_ANGLE) {
        if (hasVisibleResult(node)) {
            const aspectRatio = parseAspectRatio(node.resultAspectRatio);
            if (aspectRatio) return baseWidth / aspectRatio;
        }
        return 340;
    }

    let aspectRatio = 4 / 3;
    if (hasVisibleResult(node)) {
        aspectRatio =
            parseAspectRatio(node.resultAspectRatio) ||
            parseAspectRatio(node.aspectRatio, ':') ||
            16 / 9;
    }

    return baseWidth / aspectRatio;
};

export const getScaledNodeSize = (node: NodeData, parentNode?: NodeData) => {
    const scale = getNodeScale(node);
    return {
        width: getNodeWidth(node, parentNode) * scale,
        height: getNodeHeight(node, parentNode) * scale
    };
};
