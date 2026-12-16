import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, KeyRound, LoaderCircle, Save, X } from 'lucide-react';
import type { AdminModelView } from '@branch-chat/shared';
import { ApiError, isConflictError } from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { adminApi, type CreateAdminModelInput, type UpdateAdminModelInput } from './admin-api';
import './admin.css';

type AdminModelSource = 'system' | 'admin_granted';

interface ModelFormState {
  source: AdminModelSource;
  name: string;
  baseUrl: string;
  providerModel: string;
  contextWindow: string;
  maxOutput: string;
  inputPricePer1M: string;
  outputPricePer1M: string;
  apiKey: string;
  currentPassword: string;
  enabled: boolean;
}

function emptyForm(): ModelFormState {
  return {
    source: 'system',
    name: '',
    baseUrl: '',
    providerModel: '',
    contextWindow: '64000',
    maxOutput: '4096',
    inputPricePer1M: '',
    outputPricePer1M: '',
    apiKey: '',
    currentPassword: '',
    enabled: true
  };
}

function formFromModel(model: AdminModelView): ModelFormState {
  return {
    source: model.source,
    name: model.name,
    baseUrl: model.baseUrl,
    providerModel: model.providerModel,
    contextWindow: String(model.contextWindow),
    maxOutput: String(model.maxOutput),
    inputPricePer1M: model.inputPricePer1M === null ? '' : String(model.inputPricePer1M),
    outputPricePer1M: model.outputPricePer1M === null ? '' : String(model.outputPricePer1M),
    apiKey: '',
    currentPassword: '',
    enabled: model.enabled
  };
}

function messageFor(error: unknown): string {
  return error instanceof ApiError ? error.message : '操作失败，请稍后重试。';
}

function parseOptionalPrice(value: string): number | null | 'invalid' {
  if (!value.trim()) {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100000) {
    return 'invalid';
  }
  return parsed;
}

function validateForm(form: ModelFormState, editing: boolean): string | null {
  if (!form.name.trim() || !form.baseUrl.trim() || !form.providerModel.trim()) {
    return '请填写显示名称、服务地址和模型名。';
  }
  try {
    const url = new URL(form.baseUrl.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return '服务地址必须使用 http 或 https 协议。';
    }
  } catch {
    return '请输入有效的服务地址。';
  }
  const contextWindow = Number(form.contextWindow);
  const maxOutput = Number(form.maxOutput);
  if (!Number.isInteger(contextWindow) || contextWindow < 512 || contextWindow > 10_000_000) {
    return '上下文窗口必须是 512 到 10000000 之间的整数。';
  }
  if (!Number.isInteger(maxOutput) || maxOutput < 1 || maxOutput > 1_000_000) {
    return '最大输出必须是 1 到 1000000 之间的整数。';
  }
  if (maxOutput >= contextWindow) {
    return '最大输出必须小于上下文窗口。';
  }
  if (parseOptionalPrice(form.inputPricePer1M) === 'invalid' || parseOptionalPrice(form.outputPricePer1M) === 'invalid') {
    return '价格必须是 0 到 100000 之间的数字，或留空。';
  }
  if (!editing && (!form.apiKey.trim() || !form.currentPassword)) {
    return '新建模型需要填写模型密钥和当前管理员密码。';
  }
  if (editing && form.apiKey.trim() && !form.currentPassword) {
    return '替换密钥需要重新输入当前管理员密码。';
  }
  return null;
}

