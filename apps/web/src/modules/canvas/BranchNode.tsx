import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import {
  CheckCircle2,
  CircleAlert,
  CircleStop,
  GitMerge,
  LoaderCircle,
  MessageSquare,
  XCircle
} from 'lucide-react';
import { NODE_STATUS_LABELS, type NodeStatus, type NodeView } from '@branch-chat/shared';
import { formatNumber, truncateText } from '../../lib/format';
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_MAX_HEIGHT,
  CANVAS_NODE_MAX_WIDTH,
  CANVAS_NODE_MIN_HEIGHT,
  CANVAS_NODE_MIN_WIDTH,
  CANVAS_NODE_WIDTH,
  canvasConnectionHandleId,
  canvasConnectionPointFromPointer,
  canvasNodeContentDensity,
  planCanvasNodeContent,
  type CanvasConnectionRole,
  type CanvasConnectionSide
} from './graph-model';

export type CanvasVisualState = 'selected' | 'ancestor' | 'normal' | 'dimmed';

const CANVAS_ANSWER_PREVIEW_LENGTH = 2000;

function markdownPreview(text: string, maxLength: number): string {
  const trimmed = text.trim();
  const characters = Array.from(trimmed);
  if (characters.length <= maxLength) {
    return trimmed;
  }
  const slice = characters.slice(0, maxLength).join('');
  const lastBreak = slice.lastIndexOf('\n');
  const cutoff = lastBreak > maxLength / 2 ? lastBreak : slice.length;
  return `${slice.slice(0, cutoff).trimEnd()}…`;
}

const CONNECTION_HANDLE_POSITIONS: Record<CanvasConnectionSide, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left
};

export interface CanvasNodeConnectionHandle {
  edgeId: string;
  side: CanvasConnectionSide;
  ratio: number;
  label: string;
}

export interface BranchNodeData extends Record<string, unknown> {
  node: NodeView;
  visualState: CanvasVisualState;
  selectionIndex: number | null;
  incomingHandles: CanvasNodeConnectionHandle[];
  outgoingHandles: CanvasNodeConnectionHandle[];
  onConnectionChange: (
    edgeId: string,
    role: CanvasConnectionRole,
    side: CanvasConnectionSide,
    ratio: number,
    commit: boolean
  ) => void;
}

export type BranchFlowNode = Node<BranchNodeData, 'branchNode'>;

export function NodeStatusIcon({ status }: { status: NodeStatus }) {
  if (status === 'completed') {
    return <CheckCircle2 size={13} aria-hidden="true" />;
  }
  if (status === 'generating') {
    return <LoaderCircle className="canvas-spin" size={13} aria-hidden="true" />;
  }
  if (status === 'failed') {
    return <XCircle size={13} aria-hidden="true" />;
  }
  if (status === 'stopped') {
    return <CircleStop size={13} aria-hidden="true" />;
  }
  return <CircleAlert size={13} aria-hidden="true" />;
}

