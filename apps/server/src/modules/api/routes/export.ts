import { Router, type Request } from 'express';
import { summarySchema } from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { ExportService } from '../../export/service.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimitMiddleware } from '../../infra/rate-limit.js';
import { parseBody, requireAuth, requireVerifiedUser } from '../http.js';

function userRateLimitKey(prefix: string) {
  return (req: Request) => `${prefix}:${req.auth?.user.id ?? req.ip ?? 'unknown'}`;
}

export function createExportRouter(deps: {
  auth: AuthService;
  exportService: ExportService;
  limiter: RateLimiter;
}): Router {
  const router = Router();
  const { auth, exportService, limiter } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.get(
    '/:threadId/nodes/:nodeId/export/context',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('export-context')
    }),
    (req, res) => {
      res.json(
        exportService.exportContext(
          req.auth!.user.id,
          req.params.threadId,
          req.params.nodeId
        )
      );
    }
  );

  router.get(
    '/:threadId/nodes/:nodeId/export/subtree',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('export-subtree')
    }),
    (req, res) => {
      res.json(
        exportService.exportSubtree(
          req.auth!.user.id,
          req.params.threadId,
          req.params.nodeId
        )
      );
    }
  );

  router.post(
    '/:threadId/summaries/preview',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('summary-preview')
    }),
    (req, res) => {
      const input = parseBody(summarySchema, req.body);
      const preview = exportService.previewSummary(
        req.auth!.user.id,
        req.params.threadId,
        input
      );
      res.json({ preview });
    }
  );

  router.post(
    '/:threadId/summaries',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 20,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('summary-create')
    }),
    async (req, res) => {
      const input = parseBody(summarySchema, req.body);
      const result = await exportService.summarize(
        req.auth!.user.id,
        req.params.threadId,
        input
      );
      res.json(result);
    }
  );

  return router;
}
