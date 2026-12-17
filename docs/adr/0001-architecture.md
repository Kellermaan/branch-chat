# ADR-0001: Cloud Multi-Account Architecture

- Status: Accepted
- Date: 2026-12-16
- Scope: Branch Chat

## Context

Branch Chat is a cloud-deployable, multi-account web application. The product requires server-side authentication, strict account isolation, encrypted model credentials, server-side generation jobs that survive page closes, explicit conversation DAGs with merge semantics, export/import, and an admin model catalog.

The initial repository baseline had no application code and the local environment does not include Docker or PostgreSQL. The first delivery must run locally and deploy as a single cloud service with a persistent volume, while keeping the persistence boundary replaceable if multi-instance deployment becomes necessary.

## Decision

### Runtime and repository shape

- Use a pnpm workspace with three packages:
  - `packages/shared`: shared types, Zod request schemas, context types, and pure helpers.
  - `apps/server`: Express 5 API, SQLite persistence, auth, model catalog, jobs, context, merge, export, and admin services.
  - `apps/web`: React 19 + Vite SPA using React Router, TanStack Query, React Flow, React Markdown, and Lucide icons.
- Use TypeScript 5.9 in strict mode across the workspace.
- Use Express 5 with a `createApp()` factory so integration tests can inject a database, email sender, model client, clock, and configuration.
- In production, the server serves the built web assets and the API from the same origin. In development, Vite proxies `/api` to the server.
- Provide an optional multi-stage Docker image and Compose service for single-node production deployment. The image runs as a non-root user, serves the built web assets and `/api/*` on port 3001, checks `/api/health`, and persists SQLite at `/data`; Compose injects required production settings and a named data volume. Docker is not required for local development.

### Persistence

- Use SQLite through `better-sqlite3` for the current single-node deployment.
- Use versioned SQL migrations applied transactionally at startup.
- Store timestamps as ISO-8601 UTC strings.
- Use a single-node deployment with a persistent data volume. The repository boundary and SQL schema are designed so a PostgreSQL adapter can replace SQLite later without changing product contracts.
- Do not require Docker or PostgreSQL to run locally.

### Authentication and account isolation

- Register and log in with email and password. Passwords use Node `crypto.scrypt` with a random per-password salt and a stored parameter record.
- Use server-side sessions identified by a random token stored as a SHA-256 hash. The browser receives an `HttpOnly`, `SameSite=Lax` cookie; `Secure` is enabled in production.
- Issue a per-session CSRF token. Mutating requests must send it in `X-CSRF-Token`.
- Require email verification before creating threads or generating. Verification and password-reset tokens are random, one-time, expiring, and stored hashed.
- Bootstrap the deployment administrator from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Administrators use `/admin` and admin APIs; normal user workspace APIs reject admin sessions and admin APIs reject non-admin sessions.
- Every user-owned query and write derives the account ID from the server session. Client-supplied owner fields are ignored or rejected.
- Sensitive actions (account deletion, password change, model-key write/replacement, backup import, data clear) require the current password.

### Model credentials and availability

- Model sources are `system`, `admin_granted`, and `user`.
- Encrypt API keys at rest with AES-256-GCM using `APP_ENCRYPTION_KEY`. Store only ciphertext, IV, auth tag, and a display mask.
- Never return plaintext keys in API responses, admin views, exports, backups, logs, or error messages.
- Resolve model availability on every submit, retry, preview, summary, and connection test:
  - `system`: enabled model.
  - `admin_granted`: enabled model with an active grant for the authenticated user.
  - `user`: enabled model owned by the authenticated user with a stored key.
- Snapshot the actual model parameters on each node. Disabling a model or revoking a grant affects new calls only.
- Validate model base URLs and block private/loopback/link-local targets unless `ALLOW_PRIVATE_MODEL_URLS=true` for local development. Reject redirects and non-HTTP(S) protocols.

### Conversation graph and merge semantics

- A thread has zero roots when empty and one or more roots otherwise. Normal nodes have zero parents when they are roots; otherwise one parent. Root nodes in the same thread are independent and have no parent-child edges between them. Merge nodes have at least two ordered sources and no single parent.
- Store merge sources in `node_sources` with a zero-based `position`. Source order is part of merge identity.
- Only `completed` nodes can be parents, merge sources, or export targets.
- A node's model snapshot, question, and answer are immutable after completion; only its title is mutable.
- Deleting a node deletes its full descendant closure and any merge nodes that depend on a deleted node, with the full set shown in the confirmation payload.
- Duplicate merge detection uses the ordered source IDs plus the trimmed question. The API returns the existing node and requires `allowDuplicate=true` to create another.

### Context assembly and token budget

- Build context from the DAG, not from a flattened transcript.
- Represent context as a tree of normal-node and merge-node entries. Common ancestors appear once, source groups preserve user order, and nested merge groups remain nested.
- Number nodes in traversal order for preview, Markdown export, and summary citations. Node IDs, timestamps, selection state, and UI metadata never enter model prompts.
- Estimate tokens deterministically: CJK characters count as one token, other non-whitespace characters are divided by four, plus per-message overhead. Label estimates as estimates; prefer provider-returned usage when available.
- Available input budget is `contextWindow - maxOutput`. Budget status is normal below 70%, warning from 70% to below 90%, danger from 90% through 100%, and blocked above 100%.
- The server recomputes context and budget on submit. Client preview is explanatory, not authoritative.

