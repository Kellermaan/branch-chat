import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserSummary } from '@branch-chat/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { AccountMenu } from './AccountMenu';

const baseUser: UserSummary = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-12-16T00:00:00.000Z',
  version: 1
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function renderMenu(user: UserSummary) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/me') {
        return jsonResponse({ user, csrfToken: 'csrf-token', expiresAt: '2027-01-15T00:00:00.000Z' });
      }
      return jsonResponse({}, 404);
    })
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <MemoryRouter>
          <AccountMenu />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AccountMenu', () => {
  it('links regular users to account settings', async () => {
    renderMenu(baseUser);
    await userEvent.click(await screen.findByRole('button', { name: /user@example.com/ }));
    expect(screen.getByRole('menuitem', { name: '账号设置' })).toHaveAttribute('href', '/workspace/settings');
  });

  it('links administrators back to the admin console', async () => {
    renderMenu({ ...baseUser, email: 'admin@example.com', role: 'admin' });
    await userEvent.click(await screen.findByRole('button', { name: /admin@example.com/ }));
    expect(screen.getByRole('menuitem', { name: '管理员后台' })).toHaveAttribute('href', '/admin');
  });
});
