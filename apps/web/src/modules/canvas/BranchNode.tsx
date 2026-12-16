import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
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
import { truncateText } from '../../lib/format';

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

export function BranchNode({ data }: NodeProps<BranchFlowNode>) {
  const { node, visualState, selectionIndex, hasIncoming } = data;
  const isMerge = node.kind === 'merge';
  return (
    <div
      className={`canvas-node canvas-node-${node.status} canvas-node-${visualState} ${isMerge ? 'canvas-node-merge' : ''}`}
      data-node-id={node.id}
      data-node-kind={node.kind}
      data-node-status={node.status}
      data-visual-state={visualState}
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
          {isMerge ? '合并节点' : '对话节点'}
        </span>
        <span className={`canvas-node-status canvas-node-status-${node.status}`}>
          <NodeStatusIcon status={node.status} />
          {NODE_STATUS_LABELS[node.status]}
        </span>
      </div>
      <strong className="canvas-node-title" title={node.title}>{node.title}</strong>
      <p className="canvas-node-question" title={node.question}>{truncateText(node.question, 80)}</p>
      <div className="canvas-node-foot">
        <span className="canvas-node-model" title={node.modelSnapshot.name}>{node.modelSnapshot.name}</span>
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
  );
}
