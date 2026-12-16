import { AppError } from '../infra/errors.js';
import { validateModelBaseUrl } from '../infra/url-security.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCompletionRequest {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ChatMessage[];
  maxOutput: number;
  signal?: AbortSignal;
  onToken?: (token: string) => void;
}

export interface ChatCompletionResult {
  content: string;
  promptTokens: number | null;
  completionTokens: number | null;
}

export interface ModelConnectionConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ModelClient {
  complete(request: ChatCompletionRequest): Promise<ChatCompletionResult>;
  testConnection(config: ModelConnectionConfig): Promise<void>;
}

interface ProviderChunk {
  choices?: Array<{
    delta?: { content?: string | null };
    message?: { content?: string | null };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  } | null;
  error?: { message?: string };
}

function chatEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

function sanitizeProviderError(raw: string, apiKey: string): string {
  const withoutKey = apiKey ? raw.split(apiKey).join('[redacted]') : raw;
  return withoutKey.replace(/\s+/g, ' ').trim().slice(0, 300);
}

function extractProviderMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as ProviderChunk;
    if (typeof parsed.error?.message === 'string') {
      return parsed.error.message;
    }
  } catch {
    // Fall back to the raw body below.
  }
  return body;
}

function readUsage(chunk: ProviderChunk): { promptTokens: number | null; completionTokens: number | null } | null {
  if (!chunk.usage) {
    return null;
  }
  return {
    promptTokens: typeof chunk.usage.prompt_tokens === 'number' ? chunk.usage.prompt_tokens : null,
    completionTokens: typeof chunk.usage.completion_tokens === 'number' ? chunk.usage.completion_tokens : null
  };
}

export class OpenAICompatibleClient implements ModelClient {
  constructor(private readonly options: { allowPrivateModelUrls: boolean }) {}

  async testConnection(config: ModelConnectionConfig): Promise<void> {
    await this.complete({
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
      messages: [{ role: 'user', content: 'ping' }],
      maxOutput: 1
    });
  }

  async complete(request: ChatCompletionRequest): Promise<ChatCompletionResult> {
    const baseUrl = await validateModelBaseUrl(request.baseUrl, {
      allowPrivate: this.options.allowPrivateModelUrls
    });
    const endpoint = chatEndpoint(baseUrl.toString());

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${request.apiKey}`
        },
        body: JSON.stringify({
          model: request.model,
          messages: request.messages,
          max_tokens: request.maxOutput,
          stream: true,
          stream_options: { include_usage: true }
        }),
        redirect: 'manual',
        signal: request.signal
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw error;
      }
      throw new AppError(400, 'MODEL_REQUEST_FAILED', '无法连接模型服务，请检查服务地址和网络。');
    }

    if (response.status >= 300 && response.status < 400) {
      throw new AppError(400, 'MODEL_REDIRECT_BLOCKED', '模型服务返回了重定向，已阻止请求。');
    }

    if (!response.ok) {
      const rawBody = await response.text();
      const safeMessage = sanitizeProviderError(extractProviderMessage(rawBody), request.apiKey);
      throw new AppError(400, 'MODEL_REQUEST_FAILED', `模型服务返回 ${response.status}：${safeMessage}`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream')) {
      const payload = (await response.json()) as ProviderChunk;
      const content = payload.choices?.[0]?.message?.content ?? payload.choices?.[0]?.delta?.content ?? '';
      const usage = readUsage(payload);
      return {
        content,
        promptTokens: usage?.promptTokens ?? null,
        completionTokens: usage?.completionTokens ?? null
      };
    }

    if (!response.body) {
      throw new AppError(400, 'MODEL_REQUEST_FAILED', '模型服务没有返回流式内容。');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    let done = false;

    const consumeLine = (line: string): void => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) {
        return;
      }
      const payloadText = trimmed.slice(5).trim();
      if (!payloadText || payloadText === '[DONE]') {
        done = payloadText === '[DONE]';
        return;
      }
      let chunk: ProviderChunk;
      try {
        chunk = JSON.parse(payloadText) as ProviderChunk;
      } catch {
        return;
      }
      const token = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.message?.content;
      if (typeof token === 'string' && token.length > 0) {
        content += token;
        request.onToken?.(token);
      }
      const usage = readUsage(chunk);
      if (usage) {
        promptTokens = usage.promptTokens;
        completionTokens = usage.completionTokens;
      }
    };

    while (!done) {
      const { value, done: streamDone } = await reader.read();
      if (streamDone) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        consumeLine(line);
        if (done) {
          break;
        }
      }
    }

    if (buffer.trim()) {
      consumeLine(buffer);
    }
    await reader.cancel().catch(() => undefined);

    return { content, promptTokens, completionTokens };
  }
}
