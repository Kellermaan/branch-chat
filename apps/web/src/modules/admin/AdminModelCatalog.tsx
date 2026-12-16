import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Pencil,
  Plus,
  Power,
  Server,
  Users
} from 'lucide-react';
import { MODEL_SOURCE_LABELS, type AdminModelView } from '@branch-chat/shared';
import { ApiError, isConflictError } from '../../lib/api';
import { formatModelPrice, formatNumber } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { adminApi } from './admin-api';
import { AdminGrantManager } from './AdminGrantManager';
import { AdminModelForm } from './AdminModelForm';

const SOURCE_ORDER = ['system', 'admin_granted'] as const;

function messageFor(error: unknown): string {
  return error instanceof ApiError ? error.message : '操作失败，请稍后重试。';
}

function AdminModelRow({
  model,
  online,
  pending,
  onEdit,
  onToggle,
  onManageGrants,
  grantOpen
}: {
  model: AdminModelView;
  online: boolean;
  pending: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onManageGrants?: () => void;
  grantOpen?: boolean;
}) {
  return (
    <article className="admin-model-row">
      <div className="admin-model-main">
        <div className="admin-model-title">
          <strong>{model.name}</strong>
          <span className={`admin-source-badge admin-source-${model.source}`}>
            {MODEL_SOURCE_LABELS[model.source]}
          </span>
          <span className={`admin-status ${model.enabled ? 'admin-status-on' : 'admin-status-off'}`}>
            {model.enabled ? '已启用' : '已停用'}
          </span>
        </div>
        <p className="admin-model-provider">{model.providerModel} · {model.baseUrl}</p>
        <div className="admin-model-meta">
          <span>上下文 {formatNumber(model.contextWindow)}</span>
          <span>最大输出 {formatNumber(model.maxOutput)}</span>
          <span>{formatModelPrice(model)}</span>
          <span className="admin-key-mask">服务端密钥 {model.keyMask ?? '未配置'}</span>
          {model.source === 'admin_granted' ? <span>已授权 {model.grants.length} 位用户</span> : null}
        </div>
      </div>
      <div className="admin-model-actions">
        {onManageGrants ? (
          <button
            type="button"
            className={`admin-icon-button ${grantOpen ? 'admin-icon-button-active' : ''}`}
            onClick={onManageGrants}
            aria-label={`管理 ${model.name} 授权`}
            aria-expanded={grantOpen}
            title="管理授权"
          >
            <Users size={16} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          className="admin-icon-button"
          onClick={onEdit}
          aria-label={`编辑 ${model.name}`}
          title="编辑模型"
        >
          <Pencil size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="admin-icon-button"
          onClick={onToggle}
          disabled={!online || pending}
          aria-label={`${model.enabled ? '停用' : '启用'} ${model.name}`}
          title={model.enabled ? '停用模型' : '启用模型'}
        >
          {pending ? <LoaderCircle className="admin-spin" size={16} aria-hidden="true" /> : <Power size={16} aria-hidden="true" />}
        </button>
      </div>
    </article>
  );
}

export function AdminModelCatalog({ online }: { online: boolean }) {
  const queryClient = useQueryClient();
  const modelsQuery = useQuery({ queryKey: queryKeys.admin.models, queryFn: adminApi.models });
  const [editing, setEditing] = useState<AdminModelView | 'new' | null>(null);
  const [grantingId, setGrantingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const toggleMutation = useMutation({
    mutationFn: (model: AdminModelView) =>
      adminApi.updateModel(model.modelId, { enabled: !model.enabled, version: model.version }),
    onSuccess: async (updated) => {
      setNotice(`模型“${updated.name}”已${updated.enabled ? '启用' : '停用'}。`);
      setError(null);
      setConflict(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.models });
    },
    onError: (caught) => {
      setNotice(null);
      setError(messageFor(caught));
      setConflict(isConflictError(caught));
    }
  });

  async function refresh(closeEditor = false) {
    setNotice(null);
    setError(null);
    setConflict(false);
    if (closeEditor) {
      setEditing(null);
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.models });
  }

  function openEditor(next: AdminModelView | 'new') {
    setNotice(null);
    setError(null);
    setConflict(false);
    setEditing(next);
    setGrantingId(null);
  }

  const models = modelsQuery.data ?? [];

  return (
    <section className="admin-section" aria-labelledby="admin-models-title">
      <div className="admin-section-head">
        <div>
          <h2 id="admin-models-title">模型目录</h2>
          <p>配置系统提供和管理员授权模型。系统模型对所有已验证用户开放，管理员授权模型只对指定用户开放。</p>
        </div>
        <button type="button" className="admin-primary-button" onClick={() => openEditor('new')}>
          <Plus size={16} aria-hidden="true" /> 新建模型
        </button>
      </div>

      {!online ? (
        <div className="admin-alert admin-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> 当前离线，无法保存模型配置；已打开表单中的草稿会保留。
        </div>
      ) : null}
      {error ? (
        <div className="admin-alert admin-alert-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{error}</span>
          {conflict ? (
            <button type="button" className="admin-inline-button" onClick={() => void refresh(true)}>刷新模型目录</button>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <div className="admin-alert admin-alert-success" role="status">
          <CheckCircle2 size={15} aria-hidden="true" /> {notice}
        </div>
      ) : null}

      {editing ? (
        <AdminModelForm
          model={editing === 'new' ? null : editing}
          online={online}
          onSaved={(saved) => {
            setEditing(null);
            setNotice(editing === 'new' ? `模型“${saved.name}”已创建。` : `模型“${saved.name}”已保存。`);
          }}
          onCancel={() => setEditing(null)}
          onConflictRefresh={() => void refresh(true)}
        />
      ) : null}

      {modelsQuery.isPending ? (
        <p className="admin-loading" role="status">
          <LoaderCircle className="admin-spin" size={15} aria-hidden="true" /> 正在加载模型目录…
        </p>
      ) : null}
      {modelsQuery.isError ? (
        <div className="admin-alert admin-alert-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{messageFor(modelsQuery.error)}</span>
          <button type="button" className="admin-inline-button" onClick={() => void refresh()}>重试</button>
        </div>
      ) : null}
      {!modelsQuery.isPending && !modelsQuery.isError && models.length === 0 ? (
        <div className="admin-empty">
          <Server size={24} aria-hidden="true" />
          <p>还没有系统或管理员授权模型。新建模型后，开放范围内的用户即可在模型选择器中看到它。</p>
        </div>
      ) : null}

      {models.length > 0 ? (
        <div className="admin-model-groups">
          {SOURCE_ORDER.map((source) => {
            const group = models.filter((model) => model.source === source);
            if (group.length === 0) {
              return null;
            }
            return (
              <section className="admin-model-group" key={source} aria-labelledby={`admin-${source}-title`}>
                <div className="admin-model-group-head">
                  <h3 id={`admin-${source}-title`}>
                    {source === 'system' ? '系统提供' : '管理员授权'}
                  </h3>
                  <span>{group.length} 个模型</span>
                </div>
                <div className="admin-model-list">
                  {group.map((model) => (
                    <Fragment key={model.modelId}>
                      <AdminModelRow
                        model={model}
                        online={online}
                        pending={toggleMutation.isPending && toggleMutation.variables?.modelId === model.modelId}
                        onEdit={() => openEditor(model)}
                        onToggle={() => {
                          setNotice(null);
                          setError(null);
                          setConflict(false);
                          toggleMutation.mutate(model);
                        }}
                        onManageGrants={model.source === 'admin_granted'
                          ? () => {
                              setNotice(null);
                              setError(null);
                              setConflict(false);
                              setGrantingId((current) => current === model.modelId ? null : model.modelId);
                            }
                          : undefined}
                        grantOpen={grantingId === model.modelId}
                      />
                      {grantingId === model.modelId && model.source === 'admin_granted' ? (
                        <AdminGrantManager
                          model={model}
                          online={online}
                          onClose={() => setGrantingId(null)}
                          onUpdated={(updated) => {
                            queryClient.setQueryData<AdminModelView[]>(queryKeys.admin.models, (current) =>
                              current?.map((entry) => entry.modelId === updated.modelId ? updated : entry)
                            );
                            setNotice(`模型“${updated.name}”的授权已更新。`);
                          }}
                        />
                      ) : null}
                    </Fragment>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}

      {modelsQuery.isFetching && !modelsQuery.isPending ? (
        <p className="admin-loading" role="status">
          <LoaderCircle className="admin-spin" size={15} aria-hidden="true" /> 正在刷新模型目录…
        </p>
      ) : null}
    </section>
  );
}