export function AdminModelForm({
  model,
  online,
  onSaved,
  onCancel,
  onConflictRefresh
}: {
  model: AdminModelView | null;
  online: boolean;
  onSaved: (model: AdminModelView) => void;
  onCancel: () => void;
  onConflictRefresh: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ModelFormState>(() => (model ? formFromModel(model) : emptyForm()));
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState(false);

  function update<K extends keyof ModelFormState>(key: K, value: ModelFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setError(null);
    setConflict(false);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setConflict(false);
    const validationError = validateForm(form, Boolean(model));
    if (validationError) {
      setError(validationError);
      return;
    }

    const fields = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      providerModel: form.providerModel.trim(),
      contextWindow: Number(form.contextWindow),
      maxOutput: Number(form.maxOutput),
      inputPricePer1M: parseOptionalPrice(form.inputPricePer1M) as number | null,
      outputPricePer1M: parseOptionalPrice(form.outputPricePer1M) as number | null,
      enabled: form.enabled
    };

    setPending(true);
    try {
      let saved: AdminModelView;
      if (model) {
        const input: UpdateAdminModelInput = { ...fields, version: model.version };
        if (form.apiKey.trim()) {
          input.apiKey = form.apiKey.trim();
          input.currentPassword = form.currentPassword;
        }
        saved = await adminApi.updateModel(model.modelId, input);
      } else {
        const input: CreateAdminModelInput = {
          ...fields,
          source: form.source,
          apiKey: form.apiKey.trim(),
          currentPassword: form.currentPassword
        };
        saved = await adminApi.createModel(input);
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.admin.models });
      onSaved(saved);
    } catch (caught) {
      setError(messageFor(caught));
      setConflict(isConflictError(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="admin-model-form" onSubmit={handleSubmit}>
      <div className="admin-form-head">
        <div>
          <h3>{model ? `编辑模型：${model.name}` : '新建模型'}</h3>
          <p>OpenAI 兼容接口。密钥保存后仅显示掩码，管理员不能回读明文。</p>
        </div>
        <button type="button" className="admin-icon-button" onClick={onCancel} aria-label="关闭模型表单" title="关闭">
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      {!online ? (
        <div className="admin-alert admin-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> 当前离线，已填写内容会保留；恢复连接后才能保存模型。
        </div>
      ) : null}
      {error ? (
        <div className="admin-alert admin-alert-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{error}</span>
          {conflict ? (
            <button type="button" className="admin-inline-button" onClick={onConflictRefresh}>刷新模型目录</button>
          ) : null}
        </div>
      ) : null}

      <div className="admin-form-grid">
        <label className="admin-field">
          <span>模型来源</span>
          <select
            value={form.source}
            onChange={(event) => update('source', event.target.value as AdminModelSource)}
            disabled={Boolean(model)}
          >
            <option value="system">系统提供（全部用户可用）</option>
            <option value="admin_granted">管理员授权（仅指定用户可用）</option>
          </select>
          {model ? <small>模型来源创建后不可修改。</small> : null}
        </label>
        <label className="admin-field">
          <span>显示名称</span>
          <input value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="例如：GPT-5" required />
        </label>
        <label className="admin-field admin-field-wide">
          <span>服务地址</span>
          <input value={form.baseUrl} onChange={(event) => update('baseUrl', event.target.value)} placeholder="https://api.example.com/v1" required />
        </label>
        <label className="admin-field">
          <span>模型名</span>
          <input value={form.providerModel} onChange={(event) => update('providerModel', event.target.value)} placeholder="例如：gpt-5-mini" required />
        </label>
        <label className="admin-field">
          <span>上下文窗口</span>
          <input type="number" min={512} max={10000000} value={form.contextWindow} onChange={(event) => update('contextWindow', event.target.value)} required />
        </label>
        <label className="admin-field">
          <span>最大输出</span>
          <input type="number" min={1} max={1000000} value={form.maxOutput} onChange={(event) => update('maxOutput', event.target.value)} required />
        </label>
        <label className="admin-field">
          <span>输入价格（可选，每 1M）</span>
          <input type="number" min={0} max={100000} step="0.0001" value={form.inputPricePer1M} onChange={(event) => update('inputPricePer1M', event.target.value)} placeholder="未配置" />
        </label>
        <label className="admin-field">
          <span>输出价格（可选，每 1M）</span>
          <input type="number" min={0} max={100000} step="0.0001" value={form.outputPricePer1M} onChange={(event) => update('outputPricePer1M', event.target.value)} placeholder="未配置" />
        </label>
        <label className="admin-field admin-field-wide">
          <span>{model ? `模型密钥（当前：${model.keyMask ?? '未配置'}，留空不修改）` : '模型密钥'}</span>
          <div className="admin-input-icon">
            <KeyRound size={15} aria-hidden="true" />
            <input type="password" value={form.apiKey} onChange={(event) => update('apiKey', event.target.value)} placeholder={model ? '留空保持不变' : '输入 API Key'} autoComplete="off" />
          </div>
        </label>
        <label className="admin-field admin-field-wide">
          <span>当前管理员密码{model ? '（仅在替换密钥时必填）' : '（保存前重新验证身份）'}</span>
          <input type="password" value={form.currentPassword} onChange={(event) => update('currentPassword', event.target.value)} placeholder="输入当前登录密码" autoComplete="current-password" />
        </label>
        <label className="admin-checkbox admin-field-wide">
          <input type="checkbox" checked={form.enabled} onChange={(event) => update('enabled', event.target.checked)} />
          <span>启用该模型，允许开放范围内的用户在新节点中选择</span>
        </label>
      </div>

      <div className="admin-form-actions">
        <button type="button" className="admin-text-button" onClick={onCancel} disabled={pending}>取消</button>
        <button type="submit" className="admin-primary-button" disabled={pending || !online}>
          {pending ? <LoaderCircle className="admin-spin" size={15} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
          {pending ? '正在保存…' : model ? '保存修改' : '创建模型'}
        </button>
      </div>
    </form>
  );
}
