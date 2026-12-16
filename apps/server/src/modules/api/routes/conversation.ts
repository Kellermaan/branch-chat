import { Router, type Request } from 'express';
import {
  createNodeSchema,
  deleteNodeSchema,
  retryNodeSchema,
  updateNodeSchema
} from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { ConversationService } from '../../conversation/service.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimitMiddleware } from '../../infra/rate-limit.js';
import { parseBody, requireAuth, requireCsrf, requireVerifiedUser } from '../http.js';

function userRateLimitKey(prefix: string) {
  return (req: Request) => `${prefix}:${req.auth?.user.id ?? req.ip ?? 'unknown'}`;
}

export function createConversationRouter(deps: {
  auth: AuthService;
  conversation: ConversationService;
  limiter: RateLimiter;
}): Router {
  const router = Router();
  const { auth, conversation, limiter } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.post(
    '/:threadId/nodes',
    ...userGuard,
    requireCsrf(),
    rateLimitMiddleware(limiter, {
      limit: 120,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('generation-create')
    }),
    (req, res) => {
      const input = parseBody(createNodeSchema, req.body);
      const result = conversation.createMessageNode(req.auth!.user.id, req.params.threadId, input);
      res.status(201).json(result);
    }
  );

  router.post(
    '/:threadId/nodes/:nodeId/retry',
    ...userGuard,
    requireCsrf(),
    rateLimitMiddleware(limiter, {
      limit: 60,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('generation-retry')
    }),
    (req, res) => {
      const input = parseBody(retryNodeSchema, req.body);
      const result = conversation.retryNode(
        req.auth!.user.id,
        req.params.threadId,
        req.params.nodeId,
        input
      );
      res.json(result);
    }
  );

  router.post('/:threadId/nodes/:nodeId/stop', ...userGuard, requireCsrf(), (req, res) => {
    const result = conversation.stopNode(
      req.auth!.user.id,
      req.params.threadId,
      req.params.nodeId
    );
    res.json(result);
  });

  router.patch('/:threadId/nodes/:nodeId', ...userGuard, requireCsrf(), (req, res) => {
    const input = parseBody(updateNodeSchema, req.body);
    const node = conversation.renameNode(
      req.auth!.user.id,
      req.params.threadId,
      req.params.nodeId,
      input
    );
    res.json({ node });
  });

  router.get('/:threadId/nodes/:nodeId/delete-preview', ...userGuard, (req, res) => {
    res.json({
      preview: conversation.getDeletePreview(
        req.auth!.user.id,
        req.params.threadId,
        req.params.nodeId
      )
    });
  });

  router.delete('/:threadId/nodes/:nodeId', ...userGuard, requireCsrf(), (req, res) => {
    const input = parseBody(deleteNodeSchema, req.body);
    res.json(
      conversation.deleteNode(
        req.auth!.user.id,
        req.params.threadId,
        req.params.nodeId,
        input
      )
    );
  });

  return router;
}
