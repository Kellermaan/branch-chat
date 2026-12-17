import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate
} from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UserSummary } from '@branch-chat/shared';
import { LoginPage } from './AuthPages';
import { AuthProvider, useAuth } from './AuthProvider';

const initialUser: UserSummary = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'user@example.com',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-12-16T00:00:00.000Z',
  version: 1
};

const nextUser: UserSummary = {
  ...initialUser,
  id: '00000000-0000-4000-8000-000000000002',
  email: 'next@example.com',
  version: 2
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function authResponse(user: UserSummary) {
  return jsonResponse({
    user,
    csrfToken: 'csrf-token',
    expiresAt: '2027-01-15T00:00:00.000Z'
  });
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}{location.search}</output>;
}

function ProtectedSession() {
  const { user, isLoading, logout } = useAuth();
  const navigate = useNavigate();

  if (isLoading) {
    return <div>loading</div>;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div>
      <span>workspace:{user.email}</span>
      <button type="button" onClick={() => void handleLogout()}>
        退出登录
      </button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AuthProvider logout', () => {
  it('settles on login and keeps later login updates observable', async () => {
    let signedOut = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/auth/me') {
        if (signedOut) {
          return jsonResponse({ error: { code: 'UNAUTHENTICATED', message: '请先登录。' } }, 401);
        }
        return authResponse(initialUser);
      }
      if (url === '/api/auth/logout' && init?.method === 'POST') {
        signedOut = true;
        return new Response(null, { status: 204 });
      }
      if (url === '/api/auth/login' && init?.method === 'POST') {
        signedOut = false;
        return authResponse(nextUser);
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/workspace']}>
            <LocationProbe />
            <Routes>
              <Route path="/workspace" element={<ProtectedSession />} />
              <Route path="/login" element={<LoginPage />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    );

    expect(await screen.findByText('workspace:user@example.com')).toBeInTheDocument();
    queryClient.setQueryData(['threads'], [{ id: 'thread-1' }]);

    await userEvent.click(screen.getByRole('button', { name: '退出登录' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/login'));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(screen.getByTestId('location')).toHaveTextContent('/login');
    expect(screen.getByRole('heading', { name: '登录 Branch Chat' })).toBeInTheDocument();
    expect(queryClient.getQueryData(['auth', 'me'])).toBeNull();
    expect(queryClient.getQueryData(['threads'])).toBeUndefined();

    await userEvent.type(screen.getByLabelText('邮箱'), nextUser.email);
    await userEvent.type(screen.getByLabelText('密码'), 'password-12345');
    await userEvent.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByText(`workspace:${nextUser.email}`)).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/workspace');
  });
});
