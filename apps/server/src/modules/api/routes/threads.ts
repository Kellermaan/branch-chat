import { Router } from 'express';
import { createThreadSchema, deleteThreadSchema, updateThreadSchema } from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { ThreadService } from '../../threads/service.js';
import { parseBody, requireAuth, requireCsrf, requireVerifiedUser } from '../http.js';

export function createThreadsRouter(deps: { auth: AuthService; threads: ThreadService }): Router {
  const router = Router();
  const { auth, threads } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.get('/', ...userGuard, (req, res) => {
    res.json({ threads: threads.listThreads(req.auth!.user.id) });
  });

  router.post('/', ...userGuard, requireCsrf(), (req, res) => {
    const input = parseBody(createThreadSchema, req.body);
    const thread = threads.createThread(req.auth!.user.id, input);
    res.status(201).json({ thread });
  });

  router.get('/:threadId', ...userGuard, (req, res) => {
    res.json(threads.getThread(req.auth!.user.id, req.params.threadId));
  });

  router.patch('/:threadId', ...userGuard, requireCsrf(), (req, res) => {
    const input = parseBody(updateThreadSchema, req.body);
    const thread = threads.renameThread(req.auth!.user.id, req.params.threadId, input);
    res.json({ thread });
  });

  router.delete('/:threadId', ...userGuard, requireCsrf(), (req, res) => {
    const input = parseBody(deleteThreadSchema, req.body);
    const result = threads.deleteThread(req.auth!.user.id, req.params.threadId, input);
    res.json(result);
  });

  return router;
}
