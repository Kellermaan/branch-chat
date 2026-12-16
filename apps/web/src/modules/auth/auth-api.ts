import type { UserSummary } from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export interface AuthMeResponse {
  user: UserSummary;
  csrfToken: string;
  expiresAt: string;
}

export type LoginResponse = AuthMeResponse;

export interface RegisterResponse {
  message: string;
  devVerificationUrl?: string;
}

export interface ResendVerificationResponse {
  message: string;
  devVerificationUrl?: string;
}

export interface ForgotPasswordResponse {
  message: string;
  devResetUrl?: string;
}

export const authApi = {
  me: () => apiRequest<AuthMeResponse>('/api/auth/me'),
  login: (input: { email: string; password: string }) =>
    apiRequest<LoginResponse>('/api/auth/login', { method: 'POST', body: input }),
  register: (input: { email: string; password: string }) =>
    apiRequest<RegisterResponse>('/api/auth/register', { method: 'POST', body: input }),
  verifyEmail: (token: string) =>
    apiRequest<{ user: UserSummary }>('/api/auth/verify-email', {
      method: 'POST',
      body: { token }
    }),
  resendVerification: (email: string) =>
    apiRequest<ResendVerificationResponse>('/api/auth/resend-verification', {
      method: 'POST',
      body: { email }
    }),
  forgotPassword: (email: string) =>
    apiRequest<ForgotPasswordResponse>('/api/auth/forgot-password', {
      method: 'POST',
      body: { email }
    }),
  resetPassword: (token: string, newPassword: string) =>
    apiRequest<{ message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: { token, newPassword }
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiRequest<{ message: string }>('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword }
    }),
  logout: () => apiRequest<void>('/api/auth/logout', { method: 'POST' })
};
