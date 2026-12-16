import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Cpu, LoaderCircle, RefreshCw, Save, Trash2 } from 'lucide-react';
import type { AvailableModel, ModelRef } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { formatModelPrice, formatNumber } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { ModelSelector, ModelSourceBadge } from '../models/ModelSelector';
import {
  findAvailableModel,
  isSameModelRef,
  MODEL_SOURCE_ORDER,
  modelsApi
} from '../models/models-api';
import { PersonalModelsPanel } from '../models/PersonalModelsPanel';
import './settings.css';

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

function AvailableModelRow({ model }: { model: AvailableModel }) {
  return (
    <article className="settings-model-row">
      <div className="settings-model-main">
        <div className="settings-model-title">
          <strong>{model.name}</strong>
          <ModelSourceBadge source={model.source} />
          <span className="settings-model-status">可用</span>
        </div>
        <p className="settings-model-provider">{model.providerModel}</p>
        <div className="settings-model-meta">
          <span>上下文 {formatNumber(model.contextWindow)}</span>
          <span>最大输出 {formatNumber(model.maxOutput)}</span>
          <span>{formatModelPrice(model)}</span>
          {model.keyMask ? <span className="settings-key-mask">服务端密钥 {model.keyMask}</span> : null}
        </div>
      </div>
    </article>
  );
}

export function ModelPreferencesSection({ online }: { online: boolean }) {
  const queryClient = useQueryClient();
  const availableQuery = useQuery({ queryKey: queryKeys.models.available, queryFn: modelsApi.available });
  const settingsQuery = useQuery({ queryKey: queryKeys.models.settings, queryFn: modelsApi.settings });
  const [selectedDefault, setSelectedDefault] = useState<ModelRef | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedDefault(settingsQuery.data?.defaultModel ?? null);
  }, [settingsQuery.data]);

  const models = availableQuery.data ?? [];
  const savedDefault = settingsQuery.data?.defaultModel ?? null;
  const selectedAvailable = selectedDefault ? findAvailableModel(models, selectedDefault) : null;
  const hasChange = !isSameModelRef(selectedDefault, savedDefault);
  const canSave = online && !settingsQuery.isPending && !settingsQuery.isError && hasChange &&
    (!selectedDefault || Boolean(selectedAvailable));

  const saveMutation = useMutation({
    mutationFn: (next: ModelRef | null) => modelsApi.setDefaultModel(next),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.models.settings, settings);
      setError(null);
      setNotice('默认模型已保存。');
    },
    onError: (caught) => {
      setNotice(null);
      setError(errorMessage(caught));
    }
  });

  function refresh() {
    setError(null);
    setNotice(null);
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.models.available }),
      queryClient.invalidateQueries({ queryKey: queryKeys.models.settings })
    ]);
  }

  return (
    <div className="settings-section-stack">
      <section className="settings-section" aria-labelledby="model-settings-title">
        <div className="settings-section-head">
          <div>
            <h2 id="model-settings-title">可用模型</h2>
            <p>可用模型来自系统提供、管理员授权和我的模型。默认模型只影响初始选择，每个节点仍可独立改选。</p>
          </div>
          <button type="button" className="settings-secondary-button" onClick={refresh}>
            <RefreshCw size={15} aria-hidden="true" /> 刷新
          </button>
        </div>
        {!online ? (
          <div className="settings-alert settings-alert-warning" role="status">
            <AlertTriangle size={15} aria-hidden="true" /> 当前离线，恢复连接后才能保存默认模型或管理自有模型。
          </div>
        ) : null}
        {availableQuery.isPending || settingsQuery.isPending ? (
          <p className="settings-loading" role="status">
            <LoaderCircle className="settings-spin" size={15} aria-hidden="true" /> 正在加载可用模型…
          </p>
        ) : null}
        {availableQuery.isError || settingsQuery.isError ? (
          <div className="settings-alert settings-alert-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" />
            {errorMessage(availableQuery.error ?? settingsQuery.error)}
            <button type="button" className="settings-inline-button" onClick={refresh}>重试</button>
          </div>
        ) : null}
        {!availableQuery.isPending && !availableQuery.isError && models.length === 0 ? (
          <div className="settings-empty">
            <Cpu size={22} aria-hidden="true" />
            <p>当前没有可用模型。可在下方添加自有模型，或联系管理员授权模型。</p>
          </div>
        ) : null}
        {models.length > 0 ? (
          <div className="settings-model-groups">
            {MODEL_SOURCE_ORDER.map((source) => {
              const group = models.filter((model) => model.source === source);
              if (group.length === 0) {
                return null;
              }
              return (
                <div className="settings-model-group" key={source}>
                  <h3>{source === 'system' ? '系统提供' : source === 'admin_granted' ? '管理员授权' : '我的模型'}</h3>
                  <div className="settings-model-list">
                    {group.map((model) => <AvailableModelRow key={`${model.source}:${model.modelId}`} model={model} />)}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      <section className="settings-section" aria-labelledby="default-model-title">
        <div className="settings-section-head">
          <div>
            <h2 id="default-model-title">默认模型</h2>
            <p>新建问题、合并问题和模型总结会优先选中该模型；提交前仍可自由改选。</p>
          </div>
        </div>
        {error ? <div className="settings-alert settings-alert-error" role="alert">{error}</div> : null}
        {notice ? (
          <div className="settings-alert settings-alert-success" role="status">
            <CheckCircle2 size={15} aria-hidden="true" /> {notice}
          </div>
        ) : null}
        <div className="settings-default-model-row">
          <ModelSelector
            models={models}
            value={selectedDefault}
            onChange={(value) => {
              setNotice(null);
              setError(null);
              setSelectedDefault(value);
            }}
            label="默认模型"
            id="settings-default-model"
            emptyMessage="当前没有可用模型，无法设置默认模型。"
          />
          <div className="settings-default-actions">
            <button
              type="button"
              className="settings-primary-button"
              onClick={() => saveMutation.mutate(selectedDefault)}
              disabled={!canSave || saveMutation.isPending}
            >
              {saveMutation.isPending ? <LoaderCircle className="settings-spin" size={15} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
              {saveMutation.isPending ? '正在保存…' : '保存默认模型'}
            </button>
            {savedDefault ? (
              <button
                type="button"
                className="settings-text-button"
                onClick={() => saveMutation.mutate(null)}
                disabled={!online || saveMutation.isPending}
              >
                <Trash2 size={14} aria-hidden="true" /> 清除默认模型
              </button>
            ) : null}
          </div>
        </div>
        {selectedDefault && !selectedAvailable && !availableQuery.isPending ? (
          <p className="settings-field-warning">当前已选默认模型不可用，请改选其他可用模型或清除默认设置。</p>
        ) : null}
      </section>

      <section className="settings-section settings-section-divider" aria-label="个人模型管理">
        <PersonalModelsPanel />
      </section>
    </div>
  );
}
