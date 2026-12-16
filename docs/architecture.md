# Branch Chat Architecture

This document maps the P0 architecture to the repository and to the engineering rules in [AGENTS.md](../AGENTS.md). Product behavior remains defined by [PRD.md](../PRD.md).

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
- A merge node has no `parent_id`; a normal root has no `parent_id`; other normal nodes require one.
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

## Security Boundaries

- User APIs always scope queries by `session.userId`.
- Admin APIs only expose model catalog, grants, account search metadata, and audit logs.
- Model keys are encrypted with AES-256-GCM and never serialized to clients.
- Mutating requests require the per-session CSRF token.
- Model URLs are validated against SSRF rules before every call.
- Markdown rendering uses sanitized React Markdown with raw HTML disabled.
- Logs contain request metadata and error codes, not prompts, answers, cookies, or keys.

## Deployment

P0 deployment is a single Node service with a persistent volume mounted at `/data` and `DATABASE_PATH=/data/branch-chat.sqlite`. Required environment variables are documented in `.env.example` and the README. Multi-instance deployment requires the PostgreSQL adapter and a shared job coordinator, which are outside P0.