### Generation jobs

- Creating a node and its generation job is atomic. A partial unique index enforces at most one `generating` node per thread.
- Jobs run in the server process after the HTTP request returns. Closing the browser does not cancel them.
- Persist partial answers and status transitions. Stream progress to connected clients through Server-Sent Events; reconnecting clients first receive the current snapshot.
- On server startup, any job left `generating` is marked `interrupted` with its partial answer retained.
- Stop requests set a cancellation flag and abort the upstream request. Retries reuse the same node, revalidate the currently selected model, and reset the answer before streaming the replacement.
- Provider errors are sanitized before storage or response. Full prompts, answers, and keys are not written to normal logs.

### Cloud synchronization and offline behavior

- Server state is authoritative across devices. Browser queries refetch on window focus and network reconnect even inside the configured stale window, so a refresh or refocus converges on the latest account data.
- An open thread receives an initial snapshot and snapshots on reconnect through Server-Sent Events, plus live job progress events while generation is active. General realtime collaboration is not required.
- Offline clients disable server-mutating actions and keep in-page drafts; reconnection leaves submission to the user.
- Version checks reject stale writes with `409 VERSION_CONFLICT` and a refresh prompt.

### Exports, backups, and summaries

- Context and subtree Markdown are generated server-side from the same context and graph builders used for previews.
- Account backup JSON contains threads, nodes, relationships, titles, statuses, model snapshots, usage, settings, and personal model metadata. It excludes keys, sessions, credentials, grants, and admin models.
- Import validates version, shape, references, DAG acyclicity, source counts, and ownership before replacing the account's workspace in one transaction. Multiple roots in one thread are valid. Personal model keys are cleared and must be re-entered.
- Summary generation is an export helper. It is not persisted as a node and never writes back to the canvas.

### Concurrency and API errors

- Threads, nodes, and model configurations carry an integer `version`. Mutations accept the client's version and reject stale writes with `409 VERSION_CONFLICT` instead of silently overwriting.
- API errors use `{ "error": { "code": "...", "message": "...", "details": ... } }` with stable machine-readable codes.
- Authentication errors avoid revealing whether an email exists.

### Email delivery

- Define an `EmailSender` boundary with a console transport for local development and an SMTP transport through Nodemailer for deployment.
- Verification and reset links are not returned by the API unless `ALLOW_DEV_EMAIL_PREVIEW=true` in a non-production environment.

### Testing and verification

- Server unit and integration tests use Vitest and Supertest with temporary SQLite databases and injected fake model/email clients.
- Web component tests use Vitest, Testing Library, and jsdom.
- `pnpm validate` runs typecheck, lint, script tests, both test suites, and production builds. Playwright end-to-end tests are not part of the current toolchain.

## Consequences

- The application can run locally without Docker and deploy either directly on Node 22 or through the optional multi-stage container image with a persistent SQLite volume.
- Horizontal scaling is not supported by the SQLite deployment mode; multi-instance deployment requires the future PostgreSQL adapter and shared job coordination.
- In-process jobs are recovered as `interrupted` after a restart, matching the PRD requirement to preserve partial content and allow retry.
- The context tree and merge model are slightly more complex than a linear transcript, but they make merge semantics, previews, exports, and token budgets consistent.
- Cross-device consistency relies on focus and reconnect refetches plus active-thread SSE snapshots; a general realtime push channel is deferred.

## Module Directory Map

| Module | Server path | Web path |
|---|---|---|
| `auth` | `apps/server/src/modules/auth` | `apps/web/src/modules/auth` |
| `accounts` | `apps/server/src/modules/accounts` | `apps/web/src/modules/settings` |
| `admin` | `apps/server/src/modules/model-catalog` + `apps/server/src/modules/api/routes/admin-models.ts` | `apps/web/src/modules/admin` |
| `model-catalog` | `apps/server/src/modules/model-catalog` | `apps/web/src/modules/models` |
| `model-config` | `apps/server/src/modules/model-config` | `apps/web/src/modules/models` |
| `threads` | `apps/server/src/modules/threads` | `apps/web/src/modules/threads` |
| `conversation` | `apps/server/src/modules/conversation` | `apps/web/src/modules/conversation` |
| `merge` | `apps/server/src/modules/merge` | `apps/web/src/modules/merge` |
| `context` | `apps/server/src/modules/context` | `apps/web/src/modules/context` |
| `export` | `apps/server/src/modules/export` | `apps/web/src/modules/export` |
| `canvas` | none | `apps/web/src/modules/canvas` |
| `jobs` | `apps/server/src/modules/jobs` | `apps/web/src/modules/conversation` |
| `persistence` | `apps/server/src/modules/persistence` | none |
| `api` | `apps/server/src/modules/api` | `apps/web/src/lib` |
| `infra` | `apps/server/src/modules/infra` | `apps/web/src/modules/shell` |

Shared contracts live in `packages/shared/src`. Cross-module wiring is committed in the `api` or `shell` module separately from domain modules.
