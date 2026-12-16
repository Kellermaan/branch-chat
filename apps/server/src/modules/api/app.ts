import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler, type Express } from 'express';
import type { AppDatabase } from '../persistence/db.js';
import type { AppConfig } from '../infra/config.js';
import type { EmailSender } from '../infra/email.js';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { RateLimiter } from '../infra/rate-limit.js';
import { toErrorPayload } from '../infra/errors.js';
import type { AccountService } from '../accounts/service.js';
import type { AuthService } from '../auth/service.js';
import type { ContextService } from '../context/service.js';
import type { ConversationService } from '../conversation/service.js';
import type { AccountBackupService } from '../export/backup.js';
import type { ExportService } from '../export/service.js';
import type { GenerationJobManager } from '../jobs/service.js';
import type { MergeService } from '../merge/service.js';
import type { ModelCatalogService } from '../model-catalog/service.js';
import type { ModelConfigService } from '../model-config/service.js';
import type { ThreadService } from '../threads/service.js';
import { createAuthRouter } from './routes/auth.js';
import { createAccountRouter } from './routes/account.js';
import { createBackupRouter } from './routes/backup.js';
import { createAdminModelsRouter } from './routes/admin-models.js';
import { createContextRouter } from './routes/context.js';
import { createConversationRouter } from './routes/conversation.js';
import { createExportRouter } from './routes/export.js';
import { createJobsRouter } from './routes/jobs.js';
import { createMergeRouter } from './routes/merge.js';
import { createModelsRouter } from './routes/models.js';
import { createThreadsRouter } from './routes/threads.js';
import { notFoundHandler, sameOriginGuard, securityHeaders } from './http.js';
import { mountWebApp, resolveWebDistPath } from './static-web.js';

export interface AppDependencies {
  db: AppDatabase;
  config: AppConfig;
  auth: AuthService;
  modelCatalog: ModelCatalogService;
  modelConfig: ModelConfigService;
  threads?: ThreadService;
  context?: ContextService;
  conversation?: ConversationService;
  merge?: MergeService;
  jobs?: GenerationJobManager;
  exportService?: ExportService;
  backup?: AccountBackupService;
  accounts?: AccountService;
  emailSender: EmailSender;
  clock?: Clock;
  rateLimiter?: RateLimiter;
  webDistPath?: string;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  const clock = deps.clock ?? systemClock;
  const limiter = deps.rateLimiter ?? new RateLimiter();

  app.disable('x-powered-by');
  if (deps.config.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(securityHeaders(deps.config));
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(cookieParser());
  app.use(express.json({ limit: '5mb' }));
  app.use(sameOriginGuard(deps.config));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: clock.now() });
  });

  app.use('/api/auth', createAuthRouter({ auth: deps.auth, config: deps.config, limiter }));
  app.use(
    '/api/models',
    createModelsRouter({
      auth: deps.auth,
      catalog: deps.modelCatalog,
      modelConfig: deps.modelConfig,
      limiter
    })
  );
  app.use('/api/admin', createAdminModelsRouter({ auth: deps.auth, catalog: deps.modelCatalog }));
  if (deps.threads) {
    app.use('/api/threads', createThreadsRouter({ auth: deps.auth, threads: deps.threads }));
  }
  if (deps.context) {
    app.use('/api/threads', createContextRouter({ auth: deps.auth, context: deps.context }));
  }
  if (deps.conversation) {
    app.use(
      '/api/threads',
      createConversationRouter({
        auth: deps.auth,
        conversation: deps.conversation,
        limiter
      })
    );
  }
  if (deps.merge) {
    app.use(
      '/api/threads',
      createMergeRouter({ auth: deps.auth, merge: deps.merge, limiter })
    );
  }
  if (deps.jobs && deps.threads) {
    app.use('/api/threads', createJobsRouter({ auth: deps.auth, threads: deps.threads, jobs: deps.jobs }));
  }
  if (deps.exportService) {
    app.use(
      '/api/threads',
      createExportRouter({ auth: deps.auth, exportService: deps.exportService, limiter })
    );
  }
  if (deps.backup) {
    app.use(
      '/api/account/backup',
      createBackupRouter({
        auth: deps.auth,
        backup: deps.backup,
        limiter,
        jobs: deps.jobs
      })
    );
  }
  if (deps.accounts) {
    app.use(
      '/api/account',
      createAccountRouter({
        auth: deps.auth,
        accounts: deps.accounts,
        config: deps.config,
        limiter,
        jobs: deps.jobs
      })
    );
  }

  app.use('/api', notFoundHandler);
  if (deps.config.isProduction) {
    mountWebApp(app, deps.webDistPath ?? resolveWebDistPath());
  }

  const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
    if (error instanceof SyntaxError && 'body' in error) {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: '请求体不是有效的 JSON。' } });
      return;
    }
    const payload = toErrorPayload(error);
    if (payload.status >= 500) {
      const errorName = error instanceof Error ? error.name : 'UnknownError';
      console.error(`[api] ${req.method} ${req.path} failed with ${errorName}`);
    }
    res.status(payload.status).json(payload.body);
  };
  app.use(errorHandler);

  return app;
}
