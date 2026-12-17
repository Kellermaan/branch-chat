import { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ListTree, LoaderCircle, Plus, RefreshCw, Workflow } from 'lucide-react';
import type { AvailableModel, NodeView, ThreadDetail } from '@branch-chat/shared';
import { useOnlineStatus } from '../../lib/hooks';
import { queryKeys } from '../../lib/query-keys';
import { CanvasWorkspace, type CanvasFocusRequest } from '../canvas/CanvasWorkspace';
import { ThreadOutline } from '../canvas/ThreadOutline';
import { MergePanel } from '../merge/MergePanel';
import { modelsApi, pickPreferredModel } from '../models/models-api';
import { NodeInspector } from './NodeInspector';
import { QuestionComposer } from './QuestionComposer';
import { useThreadEvents } from './useThreadEvents';
import './conversation.css';

const EMPTY_MODELS: AvailableModel[] = [];

type ComposerState =
  | { mode: 'continue'; parentId: string }
  | { mode: 'root' }
  | null;

export interface ConversationWorkspaceProps {
  detail: ThreadDetail;
  refetch: () => Promise<unknown>;
}

interface ConversationOutletContext {
  detail: ThreadDetail;
  refetch: () => Promise<unknown>;
}

function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
  );
}

export function ConversationWorkspace({ detail, refetch }: ConversationWorkspaceProps) {
  const threadId = detail.thread.id;
  const online = useOnlineStatus();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectorNodeId, setInspectorNodeId] = useState<string | null>(null);
  const [view, setView] = useState<'canvas' | 'outline'>('canvas');
  const [composer, setComposer] = useState<ComposerState>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSourceIds, setMergeSourceIds] = useState<string[]>([]);
  const [focusRequest, setFocusRequest] = useState<CanvasFocusRequest | null>(null);
  const focusNonceRef = useRef(0);

  const modelsQuery = useQuery({
    queryKey: queryKeys.models.available,
    queryFn: modelsApi.available
  });
  const settingsQuery = useQuery({
    queryKey: queryKeys.models.settings,
    queryFn: modelsApi.settings
  });

  useThreadEvents(threadId);

  const availableModels = modelsQuery.data ?? EMPTY_MODELS;
  const preferredModel = useMemo(
    () => pickPreferredModel(availableModels, settingsQuery.data),
    [availableModels, settingsQuery.data]
  );
  const generating = detail.nodes.some((node) => node.status === 'generating');
  const inspectorNode = inspectorNodeId
    ? detail.nodes.find((node) => node.id === inspectorNodeId) ?? null
    : null;
  const composerParent = composer?.mode === 'continue'
    ? detail.nodes.find((node) => node.id === composer.parentId) ?? null
    : null;

  useEffect(() => {
    setSelectedIds([]);
    setInspectorNodeId(null);
    setView('canvas');
    setComposer(null);
    setMergeOpen(false);
    setMergeSourceIds([]);
    setFocusRequest(null);
  }, [threadId]);

  useEffect(() => {
    const nodeMap = new Map(detail.nodes.map((node) => [node.id, node]));
    setSelectedIds((current) => {
      const next = current.filter((id) => nodeMap.has(id));
      return next.length === current.length ? current : next;
    });
    setInspectorNodeId((current) => (current && nodeMap.has(current) ? current : null));
    setComposer((current) => {
      if (!current || current.mode === 'root') {
        return current;
      }
      return nodeMap.get(current.parentId)?.status === 'completed' ? current : null;
    });
  }, [detail.nodes]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || mergeOpen) {
        return;
      }
      if (composer) {
        event.preventDefault();
        setComposer(null);
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }
      if (inspectorNodeId) {
        event.preventDefault();
        setInspectorNodeId(null);
        return;
      }
      if (selectedIds.length > 0) {
        event.preventDefault();
        setSelectedIds([]);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [composer, inspectorNodeId, mergeOpen, selectedIds.length]);

  function requestFocus(nodeId: string) {
    focusNonceRef.current += 1;
    setFocusRequest({ nodeId, nonce: focusNonceRef.current });
  }

  function selectAndFocusNode(nodeId: string, openInspector: boolean) {
    setSelectedIds([nodeId]);
    setView('canvas');
    requestFocus(nodeId);
    if (openInspector) {
      setInspectorNodeId(nodeId);
    } else {
      setInspectorNodeId((current) => (current ? nodeId : null));
    }
  }

  function handleSelectionChange(nextIds: string[]) {
    setSelectedIds(nextIds);
    if (nextIds.length === 0) {
      setInspectorNodeId(null);
      return;
    }
    setInspectorNodeId((current) => {
      if (!current) {
        return null;
      }
      if (nextIds.length === 1) {
        return nextIds[0];
      }
      return nextIds.includes(current) ? current : null;
    });
  }

  function handleOpenInspector(nodeId: string) {
    selectAndFocusNode(nodeId, true);
  }

  function handleOpenNode(nodeId: string) {
    selectAndFocusNode(nodeId, true);
  }

  function handleContinue(nodeId: string) {
    const parent = detail.nodes.find((node) => node.id === nodeId);
    if (!parent || parent.status !== 'completed') {
      return;
    }
    setSelectedIds([nodeId]);
    setView('canvas');
    requestFocus(nodeId);
    setComposer({ mode: 'continue', parentId: nodeId });
  }

  function handleAddRoot() {
    setComposer({ mode: 'root' });
  }

  function handleOpenMerge() {
    setMergeSourceIds([...selectedIds]);
    setMergeOpen(true);
  }

  function handleCreated(node: NodeView) {
    setComposer(null);
    setMergeOpen(false);
    setMergeSourceIds([]);
    selectAndFocusNode(node.id, true);
  }

  function handleDeleted(nodeId: string) {
    setSelectedIds((current) => current.filter((id) => id !== nodeId));
    setInspectorNodeId((current) => (current === nodeId ? null : current));
    setComposer((current) =>
      current?.mode === 'continue' && current.parentId === nodeId ? null : current
    );
    void refetch();
  }

  function handleOutlineSelect(nodeId: string, multi: boolean) {
    if (multi) {
      setSelectedIds((current) =>
        current.includes(nodeId)
          ? current.filter((id) => id !== nodeId)
          : [...current, nodeId]
      );
      return;
    }
    selectAndFocusNode(nodeId, false);
  }

  const rootComposer = (
    <QuestionComposer
      threadId={threadId}
      parentId={null}
      availableModels={availableModels}
      modelsLoading={modelsQuery.isPending}
      preferredModel={preferredModel}
      generating={generating}
      variant="root"
      onCreated={handleCreated}
    />
  );

  return (
    <div className="conversation-page">
      <div className="conversation-toolbar">
        <div className="conversation-toolbar-lead">
          <div className="conversation-view-switch" role="group" aria-label="会话视图">
            <button type="button" aria-pressed={view === 'canvas'} onClick={() => setView('canvas')}>
              <Workflow size={14} aria-hidden="true" /> 画布
            </button>
            <button type="button" aria-pressed={view === 'outline'} onClick={() => setView('outline')}>
              <ListTree size={14} aria-hidden="true" /> 大纲
            </button>
          </div>
          {detail.nodes.length > 0 ? (
            <button
              type="button"
              className="conversation-secondary-button"
              onClick={handleAddRoot}
              disabled={generating}
              title={
                generating
                  ? '当前会话正在生成，请等待完成或停止后再新增根节点。'
                  : '在当前画布新增一个独立的根节点'
              }
            >
              <Plus size={14} aria-hidden="true" /> 新增根节点
            </button>
          ) : null}
        </div>
        <div className="conversation-toolbar-actions">
          {generating ? (
            <span className="conversation-toolbar-note" role="status">
              <LoaderCircle className="conversation-spin" size={13} aria-hidden="true" /> 正在生成回答
            </span>
          ) : null}
          {modelsQuery.isError ? (
            <button
              type="button"
              className="conversation-inline-button"
              onClick={() => void modelsQuery.refetch()}
            >
              <RefreshCw size={13} aria-hidden="true" /> 模型列表加载失败，重试
            </button>
          ) : null}
        </div>
      </div>

      <div className="conversation-body">
        <main className="conversation-main">
          <div className="conversation-stage">
            {view === 'canvas' ? (
              <CanvasWorkspace
                nodes={detail.nodes}
                threadTitle={detail.thread.title}
                selectedIds={selectedIds}
                generating={generating}
                onSelectionChange={handleSelectionChange}
                onOpenInspector={handleOpenInspector}
                onContinueSelected={handleContinue}
                onOpenMerge={handleOpenMerge}
                onClearSelection={() => {
                  setSelectedIds([]);
                  setInspectorNodeId(null);
                }}
                onSwitchToOutline={() => setView('outline')}
                focusRequest={focusRequest}
                emptyState={detail.nodes.length === 0 ? rootComposer : undefined}
                shortcutsEnabled={!composer && !mergeOpen}
              />
            ) : (
              <div className="conversation-outline-wrap">
                <ThreadOutline
                  nodes={detail.nodes}
                  selectedIds={selectedIds}
                  onSelectNode={handleOutlineSelect}
                />
              </div>
            )}

            {composer?.mode === 'continue' && composerParent?.status === 'completed' ? (
              <QuestionComposer
                key={composer.parentId}
                threadId={threadId}
                parentId={composer.parentId}
                parentTitle={composerParent.title}
                availableModels={availableModels}
                modelsLoading={modelsQuery.isPending}
                preferredModel={preferredModel}
                generating={generating}
                variant="continue"
                onCancel={() => setComposer(null)}
                onCreated={handleCreated}
              />
            ) : null}

            {composer?.mode === 'root' && detail.nodes.length > 0 ? (
              <QuestionComposer
                key="new-root"
                threadId={threadId}
                parentId={null}
                availableModels={availableModels}
                modelsLoading={modelsQuery.isPending}
                preferredModel={preferredModel}
                generating={generating}
                variant="root"
                onCancel={() => setComposer(null)}
                onCreated={handleCreated}
              />
            ) : null}
          </div>
        </main>

        {inspectorNode ? (
          <NodeInspector
            threadId={threadId}
            node={inspectorNode}
            availableModels={availableModels}
            preferredModel={preferredModel}
            generating={generating}
            online={online}
            onClose={() => setInspectorNodeId(null)}
            onContinue={handleContinue}
            onOpenNode={handleOpenNode}
            onRefresh={refetch}
            onDeleted={handleDeleted}
          />
        ) : null}
      </div>

      {mergeOpen ? (
        <MergePanel
          threadId={threadId}
          sourceNodeIds={mergeSourceIds}
          nodes={detail.nodes}
          availableModels={availableModels}
          modelsLoading={modelsQuery.isPending}
          preferredModel={preferredModel}
          generating={generating}
          onCancel={() => setMergeOpen(false)}
          onCreated={handleCreated}
          onOpenNode={handleOpenNode}
        />
      ) : null}
    </div>
  );
}

export function ConversationWorkspaceRoute() {
  const { detail, refetch } = useOutletContext<ConversationOutletContext>();
  return <ConversationWorkspace key={detail.thread.id} detail={detail} refetch={refetch} />;
}
