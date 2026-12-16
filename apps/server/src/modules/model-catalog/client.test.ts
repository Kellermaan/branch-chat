import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenAICompatibleClient } from './client.js';

interface TestServer {
  baseUrl: string;
  close(): Promise<void>;
}

async function startServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void
): Promise<TestServer> {
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => handler(req, res, body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server did not bind to a port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  };
}

const servers: TestServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

describe('OpenAICompatibleClient', () => {
  it('streams SSE tokens and captures usage', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"你"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"好"}}]}\n\n');
      res.write('data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2}}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
    servers.push(server);

    const client = new OpenAICompatibleClient({ allowPrivateModelUrls: true });
    const tokens: string[] = [];
    const result = await client.complete({
      baseUrl: server.baseUrl,
      apiKey: 'test-key',
      model: 'test-model',
      messages: [{ role: 'user', content: '你好' }],
      maxOutput: 100,
      onToken: (token) => tokens.push(token)
    });

    expect(tokens).toEqual(['你', '好']);
    expect(result).toEqual({ content: '你好', promptTokens: 12, completionTokens: 2 });
  });

  it('supports non-stream JSON responses', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: '完整回答' } }],
          usage: { prompt_tokens: 4, completion_tokens: 3 }
        })
      );
    });
    servers.push(server);

    const client = new OpenAICompatibleClient({ allowPrivateModelUrls: true });
    const result = await client.complete({
      baseUrl: server.baseUrl,
      apiKey: 'test-key',
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      maxOutput: 100
    });
    expect(result).toEqual({ content: '完整回答', promptTokens: 4, completionTokens: 3 });
  });

  it('redacts API keys from provider errors and blocks redirects', async () => {
    const server = await startServer((req, res) => {
      if (req.url?.endsWith('/redirect/chat/completions')) {
        res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
        res.end();
        return;
      }
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid key test-secret-key' } }));
    });
    servers.push(server);

    const client = new OpenAICompatibleClient({ allowPrivateModelUrls: true });
    await expect(
      client.complete({
        baseUrl: server.baseUrl,
        apiKey: 'test-secret-key',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        maxOutput: 10
      })
    ).rejects.toMatchObject({
      code: 'MODEL_REQUEST_FAILED',
      message: expect.not.stringContaining('test-secret-key')
    });

    await expect(
      client.complete({
        baseUrl: `${server.baseUrl}/redirect`,
        apiKey: 'test-secret-key',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        maxOutput: 10
      })
    ).rejects.toMatchObject({ code: 'MODEL_REDIRECT_BLOCKED' });
  });

  it('blocks private model URLs unless explicitly allowed', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    });
    servers.push(server);

    const client = new OpenAICompatibleClient({ allowPrivateModelUrls: false });
    await expect(
      client.complete({
        baseUrl: server.baseUrl,
        apiKey: 'test-key',
        model: 'test-model',
        messages: [{ role: 'user', content: 'hi' }],
        maxOutput: 10
      })
    ).rejects.toMatchObject({ code: 'MODEL_URL_BLOCKED' });
  });

  it('supports connection testing', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
    });
    servers.push(server);

    const client = new OpenAICompatibleClient({ allowPrivateModelUrls: true });
    await expect(
      client.testConnection({
        baseUrl: server.baseUrl,
        apiKey: 'test-key',
        model: 'test-model'
      })
    ).resolves.toBeUndefined();
  });
});
