import type { AuthSession } from '../auth/service.js';
import type { UserSummary } from '@branch-chat/shared';

declare global {
  namespace Express {
    interface Request {
      auth?: {
        user: UserSummary;
        session: AuthSession;
        token: string;
      };
    }
  }
}

export {};
