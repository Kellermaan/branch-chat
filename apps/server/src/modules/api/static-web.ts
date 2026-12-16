import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';

export function resolveWebDistPath(): string {
  const configured = process.env.WEB_DIST_PATH?.trim();
  if (configured) {
    return path.resolve(configured);
  }

  const bundledPath = fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(bundledPath)) {
    return bundledPath;
  }

  return path.resolve(process.cwd(), 'apps/web/dist');
}

export function mountWebApp(app: Express, webDistPath: string): void {
  const indexFile = path.join(webDistPath, 'index.html');
  if (!existsSync(indexFile)) {
    throw new Error(
      `Built web application not found at ${webDistPath}. Run the web build before starting production.`
    );
  }

  app.use(
    express.static(webDistPath, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      }
    })
  );

  app.get(/^\/(?!api(?:\/|$)).*/, (req, res, next) => {
    if (!req.accepts('html')) {
      next();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(indexFile);
  });
}
