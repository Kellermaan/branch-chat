import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AvailableModel } from '@branch-chat/shared';
import { ModelSelector } from './ModelSelector';

const models: AvailableModel[] = [
  {
    modelId: '00000000-0000-4000-8000-000000000001',
    source: 'system',
    name: 'System Pro',
    providerModel: 'system-pro',
    contextWindow: 128000,
    maxOutput: 8192,
    inputPricePer1M: null,
    outputPricePer1M: null,
    keyMask: null,
    hasKey: true,
    enabled: true
  },
  {
    modelId: '00000000-0000-4000-8000-000000000002',
    source: 'user',
    name: 'My Model',
    providerModel: 'my-model',
    contextWindow: 32000,
    maxOutput: 4096,
    inputPricePer1M: 1,
    outputPricePer1M: 2,
    keyMask: 'sk-***1234',
    hasKey: true,
    enabled: true,
    baseUrl: 'https://models.example.com/v1'
  }
];

describe('ModelSelector', () => {
  it('groups models by source and reports the selected source', async () => {
    const onChange = vi.fn();
    render(
      <ModelSelector
        models={models}
        value={{ id: models[0].modelId, source: 'system' }}
        onChange={onChange}
      />
    );

    expect(screen.getByRole('group', { name: '系统提供' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '我的模型' })).toBeInTheDocument();
    expect(screen.getByText('系统提供')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('本次使用模型'), `user:${models[1].modelId}`);
    expect(onChange).toHaveBeenCalledWith({ id: models[1].modelId, source: 'user' });
  });

  it('warns when the selected model is no longer available', () => {
    render(
      <ModelSelector
        models={models}
        value={{ id: '00000000-0000-4000-8000-000000000099', source: 'admin_granted' }}
        onChange={() => undefined}
      />
    );

    expect(screen.getByText(/当前已选模型已停用或授权已撤销/)).toBeInTheDocument();
  });
});
