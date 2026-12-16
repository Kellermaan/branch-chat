import { Router, type Request } from 'express';
import {
  createModelConfigSchema,
  deleteModelConfigSchema,
  testModelConfigSchema,
  updateModelConfigSchema,
  updateSettingsSchema
} from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimitMiddleware } from '../../infra/rate-limit.js';
import type { ModelCatalogService } from '../../model-catalog/service.js';
import type { ModelConfigService } from '../../model-config/service.js';
import { parseBody, requireAuth, requireCsrf, requireVerifiedUser } from '../http.js';

function userRateLimitKey(prefix: string) {
  return (req: Request) => `${prefix}:${req.auth?.user.id ?? req.ip ?? 'unknown'}`;
}

export function createModelsRouter(deps: {
  auth: AuthService;
  catalog: ModelCatalogService;
  modelConfig: ModelConfigService;
  limiter: RateLimiter;
}): Router {
  const router = Router();
  const { auth, catalog, modelConfig, limiter } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.get('/available', ...userGuard, (req, res) => {
    res.json({ models: catalog.listAvailableModels(req.auth!.user.id) });
  });

  router.get('/personal', ...userGuard, (req, res) => {
    res.json({ models: modelConfig.listUserModels(req.auth!.user.id) });
  });

  router.post('/personal', ...userGuard, requireCsrf(), async (req, res) => {
    const input = parseBody(createModelConfigSchema, req.body);
    const model = await modelConfig.createUserModel(req.auth!.user.id, input);
    res.status(201).json({ model });
  });

  router.get('/personal/:modelId', ...userGuard, (req, res) => {
    res.json({ model: modelConfig.getUserModel(req.auth!.user.id, req.params.modelId) });
  });

  router.patch('/personal/:modelId', ...userGuard, requireCsrf(), async (req, res) => {
    const input = parseBody(updateModelConfigSchema, req.body);
    const model = await modelConfig.updateUserModel(req.auth!.user.id, req.params.modelId, input);
    res.json({ model });
  });

  router.delete('/personal/:modelId', ...userGuard, requireCsrf(), async (req, res) => {
    const input = parseBody(deleteModelConfigSchema, req.body);
    await modelConfig.deleteUserModel(req.auth!.user.id, req.params.modelId, input);
    res.status(204).send();
  });

  router.post(
    '/test-connection',
    ...userGuard,
    rateLimitMiddleware(limiter, {
      limit: 30,
      windowMs: 10 * 60 * 1000,
      key: userRateLimitKey('model-test')
    }),
    async (req, res) => {
      const input = parseBody(testModelConfigSchema, req.body);
      res.json(await modelConfig.testConnection(req.auth!.user.id, input));
    }
  );

  router.get('/settings', ...userGuard, (req, res) => {
    res.json({ settings: modelConfig.getSettings(req.auth!.user.id) });
  });

  router.patch('/settings', ...userGuard, requireCsrf(), (req, res) => {
    const input = parseBody(updateSettingsSchema, req.body);
    if (input.defaultModel === undefined) {
      res.json({ settings: modelConfig.getSettings(req.auth!.user.id) });
      return;
    }
    res.json({ settings: modelConfig.setDefaultModel(req.auth!.user.id, input.defaultModel) });
  });

  return router;
}
