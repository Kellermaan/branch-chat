import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UserSummary } from '@branch-chat/shared';
import { ApiError, setCsrfToken, setUnauthorizedHandler } from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { authApi, type AuthMeResponse } from './auth-api';

export interface AuthContextValue {
  user: UserSummary | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login(email: string, password: string): Promise<UserSummary>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery<AuthMeResponse | null>({
    queryKey: queryKeys.auth.me,
    queryFn: async () => {
      try {
        const response = await authApi.me();
        setCsrfToken(response.csrfToken);
        return response;
      } catch (error) {
        if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
          setCsrfToken(null);
          return null;
        }
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000
  });

  const clearSessionState = useCallback(() => {
    setCsrfToken(null);
    queryClient.setQueryData(queryKeys.auth.me, null);
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'auth' });
    queryClient.getMutationCache().clear();
  }, [queryClient]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSessionState();
      if (window.location.pathname !== '/login') {
        const returnTo = `${window.location.pathname}${window.location.search}`;
        window.history.replaceState(null, '', `/login?returnTo=${encodeURIComponent(returnTo)}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSessionState]);

  const login = useCallback(
    async (email: string, password: string) => {
      const response = await authApi.login({ email, password });
      setCsrfToken(response.csrfToken);
      queryClient.setQueryData(queryKeys.auth.me, response);
      return response.user;
    },
    [queryClient]
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      clearSessionState();
    }
  }, [clearSessionState]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.auth.me });
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: meQuery.data?.user ?? null,
      isLoading: meQuery.isPending,
      isAuthenticated: Boolean(meQuery.data?.user),
      login,
      logout,
      refresh
    }),
    [login, logout, meQuery.data?.user, meQuery.isPending, refresh]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider.');
  }
  return context;
}
