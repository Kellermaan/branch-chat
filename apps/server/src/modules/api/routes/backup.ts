import { Router, type Request } from 'express';
import { importBackupSchema } from '@branch-chat/shared';
import { z } from 'zod';
import type { AuthService } from '../../auth/service.js';
import type { AccountBackupService } from '../../export/backup.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimitMiddleware } from '../../infra/rate-limit.js';
import type { GenerationJobManager } from '../../jobs/service.js';
import { parseBody, requireAuth, requireCsrf, requireVerifiedUser } from '../http.js';

const backupPreviewSchema = z
  .object({ backup: z.unknown() })
  .refine((value) => value.backup !== undefined, {
    message: '备份内容不能为空',
    path: ['backup']
  });

function userRateLimitKey(prefix: string) {
  return (req: Request) => `${prefix}:${req.auth?.user.id ?? req.ip ?? 'unknown'}`;
}

export function createBackupRouter(deps: {
  auth: AuthService;
  backup: AccountBackupService;
  limiter: RateLimiter;
  jobs?: GenerationJobManager;
}): Router {
  const router = Router();
  const { auth, backup, limiter, jobs } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.get(
    '/',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('backup-export')
    }),
    (req, res) => {
      res.json(backup.exportBackup(req.auth!.user.id));
    }
  );

  router.post(
    '/preview',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('backup-preview')
    }),
    (req, res) => {
      const input = parseBody(backupPreviewSchema, req.body);
      res.json({ preview: backup.previewImport(req.auth!.user.id, input.backup) });
    }
  );

  router.post(
    '/import',
    ...userGuard,
    requireCsrf(),
    rateLimitMiddleware(limiter, {
      limit: 10,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('backup-import')
    }),
    async (req, res) => {
      const input = parseBody(importBackupSchema, req.body);
      const result = await backup.importBackup(req.auth!.user.id, input, {
        beforeReplace: (userId) => jobs?.cancelActiveJobsForUser(userId)
      });
      res.json({ result });
    }
  );

  return router;
}
