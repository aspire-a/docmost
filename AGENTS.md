# AGENTS.md

## Project Snapshot
- Docmost is an open-source collaborative wiki and documentation app.
- This checkout is a TypeScript monorepo using pnpm workspaces and Nx.
- Main apps/packages: `apps/client` frontend, `apps/server` backend, `packages/editor-ext` editor extensions.
- Verified stack: React + Vite + Mantine client, NestJS/Fastify server, PostgreSQL + Redis/Valkey, Kysely database layer, Tiptap/Yjs/Hocuspocus-style collaborative editor dependencies.
- Root `package.json` declares `packageManager: pnpm@10.4.0`.

## Repository Layout
- `apps/client`: React/Vite frontend, routes, UI, workspace/page/editor features, client EE code in `src/ee`.
- `apps/server`: NestJS backend, Fastify bootstrap, REST API under global `/api`, WebSocket/realtime code, Kysely database access, server EE code in `src/ee`.
- `packages/editor-ext`: shared Tiptap editor extensions used by the client/editor.
- `packages/ee`: Enterprise license and EE package boundary.
- `apps/server/src/database`: Kysely setup, repositories, migrations, generated DB types.
- `apps/server/src/core`: core domain modules such as auth, workspace, space, page, share, groups, permissions/CASL.
- `apps/server/src/ws` and `apps/server/src/collaboration`: WebSocket and realtime collaboration behavior.

## Development Commands
- Install dependencies: `pnpm install`.
- Build editor extensions first when needed: `pnpm run editor-ext:build`.
- Frontend dev server: `pnpm run client:dev`.
- Backend dev server: `pnpm run server:dev`.
- Run frontend and backend together: `pnpm run dev`.
- Full build: `pnpm run build`.
- Production server from built output: `pnpm run server:start` if verified in root `package.json`; this may map to the Nx target `pnpm nx run server:start`.
- Health checks after the server is running: `GET /api/health` checks database and Redis; `GET /api/health/live` returns liveness.
- Do not invent commands. If a needed command is not listed here, inspect root `package.json`, the relevant app/package `package.json`, and Nx configuration before running it.

## Local Development Setup

- This checkout is developed with the Docmost source running locally via pnpm/Nx.
- PostgreSQL and Redis are expected to run separately, usually through Docker.
- The local `.env` is based on `.env.example`; inspect it when debugging runtime issues, but never commit real `.env` values.
- Typical local development values are:
  - `APP_URL=http://localhost:3000`
  - `DATABASE_URL=postgresql://postgres:password@localhost:5432/docmost?schema=public`
  - `REDIS_URL=redis://127.0.0.1:6379`
- In dev mode, the backend usually runs on `localhost:3000`; the Vite frontend may run on a separate port and proxy `/api`, `/socket.io`, and `/collab` to the backend.
- Do not modify Docker, Postgres, Redis, or local environment assumptions unless the task explicitly concerns infrastructure or setup.

## Local Windows/Codex Command Execution Note

- On this Windows setup, plain `node` / `pnpm` may resolve incorrectly or fail inside the Codex sandbox even when they work in normal PowerShell.
- If `pnpm` or `node` is not found, or if Node resolves to the Codex app bundled executable under `WindowsApps`, use the explicit nvm paths:
  - `C:\Users\alibu\AppData\Local\nvm\v24.15.0\node.exe`
  - `C:\Users\alibu\AppData\Local\nvm\v24.15.0\pnpm.CMD`
- For repo checks, prefer commands such as:
  - `& "C:\Users\alibu\AppData\Local\nvm\v24.15.0\pnpm.CMD" --filter ./apps/server run build`
  - `& "C:\Users\alibu\AppData\Local\nvm\v24.15.0\pnpm.CMD" --filter ./apps/server run test`
  - `& "C:\Users\alibu\AppData\Local\nvm\v24.15.0\pnpm.CMD" --filter ./packages/editor-ext run build`
  - `& "C:\Users\alibu\AppData\Local\nvm\v24.15.0\pnpm.CMD" --filter ./apps/client run build`
- If sandboxed execution is denied, request/use escalated execution for these explicit local nvm paths.
- Do not treat this as a general Docmost requirement; it is a local development environment workaround.

## Verified Checks
- Client build/typecheck: `pnpm --filter ./apps/client run build`.
- Client lint: `pnpm --filter ./apps/client run lint`.
- Client format: `pnpm --filter ./apps/client run format`.
- Server build: `pnpm --filter ./apps/server run build`.
- Server lint: `pnpm --filter ./apps/server run lint` (this script uses `--fix`).
- Because some lint scripts may auto-fix files, always review diffs after running lint before finalizing.
- Server tests: `pnpm --filter ./apps/server run test`.
- Server e2e tests: `pnpm --filter ./apps/server run test:e2e`.
- Server format: `pnpm --filter ./apps/server run format`.
- Editor extension build: `pnpm --filter ./packages/editor-ext run build` or `pnpm run editor-ext:build`.
- No root `lint`, `test`, `typecheck`, or `format` script was verified in this checkout.

