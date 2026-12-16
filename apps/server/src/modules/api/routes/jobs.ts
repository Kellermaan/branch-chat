import { Router, type Response } from 'express';
import type { AuthService } from '../../auth/service.js';
import type { GenerationJobView, ThreadDetail } from '@branch-chat/shared';
import type { GenerationJobEvent, GenerationJobManager } from '../../jobs/service.js';
import type { ThreadService } from '../../threads/service.js';
import { requireAuth, requireVerifiedUser } from '../http.js';

interface ThreadSnapshot {
  thread: ThreadDetail['thread'];
  nodes: ThreadDetail['nodes'];
  job: GenerationJobView | null;
}

function writeEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createJobsRouter(deps: {
  auth: AuthService;
  threads: ThreadService;
  jobs: GenerationJobManager;
}): Router {
  const router = Router();
  const { auth, threads, jobs } = deps;
  const userGuard = [requireAuth(auth), requireVerifiedUser()];

  router.get('/:threadId/events', ...userGuard, (req, res) => {
    const userId = req.auth!.user.id;
    const threadId = req.params.threadId;
    threads.getThread(userId, threadId);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const sendSnapshot = (): void => {
      const current = threads.getThread(userId, threadId);
      const snapshot: ThreadSnapshot = {
        thread: current.thread,
        nodes: current.nodes,
        job: jobs.getLatestJobForThread(threadId)
      };
      writeEvent(res, 'snapshot', snapshot);
    };

    sendSnapshot();

    const unsubscribe = jobs.subscribe(threadId, (event: GenerationJobEvent) => {
      writeEvent(res, 'job', event.job);
      if (event.job.status !== 'queued' && event.job.status !== 'running') {
        try {
          sendSnapshot();
        } catch {
          // The thread may have been deleted while the final job event was in flight.
        }
      }
    });
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': heartbeat\n\n');
      }
    }, 25_000);
    heartbeat.unref();

    const cleanup = (): void => {
      clearInterval(heartbeat);
      unsubscribe();
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
  });

  return router;
}
