import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (relativePath) => readFileSync(path.join(root, relativePath), 'utf8');

describe('Docker deployment configuration', () => {
  it('builds a minimal non-root Node 22 runtime with health checks and persistent data', () => {
    const dockerfile = read('Dockerfile');

    assert.match(dockerfile, /FROM node:22-bookworm-slim/);
    assert.match(dockerfile, /pnpm build/);
    assert.match(
      dockerfile,
      /pnpm install --frozen-lockfile --prod --filter @branch-chat\/server\.\.\. --config\.enable-global-virtual-store=false/
    );
    assert.match(dockerfile, /DATABASE_PATH=\/data\/branch-chat\.sqlite/);
    assert.match(dockerfile, /WEB_DIST_PATH=\/app\/apps\/web\/dist/);
    assert.match(dockerfile, /STOPSIGNAL SIGTERM/);
    assert.match(dockerfile, /USER node/);
    assert.match(dockerfile, /EXPOSE 3001/);
    assert.match(dockerfile, /VOLUME \["\/data"\]/);
    assert.match(dockerfile, /HEALTHCHECK[^\n]*\n\s+CMD node -e "fetch\('http:\/\/127\.0\.0\.1:'[^\n]*\/api\/health/);
    assert.match(dockerfile, /CMD \["node", "apps\/server\/dist\/index\.js"\]/);
  });

  it('wires Compose to the image, required production settings, and named data volume', () => {
    const compose = read('compose.yaml');

    assert.match(compose, /build:\n\s+context: \./);
    assert.match(compose, /dockerfile: Dockerfile/);
    assert.match(compose, /restart: unless-stopped/);
    assert.match(compose, /init: true/);
    assert.match(compose, /NODE_ENV: production/);
    assert.match(compose, /DATABASE_PATH: \/data\/branch-chat\.sqlite/);
    assert.match(compose, /APP_ORIGIN: "\$\{APP_ORIGIN:\?/);
    assert.match(compose, /APP_ENCRYPTION_KEY: "\$\{APP_ENCRYPTION_KEY:\?/);
    assert.match(compose, /ADMIN_EMAIL: "\$\{ADMIN_EMAIL:\?/);
    assert.match(compose, /ADMIN_PASSWORD: "\$\{ADMIN_PASSWORD:\?/);
    assert.match(compose, /EMAIL_DELIVERY_MODE: smtp/);
    assert.match(compose, /SMTP_HOST: "\$\{SMTP_HOST:\?/);
    assert.match(compose, /branch-chat-data:\/data/);
    assert.match(compose, /\nvolumes:\n\s+branch-chat-data:/);
  });

  it('excludes secrets, dependencies, builds, and local database files from the build context', () => {
    const dockerignore = read('.dockerignore').split('\n');

    for (const entry of [
      '.git',
      'node_modules',
      '**/node_modules',
      '**/dist',
      '.env',
      '.env.*',
      '**/*.sqlite',
      '**/*.sqlite-shm',
      '**/*.sqlite-wal'
    ]) {
      assert.ok(dockerignore.includes(entry), `Expected .dockerignore to include ${entry}`);
    }
  });

  it('documents every required Compose setting with placeholders only', () => {
    const example = read('.env.docker.example');

    for (const key of [
      'BRANCH_CHAT_PORT',
      'APP_ORIGIN',
      'SESSION_COOKIE_SECURE',
      'APP_ENCRYPTION_KEY',
      'ADMIN_EMAIL',
      'ADMIN_PASSWORD',
      'EMAIL_FROM',
      'SMTP_HOST'
    ]) {
      assert.match(example, new RegExp(`^${key}=`, 'm'));
    }
    assert.match(example, /^APP_ENCRYPTION_KEY=replace-with-a-32-byte-base64-key$/m);
    assert.match(example, /^ADMIN_PASSWORD=replace-with-a-strong-password$/m);
  });
});
