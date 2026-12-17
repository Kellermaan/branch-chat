import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { createApp } from './app.js';

const noopModelClient: ModelClient = {
  async complete() {
    throw new Error('Model calls are not used in static web tests');
  },
  async testConnection() {
    return undefined;
  }
};

function createProductionApp(webDistPath: string) {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://branch.example',
    APP_ENCRYPTION_KEY: 'a'.repeat(64),
    EMAIL_DELIVERY_MODE: 'smtp',
    SMTP_HOST: 'smtp.example.com'
  });
  const auth = new AuthService(db, config, emailSender);
  const modelCatalog = new ModelCatalogService(db, config, auth);
  const modelConfig = new ModelConfigService(db, config, auth, modelCatalog, noopModelClient);
  return createApp({ db, config, auth, modelCatalog, modelConfig, emailSender, webDistPath });
}

describe('production web hosting', () => {
  it('serves built assets, falls back to the SPA, and keeps API 404s as JSON', async () => {
    const webDistPath = mkdtempSync(path.join(tmpdir(), 'branch-chat-web-'));
    mkdirSync(path.join(webDistPath, 'assets'));
    writeFileSync(path.join(webDistPath, 'index.html'), '<!doctype html><title>Branch Chat</title>');
    writeFileSync(path.join(webDistPath, 'assets', 'app-123.js'), 'console.log("ok");');
    const app = createProductionApp(webDistPath);

    const root = await request(app).get('/').set('Accept', 'text/html');
    expect(root.status).toBe(200);
    expect(root.text).toContain('Branch Chat');
    expect(root.headers['cache-control']).toBe('no-store');

    const route = await request(app).get('/threads/example').set('Accept', 'text/html');
    expect(route.status).toBe(200);
    expect(route.text).toContain('Branch Chat');

    const asset = await request(app).get('/assets/app-123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const apiMissing = await request(app).get('/api/does-not-exist').set('Accept', 'text/html');
    expect(apiMissing.status).toBe(404);
    expect(apiMissing.body.error.code).toBe('NOT_FOUND');
  });

  it('serves browser icon assets from the built web root', async () => {
    const webDistPath = mkdtempSync(path.join(tmpdir(), 'branch-chat-web-icons-'));
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"></svg>';
    const ico = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
    writeFileSync(path.join(webDistPath, 'index.html'), '<!doctype html><title>Branch Chat</title>');
    writeFileSync(path.join(webDistPath, 'favicon.svg'), svg);
    writeFileSync(path.join(webDistPath, 'favicon.ico'), ico);
    const app = createProductionApp(webDistPath);

    const svgResponse = await request(app).get('/favicon.svg').set('Accept', 'text/html');
    expect(svgResponse.status).toBe(200);
    expect(svgResponse.headers['content-type']).toContain('image/svg+xml');
    expect(Buffer.from(svgResponse.body).toString('utf8')).toBe(svg);

    const icoResponse = await request(app).get('/favicon.ico').set('Accept', 'text/html');
    expect(icoResponse.status).toBe(200);
    expect(icoResponse.headers['content-type']).toMatch(/^image\/(?:x-icon|vnd\.microsoft\.icon)/);
    expect(Number(icoResponse.headers['content-length'])).toBe(ico.length);
  });

  it('fails fast when the production web build is missing', () => {
    const emptyDirectory = mkdtempSync(path.join(tmpdir(), 'branch-chat-empty-web-'));
    expect(() => createProductionApp(emptyDirectory)).toThrow('Built web application not found');
  });
});
