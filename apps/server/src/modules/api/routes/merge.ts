import { Router, type Request } from 'express';
import { createMergeSchema } from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimitMiddleware } from '../../infra/rate-limit.js';
import type { MergeService } from '../../merge/service.js';
import { parseBody, requireAuth, requireCsrf, requireVerifiedUser } from '../http.js';

function userRateLimitKey(prefix: string) {
  return (req: Request) => `${prefix}:${req.auth?.user.id ?? req.ip ?? 'unknown'}`;
}

export function createMergeRouter(deps: {
  auth: AuthService;
  merge: MergeService;
  limiter: RateLimiter;
}): Router {
  const router = Router();
  const { auth, merge, limiter } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.post(
    '/:threadId/merges',
    ...userGuard,
    requireCsrf(),
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('merge-create')
    }),
    (req, res) => {
      const input = parseBody(createMergeSchema, req.body);
      const result = merge.createMerge(req.auth!.user.id, req.params.threadId, input);
      res.status(201).json(result);
    }
  );

  return router;
}
