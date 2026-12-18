# Engineering Collaboration and Commit Standards

[简体中文](./AGENTS.md) | English

This document applies to all code, configuration, test, and documentation changes in this repository. When a human or Agent performs engineering work, read this document first and use it as the default rule for commits, review, and acceptance.

## 0. Rule Priority

1. The current user's explicit instructions have the highest priority.
2. This document governs engineering practice, commit granularity, and the quality baseline.
3. [PRD.en.md](./PRD.en.md) is the source of product behavior and acceptance criteria.
4. Existing code style, module boundaries, and test patterns take precedence over personal preference.

If product requirements, existing code, and this document conflict, first point out the conflict and impact; do not silently choose the easier option. When there is no explicit requirement, choose the smaller, reversible change that is consistent with existing patterns.

---

## 1. Basic Working Principles

### 1.1 Understand Before Modifying

- Read the relevant code, tests, configuration, PRD clauses, and recent commit history before modifying anything.
- Confirm the current behavior, call chain, data boundaries, and existing tests before deciding what to change.
- When uncertain, check code and documentation first; do not invent new structures from scratch.
- When requirements are ambiguous but non-blocking, adopt a conservative assumption and state it clearly in the final summary; stop and ask only when product behavior or data safety is affected.

### 1.2 Minimal Change Principle

- Change only the files and behavior required to complete the current goal.
- Do not refactor unrelated code, rename things, bulk-format, or upgrade unrelated dependencies along the way.
- Do not introduce abstractions, configuration options, or compatibility layers prepared only for possible future use.
- Prefer reusing existing components, utility functions, error models, data-access patterns, and test helpers.
- Do not delete code that appears unused unless it is confirmed to have no callers, no migration value, and is directly related to the current task.
- If the change scope must expand, state the reason and the constraint that prevents reducing it in the commit body or PR description.

### 1.3 Protect the User and Existing Work

- The worktree may contain uncommitted changes. Do not revert, overwrite, reorder, or clean up changes that are not part of the current task.
- Do not run `git reset --hard`, `git checkout --`, force-push, or delete branches without explicit authorization.
- Stage only files related to the current task; inspect the staged diff before committing to ensure no unrelated files are included.
- Do not automatically create commits, modify history, amend, rebase, or push unless the user explicitly requests it.

### 1.4 Requirement Traceability

- Every feature, fix, or refactor should map to a PRD FR/AC, issue, task description, or explicit engineering goal.
- State the corresponding requirement or acceptance item in the commit message, for example `Refs: PRD FR-9.4, AC-26`.
- Do not implement unrequested functionality. Record future opportunities as suggestions rather than mixing them into the current change.

---

## 2. Commit Granularity and Module Boundaries

### 2.1 One Purpose per Commit

A commit must have one clear, single purpose:

- One feature increment
- One bug fix
- One pure refactor
- One set of tests serving only one module
- One documentation or infrastructure change

Mixing the following in one commit is forbidden:

- Feature development and unrelated refactoring
- Bug fixes and bulk formatting
- Business logic and dependency upgrades
- UI redesigns and data migrations
- Incidental changes across multiple unrelated modules
- Debug code, temporary switches, or unfinished TODOs

### 2.2 One Module per Commit

Here, "module" means a cohesive code ownership boundary, not a single file or the entire application. Common module examples:

- `auth`: registration, login, sessions, passwords, and account security
- `accounts`: account profile, account deletion, and account-level settings
- `admin`: admin login, admin permissions, model grant auditing, and admin entry points
- `threads`: thread list, thread lifecycle, and access control
- `canvas`: canvas rendering, layout, selection, and view navigation
- `conversation`: node creation, per-node model selection, model snapshots, generation state, streaming display, and retries
- `merge`: multi-select sources, source ordering, merge model selection, context packets, and merge nodes
- `context`: ancestor chains, source structure, token budgets, and context previews
- `export`: Markdown, summaries, account data backup, and import
- `model-config`: user-owned model configuration, key custody, and connection testing
- `model-catalog`: system models, admin-granted models, availability scope, enable/disable controls, and model catalog
- `api`: HTTP/interface layer and request validation
- `persistence`: database schema, migrations, and data access
- `jobs`: server-side generation jobs, cancellation, and state recovery
- `infra`: deployment, containers, gateways, email, key management, and runtime configuration

