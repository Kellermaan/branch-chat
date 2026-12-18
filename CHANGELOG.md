# Changelog

All notable changes to Branch Chat are documented in this file.

## [0.2.0] - 2026-12-18

Adds multi-root canvases, outline navigation controls, current-viewport vector export, and a browser brand icon.

### Highlights

- A canvas can hold multiple independent root nodes; the root composer places each new root inside the current viewport and shifts to the nearest free slot when that space is occupied.
- The sidebar creation action is now "New canvas", and account backups preserve multiple root nodes per canvas.
- The outline view supports per-node expand and collapse, hiding the full descendant subtree including nodes linked through merge sources.
- The canvas toolbar exports the current viewport as vector SVG or vector PDF, preserving node positions, sizes, rendered Markdown, selection, ancestor, and dimmed states, connection sides, and edge ratios.
- Browser tabs and bookmarks show the Branch Chat brand icon shaped like the letters AI with dotted connections, with a local ICO fallback.
- Internal P0 and P1 phase labels were removed from user-facing copy and documentation.

### Validation

- `pnpm validate`: TypeScript, ESLint, 12 script tests, 104 server tests, 154 web tests, and production builds passed.
- `docker compose --env-file .env.docker.example -f compose.yaml config --quiet`: passed.
- `docker compose --env-file .env.docker.example -f compose.yaml --progress=plain build`: passed and produced `branch-chat:0.2.0`.
- Container smoke test verified `/api/health` and the SPA entry page for `branch-chat:0.2.0`.

### Notes

- Canvas node layout remains browser-local and is not included in exports, account backups, or cross-device sync.
- Vector export clips to the current viewport and does not include canvas controls, context menus, or connection handles.
- Docker deployment remains optional and single-node; production still requires real secrets, SMTP configuration, and a TLS reverse proxy.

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

First release of the cloud-deployable multi-account Branch Chat web application.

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

- The deployment is single-node and does not support horizontal multi-instance scaling.
- Development email preview and private model URL settings are forced off in production.
