import { Router } from 'express';
import { z } from 'zod';
import {
  adminModelGrantsSchema,
  adminUserSearchSchema,
  createAdminModelSchema,
  updateAdminModelSchema
} from '@branch-chat/shared';
import type { AuthService } from '../../auth/service.js';
import type { ModelCatalogService } from '../../model-catalog/service.js';
import { parseBody, parseQuery, requireAdmin, requireAuth, requireCsrf } from '../http.js';

const auditLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional()
});

export function createAdminModelsRouter(deps: { auth: AuthService; catalog: ModelCatalogService }): Router {
  const router = Router();
  const { auth, catalog } = deps;
  const adminGuard = [requireAuth(auth), requireAdmin()];

  router.get('/models', ...adminGuard, (_req, res) => {
    res.json({ models: catalog.listAdminModels() });
  });

  router.post('/models', ...adminGuard, requireCsrf(), async (req, res) => {
    const input = parseBody(createAdminModelSchema, req.body);
    const model = await catalog.createAdminModel(req.auth!.user.id, input);
    res.status(201).json({ model });
  });

  router.patch('/models/:modelId', ...adminGuard, requireCsrf(), async (req, res) => {
    const input = parseBody(updateAdminModelSchema, req.body);
    const model = await catalog.updateAdminModel(req.auth!.user.id, req.params.modelId, input);
    res.json({ model });
  });

  router.put('/models/:modelId/grants', ...adminGuard, requireCsrf(), (req, res) => {
    const input = parseBody(adminModelGrantsSchema, req.body);
    const model = catalog.setAdminModelGrants(req.auth!.user.id, req.params.modelId, input.userIds);
    res.json({ model });
  });

  router.get('/users', ...adminGuard, (req, res) => {
    const query = parseQuery(adminUserSearchSchema, req.query);
    res.json({ users: catalog.searchUsers(query.query) });
  });

  router.get('/audit-logs', ...adminGuard, (req, res) => {
    const query = parseQuery(auditLogQuerySchema, req.query);
    res.json({ logs: catalog.listAuditLogs(query.limit) });
  });

  return router;
}
