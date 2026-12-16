import { Router } from 'express';
import { contextPreviewSchema } from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { ContextService } from '../../context/service.js';
import { parseBody, requireAuth, requireVerifiedUser } from '../http.js';

export function createContextRouter(deps: { auth: AuthService; context: ContextService }): Router {
  const router = Router();
  const { auth, context } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.post('/:threadId/context/preview', ...userGuard, (req, res) => {
    const input = parseBody(contextPreviewSchema, req.body);
    const preview = context.preview({
      userId: req.auth!.user.id,
      threadId: req.params.threadId,
      ...input,
      question: input.question ?? ''
    });
    res.json({ preview });
  });

  router.get('/:threadId/nodes/:nodeId/context', ...userGuard, (req, res) => {
    const preview = context.previewNode(
      req.auth!.user.id,
      req.params.threadId,
      req.params.nodeId
    );
    res.json({ preview });
  });

  return router;
}