Once formal code exists, the actual directory-to-module mapping must be documented in the architecture document. A commit may include implementation, tests, and necessary small documentation updates for the same module, but must not modify two modules at once.

### 2.3 Cross-Module Requirements Must Be Split into Commits

If a requirement naturally spans multiple modules, split it into independently reviewable commits in dependency order instead of one large commit. For example, adding "account-level thread isolation" can be split as:

1. `feat(persistence): add account ownership to thread records`
2. `feat(api): scope thread queries to the authenticated account`
3. `test(api): cover cross-account thread access`
4. `feat(threads): show only current account threads in the workspace`

Splitting principles:

- Define stable data or interface contracts first, then implement callers.
- Each intermediate commit should keep the project buildable, typecheckable, and existing tests runnable where possible.
- If a commit cannot yet deliver a complete user flow, state which layer it completes and which commit will wire it in.
- Do not use "make a small change in another module along the way" to avoid splitting. Temporary cross-module compatibility should use explicit transition interfaces and be removed in a later commit.

### 2.4 Control Change Size

- Use "a reviewer can understand the entire change in one review context" as the standard.
- For a single commit, keep non-generated code changes within roughly 400 lines and focused on a small set of related files.
- Above roughly 500 lines, prefer splitting further; if the change is mechanical, generated, a migration, or an atomic protocol change that cannot be split, explain why in the commit body.
- Lockfiles, generated code, and formatting results produced by the same dependency or build change may stay in that module's commit; do not use this as an opportunity to include other code changes.

### 2.5 Pre-Commit Checks

Before committing, complete the following:

1. Check `git status` and confirm only expected files are present.
2. Review the full diff and confirm there is no unrelated refactoring, debug output, temporary secret, or commented-out code.
3. Confirm the commit belongs to one module and one logical purpose.
4. Run tests, type checks, and lint directly related to the change.
5. Check that the commit message follows the template in the next section.
6. If any check was not run, state the reason truthfully in the commit body and final summary.

---

## 3. Commit Message Standards

### 3.1 Title Format

Use Conventional Commits:

```text
<type>(<scope>): <summary>
```

- Use the following `type` values: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `build`, `ci`, `perf`, `security`.
- Use the actual module name for `scope`, such as `auth`, `admin`, `threads`, `canvas`, `merge`, `export`, `model-config`, `model-catalog`, `api`, `persistence`, `jobs`, `infra`.
- Write `summary` in the imperative mood and describe what changed; do not end it with a period, and keep it to 72 characters or fewer where possible.
- Do not use titles that fail to express intent, such as `WIP`, `update`, `fix bug`, `changes`, or `misc`.
- Write commit titles and bodies entirely in English; keep code identifiers, commands, paths, and proper nouns unchanged.

### 3.2 Required Body Content

Every commit must include a body. Write the body in the following sections. Sections without content may be omitted, but `Why`, `What`, and `Validation` are required:

```text
<type>(<scope>): <summary>

Why:
- Explain the problem, trigger, or product goal.

What:
- Describe what changed and why the scope is limited to these files.

Behavior:
- Describe user-visible, API, or data behavior changes.
- Write "No user-visible behavior change" when none.

Validation:
- List commands actually run and their results.
- Mark checks not run as "Not run" with the reason.

Risks:
- Describe compatibility, migration, rollback, or security risks; use "Low risk" with a brief reason when none.

Refs:
- PRD FR/AC, issue, design document, or ADR reference.
```

Body requirements:

- Explain why the change is needed; do not merely restate the diff.
- State key tradeoffs, especially what was intentionally left out to keep the change minimal.
- Provide concrete validation evidence. Do not describe unexecuted tests as something that "should pass".
- When interfaces, databases, account permissions, or export formats are involved, describe compatibility and rollback.
- Use a `BREAKING CHANGE:` footer for breaking changes and describe the migration path.

