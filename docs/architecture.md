# Branch Chat Architecture

This document maps the application architecture to the repository and to the engineering rules in [AGENTS.md](../AGENTS.md). Product behavior remains defined by [PRD.md](../PRD.md).

## Runtime Topology

```text
Browser (React SPA)
  |  same-origin HTTP + SSE
  v
Express 5 API (Node 22)
  |- auth / accounts / admin
  |- model catalog / user model config
  |- threads / conversation / merge / context / export
  |- in-process generation jobs
  |- email sender (console or SMTP)
  `- SQLite database (persistent volume)
```

In production, Express serves `apps/web/dist` and all `/api/*` routes from the same origin. In development, Vite serves the web app on port 5173 and proxies `/api` to the server on port 3001.

## Package Boundaries

- `packages/shared`: types, Zod schemas, budget helpers, context tree types, and constants that both server and web need. It must not import server-only modules.
- `apps/server`: domain services, SQLite migrations, HTTP routes, job runner, model client, encryption, email, and integration tests.
- `apps/web`: route pages, workspace UI, canvas, outline, inspector, merge panel, settings, admin UI, and component tests.

Server modules own their data access and business rules. HTTP wiring lives in `apps/server/src/modules/api` so route registration remains a separate, reviewable commit from domain logic. Web route wiring lives in `apps/web/src/modules/shell`.

## Database Schema

The initial migration creates these tables:

| Table | Purpose |
|---|---|
| `schema_migrations` | Applied migration versions |
| `users` | Account identity, password hash, role, verification timestamp, version |
| `sessions` | Hashed session tokens, CSRF token, expiry, account reference |
| `email_tokens` | Hashed one-time verification and password-reset tokens |
| `user_settings` | Default model reference and account-level product settings |
| `threads` | Account-owned conversation canvases with optimistic version |
| `nodes` | Questions, answers, status, model snapshot, usage, cost, version |
| `node_sources` | Ordered merge sources for merge nodes |
| `generation_jobs` | Durable job state, partial answer, cancellation, error |
| `model_configs` | System, admin-granted, and user-owned model definitions |
| `model_grants` | User-specific access to admin-granted models |
| `audit_logs` | Admin action metadata without secrets or conversation content |

Important constraints:

- `threads.user_id` and `nodes.user_id` enforce account ownership.
- A partial unique index allows at most one `generating` node per thread.
- `node_sources` has a unique `(node_id, position)` and `(node_id, source_node_id)` pair.
- A merge node has no `parent_id`; a thread may contain multiple normal root nodes with no `parent_id`; other normal nodes require one. Root nodes in the same thread are independent and have no edges between them.
- Foreign keys are enabled on every SQLite connection.

## Context Model

The context builder returns a tree of entries:

```ts
type ContextEntry =
  | { kind: 'node'; nodeId: string }
  | {
      kind: 'merge';
      nodeId: string;
      common: ContextEntry[];
      sources: Array<{ sourceNodeId: string; entries: ContextEntry[] }>;
    };
```

- For a normal node, the context is the parent context followed by the node.
- For a merge node, common ancestors are computed as the intersection of all source context sets. Common entries appear once, then each source's unique entries in user-selected order, then the merge node itself.
- Nested merge entries remain nested. Flattening only happens at the presentation boundary with explicit numbering.
- Excluded sibling branches are computed from children of context nodes that are not in the context, with subtree counts.
- The same tree drives preview, prompt assembly, Markdown export, subtree export, and summaries.

## Generation Flow

1. Client submits a question with a model reference.
2. Server validates session, verified email, thread ownership, parent/source status, thread generation lock, model availability, question length, and context budget.
3. Server inserts the node, merge sources (when applicable), and job in one transaction.
4. Server starts the job asynchronously and returns the node immediately.
5. The job streams tokens from the OpenAI-compatible client, persists partial content, and broadcasts events to SSE subscribers.
6. On completion, stop, failure, or startup recovery, the node and job transition together in one transaction.

## Cloud Synchronization and Offline Behavior

- The server is authoritative for threads, nodes, generation state, models, and account settings.
- Browser queries refetch on window focus and network reconnect even when cached data is still inside the stale window. This keeps another device's changes visible after a refresh or refocus without requiring a general realtime channel.
- An open thread subscribes to Server-Sent Events. The server sends a full snapshot on initial connection and reconnect, streams job progress events, and sends a final snapshot when a job leaves the active state.
- Canvas node positions and sizes are browser-local view preferences stored in `localStorage` per thread. They do not modify server conversation data, enter exports or backups, or sync across devices.
- Current-viewport SVG and PDF export runs entirely in the browser from the current layout and viewport, clips output to the visible canvas area, and never writes server data or changes selection and stored layout preferences.
- When the browser is offline, mutating controls are disabled and current in-page drafts are retained. Reconnection does not submit drafts automatically; the user submits them explicitly.
- Mutations include the client's object version. Stale writes return `409 VERSION_CONFLICT` and prompt the user to refresh instead of overwriting newer server data.

## Security Boundaries

- User APIs always scope queries by `session.userId`.
- Admin APIs only expose model catalog, grants, account search metadata, and audit logs.
- Model keys are encrypted with AES-256-GCM and never serialized to clients.
- Mutating requests require the per-session CSRF token.
- Model URLs are validated against SSRF rules before every call.
- Markdown rendering uses sanitized React Markdown with raw HTML disabled.
- Logs contain request metadata and error codes, not prompts, answers, cookies, or keys.

## Deployment

The current deployment is a single Node 22 service with a persistent volume. Build the web and server packages with `pnpm build`, then run the server with `NODE_ENV=production pnpm start`, or build and run the optional multi-stage image defined by `Dockerfile` and `compose.yaml`. Express serves the built web assets and `/api/*` from the same origin.

The Docker image builds the web and server packages, installs only the server production dependencies, runs as the non-root `node` user, exposes port 3001, and checks `/api/health`. Compose requires the production environment values and mounts the named `branch-chat-data` volume at `/data`. Docker remains optional for local development and does not change the single-node SQLite constraints below.

Required production settings are documented in `.env.example` and the README. The key operational constraints are:

- Set `DATABASE_PATH` to a file on the persistent volume, for example `/data/branch-chat.sqlite`.
- Set `APP_ORIGIN` to the public HTTPS origin, keep `APP_ENCRYPTION_KEY` stable, and use SMTP for email delivery.
- Terminate TLS at a reverse proxy and forward `X-Forwarded-*` headers; production enables `trust proxy`.
- Use `/api/health` for liveness checks and back up the persistent volume.
- Set `WEB_DIST_PATH` only when the built web assets are stored outside the default `apps/web/dist` location.
- Multi-instance deployment requires the future PostgreSQL adapter and a shared job coordinator, which are outside the current scope. In-process jobs left active across a restart are marked `interrupted` with partial content retained.
