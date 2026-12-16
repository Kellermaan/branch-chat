import type { CSSProperties } from 'react';
import { GitMerge, ListTree, MessageSquare } from 'lucide-react';
import { NODE_STATUS_LABELS, type NodeView } from '@branch-chat/shared';
import { NodeStatusIcon } from './BranchNode';
import { buildOutlineRows } from './graph-model';
import './canvas.css';

export interface ThreadOutlineProps {
  nodes: NodeView[];
  selectedIds: string[];
  onSelectNode: (nodeId: string, multi: boolean) => void;
}

export function ThreadOutline({ nodes, selectedIds, onSelectNode }: ThreadOutlineProps) {
  const rows = buildOutlineRows(nodes);
  return (
    <section className="thread-outline" aria-label="会话大纲">
      <header className="thread-outline-head">
        <div>
          <ListTree size={17} aria-hidden="true" />
          <h2>大纲</h2>
        </div>
        <span>{nodes.length} 个节点</span>
      </header>
      {rows.length === 0 ? (
        <p className="thread-outline-empty">会话还没有节点。</p>
      ) : (
        <ol className="thread-outline-list">
          {rows.map((row) => {
            const selectedIndex = selectedIds.indexOf(row.node.id);
            const selected = selectedIndex >= 0;
            const isMerge = row.node.kind === 'merge';
            const style = {
              '--outline-depth': Math.min(row.depth, 10)
            } as CSSProperties;
            return (
              <li key={row.node.id}>
                <button
                  type="button"
                  className={`thread-outline-row ${selected ? 'thread-outline-row-selected' : ''}`}
                  style={style}
                  aria-pressed={selected}
                  onClick={(event) => onSelectNode(row.node.id, event.metaKey || event.ctrlKey)}
                >
                  <span className="thread-outline-indent" aria-hidden="true" />
                  <span className="thread-outline-main">
                    <span className="thread-outline-title-line">
                      <span className={`thread-outline-kind ${isMerge ? 'thread-outline-kind-merge' : ''}`}>
                        {isMerge ? <GitMerge size={14} aria-hidden="true" /> : <MessageSquare size={14} aria-hidden="true" />}
                      </span>
                      <strong className="thread-outline-title">{row.node.title}</strong>
                      {isMerge ? <span className="thread-outline-merge-tag">合并</span> : null}
                      <span className={`thread-outline-status thread-outline-status-${row.node.status}`}>
                        <NodeStatusIcon status={row.node.status} />
                        {NODE_STATUS_LABELS[row.node.status]}
                      </span>
                      {selectedIds.length > 1 && selected ? (
                        <span className="thread-outline-order">{selectedIndex + 1}</span>
                      ) : null}
                    </span>
                    <span className="thread-outline-meta">
                      {isMerge && row.sourceTitles.length > 0
                        ? `来源：${row.sourceTitles.join('、')}`
                        : `模型：${row.node.modelSnapshot.name}`}
                      {row.childCount > 0 ? ` · ${row.childCount} 个子分支` : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