### 3.3 Examples

Good example:

```text
feat(api): scope thread queries to the authenticated account

Why:
- Accounts must isolate personal workspaces on the server instead of relying on hidden UI.
- Authentication alone does not prevent access to another account's thread by object ID.

What:
- Derive the account ID from the server session in thread read and write paths.
- Ignore client-supplied owner fields and add cross-account access tests.
- Leave canvas and thread presentation unchanged; the threads UI commit will wire this in.

Behavior:
- Account A receives an inaccessible response for Account B's thread without leaking object content.
- Cross-device reads within the same account return the existing thread data.

Validation:
- `pnpm test -- api/threads`: passed
- `pnpm typecheck`: passed
- `pnpm lint`: passed

Risks:
- Depends on the existing authentication middleware; migrating legacy ownerless data is outside this commit.

Refs:
- PRD FR-9.4, AC-26
```

Unacceptable example:

```text
feat: update auth and fix some bugs
```

This example modifies multiple modules at once, does not reveal the motivation, has no behavior description or validation evidence, and does not map to a requirement.

### 3.4 Keep Commit History Readable

- Do not leave `fixup!`, `squash!`, or temporary placeholder commits in the final history.
- Preserve atomic commit history unless the user or repository explicitly requests a squash.
- When correcting the previous unpushed commit, amend only within the scope of history changes the user has authorized; never rewrite shared history without authorization.
- Do not retain a "fix a mistake from the previous commit" commit in long-term history; organize it into a complete atomic commit where safe.

---

## 4. Branches and Pull Requests

### 4.1 Branch Naming

- Feature: `feat/<short-scope>`
- Fix: `fix/<short-scope>`
- Refactor: `refactor/<short-scope>`
- Security fix: `security/<short-scope>`
- Documentation or engineering: `docs/<short-scope>`, `chore/<short-scope>`

Use lowercase kebab-case for branch names. Do not include personal information, stacked dates, or vague numbers.

### 4.2 PR Content

A PR should focus on one complete, reviewable goal and may contain multiple single-module commits. The PR description must include at least:

1. Background and goal
2. Corresponding PRD FR/AC or issue
3. Change summary
4. Commit list grouped by module
5. User-visible behavior changes
6. Validation commands and results
7. Data migration, compatibility, and rollback notes
8. Known risks and uncovered items
9. Before-and-after screenshots or recordings for UI changes

Reviewers should be able to read the PR in commit order without guessing module boundaries from a large diff.

---

## 5. Code and Documentation Quality

### 5.1 Code Style

- Follow the repository's existing formatting and lint rules; do not introduce a second style.
- Use names that express intent and avoid meaningless abbreviations, numbers, or generic names.
- Keep functions focused on a single responsibility; extract an abstraction only when repeated behavior has the same semantics.
- Comments should explain why and important constraints, not restate the code itself.
- Do not keep commented-out code, debug output, temporary mocks, or TODOs unrelated to a task.
- If a TODO is truly necessary, include the task ID, trigger condition, and follow-up handling.
- Default to ASCII; when an existing file uses Chinese or Unicode, continue using its existing character set.

### 5.2 Dependencies and Configuration

- Before adding a dependency, first confirm whether existing repository implementations or standard capabilities are sufficient.
- When adding a dependency, explain its purpose, maintenance status, security risk, and why existing options cannot be reused in the commit body.
- Do not upgrade dependencies unrelated to the current task.
- Do not commit secrets, tokens, real email addresses, internal addresses, or production data to the repository, test fixtures, or example configuration.

### 5.3 Documentation

- The PRD records only product goals, behavior, boundaries, and acceptance criteria; do not add implementation details.
- Long-lived engineering decisions such as architecture, database, authentication, task queues, and synchronization conflict strategies belong in ADRs.
- Update API contracts, data migrations, deployment variables, and operational procedures alongside related changes.
- Every documentation change must update both the Chinese and English versions in the same commit (for example, `PRD.md` and `PRD.en.md`, `README.md` and `README.en.md`, or `AGENTS.md` and `AGENTS.en.md`); submitting only one language is forbidden.
- New documentation must provide both Chinese and English versions with mutually linked language-switch entries at the top; do not submit or declare completion when either language is missing.
- Changes to this file must use a separate `docs` commit and must not be mixed with business code.

