import type { NextFunction, Request, Response } from 'express';
import { AppError } from './errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  check(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSeconds: number } {
    const current = this.now();
    const bucket = this.buckets.get(key);

    if (!bucket || bucket.resetAt <= current) {
      this.buckets.set(key, { count: 1, resetAt: current + windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    }

    if (bucket.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - current) / 1000))
      };
    }

    bucket.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }

  clear(): void {
    this.buckets.clear();
  }
}

export function rateLimitMiddleware(
  limiter: RateLimiter,
  options: { limit: number; windowMs: number; key: (req: Request) => string }
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = limiter.check(options.key(req), options.limit, options.windowMs);
    if (!result.allowed) {
      next(
        new AppError(429, 'RATE_LIMITED', '请求过于频繁，请稍后再试。', {
          retryAfterSeconds: result.retryAfterSeconds
        })
      );
      return;
    }
    next();
  };
}
