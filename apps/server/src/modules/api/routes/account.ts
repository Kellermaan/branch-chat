import { Router, type Request } from 'express';
import { clearAccountDataSchema, deleteAccountSchema } from '@branch-chat/shared';
import type { AccountService } from '../../accounts/service.js';
import type { AuthService } from '../../auth/service.js';
import type { AppConfig } from '../../infra/config.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimitMiddleware } from '../../infra/rate-limit.js';
import type { GenerationJobManager } from '../../jobs/service.js';
import {
  clearSessionCookie,
  parseBody,
  requireAuth,
  requireCsrf,
  requireVerifiedUser
} from '../http.js';

function userRateLimitKey(prefix: string) {
  return (req: Request) => `${prefix}:${req.auth?.user.id ?? req.ip ?? 'unknown'}`;
}

export function createAccountRouter(deps: {
  auth: AuthService;
  accounts: AccountService;
  config: AppConfig;
  limiter: RateLimiter;
  jobs?: GenerationJobManager;
}): Router {
  const router = Router();
  const { auth, accounts, config, limiter, jobs } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.get('/overview', ...userGuard, (req, res) => {
    res.json({ overview: accounts.getOverview(req.auth!.user.id) });
  });

  router.post(
    '/clear-data',
    ...userGuard,
    requireCsrf(),
    rateLimitMiddleware(limiter, {
      limit: 10,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('account-clear')
    }),
    async (req, res) => {
      const input = parseBody(clearAccountDataSchema, req.body);
      const result = await accounts.clearConversationData(req.auth!.user.id, input, {
        beforeClear: (userId) => jobs?.cancelActiveJobsForUser(userId)
      });
      res.json({ result });
    }
  );

  router.delete(
    '/',
    ...userGuard,
    requireCsrf(),
    rateLimitMiddleware(limiter, {
      limit: 5,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('account-delete')
    }),
    async (req, res) => {
      const input = parseBody(deleteAccountSchema, req.body);
      const result = await accounts.deleteAccount(req.auth!.user.id, input, {
        beforeDelete: (userId) => jobs?.cancelActiveJobsForUser(userId)
      });
      clearSessionCookie(res, config);
      res.json({ result });
    }
  );

  return router;
}