## Environment and Secrets
- Use `.env.example` as the template for local `.env`; do not commit real `.env` values.
- Important verified variables include `APP_URL`, `PORT`, `APP_SECRET`, `DATABASE_URL`, `REDIS_URL`, `JWT_TOKEN_EXPIRES_IN`, `STORAGE_DRIVER`, mail settings, `DRAWIO_URL`, `GOTENBERG_URL`, `DISABLE_TELEMETRY`, `DEBUG_MODE`, `DEBUG_DB`, and `LOG_HTTP`.
- `APP_SECRET` must be at least 32 characters and must not remain `REPLACE_WITH_LONG_SECRET`.
- Never commit real secrets, private service URLs, API keys, production database URLs, or machine-specific local paths.

## Database and Migrations
- Migrations live in `apps/server/src/database/migrations`.
- Kysely repositories and database setup live in `apps/server/src/database`.
- Generated DB types live in `apps/server/src/database/types/db.d.ts`; do not edit this file manually.
- Create migration: `pnpm --filter ./apps/server run migration:create <name>`.
- Regenerate DB types: `pnpm --filter ./apps/server run migration:codegen`.
- Do not run destructive migration/reset commands such as `migration:reset` unless explicitly requested.
- Migration scripts are verified in `apps/server/package.json`:
  - Latest migrations: `pnpm --filter ./apps/server run migration:latest`.
  - One migration up/down: `pnpm --filter ./apps/server run migration:up` / `pnpm --filter ./apps/server run migration:down`.
  - Create migration: `pnpm --filter ./apps/server run migration:create <name>`.
  - Regenerate DB types: `pnpm --filter ./apps/server run migration:codegen`.

## Product and Security Invariants
- Preserve workspace, space, page, group, sharing, invitation, and permission boundaries.
- Do not weaken authentication, authorization, CASL abilities, page access checks, workspace isolation, session handling, or MFA/security code.
- Treat realtime collaboration, WebSocket, Yjs/editor persistence, and Redis sync behavior as critical product paths.
- Preserve editor document semantics and existing Tiptap extension behavior unless the task explicitly targets editor changes.
- Respect OSS/Enterprise boundaries. Do not mix `apps/*/src/ee` or `packages/ee` code paths into OSS code without an explicit task reason and license awareness.
- Keep API response shape, workspace scoping, and `/api` global prefix behavior compatible unless the task explicitly requires a breaking change.
- Preserve existing product behavior unless the task explicitly requires changing it. New feature work should be additive and minimal by default.
- Do not optimize, refactor, rename, restructure, or “clean up” unrelated code while implementing a requested feature.
- If a requested feature requires changing existing behavior, call that out in the plan before editing and explain the expected behavior change.

## Agent Workflow
- For small focused changes, inspect the relevant files, make the minimal change, and run the narrowest relevant check.
- For multi-file, database, migration, permission, auth, editor, realtime, or cross-cutting changes, plan first and identify verification before editing.
- Prefer existing patterns in nearby modules over new abstractions.
- Avoid broad refactors, unrelated formatting-only changes, and opportunistic dependency upgrades.
- Do not add dependencies unless necessary and justified by the task.
- Be careful with generated files, built `dist` output, and local Docker/dev files; do not modify them unless the task specifically requires it.

## Verification / Definition of Done
- Run the narrowest relevant checks first.
- Frontend changes: prefer client build and/or client lint.
- Backend changes: prefer server tests for touched modules, then server build or lint when relevant.
- Database changes: run migration checks/codegen as appropriate and include generated DB type updates only when codegen owns them.
- Editor extension changes: run the editor extension build and any affected client check.
- Cross-cutting changes: run `pnpm run build` if feasible.
- Final responses should summarize changed files, checks run, and any skipped checks with reasons.
- Dev-mode success is not enough for completed feature work. After implementing a feature, run the relevant narrow checks, then run a full production build with `pnpm build` when feasible.
- After `pnpm build`, verify the built app with the repo-verified production start command, usually `pnpm run server:start` or the equivalent `pnpm nx run server:start`.
- Confirm the production server responds at `GET /api/health` after startup when runtime verification is feasible.

## Do Not
- Do not commit secrets or real local `.env` values.
- Do not bypass permission, workspace, group, share, or page-access checks.
- Do not rewrite migration history casually.
- Do not run destructive DB reset/migration commands unless explicitly requested.
- Do not change Docker/Postgres/Redis assumptions unless the task is infrastructure-related.
- Do not mix OSS and Enterprise paths without explicit task justification.
- Do not invent commands.
- Do not make large unrelated refactors.
