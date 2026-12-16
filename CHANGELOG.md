# Changelog

All notable changes to Branch Chat are documented in this file.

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