export function BranchNode({ data, width, height }: NodeProps<BranchFlowNode>) {
  const { node, visualState, selectionIndex, incomingHandles, outgoingHandles, onConnectionChange } = data;
  const [activeHandleId, setActiveHandleId] = useState<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const isMerge = node.kind === 'merge';
  const density = canvasNodeContentDensity(
    width ?? CANVAS_NODE_WIDTH,
    height ?? CANVAS_NODE_HEIGHT
  );
  const questionPreview = truncateText(node.question, 600);
  const answerPreview = node.answer ? markdownPreview(node.answer, CANVAS_ANSWER_PREVIEW_LENGTH) : '';
  const contentPlan = planCanvasNodeContent(
    width ?? CANVAS_NODE_WIDTH,
    height ?? CANVAS_NODE_HEIGHT,
    {
      title: node.title,
      question: questionPreview,
      answer: answerPreview
    }
  );
  const showQuestion = questionPreview.length > 0 && contentPlan.questionLines > 0;
  const showAnswer = answerPreview.length > 0 && contentPlan.answerLines > 0;
  const answerMarkdown = useMemo(() => {
    if (!answerPreview) {
      return null;
    }
    return (
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]} skipHtml>
        {answerPreview}
      </ReactMarkdown>
    );
  }, [answerPreview]);
  const tokenTotal = (node.promptTokens ?? 0) + (node.completionTokens ?? 0);
  const showTokens = node.promptTokens !== null || node.completionTokens !== null;

  useEffect(() => {
    return () => dragCleanupRef.current?.();
  }, []);

  function startConnectionDrag(
    event: ReactMouseEvent<HTMLDivElement>,
    edgeId: string,
    role: CanvasConnectionRole,
    currentSide: CanvasConnectionSide,
    currentRatio: number
  ) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const nodeElement = event.currentTarget.closest<HTMLElement>('.react-flow__node');
    if (!nodeElement) {
      return;
    }
    const rect = nodeElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return;
    }

    dragCleanupRef.current?.();
    const handleId = canvasConnectionHandleId(role, edgeId);
    setActiveHandleId(handleId);
    let moved = false;
    let nextSide = currentSide;
    let nextRatio = currentRatio;

    const handleMove = (moveEvent: MouseEvent) => {
      moveEvent.preventDefault();
      moved = true;
      const nextPoint = canvasConnectionPointFromPointer(
        moveEvent.clientX,
        moveEvent.clientY,
        rect
      );
      nextSide = nextPoint.side;
      nextRatio = nextPoint.ratio;
      onConnectionChange(edgeId, role, nextSide, nextRatio, false);
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('blur', handleBlur);
      if (dragCleanupRef.current === cleanup) {
        dragCleanupRef.current = null;
      }
    };
    const finish = (commit: boolean) => {
      cleanup();
      setActiveHandleId(null);
      if (moved) {
        onConnectionChange(edgeId, role, nextSide, nextRatio, commit);
      }
    };
    const handleUp = () => finish(true);
    const handleBlur = () => finish(true);

    dragCleanupRef.current = cleanup;
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('blur', handleBlur);
  }

  function renderConnectionHandle(handle: CanvasNodeConnectionHandle, role: CanvasConnectionRole) {
    const handleId = canvasConnectionHandleId(role, handle.edgeId);
    const style =
      handle.side === 'top' || handle.side === 'bottom'
        ? { left: `${handle.ratio * 100}%` }
        : { top: `${handle.ratio * 100}%` };
    return (
      <Handle
        key={handleId}
        id={handleId}
        type={role}
        position={CONNECTION_HANDLE_POSITIONS[handle.side]}
        isConnectable={false}
        isConnectableStart={false}
        isConnectableEnd={false}
        className={`canvas-node-handle canvas-node-handle-${visualState} nodrag nopan ${activeHandleId === handleId ? 'canvas-node-handle-dragging' : ''}`}
        style={style}
        aria-label={handle.label}
        title={`${handle.label}，拖动到其他边可切换连接边`}
        onMouseDown={(event) =>
          startConnectionDrag(event, handle.edgeId, role, handle.side, handle.ratio)
        }
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      />
    );
  }

  return (
    <>
      <NodeResizer
        isVisible={visualState === 'selected'}
        minWidth={CANVAS_NODE_MIN_WIDTH}
        minHeight={CANVAS_NODE_MIN_HEIGHT}
        maxWidth={CANVAS_NODE_MAX_WIDTH}
        maxHeight={CANVAS_NODE_MAX_HEIGHT}
        color="#0f766e"
        handleClassName="canvas-node-resize-handle"
        lineClassName="canvas-node-resize-line"
      />
      <div
        className={`canvas-node canvas-node-${node.status} canvas-node-${visualState} canvas-node-density-${density} ${isMerge ? 'canvas-node-merge' : ''}`}
        data-node-id={node.id}
        data-node-kind={node.kind}
        data-node-status={node.status}
        data-visual-state={visualState}
        data-content-density={density}
      >
        <div className="canvas-node-head">
          <span className="canvas-node-kind">
            {isMerge ? <GitMerge size={13} aria-hidden="true" /> : <MessageSquare size={13} aria-hidden="true" />}
            <span className="canvas-node-kind-label">{isMerge ? '合并节点' : '对话节点'}</span>
          </span>
          <span className={`canvas-node-status canvas-node-status-${node.status}`}>
            <NodeStatusIcon status={node.status} />
            <span className="canvas-node-status-label">{NODE_STATUS_LABELS[node.status]}</span>
          </span>
        </div>
        <div className="canvas-node-body">
          <strong
            className="canvas-node-title"
            title={node.title}
            style={{ WebkitLineClamp: Math.max(1, contentPlan.titleLines) }}
          >
            {node.title}
          </strong>
          {showQuestion ? (
            <p
              className="canvas-node-question"
              title={node.question}
              style={{ WebkitLineClamp: contentPlan.questionLines }}
            >
              {questionPreview}
            </p>
          ) : null}
          {showAnswer ? (
            <div className="canvas-node-answer">
              <div className="canvas-node-markdown">{answerMarkdown}</div>
            </div>
          ) : null}
        </div>
        <div className="canvas-node-foot">
          <span className="canvas-node-model" title={node.modelSnapshot.name}>{node.modelSnapshot.name}</span>
          {showTokens ? (
            <span className="canvas-node-tokens">{formatNumber(tokenTotal)} tokens</span>
          ) : null}
          {selectionIndex !== null ? (
            <span className="canvas-node-order" aria-label={`合并来源顺序 ${selectionIndex}`}>{selectionIndex}</span>
          ) : null}
        </div>
      </div>
      {incomingHandles.map((handle) => renderConnectionHandle(handle, 'target'))}
      {outgoingHandles.map((handle) => renderConnectionHandle(handle, 'source'))}
    </>
  );
}
