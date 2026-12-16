import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, setCsrfToken, setUnauthorizedHandler } from './api';

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
  setUnauthorizedHandler(null);
});

describe('browser API client', () => {
  it('adds JSON and CSRF headers for mutations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    setCsrfToken('csrf-123');

    await apiRequest('/api/threads', { method: 'POST', body: { title: 'Demo' } });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Headers;
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-CSRF-Token')).toBe('csrf-123');
    expect(init.body).toBe('{"title":"Demo"}');
  });

  it('parses stable API errors and notifies on expired sessions', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: '请先登录。' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    const unauthorized = vi.fn();
    setUnauthorizedHandler(unauthorized);

    await expect(apiRequest('/api/threads')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED'
    } satisfies Partial<ApiError>);
    expect(unauthorized).toHaveBeenCalledOnce();
  });

  it('blocks writes while offline before making a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: false });

    await expect(apiRequest('/api/threads', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'OFFLINE'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