---

## 6. Testing and Verification

### 6.1 Minimum Requirements

- Behavior changes must have corresponding tests; when no test infrastructure exists, first add a minimal viable testing capability rather than relying on manual verification long term.
- For bug fixes, write a test that reproduces the issue first, then fix it and confirm the test changes from failing to passing.
- Before refactoring, confirm that existing tests cover critical behavior; do not change external behavior during the refactor.
- Do not delete, skip, or weaken failing tests to make pipelines pass. If an assertion must be adjusted, explain in the commit body why the old assertion no longer represents correct behavior.
- Test data must not contain real user data, real email addresses, real secrets, or production identifiers.

### 6.2 High-Risk Areas That Must Be Covered

The following changes require stricter tests than ordinary changes:

- Account registration, login, logout, password recovery, email verification, and account deletion
- Session expiration, permission checks, and cross-account data isolation
- Administrator model configuration, per-user grants, grant revocation, and administrator permission boundaries
- Per-node model selection, model snapshots, model disabling, and historical readability after grant revocation
- Secret isolation, masking, and log redaction for system models, administrator-granted models, and user-owned models
- Generation job submission, cancellation, retries, idempotency, and failure recovery
- Merge source convergence, source ordering, nested merges, and context assembly
- Import and export, data replacement, schema migrations, and rollback
- Any operation that deletes, overwrites, or bulk-modifies data

### 6.3 Verification Order

1. Run the unit or component tests closest to the change.
2. Run integration tests for affected modules.
3. Run type checks and lint.
4. When changing shared contracts, databases, or authentication, run the relevant full test suites and build.
5. For UI changes, manually verify key flows in a desktop viewport and check loading, empty, error, offline, unauthorized, and disabled states.

The final summary must state the commands actually run and their results; explicitly state any checks that were not run.

---

## 7. Cloud, Account, and Security Baseline

This application is a cloud-deployable multi-account system. The following rules are non-negotiable security baselines.

### 7.1 Authentication and Accounts

- Except for the public registration, login, email verification, and password recovery entry points, all business endpoints must verify authentication on the server.
- Frontend route guards are for user experience only and must not be used as access control.
- Passwords must be stored using a proven modern password hashing algorithm; plaintext, reversible encryption, and custom hashing are forbidden.
- Login sessions must support expiration, invalidation on logout, and re-verification for sensitive operations.
- Email verification, password recovery, and sensitive-operation tokens must be single-use, time-limited, unpredictable, and rate-limited.
- Authentication errors must not leak information such as whether an email address exists that could enable account enumeration.
- Administrator accounts are initialized at deployment, and the administrator entry point is separate from the ordinary user entry point; administrator permissions must be verified item by item on the server and must not rely on hidden frontend entry points.

### 7.2 Account Isolation

- Threads, nodes, source relationships, exports, and user-owned model configurations must belong to exactly one account.
- System models, administrator-granted models, and grant relationships are maintained independently by the server and must not be disguised as any user's data.
- Data access must derive the account ID from the server session; never trust client-supplied `ownerId`, `accountId`, or equivalent fields.
- Every read, update, delete, export, and search query must be scoped to the account.
- When another account's resource is accessed, return an unauthorized or not-found response without including any fragment of the other account's data.
- Administrator permissions are limited to the model catalog, per-user grants, enable/disable controls, secret replacement, and necessary account lookup; administrators must not read user thread content or user-owned model secrets through the admin console or APIs.
- Administrator operations must pass independent permission checks and record audit metadata; ordinary user endpoints must not accept administrator privileges to bypass account isolation.

### 7.3 Secrets and Sensitive Information

