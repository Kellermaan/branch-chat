import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import type { AppConfig } from '../infra/config.js';
import { AppError } from '../infra/errors.js';
import { safeEqual } from '../infra/crypto.js';
import type { AuthService } from '../auth/service.js';

export const SESSION_COOKIE_NAME = 'bc_session';

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', '请求参数无效。', parsed.error.flatten());
  }
  return parsed.data;
}

export function parseQuery<T>(schema: ZodType<T>, query: unknown): T {
  const parsed = schema.safeParse(query);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', '查询参数无效。', parsed.error.flatten());
  }
  return parsed.data;
}

export function setSessionCookie(res: Response, token: string, config: AppConfig): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.sessionCookieSecure,
    maxAge: config.sessionTtlDays * 24 * 60 * 60 * 1000,
    path: '/'
  });
}

export function clearSessionCookie(res: Response, config: AppConfig): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.sessionCookieSecure,
    path: '/'
  });
}

export function securityHeaders(config: AppConfig): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (config.isProduction) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
      );
    }
    next();
  };
}

export function sameOriginGuard(config: AppConfig): RequestHandler {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  return (req, _res, next) => {
    if (safeMethods.has(req.method)) {
      next();
      return;
    }

    const origin = req.get('origin');
    if (!origin) {
      next();
      return;
    }

    const requestOrigin = `${req.protocol}://${req.get('host')}`;
    if (origin !== config.appOrigin && origin !== requestOrigin) {
      next(new AppError(403, 'ORIGIN_MISMATCH', '请求来源无效。'));
      return;
    }
    next();
  };
}

export function requireAuth(auth: AuthService): RequestHandler {
  return (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (!token) {
      next(new AppError(401, 'UNAUTHENTICATED', '请先登录。'));
      return;
    }
    const authenticated = auth.getSession(token);
    if (!authenticated) {
      next(new AppError(401, 'UNAUTHENTICATED', '登录状态已失效，请重新登录。'));
      return;
    }
    req.auth = { ...authenticated, token };
    next();
  };
}

export function requireCsrf(): RequestHandler {
  return (req, _res, next) => {
    const authenticated = req.auth;
    if (!authenticated) {
      next(new AppError(401, 'UNAUTHENTICATED', '请先登录。'));
      return;
    }
    const provided = req.get('x-csrf-token');
    if (!provided || !safeEqual(provided, authenticated.session.csrfToken)) {
      next(new AppError(403, 'CSRF_INVALID', '安全校验失败，请刷新页面后重试。'));
      return;
    }
    next();
  };
}

export function requireVerifiedUser(): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', '请先登录。'));
      return;
    }
    if (req.auth.user.role !== 'user') {
      next(new AppError(403, 'ADMIN_NOT_ALLOWED', '管理员账号请使用管理后台。'));
      return;
    }
    if (!req.auth.user.emailVerified) {
      next(new AppError(403, 'EMAIL_NOT_VERIFIED', '请先完成邮箱验证。'));
      return;
    }
    next();
  };
}

export function requireAdmin(): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new AppError(401, 'UNAUTHENTICATED', '请先登录。'));
      return;
    }
    if (req.auth.user.role !== 'admin') {
      next(new AppError(403, 'ADMIN_REQUIRED', '需要管理员权限。'));
      return;
    }
    next();
  };
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', '接口不存在。'));
}
