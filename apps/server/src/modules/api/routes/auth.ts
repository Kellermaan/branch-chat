import { Router } from 'express';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema
} from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { AppConfig } from '../../infra/config.js';
import { RateLimiter, rateLimitMiddleware } from '../../infra/rate-limit.js';
import {
  clearSessionCookie,
  parseBody,
  requireAuth,
  requireCsrf,
  SESSION_COOKIE_NAME,
  setSessionCookie
} from '../http.js';

function clientKey(prefix: string) {
  return (req: { ip?: string }) => `${prefix}:${req.ip ?? 'unknown'}`;
}

export function createAuthRouter(deps: {
  auth: AuthService;
  config: AppConfig;
  limiter: RateLimiter;
}): Router {
  const router = Router();
  const { auth, config, limiter } = deps;

  router.post(
    '/register',
    rateLimitMiddleware(limiter, { limit: 20, windowMs: 60 * 60 * 1000, key: clientKey('register') }),
    async (req, res) => {
      const input = parseBody(registerSchema, req.body);
      const result = await auth.register(input);
      res.status(201).json({
        message: '验证邮件已发送，请检查邮箱。',
        ...(result.devVerificationUrl ? { devVerificationUrl: result.devVerificationUrl } : {})
      });
    }
  );

  router.post(
    '/verify-email',
    rateLimitMiddleware(limiter, { limit: 30, windowMs: 60 * 60 * 1000, key: clientKey('verify') }),
    async (req, res) => {
      const input = parseBody(verifyEmailSchema, req.body);
      const user = await auth.verifyEmail(input.token);
      res.json({ user });
    }
  );

  router.post(
    '/resend-verification',
    rateLimitMiddleware(limiter, { limit: 10, windowMs: 60 * 60 * 1000, key: clientKey('resend') }),
    async (req, res) => {
      const input = parseBody(forgotPasswordSchema, req.body);
      const result = await auth.resendVerification(input.email);
      res.status(202).json({
        message: '如果该邮箱存在未验证账号，验证邮件已重新发送。',
        ...(result.devVerificationUrl ? { devVerificationUrl: result.devVerificationUrl } : {})
      });
    }
  );

  router.post(
    '/login',
    rateLimitMiddleware(limiter, { limit: 30, windowMs: 15 * 60 * 1000, key: clientKey('login') }),
    async (req, res) => {
      const input = parseBody(loginSchema, req.body);
      const result = await auth.login(input);
      setSessionCookie(res, result.token, config);
      res.json({
        user: result.user,
        csrfToken: result.session.csrfToken,
        expiresAt: result.session.expiresAt
      });
    }
  );

  router.post('/logout', (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (token) {
      auth.logout(token);
    }
    clearSessionCookie(res, config);
    res.status(204).send();
  });

  router.get('/me', requireAuth(auth), (req, res) => {
    res.json({
      user: req.auth!.user,
      csrfToken: req.auth!.session.csrfToken,
      expiresAt: req.auth!.session.expiresAt
    });
  });

  router.post(
    '/forgot-password',
    rateLimitMiddleware(limiter, { limit: 10, windowMs: 60 * 60 * 1000, key: clientKey('forgot') }),
    async (req, res) => {
      const input = parseBody(forgotPasswordSchema, req.body);
      const result = await auth.forgotPassword(input.email);
      res.status(202).json({
        message: '如果该邮箱存在账号，重置密码邮件已发送。',
        ...(result.devResetUrl ? { devResetUrl: result.devResetUrl } : {})
      });
    }
  );

  router.post(
    '/reset-password',
    rateLimitMiddleware(limiter, { limit: 20, windowMs: 60 * 60 * 1000, key: clientKey('reset') }),
    async (req, res) => {
      const input = parseBody(resetPasswordSchema, req.body);
      await auth.resetPassword(input.token, input.newPassword);
      res.json({ message: '密码已重置，请重新登录。' });
    }
  );

  router.post('/change-password', requireAuth(auth), requireCsrf(), async (req, res) => {
    const input = parseBody(changePasswordSchema, req.body);
    await auth.changePassword(
      req.auth!.user.id,
      input.currentPassword,
      input.newPassword,
      req.auth!.session.id
    );
    res.json({ message: '密码已修改。' });
  });

  return router;
}