- Secrets for system models, administrator-granted models, and user-owned models may only be used and stored on the server and must never be returned to the browser in plaintext after saving; the admin console must not return user-owned model secrets either.
- System/administrator model secrets and user-owned model secrets must be isolated by source; authorization checks do not replace secret access boundaries.
- Secrets must be encrypted at rest; encryption keys must come from the deployment environment or a key management service and must not enter the repository.
- Logs, error reports, analytics events, export files, account backups, and user secret views in the admin console must not contain model secrets, login credentials, session cookies, or password reset tokens.
- Debug logs must not record complete prompts, responses, or private user data; when investigation is required, use truncation, redaction, and an explicit temporary switch.
- Tests, examples, and screenshots must not use real secrets or real account data.
- User backups must not contain any model secrets; importing a backup must not overwrite system models, administrator grant relationships, or current secrets.

### 7.4 API and Input Security

- Validate the type, length, range, and business constraints of all input on the server; do not rely on frontend validation alone.
- Prevent common web attacks: SQL/NoSQL injection, XSS, CSRF, SSRF, open redirects, and unsafe deserialization.
- Markdown rendering must sanitize dangerous HTML, scripts, and event attributes.
- Model service URLs and imported files must be strictly validated with limits on protocols, target addresses, file size, and parsing depth to prevent SSRF and resource exhaustion.
- Expensive operations such as login, email delivery, model calls, and exports must be rate-limited and provide clear error feedback.
- Configure cookies, CORS, CSP, security response headers, and transport encryption correctly for the deployment environment.

### 7.5 Generation Jobs and Billing Security

- Clients must not directly determine system/administrator model pricing, authorization scope, token usage, final status, or account ownership; user-owned model configurations must be validated by the server before saving.
- Submit, stop, and retry endpoints must prevent duplicate clicks and duplicate requests to avoid creating duplicate jobs or duplicate billing.
- Generation job state transitions must be validated by the server; for example, a completed job must not be rewritten to generating by the client.
- Job cancellation and timeouts must be traceable; when partial content is retained after failure, an incomplete node must not be exposed as a parent node that can be continued.
- Before calling a third-party model, revalidate account permissions, whether the selected model is available to the current user (system/administrator-granted/user-owned), whether the model is enabled, node model rules, and the context budget.
- Every node must store the actual model snapshot confirmed by the server; disabling a model or revoking a grant must not rewrite completed nodes.

---

## 8. Data, APIs, and Migrations

- User threads, nodes, and user-owned model configurations must have explicit account ownership, unique identifiers, status, creation time, and update time; system models, administrator-granted models, and grant relationships must be modeled independently.
- Client-supplied node status, depth, source order, and token usage are intent only; the server must validate or calculate the final values.
- Nodes must store the actual model snapshot (model identifier, source, display name, context window, and maximum output parameters); model configuration changes must not write back to completed nodes.
- Model availability must be recalculated by the server on submission and retry; disabling a model or revoking a grant affects only new calls and not completed nodes.
- Database schema changes must use versioned migrations; do not manually alter tables in production.
- Destructive migrations must provide backup, rollback, or forward-compatibility options and be described in the PR.
- Write operations involving multiple objects must be atomic; failures must not leave half-written parent-child relationships or partial imports.
- Use version numbers, update times, or equivalent mechanisms to detect concurrent modification conflicts; do not silently overwrite newer data from another device.
- API errors must use stable machine-readable error codes and user-understandable messages; do not return internal exception stacks directly to clients.
- Prefer backward-compatible API contract changes; when a breaking change is required, document `BREAKING CHANGE` and migration steps.
- Administrator endpoints and ordinary user endpoints must authenticate separately; administrator endpoints must not reuse ordinary user data access paths to bypass account isolation.
- Imported data must first pass structure, version, reference, account ownership, and cycle checks, then be replaced in a transaction; on failure, keep the original data unchanged.

---

## 9. Frontend and Interaction Quality

