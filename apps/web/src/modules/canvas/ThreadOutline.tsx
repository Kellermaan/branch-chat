import { useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronRight, GitMerge, ListTree, MessageSquare } from 'lucide-react';
import { NODE_STATUS_LABELS, type NodeView } from '@branch-chat/shared';
import { NodeStatusIcon } from './BranchNode';
import { buildOutlineRows, type OutlineRow } from './graph-model';
import './canvas.css';

export interface ThreadOutlineProps {
  nodes: NodeView[];
  selectedIds: string[];
  onSelectNode: (nodeId: string, multi: boolean) => void;
}

function filterVisibleRows(
  rows: OutlineRow[],
  nodes: NodeView[],
  collapsedIds: ReadonlySet<string>
): OutlineRow[] {
  if (collapsedIds.size === 0) {
    return rows;
  }

  const childrenByParent = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId) {
      continue;
    }
    const children = childrenByParent.get(node.parentId);
    if (children) {
      children.push(node.id);
    } else {
      childrenByParent.set(node.parentId, [node.id]);
    }
  }

  const hiddenIds = new Set<string>();
  const pendingParentIds = [...collapsedIds];
  while (pendingParentIds.length > 0) {
    const parentId = pendingParentIds.pop();
    if (!parentId) {
      continue;
    }
    for (const childId of childrenByParent.get(parentId) ?? []) {
      if (hiddenIds.has(childId)) {
        continue;
      }
      hiddenIds.add(childId);
      pendingParentIds.push(childId);
    }
  }

  return hiddenIds.size === 0 ? rows : rows.filter((row) => !hiddenIds.has(row.node.id));
}

export function ThreadOutline({ nodes, selectedIds, onSelectNode }: ThreadOutlineProps) {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const rows = useMemo(
    () => filterVisibleRows(buildOutlineRows(nodes), nodes, collapsedIds),
    [nodes, collapsedIds]
  );

  function toggleNode(nodeId: string) {
    setCollapsedIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }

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
            const collapsed = collapsedIds.has(row.node.id);
            const hasChildren = row.childCount > 0;
            const style = {
              '--outline-depth': Math.min(row.depth, 10)
            } as CSSProperties;
            return (
              <li key={row.node.id}>
                <div className={`thread-outline-row ${selected ? 'thread-outline-row-selected' : ''}`} style={style}>
                  {hasChildren ? (
                    <button
                      type="button"
                      className="thread-outline-toggle"
                      aria-expanded={!collapsed}
                      aria-label={`${collapsed ? '展开' : '隐藏'} ${row.node.title} 的子节点`}
                      title={collapsed ? '展开子节点' : '隐藏子节点'}
                      onClick={() => toggleNode(row.node.id)}
                    >
                      {collapsed ? (
                        <ChevronRight size={15} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={15} aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <span className="thread-outline-toggle-spacer" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    className="thread-outline-select"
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
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
