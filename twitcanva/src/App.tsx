/**
 * App.tsx
 * 
 * Main application component for TwitCanva.
 * Orchestrates canvas, nodes, connections, and user interactions.
 * Uses custom hooks for state management and logic separation.
 */

import React, { useState, useEffect, useRef } from 'react';
import { Toolbar } from './components/Toolbar';
import { TopBar } from './components/TopBar';
import { CanvasNode } from './components/canvas/CanvasNode';
import { ConnectionsLayer } from './components/canvas/ConnectionsLayer';
import { ContextMenu } from './components/ContextMenu';
import { ContextMenuState, NodeData, NodeStatus, NodeType } from './types';
import { generateImage, generateVideo } from './services/generationService';
import { resolveMediaUrl } from './services/apiClient';
import { useCanvasNavigation } from './hooks/useCanvasNavigation';
import { useNodeManagement } from './hooks/useNodeManagement';
import { useConnectionDragging } from './hooks/useConnectionDragging';
import { useNodeDragging } from './hooks/useNodeDragging';
import { useGeneration } from './hooks/useGeneration';
import { useSelectionBox } from './hooks/useSelectionBox';
import { useGroupManagement } from './hooks/useGroupManagement';
import { useHistory } from './hooks/useHistory';
import { useCanvasTitle } from './hooks/useCanvasTitle';
import { useWorkflow, readLastOpenedWorkflowId, fetchLatestWorkflowId } from './hooks/useWorkflow';
import { useImageEditor } from './hooks/useImageEditor';
import { useVideoEditor } from './hooks/useVideoEditor';
import { usePanelState } from './hooks/usePanelState';
import { useAssetHandlers } from './hooks/useAssetHandlers';
import { useTextNodeHandlers } from './hooks/useTextNodeHandlers';
import { useImageNodeHandlers } from './hooks/useImageNodeHandlers';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useContextMenuHandlers } from './hooks/useContextMenuHandlers';
import { useAutoSave } from './hooks/useAutoSave';
import { useGenerationRecovery } from './hooks/useGenerationRecovery';
import { useVideoFrameExtraction } from './hooks/useVideoFrameExtraction';
import { extractVideoLastFrame } from './utils/videoHelpers';
import { createUuid } from './utils/uuid';
import { SelectionBoundingBox } from './components/canvas/SelectionBoundingBox';
import { WorkflowPanel } from './components/WorkflowPanel';
import { HistoryPanel } from './components/HistoryPanel';
import { ImageEditorModal } from './components/modals/ImageEditorModal';
import { VideoEditorModal } from './components/modals/VideoEditorModal';
import { ExpandedMediaModal } from './components/modals/ExpandedMediaModal';
import { CreateAssetModal } from './components/modals/CreateAssetModal';
import { TikTokImportModal } from './components/modals/TikTokImportModal';
import { TwitterPostModal } from './components/modals/TwitterPostModal';
import { TikTokPostModal } from './components/modals/TikTokPostModal';
import { AssetLibraryPanel } from './components/AssetLibraryPanel';
import { hasAssetDragData, readAssetDragData } from './utils/assetDrag';
import { hasSystemFileDrag } from './utils/droppedFiles';
import { useCanvasFileDrop } from './hooks/useCanvasFileDrop';
import { useTikTokImport } from './hooks/useTikTokImport';
import { useStoryboardGenerator } from './hooks/useStoryboardGenerator';
import { StoryboardGeneratorModal } from './components/modals/StoryboardGeneratorModal';
import { StoryboardVideoModal } from './components/modals/StoryboardVideoModal';

// ============================================================================
// MAIN COMPONENT
// ============================================================================

/**
 * 社交发布 / 导入（X、TikTok）依赖 TwitCanva 自带服务端（`localhost:3001`），
 * Aurora AI 后端暂时没有对应接口，先把入口关掉，避免请求打到不存在的地址。
 * 后端补齐 X / TikTok 接口后把这里改成 true，并接上 apiClient 即可。
 */
const SOCIAL_INTEGRATIONS_ENABLED = false;