- Every asynchronous page and operation must account for loading, empty, error, offline, unauthorized, and disabled states.
- Do not disguise optimistic updates as server success; roll back or explicitly mark data as unsaved on failure.
- Block operations requiring server writes while the network is disconnected, preserve page drafts, and require user confirmation to submit after recovery.
- Conflicts across multiple devices for the same account must show an actionable prompt and must not be silently overwritten.
- Account pages must not flash any business data while unauthenticated.
- Model selectors must display the model source and availability status; refresh the context budget after switching models, and unavailable models must not be submittable.
- Node inspectors must display the actual model and source used by that node; the admin console and ordinary user canvas must remain separate, and the admin console must not display user thread content or user-owned model secrets.
- All buttons, icons, and forms must have understandable states and accessible names; state must not be conveyed by color alone.
- Text must not overflow, overlap, or cause layout shifts in common desktop viewports; fixed-format controls must use stable dimensions.
- Markdown in responses must be rendered read-only with sanitization, and copying must preserve the original text.

---

## 10. Definition of Done

Before declaring a task complete, confirm each item:

- [ ] The change maps to a clear requirement or defect and does not implement extra functionality.
- [ ] The relevant code, tests, and PRD clauses have been read.
- [ ] The minimal change principle was followed, with no unrelated refactoring, formatting, or dependency changes.
- [ ] Each commit covers one module and one logical purpose and includes a detailed English commit log.
- [ ] New or modified behavior has tests, and bug fixes have regression tests.
- [ ] Relevant tests, type checks, and lint were run; any unrun checks have a stated reason.
- [ ] Account isolation, permissions, secret redaction, and input validation were checked.
- [ ] Administrator permissions, model grants, node model snapshots, and model secret isolation were checked.
- [ ] Loading, empty, error, offline, unauthorized, and conflict states were checked.
- [ ] Data migrations, export formats, or API changes include compatibility and rollback notes.
- [ ] Documentation, ADRs, or deployment configuration were updated as needed; every documentation change was synchronized across Chinese and English, and new documents include bidirectional language-switch links.
- [ ] Release tasks created an annotated release tag, and the tagged release commit includes the release note for that version.
- [ ] There is no debug code, temporary secret, real user data, or task-unrelated TODO.
- [ ] Existing uncommitted user changes were not overwritten or reverted.
- [ ] The final summary includes the change summary, validation results, and remaining risks.

---

## 11. Agent Execution Conventions

- Before starting modifications, state the scope being inspected and the expected changes.
- Use patches for edits instead of replacing an entire file for a small change.
- When implementation spans modules, list the split plan first and organize changes into single-module commits.
- Do not automatically commit, push, or rewrite history unless the user explicitly requests it.
- Do not claim unexecuted tests passed, and do not hide failures or limitations.
- When existing code conflicts with the PRD, point out the difference first; if it is within the current task scope, fix it according to the PRD and record the corresponding AC.
- When a security risk is found, do not write an insecure implementation even if it is outside the surface requirement; state the minimal correction scope required.

---

## 12. Release and Tag Standards

- Every formal release must create a release tag named `v<major>.<minor>.<patch>` (for example `v0.1.2`), matching `package.json`, the workspace package versions, and the default image tag in `compose.yaml`.
- A release tag must be an annotated tag that points to the release commit for that version; the first line of the tag message is `Branch Chat vX.Y.Z`, followed by the release note summary for that version.
- The release commit must carry the release note for its version: in the same commit, add the dated `CHANGELOG.md` entry (`## [X.Y.Z] - YYYY-MM-DD` with Highlights, Validation, and Notes), update the current release version in both README.md and README.en.md, and state the version and release note summary in the `What` and `Behavior` sections of the commit body.
- A release commit has releasing that version as its single purpose. It may include the version number, the default image tag in `compose.yaml`, `CHANGELOG.md`, and the README version markers as an explicit exception to sections 2.1, 2.2, and 5.3; a tag must not point to a commit that only changes version numbers or only changes documentation.
- The release note must truthfully record user-visible changes, validation commands actually run with their results, compatibility notes, and known limitations; unexecuted checks must not be claimed.
- Before releasing, run `pnpm validate` plus the Docker build or smoke checks that match the release scope, and record the actual results in the release note and the commit body `Validation` section.
- Push the tag together with the release (`git push origin vX.Y.Z`); pushing only the branch does not complete a release.
- Published release tags must not be moved, deleted, or overwritten; publish a new patch version to correct a release.
- Do not create or push a release tag unless the user explicitly requests it.
