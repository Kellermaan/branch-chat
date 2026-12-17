import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  useNodesInitialized,
  useReactFlow,
  type Edge,
  type NodeHandle,
  type NodeChangeset,
  type OnNodeDrag,
  type NodeTypes,
  type ReactFlowInstance
} from '@xyflow/react';
import {
  FileImage,
  FileText,
  GitMerge,
  ListTree,
  LocateFixed,
  Maximize2,
  MessageSquarePlus,
  PanelRightOpen,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { NodeView } from '@branch-chat/shared';
import { triggerDownload } from '../../lib/api';
import {
  BranchNode,
  type BranchFlowNode,
  type CanvasNodeConnectionHandle
} from './BranchNode';
import {
  buildGraphEdges,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  canvasConnectionHandleBounds,
  canvasConnectionHandleId,
  clampCanvasConnectionRatio,
  DEFAULT_SOURCE_CONNECTION_SIDE,
  DEFAULT_TARGET_CONNECTION_SIDE,
  defaultGraphEdgeConnections,
  highlightedNodeIds,
  layoutGraph,
  normalizeCanvasConnectionSide,
  type CanvasConnectionRole,
  type CanvasConnectionSide,
  type CanvasNodeLayout,
  type GraphEdgeConnectionLayout,
  type GraphNodeSize,
  type GraphPosition,
  type GraphViewport
} from './graph-model';
import {
  applyCanvasLayoutChanges,
  readCanvasConnectionLayout,
  readCanvasLayout,
  writeCanvasConnectionLayout,
  writeCanvasLayout,
  type CanvasConnectionLayout,
  type CanvasConnectionLayoutMap,
  type CanvasLayoutMap
} from './canvas-layout';
import {
  buildCanvasExportDocument,
  canvasExportFilename,
  renderCanvasExportPdf,
  renderCanvasExportSvg,
  type CanvasExportFormat
} from './canvas-export';
import '@xyflow/react/dist/style.css';
import './canvas.css';

const nodeTypes: NodeTypes = {
  branchNode: BranchNode
};

const CONNECTION_HANDLE_POSITIONS: Record<CanvasConnectionSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left
};

const NODE_MENU_WIDTH = 208;
const NODE_MENU_HEIGHT = 86;
const NODE_MENU_DISABLED_HEIGHT = 112;
const NODE_MENU_MARGIN = 8;
const FALLBACK_CONNECTION_LAYOUT: GraphEdgeConnectionLayout = {
  sourceSide: DEFAULT_SOURCE_CONNECTION_SIDE,
  sourceRatio: 0.5,
  targetSide: DEFAULT_TARGET_CONNECTION_SIDE,
  targetRatio: 0.5
};

interface NodeContextMenuState {
  nodeId: string;
  x: number;
  y: number;
}

interface NodeConnectionHandles {
  incoming: CanvasNodeConnectionHandle[];
  outgoing: CanvasNodeConnectionHandle[];
  handles: NodeHandle[];
}

export interface CanvasFocusRequest {
  nodeId: string;
  nonce: number;
}

export interface CanvasWorkspaceProps {
  nodes: NodeView[];
  threadTitle?: string;
  selectedIds: string[];
  generating: boolean;
  onSelectionChange: (nodeIds: string[]) => void;
  onOpenInspector: (nodeId: string) => void;
  onContinueSelected: (nodeId: string) => void;
  onOpenMerge: () => void;
  onClearSelection: () => void;
  onSwitchToOutline: () => void;
  focusRequest?: CanvasFocusRequest | null;
  emptyState?: ReactNode;
  shortcutsEnabled?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return Boolean(target.closest('input, textarea, select, button, a, [contenteditable="true"]'));
}

function sameIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function toPositionMap(layouts: Iterable<[string, CanvasNodeLayout]>): Map<string, GraphPosition> {
  const positions = new Map<string, GraphPosition>();
  for (const [nodeId, layout] of layouts) {
    positions.set(nodeId, { x: layout.x, y: layout.y });
  }
  return positions;
}