// Helper to convert URL/Blob to Base64
const urlToBase64 = async (url: string): Promise<string> => {
  if (url.startsWith('data:image')) return url;

  try {
    // 受保护地址（/api/...）先换成带 Bearer 的 blob URL 再读取
    const displayUrl = await resolveMediaUrl(url);
    const response = await fetch(displayUrl);
    const blob = await response.blob();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch (e) {
    console.error("Error converting URL to base64:", e);
    return "";
  }
};

export default function App() {
  // ============================================================================
  // STATE
  // ============================================================================

  const [hasApiKey] = useState(true); // Backend handles API key
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    isOpen: false,
    x: 0,
    y: 0,
    type: 'global'
  });

  const [canvasTheme, setCanvasTheme] = useState<'dark' | 'light'>('dark');

  // Panel state management (history, chat, asset library, expand)
  const {
    isHistoryPanelOpen,
    historyPanelY,
    handleHistoryClick: panelHistoryClick,
    closeHistoryPanel,
    expandedImageUrl,
    expandedMediaKind,
    handleExpandImage,
    handleCloseExpand,
    isAssetLibraryOpen,
    assetLibraryY,
    assetLibraryVariant,
    handleAssetsClick: panelAssetsClick,
    closeAssetLibrary,
    openAssetLibraryModal,
    handleNodeDragStart,
    handleNodeDragEnd
  } = usePanelState();

  const [canvasHoveredNodeId, setCanvasHoveredNodeId] = useState<string | null>(null);

  /** 素材正被拖到画布上方：给一层高亮边框，否则用户不知道这里能不能放 */
  const [isAssetDragOver, setIsAssetDragOver] = useState(false);

  /** 从电脑拖文件到画布上方：单独一个状态，提示文案和素材库拖拽不一样 */
  const [isFileDragOver, setIsFileDragOver] = useState(false);


  // Canvas title state (via hook)
  const {
    canvasTitle,
    setCanvasTitle,
    isEditingTitle,
    setIsEditingTitle,
    editingTitleValue,
    setEditingTitleValue,
    canvasTitleInputRef
  } = useCanvasTitle();

  const {
    viewport,
    setViewport,
    canvasRef,
    handleWheel: baseHandleWheel,
    handleSliderZoom
  } = useCanvasNavigation();

  // Wrap handleWheel to pass hovered node for zoom-to-center
  const handleWheel = (e: React.WheelEvent) => {
    const hoveredNode = canvasHoveredNodeId ? nodes.find(n => n.id === canvasHoveredNodeId) : undefined;
    baseHandleWheel(e, hoveredNode);
  };

  const {
    nodes,
    setNodes,
    selectedNodeIds,
    setSelectedNodeIds,
    addNode,
    updateNode,
    deleteNode,
    deleteNodes,
    clearSelection,
    handleSelectTypeFromMenu
  } = useNodeManagement();

  const {
    isDraggingConnection,
    connectionStart,
    tempConnectionEnd,
    hoveredNodeId: connectionHoveredNodeId,
    hoveredSide: connectionHoveredSide,
    selectedConnection,
    setSelectedConnection,
    handleConnectorPointerDown,
    updateConnectionDrag,
    completeConnectionDrag,
    handleEdgeClick,
    deleteSelectedConnection
  } = useConnectionDragging();

  const {
    handleNodePointerDown,
    updateNodeDrag,
    endNodeDrag,
    startPanning,
    updatePanning,
    endPanning,
    isDragging,
    releasePointerCapture
  } = useNodeDragging();

  const {
    selectionBox,
    isSelecting,
    startSelection,
    updateSelection,
    endSelection,
    clearSelectionBox
  } = useSelectionBox();

  const {
    groups,
    setGroups, // For workflow loading
    groupNodes,
    ungroupNodes,
    cleanupInvalidGroups,
    getCommonGroup,
    sortGroupNodes,
    renameGroup
  } = useGroupManagement();

  // History for undo/redo
  const {
    present: historyState,
    undo,
    redo,
    pushHistory,
    canUndo,
    canRedo
  } = useHistory({ nodes, groups }, 50);

  /**
   * 是否有「用户主动撤销 / 重做」待落地。
   *
   * 历史快照只能因为撤销 / 重做才回填到画布上。原来这里是「historyState.nodes
   * 和当前 nodes 不同就回填」，但这个条件在正常编辑里也会成立——`pushHistory`
   * 内部记的是**上一次**的 present，异步操作（比如拖入文件后上传完成写回
   * `resultUrl`）正好插在两次渲染之间时，回填会把刚拿到的新值抹回旧值。
   * 实测表现：图片明明上传成功了，节点却退回本地 blob 地址，存进工作流后
   * 下次打开就是破图。
   */
  const pendingHistoryIntent = React.useRef(false);

  /**
   * 撤销 / 重做的唯一入口：先标记意图，再交给历史栈。
   *
   * 放在这里而不是继续用原始 undo / redo，是因为历史栈更新是异步的，
   * 只有标记了「本次回填是用户要的」，后面的 effect 才敢动画布。
   */
  const handleUndo = React.useCallback(() => {
    if (!canUndo) return;
    pendingHistoryIntent.current = true;
    undo();
  }, [canUndo, undo]);

  const handleRedo = React.useCallback(() => {
    if (!canRedo) return;
    pendingHistoryIntent.current = true;
    redo();
  }, [canRedo, redo]);

  // Workflow management
  const {
    workflowId,
    isWorkflowPanelOpen,
    workflowPanelY,
    handleSaveWorkflow,
    handleLoadWorkflow,
    handleWorkflowsClick,
    closeWorkflowPanel,
    resetWorkflowId
  } = useWorkflow({
    nodes,
    groups,
    viewport,
    canvasTitle,
    setNodes,
    setGroups,
    setSelectedNodeIds,
    setViewport,
    setCanvasTitle,
    setEditingTitleValue,
    onPanelOpen: () => {
      closeHistoryPanel();
      closeAssetLibrary();
    }
  });

  // Simple dirty flag for unsaved changes tracking
  const [isDirty, setIsDirty] = React.useState(false);
  const hasUnsavedChanges = isDirty && nodes.length > 0;

  // Mark as dirty when nodes or title change
  const isInitialMount = React.useRef(true);
  const lastLoadingCountRef = React.useRef(0);
  const ignoreNextChange = React.useRef(false);

  React.useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    if (ignoreNextChange.current) {
      ignoreNextChange.current = false;
      return;
    }

    setIsDirty(true);

    // Trigger immediate save if any node JUST entered LOADING state
    const currentLoadingCount = nodes.filter(n => n.status === NodeStatus.LOADING).length;
    if (currentLoadingCount > lastLoadingCountRef.current) {
      console.log('[App] New loading node detected, triggering immediate save for recovery protection');
      handleSaveWithTracking();
    }
    lastLoadingCountRef.current = currentLoadingCount;
  }, [nodes, canvasTitle]);

  // Update saved state after workflow save
  const handleSaveWithTracking = async () => {
    const savedId = await handleSaveWorkflow();
    if (savedId) setIsDirty(false);
  };

  // Load workflow and update tracking
  const handleLoadWithTracking = async (id: string) => {
    ignoreNextChange.current = true;
    const loaded = await handleLoadWorkflow(id);
    if (loaded) setIsDirty(false);
    return Boolean(loaded);
  };

  // Restore the last workflow for this user once, after the initial empty state
  // has mounted. Manual loads and new-canvas actions have already updated the
  // per-user workflow id used here.
  //
  // 三层兜底，保证「打开画布就回到上次的工作」：
  //   1. 当前工作流 id（上次保存/打开的那个）
  //   2. last-opened 记录（用户中途点过「新建」，current 被清空，但上次真正打开的画布还在）
  //   3. 账号下最近更新的工作流（换设备 / 清缓存后本地什么都没有）
  const hasAttemptedWorkflowRestore = React.useRef(false);
  React.useEffect(() => {
    if (hasAttemptedWorkflowRestore.current) return;
    hasAttemptedWorkflowRestore.current = true;

    void (async () => {
      const remembered = workflowId || readLastOpenedWorkflowId();
      if (remembered && (await handleLoadWithTracking(remembered))) return;
      const latest = await fetchLatestWorkflowId();
      if (latest && latest !== remembered) await handleLoadWithTracking(latest);
    })();
  }, [workflowId]);

  const { handleGenerate } = useGeneration({
    nodes,
    updateNode,
    setNodes
  });

  // Keep a ref to handleGenerate so setTimeout callbacks can access the latest version
  const handleGenerateRef = React.useRef(handleGenerate);
  React.useEffect(() => {
    handleGenerateRef.current = handleGenerate;
  }, [handleGenerate]);

  // Create new canvas
  const handleNewCanvas = () => {
    ignoreNextChange.current = true;
    setNodes([]);
    setGroups([]); // Reset groups for new canvas
    setSelectedNodeIds([]);
    setCanvasTitle('未命名画布');
    setEditingTitleValue('未命名画布');
    resetWorkflowId(); // Important: ensures new workflow gets a new ID
    setIsDirty(false);
  };

  // Image editor modal
  const {
    editorModal,
    handleOpenImageEditor,
    handleCloseImageEditor,
    handleUpload
  } = useImageEditor({ nodes, updateNode });

  // Video editor modal
  const {
    videoEditorModal,
    handleOpenVideoEditor,
    handleCloseVideoEditor,
    handleExportTrimmedVideo,
    handleDownloadTrimmedVideo
  } = useVideoEditor({ nodes, updateNode });

  /**
   * Routes editor open to the correct handler based on node type
   */
  const handleOpenEditor = React.useCallback((nodeId: string) => {
    const node = nodes.find(n => n.id === nodeId);
    if (!node) return;

    if (node.type === NodeType.VIDEO_EDITOR) {
      handleOpenVideoEditor(nodeId);
    } else {
      handleOpenImageEditor(nodeId);
    }
  }, [nodes, handleOpenVideoEditor, handleOpenImageEditor]);

  // Text node handlers
  const {
    handleWriteContent,
    handleTextToVideo,
    handleTextToImage
  } = useTextNodeHandlers({ nodes, updateNode, setNodes, setSelectedNodeIds });

  // Image node handlers
  const {
    handleImageToImage,
    handleImageToVideo,
    handleChangeAngleGenerate
  } = useImageNodeHandlers({ nodes, setNodes, setSelectedNodeIds, onGenerateNode: handleGenerate });

  // Asset handlers (create asset modal)
  const {
    isCreateAssetModalOpen,
    setIsCreateAssetModalOpen,
    nodeToSnapshot,
    handleOpenCreateAsset,
    handleSaveAssetToLibrary,
    handleContextUpload
  } = useAssetHandlers({ nodes, viewport, contextMenu, setNodes });

  /**
   * 从电脑直接拖图片 / 视频进画布 → 在落点生成节点。
   *
   * 和素材库拖拽是两条独立链路：素材库拖的是「已有素材的地址」，这里拖的是
   * 本地文件，需要先本地预览、再上传到素材库把地址换成服务端的。
   */
  const { handleFilesDrop } = useCanvasFileDrop({
    viewport,
    setNodes,
    updateNode,
    setSelectedNodeIds
  });

  // Keyboard shortcuts (copy/paste/delete/undo/redo)
  const {
    handleCopy,
    handlePaste,
    handleDuplicate
  } = useKeyboardShortcuts({
    nodes,
    selectedNodeIds,
    selectedConnection,
    setNodes,
    setSelectedNodeIds,
    setContextMenu,
    deleteNodes,
    deleteSelectedConnection,
    clearSelection,
    clearSelectionBox,
    undo: handleUndo,
    redo: handleRedo
  });

  // Auto-Save Management
  const { lastSaveTime: lastAutoSaveTime } = useAutoSave({
    isDirty,
    nodes,
    onSave: handleSaveWithTracking,
    interval: 60000 // Save every 60 seconds
  });

  // Generation Recovery Management
  useGenerationRecovery({
    nodes,
    updateNode
  });

  // Video Frame Extraction (auto-extract lastFrame for videos missing thumbnails)
  useVideoFrameExtraction({
    nodes,
    updateNode
  });

  // TikTok Import Tool
  const {
    isModalOpen: isTikTokModalOpen,
    openModal: openTikTokModal,
    closeModal: closeTikTokModal,
    handleVideoImported: handleTikTokVideoImported
  } = useTikTokImport({
    nodes,
    setNodes,
    setSelectedNodeIds,
    viewport
  });

  // Storyboard Generator Tool
  const handleCreateStoryboardNodes = React.useCallback((
    newNodeData: Partial<NodeData>[],
    groupInfo?: { groupId: string; groupLabel: string }
  ) => {
    console.log('[Storyboard] handleCreateStoryboardNodes called with', newNodeData.length, 'nodes, groupInfo:', !!groupInfo);
    const newNodes: NodeData[] = newNodeData.map(data => ({
      id: data.id || createUuid(),
      type: data.type || NodeType.IMAGE,
      x: data.x || 0,
      y: data.y || 0,
      prompt: data.prompt || '',
      status: data.status || NodeStatus.IDLE,
      model: data.model || 'gpt-image-2',
      imageModel: data.imageModel,
      aspectRatio: data.aspectRatio || '16:9',
      resolution: data.resolution || '1K',
      title: data.title,
      parentIds: data.parentIds || [],
      groupId: data.groupId,
      characterReferenceUrls: data.characterReferenceUrls
    }));

    setNodes(prev => [...prev, ...newNodes]);

    // Auto-group the storyboard nodes
    if (groupInfo && newNodes.length > 0) {
      const newGroup = {
        id: groupInfo.groupId,
        nodeIds: newNodes.map(n => n.id),
        label: groupInfo.groupLabel,
        // Save story context if available to help AI understand the full narrative later
        storyContext: (groupInfo as any).storyContext
      };
      setGroups(prev => [...prev, newGroup]);
    }

    if (newNodes.length > 0) {
      setSelectedNodeIds(newNodes.map(n => n.id));
    }

    // Auto-trigger generation for each storyboard node with a small delay
    // to ensure state is updated before generation starts
    if (groupInfo) {
      setTimeout(() => {
        console.log('[Storyboard] Auto-triggering generation for', newNodes.length, 'nodes');
        newNodes.forEach((node, index) => {
          // Stagger generation calls slightly to avoid overwhelming the API
          setTimeout(() => {
            console.log(`[Storyboard] Starting generation for node ${index + 1}:`, node.id);
            // Use ref to get the latest handleGenerate function
            handleGenerateRef.current(node.id);
          }, index * 500); // 500ms delay between each node
        });
      }, 100); // Initial delay to let state settle
    }
  }, [setNodes, setSelectedNodeIds, setGroups]);

  const storyboardGenerator = useStoryboardGenerator({
    onCreateNodes: handleCreateStoryboardNodes,
    viewport
  });

  const handleEditStoryboard = React.useCallback((groupId: string) => {
    const group = groups.find(g => g.id === groupId);
    if (group?.storyContext) {
      console.log('[App] Editing storyboard:', groupId);
      storyboardGenerator.editStoryboard(group.storyContext);
    }
  }, [groups, storyboardGenerator]);

  // Storyboard Video Modal State
  const [storyboardVideoModal, setStoryboardVideoModal] = useState<{
    isOpen: boolean;
    nodes: NodeData[];
    storyContext?: { story: string; scripts: any[] };
  }>({ isOpen: false, nodes: [] });

  const handleCreateStoryboardVideo = React.useCallback((targetNodeIds?: string[]) => {
    // Determine which nodes to use: explicit list or current selection
    const nodeIdsToCheck = targetNodeIds || selectedNodeIds;

    // Filter for Image nodes only (can't make video from text/video directly in this flow)
    const selectedImageNodes = nodes.filter(n => nodeIdsToCheck.includes(n.id) && n.type === NodeType.IMAGE);

    if (selectedImageNodes.length === 0) {
      console.warn("No image nodes selected for video generation. Checked IDs:", nodeIdsToCheck);
      return;
    }

    // Check if nodes belong to a group with story context
    const firstNode = selectedImageNodes[0];
    const group = firstNode.groupId ? groups.find(g => g.id === firstNode.groupId) : undefined;
    const storyContext = group?.storyContext;

    if (storyContext) {
      console.log('[App] Found Story Context for Video Modal:', {
        storyLength: storyContext.story.length,
        scriptsCount: storyContext.scripts.length
      });
    }

    setStoryboardVideoModal({
      isOpen: true,
      nodes: selectedImageNodes,
      storyContext
    });
  }, [nodes, selectedNodeIds, groups]);

  const handleGenerateStoryVideos = React.useCallback((
    prompts: Record<string, string>,
    settings: { model: string; duration: number; resolution: string; },
    activeNodeIds?: string[]
  ) => {
    // Close modal
    setStoryboardVideoModal(prev => ({ ...prev, isOpen: false }));

    const newNodes: NodeData[] = [];
    // Use activeNodeIds to filter source nodes if provided, otherwise use all
    const sourceNodes = activeNodeIds
      ? storyboardVideoModal.nodes.filter(n => activeNodeIds.includes(n.id))
      : storyboardVideoModal.nodes;

    // Calculate layout bounds of the ENTIRE storyboard to position videos to the RIGHT
    // Use all storyboard nodes to properly calculate the bounding box
    const allStoryboardNodes = storyboardVideoModal.nodes;

    // Assume a default width if not present (though images usually have it)
    const DEFAULT_WIDTH = 400;

    // Find the rightmost edge of the entire group
    const groupMaxX = Math.max(...allStoryboardNodes.map(n => n.x + ((n as any).width || DEFAULT_WIDTH)));

    // Calculate the left edge of the group to maintain relative offsets
    const groupMinX = Math.min(...allStoryboardNodes.map(n => n.x));

    // Shift Amount: Move everything to the right of the group with a gap
    const GAP_X = 100;
    const xOffset = groupMaxX + GAP_X - groupMinX;

    sourceNodes.forEach((sourceNode) => {
      // Create a new Video node for each image
      const newNodeId = createUuid();
      const PROMPT = prompts[sourceNode.id] || sourceNode.prompt || '动画视频';

      const newVideoNode: NodeData = {
        id: newNodeId,
        type: NodeType.VIDEO,
        // Clone the layout pattern but shifted to the right
        x: sourceNode.x + xOffset,
        y: sourceNode.y,
        prompt: PROMPT,
        status: NodeStatus.IDLE, // Will switch to LOADING when generated
        model: settings.model,
        videoModel: settings.model, // Explicitly set video model
        videoDuration: settings.duration,
        aspectRatio: sourceNode.aspectRatio || '16:9',
        resolution: settings.resolution,
        parentIds: [sourceNode.id], // Connect to source image
        // groupId: undefined, // Explicitly NOT in the group
        videoMode: 'frame-to-frame', // Important for image-to-video
        inputUrl: sourceNode.resultUrl, // Pass image as input
      };

      newNodes.push(newVideoNode);
    });

    // added new nodes to state
    setNodes(prev => [...prev, ...newNodes]);

    // Auto-trigger generation (staggered)
    setTimeout(() => {
      newNodes.forEach((node, index) => {
        setTimeout(() => {
          handleGenerateRef.current(node.id);
        }, index * 1000); // 1s delay between each to avoid rate limits
      });
    }, 500);

  }, [storyboardVideoModal.nodes, setNodes]);

  // Twitter Post Modal State
  const [twitterModal, setTwitterModal] = useState<{
    isOpen: boolean;
    mediaUrl: string | null;
    mediaType: 'image' | 'video';
  }>({ isOpen: false, mediaUrl: null, mediaType: 'image' });

  const handlePostToX = React.useCallback((nodeId: string, mediaUrl: string, mediaType: 'image' | 'video') => {
    if (!SOCIAL_INTEGRATIONS_ENABLED) {
      console.warn('[Twitter] 后端暂未提供 X 发布接口，入口已停用。');
      return;
    }
    console.log('[Twitter] Opening post modal for:', nodeId, mediaUrl, mediaType);
    setTwitterModal({
      isOpen: true,
      mediaUrl,
      mediaType
    });
  }, []);

  // TikTok Post Modal State
  const [tiktokModal, setTiktokModal] = useState<{
    isOpen: boolean;
    mediaUrl: string | null;
  }>({ isOpen: false, mediaUrl: null });

  const handlePostToTikTok = React.useCallback((nodeId: string, mediaUrl: string) => {
    if (!SOCIAL_INTEGRATIONS_ENABLED) {
      console.warn('[TikTok] 后端暂未提供 TikTok 发布接口，入口已停用。');
      return;
    }
    console.log('[TikTok] Opening post modal for:', nodeId, mediaUrl);
    setTiktokModal({
      isOpen: true,
      mediaUrl
    });
  }, []);

  // Context menu handlers
  const {
    handleDoubleClick,
    handleGlobalContextMenu,
    handleAddNext,
    handleNodeContextMenu,
    handleContextMenuCreateAsset,
    handleContextMenuSelect,
    handleToolbarAdd
  } = useContextMenuHandlers({
    nodes,
    viewport,
    contextMenu,
    setContextMenu,
    handleOpenCreateAsset,
    handleSelectTypeFromMenu
  });

  // Wrapper functions that pass closeWorkflowPanel to panel handlers
  const handleHistoryClick = (e: React.MouseEvent) => {
    panelHistoryClick(e, closeWorkflowPanel);
  };

  const handleAssetsClick = (e: React.MouseEvent) => {
    panelAssetsClick(e, closeWorkflowPanel);
  };

  const handleContextMenuAddAssets = () => {
    openAssetLibraryModal(contextMenu.y, closeWorkflowPanel);
  };

  /**
   * Convert pixel dimensions to closest standard aspect ratio
   */
  const getClosestAspectRatio = (width: number, height: number): string => {
    const ratio = width / height;
    const standardRatios = [
      { label: '1:1', value: 1 },
      { label: '16:9', value: 16 / 9 },
      { label: '9:16', value: 9 / 16 },
      { label: '4:3', value: 4 / 3 },
      { label: '3:4', value: 3 / 4 },
      { label: '3:2', value: 3 / 2 },
      { label: '2:3', value: 2 / 3 },
      { label: '5:4', value: 5 / 4 },
      { label: '4:5', value: 4 / 5 },
      { label: '21:9', value: 21 / 9 }
    ];

    let closest = standardRatios[0];
    let minDiff = Math.abs(ratio - closest.value);

    for (const r of standardRatios) {
      const diff = Math.abs(ratio - r.value);
      if (diff < minDiff) {
        minDiff = diff;
        closest = r;
      }
    }

    return closest.label;
  };

  /**
   * Convert pixel dimensions to closest video aspect ratio (only 16:9 or 9:16)
   */
  const getClosestVideoAspectRatio = (width: number, height: number): string => {
    const ratio = width / height;
    // Video models only support 16:9 (1.78) and 9:16 (0.56)
    // If wider than 1:1 (ratio > 1), use 16:9; otherwise use 9:16
    return ratio >= 1 ? '16:9' : '9:16';
  };

  /**
   * Handle selecting an asset from history - creates new node with the image/video
   *
   * @param dropPoint 屏幕坐标（相对画布容器）。来自素材库拖拽时传入，节点会落在
   *                  鼠标松开的位置；不传则落在画布可视区域正中（历史面板点击）。
   */
  const handleSelectAsset = (
    type: 'images' | 'videos',
    url: string,
    prompt: string,
    model?: string,
    dropPoint?: { x: number; y: number }
  ) => {
    // Calculate position at center of canvas
    const centerX = (window.innerWidth / 2 - viewport.x) / viewport.zoom - 170;
    const centerY = (window.innerHeight / 2 - viewport.y) / viewport.zoom - 150;

    // Create node with detected aspect ratio
    const createNode = (resultAspectRatio?: string, aspectRatio?: string) => {
      const isVideo = type === 'videos';
      // Use the original model from asset metadata, or fall back to defaults
      const defaultModel = isVideo ? 'veo-3.1' : 'imagen-3.0-generate-002';
      const nodeModel = model || defaultModel;

      /**
       * 拖拽落点换算成画布坐标。
       *
       * 落点取鼠标位置，节点以「落点为自身中心」摆放，这样松手处就是节点的视觉
       * 中心（若让落点当左上角，节点会整体偏到右下方，手感很别扭）。宽度取自
       * `getNodeWidth` 的 IMAGE / VIDEO 分支，高度按宽高比反推。
       */
      let x = centerX;
      let y = centerY;
      if (dropPoint) {
        const canvasX = (dropPoint.x - viewport.x) / viewport.zoom;
        const canvasY = (dropPoint.y - viewport.y) / viewport.zoom;
        // 宽高与 nodeDimensions 的 IMAGE / VIDEO 分支保持一致，落点才是节点中心
        const nodeWidth = isVideo ? 385 : 365;
        // resultAspectRatio 形如 "1920/1080"，aspectRatio 形如 "16:9"
        const ratioParts = (resultAspectRatio || aspectRatio || '').replace(':', '/').split('/');
        const ratio = Number.parseFloat(ratioParts[0]) / Number.parseFloat(ratioParts[1]);
        const nodeHeight = Number.isFinite(ratio) && ratio > 0 ? nodeWidth / ratio : nodeWidth * 0.75;
        x = canvasX - nodeWidth / 2;
        y = canvasY - nodeHeight / 2;
      }

      const newNode: NodeData = {
        // 用 uuid 而不是 Date.now()：素材库拖拽支持连续投放，同一毫秒内落两个节点
        // 会拿到相同 id，React key 冲突会让后一个节点覆盖前一个。
        id: createUuid(),
        type: isVideo ? NodeType.VIDEO : NodeType.IMAGE,
        x,
        y,
        prompt: prompt,
        status: NodeStatus.SUCCESS,
        resultUrl: url,
        resultAspectRatio,
        model: nodeModel,
        videoModel: isVideo ? nodeModel : undefined,
        imageModel: !isVideo ? nodeModel : undefined,
        aspectRatio: aspectRatio || '16:9',
        resolution: isVideo ? 'Auto' : '1K'
      };

      setNodes(prev => [...prev, newNode]);
      setSelectedNodeIds([newNode.id]);
      // 拖拽插入不关素材库：用户往往会连续拖好几个素材进画布
      if (!dropPoint) {
        closeHistoryPanel();
        closeAssetLibrary();
      }
    };

    // 受保护地址需带 Bearer，先转成 blob URL 才能读取媒体尺寸。
    resolveMediaUrl(url).then((src) => {
      if (type === 'images') {
        // Detect image dimensions
        const img = new Image();
        img.onload = () => {
          const resultAspectRatio = `${img.naturalWidth}/${img.naturalHeight}`;
          const aspectRatio = getClosestAspectRatio(img.naturalWidth, img.naturalHeight);
          console.log(`[App] Image loaded: ${img.naturalWidth}x${img.naturalHeight} -> ${aspectRatio}`);
          createNode(resultAspectRatio, aspectRatio);
        };
        img.onerror = () => {
          console.log('[App] Image load error, using default 16:9');
          createNode(undefined, '16:9');
        };
        img.src = src;
      } else {
        // Detect video dimensions
        const video = document.createElement('video');
        video.onloadedmetadata = () => {
          const resultAspectRatio = `${video.videoWidth}/${video.videoHeight}`;
          // Use video-specific function that only returns 16:9 or 9:16
          const aspectRatio = getClosestVideoAspectRatio(video.videoWidth, video.videoHeight);
          console.log(`[App] Video loaded: ${video.videoWidth}x${video.videoHeight} -> ${aspectRatio}`);
          createNode(resultAspectRatio, aspectRatio);
        };
        video.onerror = () => {
          console.log('[App] Video load error, using default 16:9');
          createNode(undefined, '16:9');
        };
        video.src = src;
      }
    }).catch(() => {
      createNode(undefined, '16:9');
    });
  };

  const handleLibrarySelect = (url: string, type: 'image' | 'video') => {
    handleSelectAsset(type === 'image' ? 'images' : 'videos', url, '素材库项目');
    closeAssetLibrary();
  };

  /**
   * 画布上的拖拽悬停：接管两种来源，其余放行。
   *
   * - 素材库拖拽（自定义 MIME）：松手在落点生成一个「已有结果」节点；
   * - 从电脑拖进来的图片 / 视频文件（dataTransfer 里带 `Files`）：松手在落点
   *   生成节点并上传到素材库。
   *
   * 两种都要 `preventDefault`。尤其是系统文件：不阻止默认行为的话浏览器会拿
   * 这个文件去导航，直接把画布整站顶掉，用户看到的就是「拖一张图进来，画布没了」。
   * 其余拖拽（选中文字、页面内其它元素）交回浏览器，不动。
   */
  const handleCanvasDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const isAssetDrag = hasAssetDragData(e.dataTransfer);
    const isFileDrag = hasSystemFileDrag(e.dataTransfer);
    if (!isAssetDrag && !isFileDrag) return;

    // 必须阻止默认行为，否则浏览器认为此区域不接受放置，不会触发 drop
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (isFileDrag && !isFileDragOver) setIsFileDragOver(true);
    if (isAssetDrag && !isAssetDragOver) setIsAssetDragOver(true);
  };

  /**
   * 拖拽离开画布：清掉高亮。
   *
   * 判据是「relatedTarget 不在画布内」。不能用 `relatedTarget === null`：拖回左侧
   * 素材面板（或工具栏）时 relatedTarget 是那个面板元素而非 null，高亮会留在画布上
   * 一直不消失。反过来，在画布内部从一个子元素移到另一个子元素也会触发 dragleave，
   * 那种情况 relatedTarget 仍在画布内，不能清，否则高亮会一路闪。
   */
  const handleCanvasDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    const next = e.relatedTarget as Node | null;
    if (!next || !e.currentTarget.contains(next)) {
      setIsAssetDragOver(false);
      setIsFileDragOver(false);
    }
  };

  /**
   * 画布落点：先看是不是素材库拖拽，再退到「系统文件拖入」。
   *
   * 顺序不能反：素材库拖拽本身也是一次 drop，只是没有 `files`；先在文件分支里
   * 判空再处理也一样，但把素材库放前面语义更清楚——它是既有行为，要优先保持。
   */
  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    setIsAssetDragOver(false);
    setIsFileDragOver(false);

    const rect = canvasRef.current?.getBoundingClientRect();
    const dropPoint = rect
      ? { x: e.clientX - rect.left, y: e.clientY - rect.top }
      : { x: e.clientX, y: e.clientY };

    const payload = readAssetDragData(e.dataTransfer);
    if (payload) {
      e.preventDefault();
      e.stopPropagation();
      handleSelectAsset(
        payload.type === 'video' ? 'videos' : 'images',
        payload.url,
        payload.name,
        undefined,
        dropPoint
      );
      return;
    }

    // 从电脑拖进来的文件：先挡住浏览器默认行为（否则会打开文件 / 离开画布），
    // 再交给 hook 去读尺寸、建节点、上传。
    if (hasSystemFileDrag(e.dataTransfer) || e.dataTransfer.files?.length) {
      e.preventDefault();
      e.stopPropagation();
      void handleFilesDrop(e.dataTransfer.files, dropPoint);
    }
  };

  // Create asset modal (isCreateAssetModalOpen, handleOpenCreateAsset, handleSaveAssetToLibrary) provided by useAssetHandlers hook

  // ============================================================================
  // EFFECTS
  // ============================================================================

  // Prevent default zoom behavior
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleNativeWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };

    canvas.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleNativeWheel);
  }, []);

  // Keyboard shortcuts (handleCopy, handlePaste, handleDuplicate) provided by useKeyboardShortcuts hook

  /**
   * 拖拽结束的全局兜底。
   *
   * 「拖出去后按 Esc 取消」「在浏览器窗口外松手」这些情况下 dragleave / drop 都可能
   * 不触发，高亮就会永久留在画布上。dragend（拖拽源收到，一定会发）与 window 上的
   * drop（落在画布外）都能收尾。
   *
   * 顺带挡掉「文件落在画布以外区域」的默认行为：画布只覆盖内容区，工具栏、顶栏、
   * 各种面板都在它外面。用户手一抖把图片丢在工具栏上，浏览器默认就会拿这个文件
   * 导航、把整个画布顶掉 —— 而且这个动作不可撤销。落点不在画布内时直接拦下来，
   * 只清高亮，不建节点。
   */
  useEffect(() => {
    const clear = () => {
      setIsAssetDragOver(false);
      setIsFileDragOver(false);
    };

    const handleWindowDragOver = (e: DragEvent) => {
      if (!hasSystemFileDrag(e.dataTransfer)) return;
      /*
       * 画布自己的 dragover 先跑（它在内层，冒泡早于 window），已经把
       * dropEffect 设成 copy。这里再改一次会把它覆盖掉，鼠标变成禁止符号、
       * 松手也不会有 drop。所以只处理「落点在画布之外」的情况。
       */
      const canvas = canvasRef.current;
      const target = e.target as Node | null;
      if (canvas && target && canvas.contains(target)) return;

      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
    };

    const handleWindowDrop = (e: DragEvent) => {
      if (hasSystemFileDrag(e.dataTransfer) || e.dataTransfer?.files?.length) {
        e.preventDefault();
      }
      clear();
    };

    window.addEventListener('dragend', clear);
    window.addEventListener('drop', handleWindowDrop);
    window.addEventListener('dragover', handleWindowDragOver);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', handleWindowDrop);
      window.removeEventListener('dragover', handleWindowDragOver);
    };
  }, []);

  // Cleanup invalid groups (groups with less than 2 nodes)
  useEffect(() => {
    cleanupInvalidGroups(nodes, setNodes);
  }, [nodes, cleanupInvalidGroups]);

  // Track state changes for undo/redo (only after drag ends, not during)
  const isApplyingHistory = React.useRef(false);

  useEffect(() => {
    // Don't push to history if we're currently applying history (undo/redo)
    if (isApplyingHistory.current) {
      isApplyingHistory.current = false;
      return;
    }

    /*
     * 走到这里说明 nodes 是被真实编辑改动的（不是撤销回填），之前排队的撤销
     * 意图已经不成立：`undo()` 可能因为栈空而什么都没做，留着这个标记会让
     * 下一次无关的编辑被旧快照覆盖。
     */
    pendingHistoryIntent.current = false;

    // Don't push to history while dragging (wait until drag ends)
    if (isDragging) {
      return;
    }

    // Push to history when nodes or groups change
    pushHistory({ nodes, groups });
  }, [nodes, groups, isDragging]);

  // Apply history state when undo/redo is triggered
  // IMPORTANT: Don't revert nodes if any node is in LOADING status (generation in progress)
  useEffect(() => {
    if (!pendingHistoryIntent.current) return;
    // 意图只对最近一次快照生效，无论下面是否真的回填都要清掉
    pendingHistoryIntent.current = false;

    // Skip if any node is currently generating - don't interrupt the loading state
    const hasLoadingNode = nodes.some(n => n.status === NodeStatus.LOADING);
    if (hasLoadingNode) {
      return;
    }

    if (historyState.nodes !== nodes) {
      isApplyingHistory.current = true;
      setNodes(historyState.nodes);
    }
  }, [historyState]);

  // Simple wrapper for updateNode (sync code removed - TEXT node prompts are combined at generation time)
  const updateNodeWithSync = React.useCallback((id: string, updates: Partial<NodeData>) => {
    updateNode(id, updates);
  }, [updateNode]);

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================

  /**
   * 中键平移：挂在**捕获阶段**，不受子元素 stopPropagation 影响。
   *
   * 原来的写法是在 handlePointerDown 里要求 `target.id === 'canvas-background'` 才平移，
   * 这个前提太脆：
   *   1. 文档一旦被滚动（文本节点 textarea 的 autoFocus 就会），底板整块离开视口，
   *      空白处 pointerdown 的 target 变成 <html>，中键静默失效；
   *   2. 节点自身的 onPointerDown 会 stopPropagation，中键按在节点上也拖不动。
   * 现在中键一律接管为平移。`preventDefault()` 顺带抑制 Chrome 的中键「自动滚动」，
   * 那个四向小圆球一旦接管，pointermove 会变得不可靠，平移就会断断续续。
   */
  const handleMiddleButtonPan = (e: React.PointerEvent) => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    startPanning(e);
    setSelectedConnection(null);
    setContextMenu(prev => ({ ...prev, isOpen: false }));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    // 中键已在捕获阶段被 handleMiddleButtonPan 接管，这里只管左键框选
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).id !== 'canvas-background') return;

    startSelection(e);
    clearSelection();
    setSelectedConnection(null);
    setContextMenu(prev => ({ ...prev, isOpen: false }));
    closeWorkflowPanel();
    closeHistoryPanel();
    closeAssetLibrary();
  };

  const handleGlobalPointerMove = (e: React.PointerEvent) => {
    // 1. Handle Selection Box Update
    if (updateSelection(e)) return;

    // 2. Handle Node Dragging
    if (updateNodeDrag(e, viewport, setNodes, selectedNodeIds)) return;

    // 3. Handle Connection Dragging
    if (updateConnectionDrag(e, nodes, viewport)) return;

    // 4. Handle Canvas Panning (disabled when selection box is active)
    if (!isSelecting) {
      updatePanning(e, setViewport);
    }
  };

  /**
   * Handle when a connection is made between nodes
   * Syncs prompt if parent is a Text node
   */
  const handleConnectionMade = React.useCallback((parentId: string, childId: string) => {
    // Find the parent node
    const parentNode = nodes.find(n => n.id === parentId);
    if (!parentNode) return;

    // If parent is a Text node, sync its prompt to the child
    if (parentNode.type === NodeType.TEXT && parentNode.prompt) {
      updateNode(childId, { prompt: parentNode.prompt });
    }
  }, [nodes, updateNode]);

  const handleGlobalPointerUp = (e: React.PointerEvent) => {
    // 1. Handle Selection Box End
    if (isSelecting) {
      const selectedIds = endSelection(nodes, viewport);
      setSelectedNodeIds(selectedIds);
      releasePointerCapture(e);
      return;
    }

    // 2. Handle Connection Drop
    if (completeConnectionDrag(handleAddNext, setNodes, nodes, handleConnectionMade)) {
      releasePointerCapture(e);
      return;
    }

    // 3. Stop Panning
    endPanning();

    // 4. Stop Node Dragging
    endNodeDrag();

    // 5. Release capture
    releasePointerCapture(e);
  };

  // Context menu handlers provided by useContextMenuHandlers hook
  // handleDoubleClick, handleGlobalContextMenu, handleAddNext, handleNodeContextMenu,
  // handleContextMenuCreateAsset, handleContextMenuSelect, handleToolbarAdd


  return (
    <div className={`w-screen h-screen ${canvasTheme === 'dark' ? 'bg-[#050505] text-white' : 'bg-neutral-50 text-neutral-900'} overflow-hidden select-none font-sans transition-colors duration-300`}>
      {!storyboardGenerator.isModalOpen && !isTikTokModalOpen && (
        <Toolbar
          onAddClick={handleToolbarAdd}
          onWorkflowsClick={handleWorkflowsClick}
          onHistoryClick={handleHistoryClick}
          onAssetsClick={handleAssetsClick}
          onTikTokClick={SOCIAL_INTEGRATIONS_ENABLED ? openTikTokModal : undefined}
          onStoryboardClick={storyboardGenerator.openModal}
          onToolsOpen={() => {
            closeWorkflowPanel();
            closeHistoryPanel();
            closeAssetLibrary();
          }}
          canvasTheme={canvasTheme}
        />
      )}

      {/* Workflow Panel */}
      <WorkflowPanel
        isOpen={isWorkflowPanelOpen}
        onClose={closeWorkflowPanel}
        onLoadWorkflow={handleLoadWithTracking}
        currentWorkflowId={workflowId || undefined}
        panelY={workflowPanelY}
        canvasTheme={canvasTheme}
      />

      {/* History Panel */}
      <HistoryPanel
        isOpen={isHistoryPanelOpen}
        onClose={closeHistoryPanel}
        onSelectAsset={handleSelectAsset}
        panelY={historyPanelY}
        canvasTheme={canvasTheme}
      />

      <AssetLibraryPanel
        isOpen={isAssetLibraryOpen}
        onClose={closeAssetLibrary}
        onSelectAsset={handleLibrarySelect}
        panelY={assetLibraryY}
        variant={assetLibraryVariant}
        canvasTheme={canvasTheme}
      />

      <CreateAssetModal
        isOpen={isCreateAssetModalOpen}
        onClose={() => setIsCreateAssetModalOpen(false)}
        nodeToSnapshot={nodeToSnapshot}
        onSave={handleSaveAssetToLibrary}
      />

      {/* TikTok Import Modal */}
      <TikTokImportModal
        isOpen={isTikTokModalOpen}
        onClose={closeTikTokModal}
        onVideoImported={handleTikTokVideoImported}
      />

      {/* Twitter Post Modal */}
      <TwitterPostModal
        isOpen={twitterModal.isOpen}
        onClose={() => setTwitterModal(prev => ({ ...prev, isOpen: false }))}
        mediaUrl={twitterModal.mediaUrl}
        mediaType={twitterModal.mediaType}
      />

      {/* TikTok Post Modal */}
      <TikTokPostModal
        isOpen={tiktokModal.isOpen}
        onClose={() => setTiktokModal(prev => ({ ...prev, isOpen: false }))}
        mediaUrl={tiktokModal.mediaUrl}
      />

      {/* Storyboard Generator Modal */}
      <StoryboardGeneratorModal
        isOpen={storyboardGenerator.isModalOpen}
        onClose={storyboardGenerator.closeModal}
        state={storyboardGenerator.state}
        onSetStep={storyboardGenerator.setStep}
        onToggleCharacter={storyboardGenerator.toggleCharacter}
        onSetSceneCount={storyboardGenerator.setSceneCount}
        onSetStory={storyboardGenerator.setStory}
        onUpdateScript={storyboardGenerator.updateScript}
        onGenerateScripts={storyboardGenerator.generateScripts}
        onBrainstormStory={storyboardGenerator.brainstormStory}
        onOptimizeStory={storyboardGenerator.optimizeStory}
        onGenerateComposite={storyboardGenerator.generateComposite}
        onRegenerateComposite={storyboardGenerator.regenerateComposite}
        onCreateNodes={storyboardGenerator.createStoryboardNodes}
      />

      {/* 灵感助手（ChatBubble / ChatPanel）暂隐藏 */}

      {/* Top Bar */}
      {!storyboardGenerator.isModalOpen && !isTikTokModalOpen && (
        <TopBar
          canvasTitle={canvasTitle}
          isEditingTitle={isEditingTitle}
          editingTitleValue={editingTitleValue}
          canvasTitleInputRef={canvasTitleInputRef}
          setCanvasTitle={setCanvasTitle}
          setIsEditingTitle={setIsEditingTitle}
          setEditingTitleValue={setEditingTitleValue}
          onSave={handleSaveWithTracking}
          onNew={handleNewCanvas}
          hasUnsavedChanges={hasUnsavedChanges}
          isChatOpen={false}
          canvasTheme={canvasTheme}
          onToggleTheme={() => setCanvasTheme(prev => prev === 'dark' ? 'light' : 'dark')}
          lastAutoSaveTime={lastAutoSaveTime}
        />
      )}

      {/* Canvas */}
      <div
        ref={canvasRef}
        id="canvas-background"
        className="absolute inset-0 cursor-grab active:cursor-grabbing"
        onPointerDownCapture={handleMiddleButtonPan}
        onPointerDown={handlePointerDown}
        onPointerMove={handleGlobalPointerMove}
        onPointerUp={handleGlobalPointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleGlobalContextMenu}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
      >
        {/*
          拖拽落点高亮：不拦截鼠标事件，避免影响画布本身的 pointer 逻辑。
          素材库拖拽和系统文件拖拽走的是两套文案 —— 前者是「放进来会多一个节点」，
          后者用户更关心「能不能放、放进来会怎样」，明确写出来才敢松手。
        */}
        {isAssetDragOver && (
          <div className="absolute inset-0 z-[5] pointer-events-none border-2 border-dashed border-cyan-400/70 bg-cyan-400/5" />
        )}
        {isFileDragOver && (
          <div className="absolute inset-0 z-[6] pointer-events-none border-2 border-dashed border-cyan-400/70 bg-cyan-400/5 flex items-center justify-center">
            <div
              className={`px-4 py-2 rounded-lg text-sm font-medium shadow-xl ${canvasTheme === 'dark'
                ? 'bg-neutral-900/90 text-cyan-300 border border-cyan-500/40'
                : 'bg-white/95 text-cyan-700 border border-cyan-300 shadow-lg'
                }`}
            >
              松手即在此处生成图片 / 视频节点（自动上传到素材库）
            </div>
          </div>
        )}
        <div
          style={{
            transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
            transformOrigin: '0 0',
            width: '100%',
            height: '100%',
            pointerEvents: 'none'
          }}
        >
          {/* Background Grid */}
          <div
            className="absolute -top-[10000px] -left-[10000px] w-[20000px] h-[20000px]"
            style={{
              backgroundImage: canvasTheme === 'dark'
                ? 'radial-gradient(#666 1px, transparent 1px)'
                : 'radial-gradient(#ccc 1px, transparent 1px)',
              backgroundSize: '20px 20px',
              opacity: canvasTheme === 'dark' ? 0.5 : 0.8
            }}
          />

          {/* SVG Layer for Connections */}
          <svg className="absolute top-0 left-0 w-full h-full overflow-visible pointer-events-none z-0">
            <ConnectionsLayer
              nodes={nodes}
              viewport={viewport}
              canvasTheme={canvasTheme}
              isDraggingConnection={isDraggingConnection}
              connectionStart={connectionStart}
              tempConnectionEnd={tempConnectionEnd}
              selectedConnection={selectedConnection}
              onEdgeClick={handleEdgeClick}
            />
          </svg>

          {/* Nodes Layer */}
          <div className="pointer-events-auto">
            {nodes.map(node => (
              <CanvasNode
                key={node.id}
                data={node}
                parentNode={
                  node.parentIds?.length
                    ? nodes.find(candidate => candidate.id === node.parentIds![0])
                    : undefined
                }
                inputUrl={(() => {
                  // Get first parent's result for display (multiple inputs handled in generation)
                  if (!node.parentIds || node.parentIds.length === 0) return undefined;
                  const parent = nodes.find(n => n.id === node.parentIds![0]);

                  // VIDEO_EDITOR nodes need the actual video URL from parent Video node
                  if (node.type === NodeType.VIDEO_EDITOR && parent?.type === NodeType.VIDEO) {
                    return parent.resultUrl;
                  }

                  // For other nodes, if parent is video, use lastFrame for image preview
                  if (parent?.type === NodeType.VIDEO && parent.lastFrame) {
                    return parent.lastFrame;
                  }
                  return parent?.resultUrl;
                })()}
                connectedImageNodes={(() => {
                  // Gather all connected parent nodes (image or video) with their URLs
                  if (!node.parentIds || node.parentIds.length === 0) return [];
                  return node.parentIds
                    .map(parentId => nodes.find(n => n.id === parentId))
                    .filter(parent => parent && (parent.type === NodeType.IMAGE || parent.type === NodeType.VIDEO) && parent.resultUrl)
                    .map(parent => ({
                      id: parent!.id,
                      url: (parent!.type === NodeType.VIDEO ? parent!.lastFrame : parent!.resultUrl) || parent!.resultUrl!,
                      type: parent!.type
                    }));
                })()}
                onUpdate={updateNodeWithSync}
                onGenerate={handleGenerate}
                onAddNext={handleAddNext}
                selected={selectedNodeIds.includes(node.id)}
                showControls={selectedNodeIds.length === 1 && selectedNodeIds.includes(node.id)}
                onNodePointerDown={(e) => {
                  // If shift is held, preserve selection for multi-drag/multi-select
                  if (e.shiftKey) {
                    if (selectedNodeIds.includes(node.id)) {
                      handleNodePointerDown(e, node.id, undefined);
                    } else {
                      // Add to selection
                      setSelectedNodeIds(prev => [...prev, node.id]);
                      handleNodePointerDown(e, node.id, undefined);
                    }
                  } else {
                    // No shift: always select just this node (to show its controls)
                    setSelectedNodeIds([node.id]);
                    handleNodePointerDown(e, node.id, undefined);
                  }
                }}
                onContextMenu={handleNodeContextMenu}
                onSelect={(id) => setSelectedNodeIds([id])}
                onConnectorDown={handleConnectorPointerDown}
                isHoveredForConnection={connectionHoveredNodeId === node.id}
                connectionTargetSide={
                  connectionHoveredNodeId === node.id ? connectionHoveredSide : null
                }
                onOpenEditor={handleOpenEditor}
                onUpload={handleUpload}
                onExpand={handleExpandImage}
                onDragStart={handleNodeDragStart}
                onDragEnd={handleNodeDragEnd}
                onWriteContent={handleWriteContent}
                onTextToVideo={handleTextToVideo}
                onTextToImage={handleTextToImage}
                onImageToImage={handleImageToImage}
                onImageToVideo={handleImageToVideo}
                onChangeAngleGenerate={handleChangeAngleGenerate}
                zoom={viewport.zoom}
                onMouseEnter={() => setCanvasHoveredNodeId(node.id)}
                onMouseLeave={() => setCanvasHoveredNodeId(null)}
                canvasTheme={canvasTheme}
                onPostToX={SOCIAL_INTEGRATIONS_ENABLED ? handlePostToX : undefined}
                onPostToTikTok={SOCIAL_INTEGRATIONS_ENABLED ? handlePostToTikTok : undefined}
              />
            ))}
          </div>



          {/* Selection Bounding Box - for selected nodes (2 or more) */}
          {selectedNodeIds.length > 1 && !selectionBox.isActive && (
            <SelectionBoundingBox
              selectedNodes={nodes.filter(n => selectedNodeIds.includes(n.id))}
              allNodes={nodes}
              group={getCommonGroup(selectedNodeIds)}
              viewport={viewport}
              canvasTheme={canvasTheme}
              onGroup={() => groupNodes(selectedNodeIds, setNodes)}
              onUngroup={() => {
                const group = getCommonGroup(selectedNodeIds);
                if (group) ungroupNodes(group.id, setNodes);
              }}
              onBoundingBoxPointerDown={(e) => {
                // Start dragging all selected nodes when clicking on bounding box
                e.stopPropagation();
                if (selectedNodeIds.length > 0) {
                  handleNodePointerDown(e, selectedNodeIds[0], undefined);
                }
              }}
              onRenameGroup={renameGroup}
              onSortNodes={(direction) => {
                const group = getCommonGroup(selectedNodeIds);
                if (group) sortGroupNodes(group.id, direction, nodes, setNodes);
              }}
              onEditStoryboard={handleEditStoryboard}
            />
          )}

          {/* Group Bounding Boxes - for all groups (even when not selected) */}
          {groups.map(group => {
            const groupNodes = nodes.filter(n => n.groupId === group.id);

            // Don't render if group has less than 2 nodes
            if (groupNodes.length < 2) return null;

            const isSelected = groupNodes.every(n => selectedNodeIds.includes(n.id)) && groupNodes.length > 0;

            // Don't render if this group is already shown above (when selected)
            if (isSelected) return null;

            return (
              <SelectionBoundingBox
                key={group.id}
                selectedNodes={groupNodes}
                allNodes={nodes}
                group={group}
                viewport={viewport}
                canvasTheme={canvasTheme}
                onGroup={() => { }} // Already grouped
                onUngroup={() => ungroupNodes(group.id, setNodes)}
                onBoundingBoxPointerDown={(e) => {
                  // Select all nodes in this group and start dragging
                  e.stopPropagation();
                  const nodeIds = groupNodes.map(n => n.id);
                  setSelectedNodeIds(nodeIds);
                  if (nodeIds.length > 0) {
                    handleNodePointerDown(e, nodeIds[0], undefined);
                  }
                }}
                onRenameGroup={renameGroup}
                onSortNodes={(direction) => sortGroupNodes(group.id, direction, nodes, setNodes)}
                onCreateVideo={() => {
                  // Pass group nodes directly to avoid selection state race conditions
                  const groupNodeIds = nodes.filter(n => n.groupId === group.id).map(n => n.id);
                  handleCreateStoryboardVideo(groupNodeIds);
                }}
                onEditStoryboard={handleEditStoryboard}
              />
            );
          })}
        </div>
      </div >

      {/* Selection Box Overlay - Outside transformed canvas for screen-space coordinates */}
      {selectionBox.isActive && (
        <div
          className="absolute pointer-events-none"
          style={{
            left: Math.min(selectionBox.startX, selectionBox.endX),
            top: Math.min(selectionBox.startY, selectionBox.endY),
            width: Math.abs(selectionBox.endX - selectionBox.startX),
            height: Math.abs(selectionBox.endY - selectionBox.startY),
            border: '2px solid #3b82f6',
            backgroundColor: 'rgba(59, 130, 246, 0.1)',
            zIndex: 1000
          }}
        />
      )}

      {/* Context Menu */}
      <ContextMenu
        state={contextMenu}
        onClose={() => setContextMenu(prev => ({ ...prev, isOpen: false }))}
        onSelectType={handleContextMenuSelect}
        onUpload={handleContextUpload}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onPaste={handlePaste}
        onCopy={handleCopy}
        onDuplicate={handleDuplicate}
        onCreateAsset={handleContextMenuCreateAsset}
        onAddAssets={handleContextMenuAddAssets}
        canUndo={canUndo}
        canRedo={canRedo}
        canvasTheme={canvasTheme}
      />

      {/* Zoom Slider */}
      {/* Zoom Slider */}
      {!storyboardGenerator.isModalOpen && !isTikTokModalOpen && (
        <div className={`fixed bottom-6 left-16 rounded-full px-4 py-2 flex items-center gap-3 z-50 transition-colors duration-300 ${canvasTheme === 'dark' ? 'bg-neutral-900 border border-neutral-700' : 'bg-white/90 backdrop-blur-sm border border-neutral-200'}`} >
          <span className={`text-xs ${canvasTheme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>缩放</span>
          <input
            type="range"
            min="0.1"
            max="2"
            step="0.1"
            value={viewport.zoom}
            onChange={handleSliderZoom}
            className="w-32"
          />
          <span className={`text-xs w-10 ${canvasTheme === 'dark' ? 'text-neutral-300' : 'text-neutral-600'}`}>{Math.round(viewport.zoom * 100)}%</span>
        </div>
      )}

      <ImageEditorModal
        isOpen={editorModal.isOpen}
        nodeId={editorModal.nodeId || ''}
        imageUrl={editorModal.imageUrl}
        initialPrompt={nodes.find(n => n.id === editorModal.nodeId)?.prompt}
        initialModel={nodes.find(n => n.id === editorModal.nodeId)?.imageModel || 'gpt-image-2'}
        initialAspectRatio={nodes.find(n => n.id === editorModal.nodeId)?.aspectRatio || 'Auto'}
        initialResolution={nodes.find(n => n.id === editorModal.nodeId)?.resolution || '1K'}
        initialElements={nodes.find(n => n.id === editorModal.nodeId)?.editorElements as any}
        initialCanvasData={nodes.find(n => n.id === editorModal.nodeId)?.editorCanvasData}
        initialCanvasSize={nodes.find(n => n.id === editorModal.nodeId)?.editorCanvasSize}
        initialBackgroundUrl={nodes.find(n => n.id === editorModal.nodeId)?.editorBackgroundUrl}
        onClose={handleCloseImageEditor}
        onGenerate={async (sourceId, prompt, count) => {
          handleCloseImageEditor();

          const sourceNode = nodes.find(n => n.id === sourceId);
          if (!sourceNode) return;

          // Get settings from source node (which were updated by the modal)
          const imageModel = sourceNode.imageModel || 'gpt-image-2';
          const aspectRatio = sourceNode.aspectRatio || 'Auto';
          const resolution = sourceNode.resolution || '1K';

          const startX = sourceNode.x + 360; // Source width + gap
          const startY = sourceNode.y;

          const newNodes: NodeData[] = [];

          const yStep = 500;
          const totalHeight = (count - 1) * yStep;
          const startYOffset = -totalHeight / 2;

          // Create N nodes with inherited settings
          for (let i = 0; i < count; i++) {
            newNodes.push({
              id: createUuid(),
              type: NodeType.IMAGE,
              x: startX,
              y: startY + startYOffset + (i * yStep),
              prompt: prompt,
              status: NodeStatus.LOADING,
              model: 'Banana Pro',
              imageModel: imageModel,
              aspectRatio: aspectRatio,
              resolution: resolution,
              parentIds: [sourceId]
            });
          }

          // Add new nodes and edges immediately
          // Note: State updates might be batched
          setNodes(prev => [...prev, ...newNodes]);

          // Convert editor image to base64 for generation reference
          let imageBase64: string | undefined = undefined;
          if (editorModal.imageUrl) {
            imageBase64 = await urlToBase64(editorModal.imageUrl);
          }

          newNodes.forEach(async (node) => {
            try {
              const resultUrl = await generateImage({
                prompt: node.prompt || '',
                imageBase64: imageBase64,
                imageModel: imageModel,
                aspectRatio: aspectRatio,
                resolution: resolution
              });
              updateNode(node.id, { status: NodeStatus.SUCCESS, resultUrl });
            } catch (error: any) {
              updateNode(node.id, { status: NodeStatus.ERROR, errorMessage: error.message });
            }
          });
        }}
        onUpdate={updateNode}
      />

      {/* Storyboard Video Generation Modal */}
      <StoryboardVideoModal
        isOpen={storyboardVideoModal.isOpen}
        onClose={() => setStoryboardVideoModal(prev => ({ ...prev, isOpen: false }))}
        scenes={storyboardVideoModal.nodes}
        storyContext={storyboardVideoModal.storyContext}
        onCreateVideos={handleGenerateStoryVideos}
      />

      {/* Video Editor Modal */}
      <VideoEditorModal
        isOpen={videoEditorModal.isOpen}
        nodeId={videoEditorModal.nodeId}
        videoUrl={videoEditorModal.videoUrl}
        initialTrimStart={nodes.find(n => n.id === videoEditorModal.nodeId)?.trimStart}
        initialTrimEnd={nodes.find(n => n.id === videoEditorModal.nodeId)?.trimEnd}
        onClose={handleCloseVideoEditor}
        onExport={handleExportTrimmedVideo}
        onDownload={handleDownloadTrimmedVideo}
      />

      {/* Fullscreen Media Preview Modal */}
      <ExpandedMediaModal
        mediaUrl={expandedImageUrl}
        mediaKind={expandedMediaKind}
        onClose={handleCloseExpand}
      />
    </div >
  );
}
