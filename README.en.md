# Branch Chat

[简体中文](./README.md) | English

A cloud AI conversation canvas for deep exploration. Users can continue branching from any completed node, explicitly merge multiple exploration paths when needed, and freely choose a model for each node.

## Project Status

- Product requirements: complete, currently at [PRD v0.6.0](./PRD.en.md)
- Release version: [v0.2.0](./CHANGELOG.md) (multi-root canvases, outline collapse, vector export, and brand icon)
- Engineering implementation: core features, automated tests, production build, and the cloud single-node deployment baseline are complete
- Architecture decision: [ADR-0001](./docs/adr/0001-architecture.md)
- Architecture overview: [docs/architecture.md](./docs/architecture.md)
- Engineering standards: [AGENTS.en.md](./AGENTS.en.md)

## Tech Stack

- pnpm workspace + TypeScript 5.9
- Web: React 19, Vite 8, React Router 6, TanStack Query 5, React Flow 13, React Markdown, Lucide
- Server: Node.js 22, Express 5, SQLite (better-sqlite3), Zod, Nodemailer
- Testing: Vitest, Testing Library, Supertest

## Local Development

### Requirements

- Node.js 22 or newer
- pnpm 11.25 (can be enabled with `corepack enable`)
- A local compiler toolchain required by `better-sqlite3` when no prebuilt binary is available

### Start

```bash
pnpm install
cp .env.example apps/server/.env
openssl rand -base64 32
```

Fill the generated random value into `APP_ENCRYPTION_KEY` in `apps/server/.env`, and set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to strong credentials. Development defaults to `EMAIL_DELIVERY_MODE=console` and `ALLOW_DEV_EMAIL_PREVIEW=true`, so registration and password reset pages display development verification links directly.

```bash
pnpm dev
```

- Web: <http://localhost:5173>
- API: <http://localhost:3001>
- Health check: <http://localhost:3001/api/health>
- Default SQLite file: `apps/server/data/branch-chat.sqlite` (controlled by `DATABASE_PATH`)

## Validation Commands

```bash
pnpm validate
```

`pnpm validate` sequentially runs TypeScript type checking, ESLint, commit-message validator script tests, server tests, web tests, and the production build. You can also run them individually:

```bash
pnpm typecheck
pnpm lint
pnpm test:server
pnpm test:web
pnpm test:scripts
pnpm build
```

## Cloud Deployment

The current version uses a single Node process deployment: in production mode, Express serves both `/api/*` and the built Web static assets, and the SQLite data file is stored on a persistent volume. The current version does not support horizontal scaling across multiple instances; multi-instance support requires a future PostgreSQL adapter and shared job coordination mechanism.

### Docker Compose Deployment (Optional)

The repository provides a multi-stage production image and Compose configuration for deployment on a single machine with Docker installed. The image runs as the non-root `node` user, persists SQLite data to `/data`, and uses `/api/health` for health checks.

```bash
cp .env.docker.example .env
openssl rand -base64 32
```

Fill the generated random value into `APP_ENCRYPTION_KEY` in `.env`, and replace placeholder settings such as `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `APP_ORIGIN`, `EMAIL_FROM`, and `SMTP_*`. `.env` is ignored by Git; do not commit real secrets. In production, keep `SESSION_COOKIE_SECURE=true` and use a reverse proxy in front of the application to terminate TLS and forward `X-Forwarded-*` headers.

```bash
docker compose up -d --build
docker compose ps
curl http://localhost:3001/api/health
docker compose logs -f branch-chat
```

Stop and remove the container while preserving the data volume:

```bash
docker compose down
```

The named volume `branch-chat-data` stores `/data/branch-chat.sqlite`. Do not run `docker compose down -v` unless you are certain the data is no longer needed. When upgrading the image, run `docker compose up -d --build` again; the single-node SQLite constraint remains, so do not start multiple application instances against the same data volume.

### Direct Node Deployment

```bash
pnpm install --frozen-lockfile
pnpm build
NODE_ENV=production pnpm start
```

Production requires at least the following variables; see [.env.example](./.env.example) for the template:

| Variable | Production Requirement |
|---|---|
| `NODE_ENV` | Must be `production` |
| `PORT` | Server listening port, default `3001` |
| `DATABASE_PATH` | Points to a persistent volume, for example `/data/branch-chat.sqlite` |
| `APP_ORIGIN` | Public HTTPS origin, for example `https://chat.example.com` |
| `SESSION_COOKIE_SECURE` | `true` |
| `SESSION_TTL_DAYS` | Login session lifetime in days, default `30` |
| `APP_ENCRYPTION_KEY` | A 32-byte base64 or 64-character hexadecimal key that must remain stable |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Administrator account and strong password initialized at deployment; store them in a secret manager |
| `EMAIL_DELIVERY_MODE` | `smtp` |
| `SMTP_HOST`, etc. | Working SMTP delivery configuration and `EMAIL_FROM` |

Deployment notes:

- Use a reverse proxy to terminate TLS and forward `X-Forwarded-*` headers to the application; production mode enables `trust proxy`.
- Changing `APP_ENCRYPTION_KEY` makes stored model secrets undecryptable; re-enter the affected model secrets before rotating the key.
- `ALLOW_DEV_EMAIL_PREVIEW` and `ALLOW_PRIVATE_MODEL_URLS` are forced off in production.
- Use `/api/health` for liveness checks and regularly back up the persistent volume.
- When the process restarts, unfinished generation jobs are marked "interrupted"; partial content already generated is retained, and users can retry from the original node.

## Product Overview

Branch Chat is a cloud-deployable, multi-account web application. Each account has an isolated personal workspace, with data stored in the cloud and synchronized across devices.

The core model is a directed acyclic conversation graph rather than a linear chat history:

- A canvas can have one or more root nodes, each created directly by a user question.
- Any completed node can be continued with a new question to create a new branch.
- The original question and answer of a completed node cannot be modified; only its display title can be changed.
- Multiple completed branches can be explicitly merged into a new node; merges preserve shared context, each source branch, source order, and nested merge structure.
- Only completed nodes can be used as parent nodes, merge sources, or export targets.

## Core Capabilities

| Area | Capability |
|---|---|
| Accounts and workspaces | Email registration, verification, login, logout, password recovery, account deletion, data export, account isolation, and cloud synchronization |
| Nodes and generation | Create multiple root nodes, branching from completed nodes, server-side generation, stop, content retention on failure, and in-place retry |
| Canvas and navigation | Automatic layout, placing new nodes near their parent or sources, node dragging and resizing, edge connection handle dragging across node sides, space-adaptive content with rendered Markdown answers, node context menu, ancestor-chain highlighting, multi-select, box selection, outline view, outline node expand/collapse, and node focusing |
| Explicit merge | At least 2 sources, no upper limit on source count, source ordering, shared context preview, and nested merges |
| Context and budget | Pre-send preview, sibling branch exclusion, token budget, 70% and 90% warnings, and over-budget blocking |
| Model selection | System models, administrator-granted models, and user-owned models; independent model selection per node with the actual model recorded |
| Admin console | Model configuration, system model settings, per-user grants, model enable/disable controls, grant revocation, secret replacement, and operation auditing |
| Export and backup | Current-viewport vector SVG and PDF, current-context Markdown, subtree Markdown, model summaries, and account JSON backup and restore |
| Security and privacy | Account data isolation, least-privilege administrator access, server-side encryption of model secrets, and redaction in logs and exports |

## Key Product Rules

- Users decide how nodes branch, merge, sort, and delete; the system does not impose an upper limit on source count or automatically remove user-selected nodes.
- A canvas can contain multiple independent root nodes; different roots have no edge between them and do not inherit each other's context.
- Deleting a non-leaf node clearly warns about the subtree that will also be deleted and requires user confirmation before execution.
- Model switching affects only new nodes and never rewrites completed nodes; each node stores the actual model and source used.
- After an administrator revokes a model grant or disables a model, historical nodes remain readable and exportable, while new calls must select a currently available model.
- System models and administrator-granted models use server-managed credentials; user-owned models use the user's own keys.
- The admin console must not display user conversation content or user-owned model secrets.
- Submission is blocked when the context budget exceeds the selected model's available input limit; other node management choices have no additional product restrictions.
- Node position, size, edge connection side, and connection handle adjustments are stored per thread in the current browser; they do not modify thread data, exports, or account backups, and they are not synchronized across devices.
- Current-viewport vector exports are generated locally in the browser and clipped to the viewport at export time; they do not change selection, node layout, or cloud data.
- The current version does not support offline editing. When the network is unavailable, prevent server writes and preserve the current page draft; when the page regains focus, refreshes, or the connection recovers, it reads the latest server data.

## Documentation

- [PRD.en.md](./PRD.en.md): product goals, scope, interactions, rules, boundaries, and acceptance criteria
- [AGENTS.en.md](./AGENTS.en.md): engineering collaboration, commit granularity, commit logs, testing, security, and Definition of Done
- [docs/architecture.md](./docs/architecture.md): runtime topology, database, context model, generation flow, security boundaries, and deployment
- [docs/adr/0001-architecture.md](./docs/adr/0001-architecture.md): cloud multi-account architecture decision and module directory mapping
- [.env.example](./.env.example): development and production environment variable examples

## Not Included

- Team spaces, real-time multi-user collaboration, comments, and shared read-only links
- Real-time push, offline editing, OAuth/SSO, operations admin consoles beyond model configuration and grants, and detailed audit logs
- Autonomous agent execution, tool calling, web search, knowledge bases, and RAG
- Rich-text editing, and dedicated mobile and tablet layouts
- Editing completed Q&A or regenerating completed answers in place
- Cross-thread references, cross-thread merges, automatic branch recommendations, and two-way chain comparison
- Automatic model routing, model quotas, and billing systems
- Third-party advertising or product behavior analytics
