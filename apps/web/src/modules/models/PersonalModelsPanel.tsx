import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  LoaderCircle,
  Pencil,
  PlugZap,
  Plus,
  Power,
  Trash2,
  X
} from 'lucide-react';
import type { UserModelConfigView } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { useOnlineStatus } from '../../lib/hooks';
import { queryKeys } from '../../lib/query-keys';
import { ModelSourceBadge } from './ModelSelector';
import { modelsApi, type CreateUserModelInput, type UpdateUserModelInput } from './models-api';
import './models.css';

function messageFor(error: unknown): string {
  return error instanceof ApiError ? error.message : '操作失败，请稍后重试。';
}

interface ModelFormState {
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
    name: '',
    baseUrl: '',
    providerModel: '',
    contextWindow: '32000',
    maxOutput: '4096',
    inputPricePer1M: '',
    outputPricePer1M: '',
    apiKey: '',
    currentPassword: '',
    enabled: true
  };
}

function formFromModel(model: UserModelConfigView): ModelFormState {
  return {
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

function parseOptionalPrice(value: string): number | null {
  if (!value.trim()) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function ModelForm({
  model,
  online,
  onDone
}: {
  model: UserModelConfigView | null;
  online: boolean;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<ModelFormState>(() => (model ? formFromModel(model) : emptyForm()));
  const [error, setError] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [testing, setTesting] = useState(false);

  function update<K extends keyof ModelFormState>(key: K, value: ModelFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function validateDimensions(): string | null {
    const contextWindow = Number(form.contextWindow);
    const maxOutput = Number(form.maxOutput);
    if (!Number.isInteger(contextWindow) || contextWindow < 512) {
      return '上下文窗口必须是至少 512 的整数。';
    }
    if (!Number.isInteger(maxOutput) || maxOutput < 1) {
      return '最大输出必须是正整数。';
    }
    if (maxOutput >= contextWindow) {
      return '最大输出必须小于上下文窗口。';
    }
    return null;
  }

  async function testConnection() {
    if (!online) {
      setError('当前处于离线状态，无法测试模型连接。');
      return;
    }
    setError(null);
    setTestMessage(null);
    if (model) {
      setTesting(true);
      try {
        await modelsApi.testConnection({ modelConfigId: model.modelId });
        setTestMessage('连接测试成功。');
      } catch (caught) {
        setError(messageFor(caught));
      } finally {
        setTesting(false);
      }
      return;
    }
    const dimensionError = validateDimensions();
    if (dimensionError) {
      setError(dimensionError);
      return;
    }
    if (!form.baseUrl.trim() || !form.providerModel.trim() || !form.apiKey.trim()) {
      setError('连接测试需要填写服务地址、模型名和模型密钥。');
      return;
    }
    setTesting(true);
    try {
      await modelsApi.testConnection({
        baseUrl: form.baseUrl.trim(),
        providerModel: form.providerModel.trim(),
        apiKey: form.apiKey.trim(),
        contextWindow: Number(form.contextWindow),
        maxOutput: Number(form.maxOutput)
      });
      setTestMessage('连接测试成功。');
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!online) {
      setError('当前处于离线状态，无法保存模型。');
      return;
    }
    setError(null);
    setTestMessage(null);
    const dimensionError = validateDimensions();
    if (dimensionError) {
      setError(dimensionError);
      return;
    }
    if (!form.name.trim() || !form.baseUrl.trim() || !form.providerModel.trim()) {
      setError('请填写模型名称、服务地址和模型名。');
      return;
    }
    if (!model && (!form.apiKey.trim() || !form.currentPassword)) {
      setError('新增模型需要填写模型密钥和当前账号密码。');
      return;
    }
    if (model && form.apiKey.trim() && !form.currentPassword) {
      setError('替换密钥需要重新输入当前账号密码。');
      return;
    }

    const fields = {
      name: form.name.trim(),
      baseUrl: form.baseUrl.trim(),
      providerModel: form.providerModel.trim(),
      contextWindow: Number(form.contextWindow),
      maxOutput: Number(form.maxOutput),
      inputPricePer1M: parseOptionalPrice(form.inputPricePer1M),
      outputPricePer1M: parseOptionalPrice(form.outputPricePer1M),
      enabled: form.enabled
    };

    setPending(true);
    try {
      if (model) {
        const input: UpdateUserModelInput = { ...fields, version: model.version };
        if (form.apiKey.trim()) {
          input.apiKey = form.apiKey.trim();
          input.currentPassword = form.currentPassword;
        }
        await modelsApi.updatePersonal(model.modelId, input);
      } else {
        const input: CreateUserModelInput = {
          ...fields,
          apiKey: form.apiKey.trim(),
          currentPassword: form.currentPassword
        };
        await modelsApi.createPersonal(input);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.models.personal }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.available }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.settings })
      ]);
      onDone();
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="personal-model-form" onSubmit={handleSubmit}>
      <div className="personal-model-form-head">
        <div>
          <h3>{model ? '编辑自有模型' : '添加自有模型'}</h3>
          <p>服务地址仅支持 OpenAI 兼容的 Chat Completions 接口。</p>
        </div>
        <button type="button" className="models-icon-button" onClick={onDone} aria-label="关闭表单" title="关闭">
          <X size={17} aria-hidden="true" />
        </button>
      </div>
      {error ? <div className="models-alert models-alert-error" role="alert">{error}</div> : null}
      {!online ? (
        <div className="models-alert models-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          当前离线，无法测试连接或保存模型。已填写内容会保留到重新连接。
        </div>
      ) : null}
      {testMessage ? (
        <div className="models-alert models-alert-success" role="status">
          <CheckCircle2 size={15} aria-hidden="true" /> {testMessage}
        </div>
      ) : null}
      <div className="personal-model-grid">
        <label className="models-field">
          <span>显示名称</span>
          <input value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="例如：本地 Qwen" required />
        </label>
        <label className="models-field">
          <span>模型名</span>
          <input value={form.providerModel} onChange={(event) => update('providerModel', event.target.value)} placeholder="例如：qwen2.5-72b-instruct" required />
        </label>
        <label className="models-field personal-model-wide">
          <span>服务地址</span>
          <input value={form.baseUrl} onChange={(event) => update('baseUrl', event.target.value)} placeholder="https://api.example.com/v1" required />
        </label>
        <label className="models-field">
          <span>上下文窗口</span>
          <input type="number" min={512} value={form.contextWindow} onChange={(event) => update('contextWindow', event.target.value)} required />
        </label>
        <label className="models-field">
          <span>最大输出</span>
          <input type="number" min={1} value={form.maxOutput} onChange={(event) => update('maxOutput', event.target.value)} required />
        </label>
        <label className="models-field">
          <span>输入价格（可选，每 1M）</span>
          <input type="number" min={0} step="0.0001" value={form.inputPricePer1M} onChange={(event) => update('inputPricePer1M', event.target.value)} placeholder="未配置" />
        </label>
        <label className="models-field">
          <span>输出价格（可选，每 1M）</span>
          <input type="number" min={0} step="0.0001" value={form.outputPricePer1M} onChange={(event) => update('outputPricePer1M', event.target.value)} placeholder="未配置" />
        </label>
        <label className="models-field personal-model-wide">
          <span>模型密钥 {model ? `（当前：${model.keyMask ?? '未配置'}，留空则不修改）` : ''}</span>
          <div className="models-input-icon">
            <KeyRound size={15} aria-hidden="true" />
            <input type="password" value={form.apiKey} onChange={(event) => update('apiKey', event.target.value)} placeholder={model ? '留空保持不变' : '输入 API Key'} autoComplete="off" />
          </div>
        </label>
        <label className="models-field personal-model-wide">
          <span>当前账号密码 {model ? '（仅在替换密钥时必填）' : '（保存前重新验证身份）'}</span>
          <input type="password" value={form.currentPassword} onChange={(event) => update('currentPassword', event.target.value)} placeholder="输入当前登录密码" autoComplete="current-password" />
        </label>
        <label className="models-checkbox personal-model-wide">
          <input type="checkbox" checked={form.enabled} onChange={(event) => update('enabled', event.target.checked)} />
          <span>启用该模型，允许在新节点和连接测试中选择</span>
        </label>
      </div>
      <div className="personal-model-actions">
        <button type="button" className="models-secondary-button" onClick={testConnection} disabled={testing || pending || !online}>
          {testing ? <LoaderCircle className="models-spin" size={15} aria-hidden="true" /> : <PlugZap size={15} aria-hidden="true" />}
          测试连接
        </button>
        <div className="personal-model-actions-right">
          <button type="button" className="models-text-button" onClick={onDone}>取消</button>
          <button type="submit" className="models-primary-button" disabled={pending || testing || !online}>
            {pending ? <LoaderCircle className="models-spin" size={15} aria-hidden="true" /> : null}
            {pending ? '正在保存…' : '保存模型'}
          </button>
        </div>
      </div>
    </form>
  );
}

function DeleteModelDialog({
  model,
  online,
  onCancel,
  onDeleted
}: {
  model: UserModelConfigView;
  online: boolean;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleDelete(event: FormEvent) {
    event.preventDefault();
    if (!online) {
      setError('当前处于离线状态，无法删除模型。');
      return;
    }
    setError(null);
    setPending(true);
    try {
      await modelsApi.deletePersonal(model.modelId, password, model.version);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.models.personal }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.available }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.settings })
      ]);
      onDeleted();
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="models-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <form className="models-dialog" onSubmit={handleDelete} role="dialog" aria-modal="true" aria-labelledby="delete-model-title">
        <div className="models-dialog-head">
          <h3 id="delete-model-title">删除自有模型</h3>
          <button type="button" className="models-icon-button" onClick={onCancel} aria-label="关闭" title="关闭">
            <X size={17} aria-hidden="true" />
          </button>
        </div>
        <p>删除“{model.name}”后，历史节点仍保留模型记录，但该模型不能再用于新节点。此操作不可恢复。</p>
        {error ? <div className="models-alert models-alert-error" role="alert">{error}</div> : null}
        {!online ? (
          <div className="models-alert models-alert-warning" role="status">
            <AlertTriangle size={15} aria-hidden="true" />
            当前离线，无法删除模型。输入内容会保留到重新连接。
          </div>
        ) : null}
        <label className="models-field">
          <span>输入当前账号密码确认</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
        </label>
        <div className="models-dialog-actions">
          <button type="button" className="models-text-button" onClick={onCancel}>取消</button>
          <button type="submit" className="models-danger-button" disabled={pending || !password || !online}>
            {pending ? '正在删除…' : '确认删除'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function PersonalModelsPanel() {
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const modelsQuery = useQuery({ queryKey: queryKeys.models.personal, queryFn: modelsApi.personal });
  const [editing, setEditing] = useState<UserModelConfigView | 'new' | null>(null);
  const [deleting, setDeleting] = useState<UserModelConfigView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const testMutation = useMutation({
    mutationFn: (modelId: string) => modelsApi.testConnection({ modelConfigId: modelId }),
    onSuccess: () => setNotice('连接测试成功。'),
    onError: (caught) => setError(messageFor(caught))
  });
  const toggleMutation = useMutation({
    mutationFn: (model: UserModelConfigView) =>
      modelsApi.updatePersonal(model.modelId, {
        enabled: !model.enabled,
        version: model.version
      }),
    onSuccess: async (updated) => {
      setError(null);
      setNotice(updated.enabled ? '模型已启用。' : '模型已停用。');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.models.personal }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.available }),
        queryClient.invalidateQueries({ queryKey: queryKeys.models.settings })
      ]);
    },
    onError: (caught) => {
      setNotice(null);
      setError(messageFor(caught));
    }
  });

  async function refresh() {
    setError(null);
    setNotice(null);
    await queryClient.invalidateQueries({ queryKey: queryKeys.models.personal });
  }

  return (
    <section className="personal-models-panel" aria-labelledby="personal-models-title">
      <div className="personal-models-head">
        <div>
          <h3 id="personal-models-title">我的模型</h3>
          <p>密钥仅加密保存在服务端，界面只显示掩码，不会进入导出或备份。</p>
        </div>
        <button
          type="button"
          className="models-primary-button"
          onClick={() => setEditing('new')}
          disabled={!online}
          title={!online ? '当前离线，无法添加自有模型' : '添加自有模型'}
        >
          <Plus size={16} aria-hidden="true" /> 添加自有模型
        </button>
      </div>
      {error ? <div className="models-alert models-alert-error" role="alert">{error}</div> : null}
      {notice ? <div className="models-alert models-alert-success" role="status">{notice}</div> : null}
      {editing ? (
        <ModelForm
          model={editing === 'new' ? null : editing}
          online={online}
          onDone={() => {
            setEditing(null);
            void refresh();
          }}
        />
      ) : null}
      {modelsQuery.isPending ? <p className="models-loading">正在加载个人模型…</p> : null}
      {modelsQuery.isError ? (
        <div className="models-alert models-alert-error" role="alert">
          {messageFor(modelsQuery.error)}
          <button type="button" className="models-inline-button" onClick={() => void refresh()}>重试</button>
        </div>
      ) : null}
      {modelsQuery.data?.length === 0 && !editing ? (
        <div className="personal-models-empty">
          <KeyRound size={22} aria-hidden="true" />
          <p>还没有自有模型。添加 OpenAI 兼容服务后即可在任意节点选择它。</p>
        </div>
      ) : null}
      <div className="personal-model-list">
        {modelsQuery.data?.map((model) => (
          <article className="personal-model-row" key={model.modelId}>
            <div className="personal-model-main">
              <div className="personal-model-title">
                <strong>{model.name}</strong>
                <ModelSourceBadge source="user" />
                <span className={`models-status ${model.enabled ? 'models-status-on' : 'models-status-off'}`}>
                  {model.enabled ? '已启用' : '已停用'}
                </span>
              </div>
              <p className="personal-model-provider">{model.providerModel} · {model.baseUrl}</p>
              <div className="personal-model-meta">
                <span>上下文 {formatNumber(model.contextWindow)}</span>
                <span>最大输出 {formatNumber(model.maxOutput)}</span>
                <span>密钥 {model.keyMask ?? '未配置'}</span>
              </div>
            </div>
            <div className="personal-model-row-actions">
              <button
                type="button"
                className="models-icon-button"
                title={model.enabled ? '停用模型' : '启用模型'}
                aria-label={`${model.enabled ? '停用' : '启用'} ${model.name}`}
                disabled={!online || toggleMutation.isPending}
                onClick={() => {
                  setNotice(null);
                  setError(null);
                  toggleMutation.mutate(model);
                }}
              >
                <Power size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="models-icon-button"
                title="测试连接"
                aria-label={`测试 ${model.name} 连接`}
                disabled={!online || testMutation.isPending}
                onClick={() => {
                  setNotice(null);
                  setError(null);
                  testMutation.mutate(model.modelId);
                }}
              >
                <PlugZap size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="models-icon-button"
                title="编辑模型"
                aria-label={`编辑 ${model.name}`}
                disabled={!online}
                onClick={() => setEditing(model)}
              >
                <Pencil size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="models-icon-button models-icon-danger"
                title="删除模型"
                aria-label={`删除 ${model.name}`}
                disabled={!online}
                onClick={() => setDeleting(model)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </article>
        ))}
      </div>
      {deleting ? (
        <DeleteModelDialog
          model={deleting}
          online={online}
          onCancel={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            void refresh();
          }}
        />
      ) : null}
    </section>
  );
}