function currentCanvasViewport(
  flow: ReactFlowInstance<BranchFlowNode>,
  container: HTMLElement | null
): GraphViewport | undefined {
  const rect = container?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }
  const viewport = flow.getViewport();
  return {
    x: viewport.x,
    y: viewport.y,
    zoom: viewport.zoom,
    width: rect.width,
    height: rect.height
  };
}

function FlowViewportController({
  nodes,
  focusRequest
}: {
  nodes: NodeView[];
  focusRequest: CanvasFocusRequest | null;
}) {
  const flow = useReactFlow<BranchFlowNode>();
  const initialized = useNodesInitialized();
  const previousCountRef = useRef(nodes.length);
  const pendingFitRef = useRef(false);
  const lastFocusNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (nodes.length > 0 && previousCountRef.current === 0) {
      pendingFitRef.current = true;
    }
    previousCountRef.current = nodes.length;
  }, [nodes.length]);

  useEffect(() => {
    if (!initialized || !pendingFitRef.current) {
      return;
    }
    pendingFitRef.current = false;
    void flow.fitView({ padding: 0.18, maxZoom: 1, duration: 200 });
  }, [flow, initialized, nodes.length]);

  useEffect(() => {
    if (!initialized || !focusRequest || lastFocusNonceRef.current === focusRequest.nonce) {
      return;
    }
    const node = flow.getNode(focusRequest.nodeId);
    if (!node) {
      return;
    }
    lastFocusNonceRef.current = focusRequest.nonce;
    const width = node.width ?? node.measured?.width ?? CANVAS_NODE_WIDTH;
    const height = node.height ?? node.measured?.height ?? CANVAS_NODE_HEIGHT;
    void flow.setCenter(
      node.position.x + width / 2,
      node.position.y + height / 2,
      { zoom: 1, duration: 220 }
    );
  }, [flow, focusRequest, initialized]);

  return null;
}

