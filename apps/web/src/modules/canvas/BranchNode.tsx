import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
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
  canvasNodeContentDensity,
  planCanvasNodeContent
} from './graph-model';

export type CanvasVisualState = 'selected' | 'ancestor' | 'normal' | 'dimmed';

export interface BranchNodeData extends Record<string, unknown> {
  node: NodeView;
  visualState: CanvasVisualState;
  selectionIndex: number | null;
  hasIncoming: boolean;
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
  const { node, visualState, selectionIndex, hasIncoming } = data;
  const isMerge = node.kind === 'merge';
  const density = canvasNodeContentDensity(
    width ?? CANVAS_NODE_WIDTH,
    height ?? CANVAS_NODE_HEIGHT
  );
  const questionPreview = truncateText(node.question, 600);
  const answerPreview = node.answer ? truncateText(node.answer, 900) : '';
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
  const tokenTotal = (node.promptTokens ?? 0) + (node.completionTokens ?? 0);
  const showTokens = node.promptTokens !== null || node.completionTokens !== null;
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
        {hasIncoming ? (
          <Handle
            type="target"
            position={Position.Left}
            isConnectable={false}
            className="canvas-node-handle"
          />
        ) : null}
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
            <p
              className="canvas-node-answer"
              title={node.answer}
              style={{ WebkitLineClamp: contentPlan.answerLines }}
            >
              {answerPreview}
            </p>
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
        <Handle
          type="source"
          position={Position.Right}
          isConnectable={false}
          className="canvas-node-handle"
        />
      </div>
    </>
  );
}
