# Changelog

All notable changes to Branch Chat are documented in this file.

## [0.1.2] - 2026-12-17

Adds adaptive node content, richer canvas interactions, and sanitized Markdown answers.

### Highlights

- Node cards allocate content to the available width and height when resized, revealing more rendered Markdown as space increases.
- Node answers render as sanitized read-only Markdown without exposing raw Markdown markers or unsafe HTML.
- Right-clicking a node opens an action menu for actions such as adding a child node.
- Edge connection endpoints can be dragged and switched across any node side, with live edge rerouting.
- New child and merge nodes are placed near their related nodes while avoiding collisions with existing nodes.
- Logout state transitions are stabilized to prevent repeated page flashing during sign-out.
- Product, engineering, and repository documentation remain synchronized in Chinese and English.

### Validation

- `CI=true pnpm validate`: TypeScript, ESLint, 12 script tests, 100 server tests, 138 web tests, and production builds passed.
- `docker compose --env-file .env.docker.example -f compose.yaml config --quiet`: passed.
- `docker compose --env-file .env.docker.example -f compose.yaml --progress=plain build`: passed and produced `branch-chat:0.1.2`.

### Notes

- Manual node positions, sizes, and edge connection settings remain browser-local and are not included in exports, account backups, or cross-device sync.

## [0.1.1] - 2026-12-17

Adds configurable canvas node layouts, optional Docker Compose deployment, and English documentation.

### Highlights

- Canvas nodes can be freely dragged, resized, and positioned relative to other nodes.
- Node content adapts to the current node dimensions, with browser-local layout persistence per thread.
- Optional multi-stage Docker image and Compose deployment with a non-root runtime, `/api/health` check, graceful shutdown, and persistent `/data` SQLite volume.
- Docker and Compose deployment documentation plus environment template.
- English versions of the README, PRD, and AGENTS documentation with Chinese/English language switches.

### Validation

- `CI=true pnpm validate`: TypeScript, ESLint, 12 script tests, 100 server tests, 118 web tests, and production builds passed.
- `docker compose --env-file .env.docker.example -f compose.yaml config --quiet`: passed.
- `docker compose --env-file .env.docker.example -f compose.yaml --progress=plain build`: passed and produced `branch-chat:0.1.1`.
- Compose container smoke test verified `/api/health`, SPA HTML, the non-root `node` user, SQLite creation at `/data/branch-chat.sqlite`, and graceful SIGTERM shutdown with exit code 0.

### Notes

- Node positions and sizes are stored in the current browser and are not included in exports, account backups, or cross-device sync.
- Docker deployment remains optional and single-node; production still requires real secrets, SMTP configuration, and a TLS reverse proxy.

## [0.1.0] - 2026-12-16

First P0 release of the cloud-deployable multi-account Branch Chat web application.

### Highlights

- Account isolation, email verification, password reset, session security, and account deletion.
- Thread workspaces with branching nodes, explicit merges, context previews, token budgets, and per-node model selection.
- System models, administrator-granted models, and personal model configurations with server-side key encryption.
- Administrator model catalog, per-user grants, enable and disable controls, and audit metadata.
- Markdown exports, model-generated summaries, account backups, and validated restore.
- Cloud single-node deployment baseline with SQLite persistence, production build, and health checks.

### Validation

- `pnpm validate`: TypeScript, ESLint, commit validator tests, server tests, web tests, and production builds passed.
- Production and development smoke checks covered authentication, role boundaries, admin APIs, and thread APIs.

### Notes

- P0 is a single-node deployment and does not support horizontal multi-instance scaling.
- Development email preview and private model URL settings are forced off in production.