function CanvasControls({
  hasSelection,
  canExport,
  onExport
}: {
  hasSelection: boolean;
  canExport: boolean;
  onExport: (format: CanvasExportFormat) => void;
}) {
  const flow = useReactFlow<BranchFlowNode>();
  return (
    <div className="canvas-controls" role="toolbar" aria-label="画布缩放、定位与导出">
      <button type="button" title="放大" aria-label="放大画布" onClick={() => void flow.zoomIn({ duration: 140 })}>
        <ZoomIn size={16} aria-hidden="true" />
      </button>
      <button type="button" title="缩小" aria-label="缩小画布" onClick={() => void flow.zoomOut({ duration: 140 })}>
        <ZoomOut size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        title="适配视图"
        aria-label="适配画布视图"
        onClick={() => void flow.fitView({ padding: 0.18, maxZoom: 1, duration: 200 })}
      >
        <Maximize2 size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        title="定位选中节点"
        aria-label="定位选中的节点"
        disabled={!hasSelection}
        onClick={() => {
          const selected = flow.getNodes().find((node) => node.selected);
          if (!selected) {
            return;
          }
          const width = selected.width ?? selected.measured?.width ?? CANVAS_NODE_WIDTH;
          const height = selected.height ?? selected.measured?.height ?? CANVAS_NODE_HEIGHT;
          void flow.setCenter(
            selected.position.x + width / 2,
            selected.position.y + height / 2,
            { zoom: 1, duration: 200 }
          );
        }}
      >
        <LocateFixed size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        title="导出当前视野为 SVG 矢量图"
        aria-label="导出当前视野为 SVG 矢量图"
        disabled={!canExport}
        onClick={() => onExport('svg')}
      >
        <FileImage size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        title="导出当前视野为 PDF 矢量文档"
        aria-label="导出当前视野为 PDF 矢量文档"
        disabled={!canExport}
        onClick={() => onExport('pdf')}
      >
        <FileText size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function SelectionActionBar({
  selectedCount,
  validSourceCount,
  generating,
  onMerge,
  onClear
}: {
  selectedCount: number;
  validSourceCount: number;
  generating: boolean;
  onMerge: () => void;
  onClear: () => void;
}) {
  const blockedReason = generating
    ? '当前会话正在生成，请等待完成或停止后再合并。'
    : validSourceCount < 2
      ? '至少需要 2 个已完成节点作为合并来源。'
      : null;
  return (
    <div className="canvas-selection-bar" role="status" aria-live="polite">
      <span className="canvas-selection-count">已选 {selectedCount} 个节点</span>
      <span className="canvas-selection-valid">有效来源 {validSourceCount} 个</span>
      {blockedReason ? <span className="canvas-selection-note">{blockedReason}</span> : null}
      <button
        type="button"
        className="canvas-selection-merge"
        onClick={onMerge}
        disabled={Boolean(blockedReason)}
        title={blockedReason ?? '打开合并面板'}
      >
        <GitMerge size={15} aria-hidden="true" /> 合并提问
      </button>
      <button type="button" className="canvas-selection-clear" onClick={onClear}>
        <X size={15} aria-hidden="true" /> 清空选择
      </button>
    </div>
  );
}

function CanvasInner({
  nodes,
  threadTitle = '对话画布',
  selectedIds,
  generating,
  onSelectionChange,
  onOpenInspector,
  onContinueSelected,
  onOpenMerge,
  onClearSelection,
  onSwitchToOutline,
  focusRequest = null,
  emptyState,
  shortcutsEnabled = true
}: CanvasWorkspaceProps) {
  const threadId = nodes[0]?.threadId ?? '';
  const flow = useReactFlow<BranchFlowNode>();
  const [layoutOverrides, setLayoutOverrides] = useState<CanvasLayoutMap>(() => readCanvasLayout(threadId));
  const [connectionLayouts, setConnectionLayouts] = useState<CanvasConnectionLayoutMap>(() =>
    readCanvasConnectionLayout(threadId)
  );
  const [contextMenu, setContextMenu] = useState<NodeContextMenuState | null>(null);
  const loadedThreadIdRef = useRef(threadId);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuNoteId = useId();
  const previousPositionsRef = useRef<Map<string, GraphPosition>>(
    toPositionMap(Object.entries(layoutOverrides))
  );
  const connectionLayoutsRef = useRef(connectionLayouts);

  useEffect(() => {
    if (loadedThreadIdRef.current === threadId) {
      return;
    }
    loadedThreadIdRef.current = threadId;
    const stored = readCanvasLayout(threadId);
    const storedConnections = readCanvasConnectionLayout(threadId);
    previousPositionsRef.current = toPositionMap(Object.entries(stored));
    connectionLayoutsRef.current = storedConnections;
    setLayoutOverrides(stored);
    setConnectionLayouts(storedConnections);
  }, [threadId]);

  const manualSizes = useMemo<Map<string, GraphNodeSize>>(() => {
    const sizes = new Map<string, GraphNodeSize>();
    for (const [nodeId, layout] of Object.entries(layoutOverrides)) {
      sizes.set(nodeId, { width: layout.width, height: layout.height });
    }
    return sizes;
  }, [layoutOverrides]);
  const layout = useMemo(
    () =>
      layoutGraph(
        nodes,
        previousPositionsRef.current,
        manualSizes,
        currentCanvasViewport(flow, workspaceRef.current)
      ),
    [flow, manualSizes, nodes]
  );
  const effectiveLayouts = useMemo(() => {
    const layouts = new Map<string, CanvasNodeLayout>();
    for (const node of nodes) {
      const override = layoutOverrides[node.id];
      if (override) {
        layouts.set(node.id, override);
        continue;
      }
      const position = layout.positions.get(node.id) ?? { x: 0, y: 0 };
      layouts.set(node.id, {
        ...position,
        width: CANVAS_NODE_WIDTH,
        height: CANVAS_NODE_HEIGHT
      });
    }
    return layouts;
  }, [layout.positions, layoutOverrides, nodes]);
  const effectiveLayoutsRef = useRef(effectiveLayouts);

  useEffect(() => {
    effectiveLayoutsRef.current = effectiveLayouts;
    previousPositionsRef.current = toPositionMap(effectiveLayouts.entries());
  }, [effectiveLayouts]);

  const nodeMap = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const highlighted = useMemo(() => highlightedNodeIds(nodes, selectedIds), [nodes, selectedIds]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const validSourceCount = selectedIds.filter((id) => nodeMap.get(id)?.status === 'completed').length;
  const graphEdges = useMemo(() => buildGraphEdges(nodes), [nodes]);
  const defaultConnections = useMemo(() => defaultGraphEdgeConnections(graphEdges), [graphEdges]);
  const effectiveConnections = useMemo<Map<string, GraphEdgeConnectionLayout>>(() => {
    const connections = new Map<string, GraphEdgeConnectionLayout>();
    for (const edge of graphEdges) {
      const stored = connectionLayouts[edge.id];
      const defaults = defaultConnections.get(edge.id) ?? FALLBACK_CONNECTION_LAYOUT;
      connections.set(
        edge.id,
        stored
          ? {
              sourceSide: normalizeCanvasConnectionSide(
                stored.sourceSide,
                DEFAULT_SOURCE_CONNECTION_SIDE
              ),
              sourceRatio: clampCanvasConnectionRatio(stored.sourceRatio),
              targetSide: normalizeCanvasConnectionSide(
                stored.targetSide,
                DEFAULT_TARGET_CONNECTION_SIDE
              ),
              targetRatio: clampCanvasConnectionRatio(stored.targetRatio)
            }
          : defaults
      );
    }
    return connections;
  }, [connectionLayouts, defaultConnections, graphEdges]);
  const graphEdgesRef = useRef(graphEdges);
  const defaultConnectionsRef = useRef(defaultConnections);

  useEffect(() => {
    graphEdgesRef.current = graphEdges;
    defaultConnectionsRef.current = defaultConnections;
  }, [defaultConnections, graphEdges]);

  const handleConnectionChange = useCallback(
    (
      edgeId: string,
      role: CanvasConnectionRole,
      side: CanvasConnectionSide,
      ratio: number,
      commit: boolean
    ) => {
      const normalizedSide = normalizeCanvasConnectionSide(
        side,
        role === 'source' ? DEFAULT_SOURCE_CONNECTION_SIDE : DEFAULT_TARGET_CONNECTION_SIDE
      );
      const normalizedRatio = clampCanvasConnectionRatio(ratio);
      const defaults = defaultConnectionsRef.current.get(edgeId) ?? FALLBACK_CONNECTION_LAYOUT;
      const current = connectionLayoutsRef.current[edgeId] ?? defaults;
      const nextEdgeLayout: CanvasConnectionLayout = {
        sourceSide: role === 'source' ? normalizedSide : current.sourceSide,
        sourceRatio: role === 'source' ? normalizedRatio : current.sourceRatio,
        targetSide: role === 'target' ? normalizedSide : current.targetSide,
        targetRatio: role === 'target' ? normalizedRatio : current.targetRatio
      };
      const next = { ...connectionLayoutsRef.current, [edgeId]: nextEdgeLayout };
      connectionLayoutsRef.current = next;
      setConnectionLayouts(next);
      if (!commit) {
        return;
      }

      const persisted: CanvasConnectionLayoutMap = {};
      for (const edge of graphEdgesRef.current) {
        const override = next[edge.id];
        if (override) {
          persisted[edge.id] = override;
          continue;
        }
        const edgeDefaults = defaultConnectionsRef.current.get(edge.id);
        if (edgeDefaults) {
          persisted[edge.id] = edgeDefaults;
        }
      }
      writeCanvasConnectionLayout(threadId, persisted);
    },
    [threadId]
  );

  const nodeConnections = useMemo(() => {
    const connections = new Map<string, NodeConnectionHandles>();
    for (const node of nodes) {
      connections.set(node.id, { incoming: [], outgoing: [], handles: [] });
    }
    for (const edge of graphEdges) {
      const edgeLayout = effectiveConnections.get(edge.id);
      const sourceNode = nodeMap.get(edge.source);
      const targetNode = nodeMap.get(edge.target);
      const sourceLayout = effectiveLayouts.get(edge.source);
      const targetLayout = effectiveLayouts.get(edge.target);
      if (!edgeLayout || !sourceNode || !targetNode || !sourceLayout || !targetLayout) {
        continue;
      }
      const sourceConnections = connections.get(edge.source);
      const targetConnections = connections.get(edge.target);
      if (!sourceConnections || !targetConnections) {
        continue;
      }
      sourceConnections.outgoing.push({
        edgeId: edge.id,
        side: edgeLayout.sourceSide,
        ratio: edgeLayout.sourceRatio,
        label: `调整到「${targetNode.title}」的连线起点`
      });
      const sourceBounds = canvasConnectionHandleBounds(
        sourceLayout,
        edgeLayout.sourceSide,
        edgeLayout.sourceRatio
      );
      sourceConnections.handles.push({
        id: canvasConnectionHandleId('source', edge.id),
        type: 'source',
        position: CONNECTION_HANDLE_POSITIONS[edgeLayout.sourceSide],
        ...sourceBounds
      });
      targetConnections.incoming.push({
        edgeId: edge.id,
        side: edgeLayout.targetSide,
        ratio: edgeLayout.targetRatio,
        label: `调整来自「${sourceNode.title}」的连线终点`
      });
      const targetBounds = canvasConnectionHandleBounds(
        targetLayout,
        edgeLayout.targetSide,
        edgeLayout.targetRatio
      );
      targetConnections.handles.push({
        id: canvasConnectionHandleId('target', edge.id),
        type: 'target',
        position: CONNECTION_HANDLE_POSITIONS[edgeLayout.targetSide],
        ...targetBounds
      });
    }
    return connections;
  }, [effectiveConnections, effectiveLayouts, graphEdges, nodeMap, nodes]);

  const flowNodes = useMemo<BranchFlowNode[]>(
    () =>
      nodes.map((node) => {
        const nodeLayout = effectiveLayouts.get(node.id) ?? {
          x: 0,
          y: 0,
          width: CANVAS_NODE_WIDTH,
          height: CANVAS_NODE_HEIGHT
        };
        const selected = selectedSet.has(node.id);
        const visualState = selected
          ? 'selected'
          : highlighted.has(node.id)
            ? 'ancestor'
            : selectedIds.length > 0
              ? 'dimmed'
              : 'normal';
        const selectionIndex = selectedIds.length > 1 && selected ? selectedIds.indexOf(node.id) + 1 : null;
        const connectionHandles = nodeConnections.get(node.id);
        return {
          id: node.id,
          type: 'branchNode',
          position: { x: nodeLayout.x, y: nodeLayout.y },
          width: nodeLayout.width,
          height: nodeLayout.height,
          // Keep controlled re-renders from dropping measured dimensions before the next observer update.
          measured: { width: nodeLayout.width, height: nodeLayout.height },
          handles: connectionHandles?.handles ?? [],
          data: {
            node,
            visualState,
            selectionIndex,
            incomingHandles: connectionHandles?.incoming ?? [],
            outgoingHandles: connectionHandles?.outgoing ?? [],
            onConnectionChange: handleConnectionChange
          },
          style: { width: nodeLayout.width, height: nodeLayout.height },
          draggable: true,
          selectable: true,
          connectable: false,
          selected,
          zIndex: selected ? 2 : 1,
          ariaLabel: `${node.kind === 'merge' ? '合并节点' : '对话节点'}：${node.title}，${node.status}`
        };
      }),
    [effectiveLayouts, handleConnectionChange, highlighted, nodeConnections, nodes, selectedIds, selectedSet]
  );

  const flowEdges = useMemo<Edge[]>(
    () =>
      graphEdges.map((edge) => {
        const active = selectedIds.length > 0 && highlighted.has(edge.source) && highlighted.has(edge.target);
        const dimmed = selectedIds.length > 0 && !active;
        const color = active ? '#0f766e' : '#8ca0a5';
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceHandle: canvasConnectionHandleId('source', edge.id),
          targetHandle: canvasConnectionHandleId('target', edge.id),
          type: 'smoothstep',
          animated: nodeMap.get(edge.target)?.status === 'generating',
          className: `canvas-edge ${active ? 'canvas-edge-active' : ''} ${dimmed ? 'canvas-edge-dimmed' : ''}`,
          style: {
            stroke: color,
            strokeWidth: active ? 2.2 : 1.4,
            opacity: dimmed ? 0.3 : 1
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            width: 16,
            height: 16,
            color
          }
        };
      }),
    [graphEdges, highlighted, nodeMap, selectedIds.length]
  );

  useEffect(() => {
    if (!shortcutsEnabled) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Enter') {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || isEditableTarget(event.target)) {
        return;
      }
      if (selectedIds.length !== 1) {
        return;
      }
      const node = nodeMap.get(selectedIds[0]);
      if (!node || node.status !== 'completed') {
        return;
      }
      event.preventDefault();
      onContinueSelected(node.id);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [nodeMap, onContinueSelected, selectedIds, shortcutsEnabled]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!contextMenuRef.current?.contains(event.target as Node)) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      setContextMenu(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  function commitLayouts() {
    const fullLayouts: CanvasLayoutMap = {};
    for (const node of nodes) {
      const current = effectiveLayoutsRef.current.get(node.id);
      if (current) {
        fullLayouts[node.id] = { ...current };
      }
    }
    const nextMap = new Map(Object.entries(fullLayouts));
    effectiveLayoutsRef.current = nextMap;
    previousPositionsRef.current = toPositionMap(nextMap.entries());
    setLayoutOverrides(fullLayouts);
    writeCanvasLayout(threadId, fullLayouts);
  }

  function handleNodesChange(changes: NodeChangeset<BranchFlowNode>) {
    let next = [...selectedIds];
    let selectionChanged = false;

    for (const change of changes) {
      if (change.type === 'select') {
        if (change.selected && !next.includes(change.id)) {
          next.push(change.id);
          selectionChanged = true;
        } else if (!change.selected && next.includes(change.id)) {
          next = next.filter((id) => id !== change.id);
          selectionChanged = true;
        }
      }
    }

    const layoutChanges = applyCanvasLayoutChanges(effectiveLayoutsRef.current, changes);
    if (layoutChanges.changed) {
      effectiveLayoutsRef.current = layoutChanges.layouts;
      previousPositionsRef.current = toPositionMap(layoutChanges.layouts.entries());
      setLayoutOverrides(Object.fromEntries(layoutChanges.layouts));
    }
    if (layoutChanges.shouldCommit) {
      commitLayouts();
    }
    if (selectionChanged && !sameIds(next, selectedIds)) {
      onSelectionChange(next);
    }
  }

  const handleNodeDragStop: OnNodeDrag<BranchFlowNode> = (_event, _node, draggedNodes) => {
    const nextLayouts = new Map(effectiveLayoutsRef.current);
    for (const draggedNode of draggedNodes) {
      const current = nextLayouts.get(draggedNode.id);
      if (current) {
        nextLayouts.set(draggedNode.id, {
          ...current,
          x: draggedNode.position.x,
          y: draggedNode.position.y
        });
      }
    }
    effectiveLayoutsRef.current = nextLayouts;
    previousPositionsRef.current = toPositionMap(nextLayouts.entries());
    commitLayouts();
  };

  const contextMenuNode = contextMenu ? nodeMap.get(contextMenu.nodeId) ?? null : null;
  const canAddChild = contextMenuNode?.status === 'completed';

  function handleExport(format: CanvasExportFormat) {
    const viewport = currentCanvasViewport(flow, workspaceRef.current);
    if (!viewport) {
      return;
    }
    const exportDocument = buildCanvasExportDocument(
      {
        nodes,
        layouts: effectiveLayouts,
        edges: graphEdges,
        connections: effectiveConnections,
        selectedIds,
        highlightedIds: highlighted,
        viewport
      },
      threadTitle
    );
    if (exportDocument.nodes.length === 0 && exportDocument.edges.length === 0) {
      return;
    }
    const content =
      format === 'svg'
        ? renderCanvasExportSvg(exportDocument)
        : renderCanvasExportPdf(exportDocument);
    triggerDownload(
      canvasExportFilename(threadTitle, format),
      content,
      format === 'svg' ? 'image/svg+xml; charset=utf-8' : 'application/pdf'
    );
  }

  return (
    <div className="canvas-workspace" ref={workspaceRef} aria-label="对话画布">
      <div className="canvas-flow-wrap">
        <ReactFlow<BranchFlowNode>
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          onNodeContextMenu={(event, node) => {
            event.preventDefault();
            onSelectionChange([node.id]);
            const rect = workspaceRef.current?.getBoundingClientRect();
            const workspaceWidth = rect?.width || window.innerWidth;
            const workspaceHeight = rect?.height || window.innerHeight;
            const menuHeight =
              node.data.node.status === 'completed' ? NODE_MENU_HEIGHT : NODE_MENU_DISABLED_HEIGHT;
            const x = Math.max(
              NODE_MENU_MARGIN,
              Math.min(
                event.clientX - (rect?.left ?? 0),
                workspaceWidth - NODE_MENU_WIDTH - NODE_MENU_MARGIN
              )
            );
            const y = Math.max(
              NODE_MENU_MARGIN,
              Math.min(
                event.clientY - (rect?.top ?? 0),
                workspaceHeight - menuHeight - NODE_MENU_MARGIN
              )
            );
            setContextMenu({ nodeId: node.id, x, y });
          }}
          onNodeDoubleClick={(_event, node) => {
            setContextMenu(null);
            onSelectionChange([node.id]);
            onOpenInspector(node.id);
          }}
          onNodesChange={handleNodesChange}
          onNodeDragStop={handleNodeDragStop}
          onPaneClick={() => {
            setContextMenu(null);
            onSelectionChange([]);
          }}
          nodesDraggable
          nodesConnectable={false}
          edgesReconnectable={false}
          edgesFocusable={false}
          deleteKeyCode={null}
          multiSelectionKeyCode={['Meta', 'Control']}
          selectionKeyCode="Shift"
          selectionMode={SelectionMode.Partial}
          panOnDrag
          zoomOnDoubleClick={false}
          minZoom={0.05}
          maxZoom={1.8}
          fitView
          fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
          onlyRenderVisibleElements={nodes.length > 150}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#c7d4d7" />
          <FlowViewportController nodes={nodes} focusRequest={focusRequest} />
        </ReactFlow>
      </div>

      <div className="canvas-top-overlays">
        {nodes.length >= 50 ? (
          <div className="canvas-outline-hint" role="status">
            <ListTree size={15} aria-hidden="true" />
            <span>节点较多（{nodes.length} 个），建议使用大纲浏览。</span>
            <button type="button" onClick={onSwitchToOutline}>打开大纲</button>
          </div>
        ) : null}
        {selectedIds.length > 1 ? (
          <SelectionActionBar
            selectedCount={selectedIds.length}
            validSourceCount={validSourceCount}
            generating={generating}
            onMerge={onOpenMerge}
            onClear={onClearSelection}
          />
        ) : null}
      </div>

      <CanvasControls
        hasSelection={selectedIds.length > 0}
        canExport={nodes.length > 0}
        onExport={handleExport}
      />
      {contextMenu && contextMenuNode ? (
        <div
          ref={contextMenuRef}
          className="canvas-node-menu"
          role="menu"
          aria-label={`${contextMenuNode.title} 节点操作`}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            type="button"
            className="canvas-node-menu-item"
            role="menuitem"
            disabled={!canAddChild}
            aria-describedby={!canAddChild ? contextMenuNoteId : undefined}
            title={canAddChild ? '从该节点继续提问' : '仅已完成节点可以新增子节点'}
            onClick={() => {
              if (!canAddChild) {
                return;
              }
              setContextMenu(null);
              onContinueSelected(contextMenuNode.id);
            }}
          >
            <MessageSquarePlus size={15} aria-hidden="true" /> 新增子节点
          </button>
          {!canAddChild ? (
            <span id={contextMenuNoteId} className="canvas-node-menu-note">
              仅已完成节点可以新增子节点
            </span>
          ) : null}
          <button
            type="button"
            className="canvas-node-menu-item"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              onOpenInspector(contextMenuNode.id);
            }}
          >
            <PanelRightOpen size={15} aria-hidden="true" /> 查看详情
          </button>
        </div>
      ) : null}
      {nodes.length === 0 ? (
        <div className="canvas-empty-state">
          {emptyState ?? <p>这是空会话。输入第一条问题后，画布会创建根节点。</p>}
        </div>
      ) : null}
    </div>
  );
}

export function CanvasWorkspace(props: CanvasWorkspaceProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
