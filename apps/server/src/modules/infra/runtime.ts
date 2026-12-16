import type { Express } from 'express';
import { AccountService } from '../accounts/service.js';
import { createApp } from '../api/app.js';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { ConversationService } from '../conversation/service.js';
import { AccountBackupService } from '../export/backup.js';
import { ExportService } from '../export/service.js';
import { GenerationJobManager } from '../jobs/service.js';
import { MergeService } from '../merge/service.js';
import { OpenAICompatibleClient, type ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { openDatabase, runMigrations, type AppDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import type { Clock } from './clock.js';
import { systemClock } from './clock.js';
import type { AppConfig } from './config.js';
import { createEmailSender, type EmailSender } from './email.js';
import { RateLimiter } from './rate-limit.js';

export interface RuntimeOptions {
  config: AppConfig;
  emailSender?: EmailSender;
  modelClient?: ModelClient;
  clock?: Clock;
  rateLimiter?: RateLimiter;
}

export interface BranchChatRuntime {
  app: Express;
  db: AppDatabase;
  config: AppConfig;
  emailSender: EmailSender;
  modelClient: ModelClient;
  services: {
    auth: AuthService;
    accounts: AccountService;
    modelCatalog: ModelCatalogService;
    modelConfig: ModelConfigService;
    threads: ThreadService;
    context: ContextService;
    jobs: GenerationJobManager;
    conversation: ConversationService;
    merge: MergeService;
    exportService: ExportService;
    backup: AccountBackupService;
  };
  close(): void;
}

export interface RuntimeInitialization {
  adminBootstrapped: boolean;
  recoveredJobs: number;
}

export function createRuntime(options: RuntimeOptions): BranchChatRuntime {
  const { config } = options;
  const clock = options.clock ?? systemClock;
  const rateLimiter = options.rateLimiter ?? new RateLimiter();
  const db = openDatabase(config.databasePath);
  runMigrations(db);

  const emailSender = options.emailSender ?? createEmailSender(config);
  const modelClient =
    options.modelClient ??
    new OpenAICompatibleClient({ allowPrivateModelUrls: config.allowPrivateModelUrls });
  const auth = new AuthService(db, config, emailSender, clock);
  const modelCatalog = new ModelCatalogService(db, config, auth, clock);
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, modelClient, clock);

  const jobRef: { current?: GenerationJobManager } = {};
  const threads = new ThreadService(db, clock, (_userId, threadId) => {
    jobRef.current?.cancelActiveJobsForThread(threadId);
  });
  const jobs = new GenerationJobManager(db, modelClient, {
    clock,
    hooks: {
      onThreadUpdated: (threadId) => threads.touchThread(threadId),
      onRootCompleted: (threadId, question) => threads.renameDefaultTitleIfNeeded(threadId, question)
    }
  });
  jobRef.current = jobs;
  const context = new ContextService(db, modelCatalog);
  const conversation = new ConversationService(db, modelCatalog, context, jobs, clock);
  const merge = new MergeService(modelCatalog, context, conversation);
  const exportService = new ExportService(db, context, modelCatalog, modelClient, clock);
  const backup = new AccountBackupService(db, auth, modelCatalog, clock);
  const accounts = new AccountService(db, auth);

  const app = createApp({
    db,
    config,
    auth,
    modelCatalog,
    modelConfig,
    threads,
    context,
    conversation,
    merge,
    jobs,
    exportService,
    backup,
    accounts,
    emailSender,
    clock,
    rateLimiter
  });

  return {
    app,
    db,
    config,
    emailSender,
    modelClient,
    services: {
      auth,
      accounts,
      modelCatalog,
      modelConfig,
      threads,
      context,
      jobs,
      conversation,
      merge,
      exportService,
      backup
    },
    close() {
      db.close();
    }
  };
}

export async function initializeRuntime(runtime: BranchChatRuntime): Promise<RuntimeInitialization> {
  const { config, services } = runtime;
  let adminBootstrapped = false;
  if (config.adminEmail && config.adminPassword) {
    await services.auth.bootstrapAdmin(config.adminEmail, config.adminPassword);
    adminBootstrapped = true;
  }
  const recoveredJobs = services.jobs.recoverInterruptedJobs();
  return { adminBootstrapped, recoveredJobs };
}
