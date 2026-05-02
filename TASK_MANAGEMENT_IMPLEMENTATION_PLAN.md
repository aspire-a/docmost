# Task Management Implementation Plan

## 1. Summary

This document is Phase 0 discovery and planning only. It does not implement the feature, create migrations, change database schema, change editor behavior, or modify application code.

The target feature lets selected Docmost spaces become lightweight internal task trackers. A task-enabled space keeps normal Docmost pages and collaborative editing, but treats to-do/task item blocks on specific managed pages as canonical task records backed by server-side database state.

The MVP should use existing Tiptap task lists/task items, support one assignee via the last trailing user mention in an Open Tasks task item, mirror assigned tasks onto the assigned user's page, move completed tasks to that user's Completed Tasks child page, and keep normal to-do blocks outside task-enabled spaces unchanged.

## 2. Current Docmost Architecture Findings

### Repo structure

- Root `package.json` declares `pnpm@10.4.0`, Nx scripts, shared Tiptap/Yjs/Hocuspocus dependencies, and workspace packages.
- `apps/client` is the React/Vite/Mantine client.
- `apps/server` is the NestJS/Fastify backend.
- `packages/editor-ext` contains shared editor extensions used by both client and server.
- `apps/server/src/database` contains Kysely setup, migrations, generated DB types, and repos.

Official docs confirm the same monorepo shape, pnpm/Nx development flow, React/Vite/Mantine client, NestJS server, Kysely, and migrations under `apps/server/src/database/migrations`: https://docmost.com/docs/self-hosting/development.

### Relevant frontend/editor files

- `apps/client/src/features/editor/extensions/extensions.ts`
  - Registers the editor schema for the client.
  - Imports `TaskList` and `TaskItem` from `@tiptap/extension-list`.
  - Registers `TaskList` and `TaskItem.configure({ nested: true })`.
  - Registers `UniqueID.configure({ types: ["heading", "paragraph"], filterTransaction: (transaction) => !isChangeOrigin(transaction) })`.
  - Registers Docmost's custom `Mention` extension from `@docmost/editor-ext`.
- `apps/client/src/features/editor/page-editor.tsx`
  - Creates a Y.Doc per page with `documentName = page.${pageId}`.
  - Uses `IndexeddbPersistence` locally and `HocuspocusProvider` remotely.
  - Adds `Collaboration` and `CollaborationCaret` extensions after the provider is ready.
  - Updates local React Query page content cache from `editor.getJSON()` but does not persist page content directly through REST during normal editing.
- `apps/client/src/features/editor/readonly-page-editor.tsx`
  - Reuses `mainExtensions`, but replaces `UniqueID` with `updateDocument: false` for read-only rendering.
- `apps/client/src/features/editor/components/mention/mention-list.tsx`
  - Builds user mention attrs with `id`, `label`, `entityType: "user"`, `entityId`, and `creatorId`.
  - Builds page mention attrs with `entityType: "page"`, `entityId`, `slugId`, and `creatorId`.
- `apps/client/src/features/editor/components/mention/mention.type.ts`
  - Defines client-side mention suggestion item shapes.

### Relevant editor extension files

- `packages/editor-ext/src/lib/mention.ts`
  - Defines the custom Docmost `mention` atom inline node.
  - Mention attrs are `id`, `label`, `entityType`, `entityId`, `slugId`, `creatorId`, and `anchorId`.
  - HTML attrs are rendered as `data-id`, `data-label`, `data-entity-type`, `data-entity-id`, `data-slug-id`, `data-creator-id`, and `data-anchor-id`.
- `packages/editor-ext/src/lib/unique-id/unique-id.ts`
  - Wraps Tiptap `UniqueID` and uses Docmost `generateNodeId()`.
- `packages/editor-ext/src/lib/unique-id/unique-id.util.ts`
  - Provides server-side `addUniqueIdsToDoc`, currently driven by the configured UniqueID extension types.
- `packages/editor-ext/src/index.ts`
  - Exports shared editor extensions.

### Relevant backend/page/collaboration files

- `apps/server/src/collaboration/collaboration.util.ts`
  - Defines the server Tiptap schema `tiptapExtensions`.
  - Registers `TaskList` and `TaskItem.configure({ nested: true })`.
  - Registers `UniqueID.configure({ types: ["heading", "paragraph"] })`.
  - Converts HTML/Markdown/JSON to ProseMirror JSON, JSON to text, and JSON to Yjs elements.
- `apps/server/src/collaboration/extensions/persistence.extension.ts`
  - `onLoadDocument` loads `pages.ydoc` when present, otherwise converts `pages.content` JSON to a Y.Doc, otherwise creates a fresh Y.Doc.
  - `onStoreDocument` converts Y.Doc to Tiptap JSON, stores both `content` and binary `ydoc`, updates `textContent`, `lastUpdatedById`, and `contributorIds`, then queues page mention notifications, AI content updated work, and page history.
  - This is the safest current read point for persisted page content changes.
- `apps/server/src/collaboration/collaboration.handler.ts`
  - Exposes custom Yjs events, including `updatePageContent`.
  - Uses `hocuspocus.openDirectConnection(...).transact(...)` to mutate a page Y.Doc.
  - `updatePageContent` supports `replace`, `prepend`, and `append`; completion/removal will need more precise transforms or careful full-doc replacement.
- `apps/server/src/collaboration/collaboration.gateway.ts`
  - Configures Hocuspocus with debounce `10000`, maxDebounce `45000`, persistence, authentication, logging, and optional Redis sync.
  - Custom events are currently wired through `RedisSyncExtension` when Redis sync is enabled.
  - Risk: `handleYjsEvent` currently returns `this.redisSync?.handleEvent(...)`; if Redis sync is disabled, callers need a direct fallback before task sync relies on it.
- `apps/server/src/core/page/page.controller.ts`
  - Enforces page and space permissions for create/update/delete/move/duplicate/read flows.
- `apps/server/src/core/page/services/page.service.ts`
  - Creates pages, computes page positions, updates titles/icons, and calls `updatePageContent` through collaboration events for content operations.
  - Duplicate page logic copies ProseMirror JSON, removes comment marks, remaps page mentions/internal links/attachments, and creates fresh `ydoc` from JSON.
- `apps/server/src/database/repos/page/page.repo.ts`
  - Provides page CRUD, soft delete, restore, descendants, and event emission.
  - `pages` store `content` JSON and `ydoc` binary.
- `apps/server/src/common/helpers/prosemirror/utils.ts`
  - Already has mention extraction helpers and `createYdocFromJson`.
  - Mention extraction walks the ProseMirror schema via `jsonToNode`.

### Relevant space/member files

- `apps/server/src/core/space/space.controller.ts`
  - Enforces `SpaceCaslAction.Manage` for space settings and members.
- `apps/server/src/core/space/services/space.service.ts`
  - Updates space name/slug/description and existing settings subtrees for sharing/comments.
  - Reads `space.settings` and updates it with JSONB helper methods in `SpaceRepo`.
- `apps/server/src/core/space/services/space-member.service.ts`
  - Adds/removes direct users and groups from spaces.
  - On remove, resolves affected user IDs, deletes watchers/favorites for users without space access, and audit logs the change.
- `apps/server/src/database/repos/space/space.repo.ts`
  - `spaces.settings` exists and is updated via JSONB composition for sharing/comments.
  - New task settings should follow this pattern, preferably through a specific `updateTaskManagementSettings` method rather than raw ad hoc SQL in services.
- `apps/server/src/database/repos/space/space-member.repo.ts`
  - Supports direct and group membership lookup.
  - Has `getUserIdsWithSpaceAccess`, `getUserSpaceRoles`, and `getUserSpaces`.

### Relevant DB/migration files

- `apps/server/src/database/migrations/20240324T085900-spaces.ts`
  - Creates `spaces` and `space_members`.
- `apps/server/src/database/migrations/20240324T086300-pages.ts`
  - Creates `pages` with `content jsonb`, `ydoc bytea`, `parent_page_id`, `space_id`, and `workspace_id`.
- `apps/server/src/database/migrations/20260205T214213-add-settings-to-spaces.ts`
  - Adds `spaces.settings jsonb`.
- `apps/server/src/database/types/db.d.ts`
  - Generated type file. Do not edit manually.
- `apps/server/src/database/types/entity.types.ts`
  - Adds Kysely `Selectable`, `Insertable`, and `Updateable` aliases for DB tables.
- `apps/server/src/database/utils.ts`
  - Provides `executeTx` and `dbOrTx` transaction helpers.

### Mention and task item findings

- TaskList/TaskItem are registered in both:
  - Client: `apps/client/src/features/editor/extensions/extensions.ts`
  - Server: `apps/server/src/collaboration/collaboration.util.ts`
- Current taskItem nodes do not get stable Docmost IDs. `UniqueID` applies only to `heading` and `paragraph`.
- Installed Tiptap `TaskItem` has one native attr: `checked`, default `false`, rendered as `data-checked`, with checkbox changes using `tr.setNodeMarkup(position, undefined, { ...currentNode.attrs, checked })`. Because it spreads existing attrs, additional schema attrs should survive check/uncheck if registered in the schema.
- Tiptap docs confirm TaskItem renders a checkbox and updates `checked`, TaskList requires TaskItem, UniqueID can target configured node types, and Tiptap supports extending existing extensions or global attrs:
  - https://tiptap.dev/docs/editor/extensions/nodes/task-item
  - https://tiptap.dev/docs/editor/extensions/nodes/task-list
  - https://tiptap.dev/docs/editor/extensions/functionality/uniqueid
  - https://tiptap.dev/docs/editor/extensions/custom-extensions/extend-existing
- Mention attrs are defined by Docmost's custom extension, not the stock Tiptap mention extension, but the stock docs are still relevant for how mention nodes/suggestions are intended to work: https://tiptap.dev/docs/editor/extensions/nodes/mention.

### Yjs/Hocuspocus persistence findings

- Docmost does not persist normal editor updates through REST. It persists through Hocuspocus `onStoreDocument`.
- `pages.content` is a derived JSON representation for rendering/search/history; `pages.ydoc` is the collaboration state that must stay valid.
- Hocuspocus docs warn that JSON-only storage should not be primary storage for collaboration history and recommend storing/fetching Yjs-compatible binary updates for primary persistence: https://tiptap.dev/docs/hocuspocus/server/extensions/database.
- Yjs updates are binary, commutative, associative, and idempotent, and should be applied through Yjs APIs such as `Y.applyUpdate` and `Y.encodeStateAsUpdate`: https://docs.yjs.dev/api/document-updates.
- Therefore, future task sync page mutations should go through the collaboration/Yjs path, not direct `pages.content` DB writes.

## 3. Confirmed Product Decisions

- Selected spaces can become task-enabled from space settings.
- Do not rely on hardcoded space names.
- Multiple task-enabled spaces per workspace must be possible.
- Use existing Docmost to-do/task item blocks for MVP.
- Do not add a new custom block type for MVP.
- Normal to-do blocks outside task-enabled spaces must behave exactly as before.
- Store canonical task state in backend database tables.
- Use taskItem attrs only as editor-side markers.
- Track page IDs and user IDs internally, not page titles.
- The default page structure is:
  - Task Space
  - Open Tasks
  - User Display Name
    - Completed Tasks
  - Another User Display Name
    - Completed Tasks
  - Archive
- The user page itself is the assigned-task page.
- Do not create a separate "Assigned Tasks" child page for MVP.
- Completed Tasks is a child page under each user page.
- Archive stores removed users' pages/history.
- Page names should be configurable later.
- MVP supports one assignee.
- The last trailing user mention in an Open Tasks task item assigns the task.
- Use mention `entityId`, not visible text.
- Mentions elsewhere in task content do not assign in MVP.
- If the assignment mention is removed from Open Tasks, unassign the task, remove the assigned appearance, keep it in Open Tasks, and do not move it to Completed Tasks.
- If a task is deleted from Open Tasks, remove assigned appearances and soft-track deletion if useful.
- For MVP, task text can be edited only from Open Tasks.
- Assigned user page appearances are for viewing and checking/unchecking completion.
- Completion from Open Tasks or the user page removes open/assigned appearances and appends/moves the task to the user's Completed Tasks page while retaining `managedTaskId`.
- Unchecking from Completed Tasks restores the task to Open Tasks and the assigned user's page while retaining `managedTaskId`.
- Future features include multiple assignees, full bidirectional text sync, all-space completed tasks, filters/status/priority/due dates/boards/reports, and extra notifications.

## 4. Technical Feasibility Assessment

The proposed approach is feasible in this codebase with careful sequencing.

- Existing task item extension: feasible. Docmost already uses Tiptap `TaskList` and `TaskItem` in client and server schemas.
- Managed task attrs: feasible if implemented as a small shared extension in `packages/editor-ext` that adds global attributes to `taskItem`. Defaults must be `null` and render nothing unless set, so normal pages remain visually and behaviorally unchanged.
- DB canonical state: feasible. The server already uses Kysely repos and migrations, and generated DB types are part of normal workflow.
- Page sync via collaboration/page update flows: feasible but high risk. Mutations must go through Yjs/Hocuspocus. Direct DB updates to `pages.content` would desync or overwrite `pages.ydoc`.
- Space settings enablement: feasible. `spaces.settings` exists and already stores nested settings for sharing/comments. `settings.taskManagement.enabled` is suitable for UI/API state, but page/user/task mappings should live in new canonical tables.
- Multiple task-enabled spaces: feasible. Every table and attr must include `taskSpaceId` or `spaceId` and unique constraints must be scoped by task space.
- Task identity: feasible. The backend should generate `managedTaskId` and persist canonical task state. Do not use Tiptap UniqueID as the task identity.
- Copy/duplicate appearances: feasible if parser treats `managedTaskId` as logical identity and reconciles appearances instead of creating unrelated tasks. Duplicate page behavior may carry managed attrs into copied content, so parser/sync must sanitize or reconcile copied managed attrs when outside the original task space or expected pages.

Key architecture adjustment: add a safe task page mutation layer and sync-loop guard before assignment/completion sync. The original phase plan jumps from parser to assignment sync, but assignment sync requires reliable Yjs mutation primitives and idempotency first.

## 5. Proposed Data Model

Do not create these tables in Phase 0. Proposed names follow local snake_case table naming and camelCase generated Kysely output.

### Source of Truth Rule

`task_spaces` is the canonical backend metadata record for task-management mappings and state.

`spaces.settings.taskManagement.enabled` is the API/UI-facing space setting.

When task mode is enabled or disabled, the implementation must keep these two representations consistent in the same transaction where possible.

### `task_spaces`

Canonical task-enabled space configuration and managed page IDs.

- `id uuid primary key default gen_uuid_v7()`
- `workspace_id uuid not null references workspaces(id) on delete cascade`
- `space_id uuid not null references spaces(id) on delete cascade`
- `enabled boolean not null default true`
- `open_tasks_page_id uuid null references pages(id) on delete set null`
- `archive_page_id uuid null references pages(id) on delete set null`
- `settings jsonb null`
- `created_by_id uuid null references users(id) on delete set null`
- `updated_by_id uuid null references users(id) on delete set null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- `disabled_at timestamptz null`
- Unique index: `(space_id)`
- Index: `(workspace_id, enabled)`

`spaces.settings.taskManagement.enabled` should be used for API/UI convenience and quick space reads, but this table should be canonical for page mappings and future task-management configuration. Store configurable page labels in `task_spaces.settings` or `spaces.settings.taskManagement.labels`, but internal logic must use IDs from tables.

### `task_space_user_pages`

Maps each user to their task root page and Completed Tasks page inside a task-enabled space.

- `id uuid primary key default gen_uuid_v7()`
- `task_space_id uuid not null references task_spaces(id) on delete cascade`
- `workspace_id uuid not null references workspaces(id) on delete cascade`
- `space_id uuid not null references spaces(id) on delete cascade`
- `user_id uuid null references users(id) on delete set null`
- `user_page_id uuid null references pages(id) on delete set null`
- `completed_page_id uuid null references pages(id) on delete set null`
- `display_name_snapshot varchar null`
- `archived_at timestamptz null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- Unique index: `(task_space_id, user_id)` where `user_id is not null`
- Unique index: `(task_space_id, user_page_id)` where `user_page_id is not null`
- Index: `(task_space_id, archived_at)`

### `managed_tasks`

Canonical task record.

- `id uuid primary key default gen_uuid_v7()`; this is `managedTaskId`
- `task_space_id uuid not null references task_spaces(id) on delete cascade`
- `workspace_id uuid not null references workspaces(id) on delete cascade`
- `space_id uuid not null references spaces(id) on delete cascade`
- `open_page_id uuid null references pages(id) on delete set null`
- `created_from_page_id uuid null references pages(id) on delete set null`
- `created_from_node_id varchar null`
- `current_assignee_user_id uuid null references users(id) on delete set null`
- `status varchar not null default 'open'`
- `task_item_json jsonb null`
- `text_content text null`
- `last_open_task_hash varchar null`
- `created_by_id uuid null references users(id) on delete set null`
- `last_updated_by_id uuid null references users(id) on delete set null`
- `completed_at timestamptz null`
- `completed_by_id uuid null references users(id) on delete set null`
- `deleted_at timestamptz null`
- `deleted_by_id uuid null references users(id) on delete set null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- Index: `(task_space_id, status)`
- Index: `(task_space_id, current_assignee_user_id)`
- Index: `(workspace_id, space_id)`

Use a varchar status instead of a PostgreSQL enum to match existing migration style and reduce future migration friction. Valid values should be enforced in service code for MVP: `open`, `unassigned`, `completed`, `deleted`.

### `managed_task_assignees`

Recommendation: create this table in the first schema phase even though MVP enforces one active assignee. It gives the future multiple-assignee feature a stable shape and lets reassignment/removal history be tracked without overloading `managed_tasks`.

- `id uuid primary key default gen_uuid_v7()`
- `task_id uuid not null references managed_tasks(id) on delete cascade`
- `task_space_id uuid not null references task_spaces(id) on delete cascade`
- `workspace_id uuid not null references workspaces(id) on delete cascade`
- `space_id uuid not null references spaces(id) on delete cascade`
- `user_id uuid null references users(id) on delete set null`
- `status varchar not null default 'active'`
- `assigned_at timestamptz not null default now()`
- `assigned_by_id uuid null references users(id) on delete set null`
- `unassigned_at timestamptz null`
- `unassigned_by_id uuid null references users(id) on delete set null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- Unique partial index for MVP: one active row per task, e.g. `(task_id)` where `status = 'active'`
- Future multiple-assignee migration can replace or loosen that partial index.
- Index: `(task_space_id, user_id, status)`

If scope must be reduced, this can be deferred and `managed_tasks.current_assignee_user_id` can carry MVP. Deferring is simpler now but creates a data migration later.

### `managed_task_appearances`

Tracks where the logical task is expected to appear.

- `id uuid primary key default gen_uuid_v7()`
- `task_id uuid not null references managed_tasks(id) on delete cascade`
- `task_space_id uuid not null references task_spaces(id) on delete cascade`
- `workspace_id uuid not null references workspaces(id) on delete cascade`
- `space_id uuid not null references spaces(id) on delete cascade`
- `page_id uuid not null references pages(id) on delete cascade`
- `user_id uuid null references users(id) on delete set null`
- `origin varchar not null` with service values `open`, `assigned`, `completed`
- `node_id varchar null`
- `appearance_task_item_json jsonb null`
- `last_seen_at timestamptz null`
- `removed_at timestamptz null`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- Unique partial indexes should prevent duplicate active appearances per `(task_id, page_id, origin)` and per assigned/completed user where applicable.
- Index: `(page_id, origin, removed_at)`

This table is important for idempotency, duplicate prevention, and future multiple appearances.

### Optional `task_sync_runs`

Optional for later debugging. Not needed for MVP unless sync-loop diagnosis becomes hard.

- `id uuid primary key`
- `task_space_id uuid`
- `page_id uuid`
- `reason varchar`
- `started_at`, `finished_at`
- `result jsonb`
- `error text`

## 6. Proposed Editor Metadata

Add a shared editor extension, for example `ManagedTaskMetadata`, exported from `packages/editor-ext` and registered in both client `mainExtensions` and server `tiptapExtensions`.

Use `addGlobalAttributes` for `types: ["taskItem"]`:

- `managedTaskId: string | null`
- `managedTaskSpaceId: string | null`
- `managedTaskOrigin: "open" | "assigned" | "completed" | null`
- `assignedUserId: string | null`
- `managedTaskAppearanceId: string | null`
- `sourcePageId: string | null`
- `sourceNodeId: string | null`

Render these only when non-null, using `data-managed-task-id`, `data-managed-task-space-id`, `data-managed-task-origin`, `data-assigned-user-id`, `data-managed-task-appearance-id`, `data-source-page-id`, and `data-source-node-id`.

Implementation notes:

- Do not add behavior to the task item extension in the metadata phase.
- Do not extend UniqueID to `taskItem` for MVP.
- Do not use page title or visible mention text in attrs.
- `managedTaskId` is the logical task identity.
- `managedTaskAppearanceId` is optional but useful for reconciling expected appearances and duplicate appearances.
- `sourceNodeId` should stay nullable unless Phase 2 proves a stable source node ID is needed. Since taskItem currently has no stable ID, do not invent a source node ID from document position.
- Attrs must be registered in both client and server schemas before the backend starts writing them. Unknown attrs will otherwise be stripped or rejected by schema transforms.

Extending UniqueID to `taskItem` is risky because:

- It would mutate every task item in every page, not only task-enabled spaces.
- It changes normal to-do document JSON outside the feature.
- Copy/paste/duplicate behavior may regenerate or preserve IDs in ways that conflict with "same managed task identity shown in multiple pages."
- UniqueID is designed for node identity, while this feature needs backend-managed logical task identity.

## 7. Proposed Service/Module Design

Add a backend module under `apps/server/src/core/task-management`:

- `task-management.module.ts`
- `task-space.service.ts`
  - Enable/disable task mode.
  - Ensure Open Tasks, Archive, user pages, and Completed Tasks pages.
  - Store page/user mappings by IDs.
- `task-space-bootstrap.service.ts`
  - Idempotent page creation/move bootstrap helpers.
- `task-space-member.service.ts`
  - Handle added/removed users and groups.
  - Archive removed users' pages and unassign open tasks.
- `managed-task.service.ts`
  - Upsert canonical tasks from parsed task items.
  - Manage assignment, reassignment, completion, uncompletion, and deletion state.
- `managed-task-parser.service.ts` or pure utility under `services/parser`
  - Traverse ProseMirror JSON.
  - Find taskItem nodes.
  - Extract final trailing user mention.
  - Produce stable task snapshots.
- `task-page-sync.service.ts`
  - Reconcile pages to canonical task state.
  - Mutate assigned/completed/open pages through collaboration-safe paths.
- `task-page-mutation.service.ts`
  - Wrap `CollaborationGateway`/direct Hocuspocus mutations.
  - Provide append/remove/replace-task operations on taskItem nodes.
- `task-sync.processor.ts`
  - Optional BullMQ processor for async sync jobs.

Add database repos under `apps/server/src/database/repos/task-management`:

- `task-space.repo.ts`
- `task-space-user-page.repo.ts`
- `managed-task.repo.ts`
- `managed-task-assignee.repo.ts`
- `managed-task-appearance.repo.ts`

Update generated aliases later in `apps/server/src/database/types/entity.types.ts` after codegen owns `db.d.ts`.

Frontend future UI files likely touched later:

- `apps/client/src/features/space/components/settings-modal.tsx`
- `apps/client/src/features/space/components/space-security-settings.tsx` or a new task settings component
- `apps/client/src/features/space/services/space-service.ts`
- `apps/client/src/features/space/queries/space-query.ts`
- `apps/client/src/features/space/types/space.types.ts`

## 8. Hook Points

### Enabling task mode on a space

- Primary hook: `apps/server/src/core/space/space.controller.ts` `POST spaces/update`
- Service hook: `apps/server/src/core/space/services/space.service.ts` `updateSpace`
- Repo hook: `apps/server/src/database/repos/space/space.repo.ts`, add `updateTaskManagementSettings`.

Pros:

- Existing permission model already requires `SpaceCaslAction.Manage` on settings.
- Existing UI already has a space settings modal.

Risks:

- Bootstrapping pages inside the same update path may make a simple settings update slow.
- Prefer service-level transaction plus idempotent bootstrap, or enqueue bootstrap and return a "setup in progress" state if bootstrapping becomes heavy.

### Space member add

- `apps/server/src/core/space/services/space-member.service.ts` `addMembersToSpaceBatch`
- Direct helper: `addUserToSpace` for space creation.

Pros:

- Validated users/groups are already identified here.
- The service already has workspace and space context.

Risks:

- Group members require expansion. If a group is added to a task-enabled space, the bootstrap should ensure pages for every resolved user with access.

### Space member remove

- `apps/server/src/core/space/services/space-member.service.ts` `removeMemberFromSpace`

Pros:

- Already computes `affectedUserIds` for direct users and groups.
- Already deletes watchers/favorites based on access.

Risks:

- If the user still has access via another group, do not archive/unassign. Recheck access after membership removal using `getUserIdsWithSpaceAccess` or equivalent.

### Page content persisted

- `apps/server/src/collaboration/extensions/persistence.extension.ts` `onStoreDocument`

Pros:

- Receives the old page content and new Tiptap JSON at the same point Docmost persists content.
- Existing page mention notification logic already compares old and new mentions here.

Risks:

- Running heavy sync inline may slow collaboration persistence. Prefer enqueueing a task-sync job after persistence succeeds.
- Automated task sync mutations will trigger `onStoreDocument` again, so sync must be idempotent and guard its own origin.

### Page content update/mutation

- Existing: `apps/server/src/core/page/services/page.service.ts` `updatePageContent`
- Existing lower-level mutation: `apps/server/src/collaboration/collaboration.handler.ts` `updatePageContent`
- New recommended abstraction: `TaskPageMutationService` backed by `CollaborationGateway.openDirectConnection` or a robust custom event with Redis and no-Redis fallback.

Pros:

- Keeps Yjs state authoritative.

Risks:

- Current `updatePageContent` append/prepend/replace is too coarse for removing specific task appearances.
- Full-doc replacement can clobber concurrent edits if based on stale `pages.content`.

### Assignment detection

- Parser runs on the Open Tasks page when its content persists.
- Determine Open Tasks page by `task_spaces.open_tasks_page_id`, not title.
- Extract only taskItem nodes.
- Find the last child mention at the end of the task item content, ignoring trailing whitespace text.

### Completion/uncompletion detection

- Parser runs on:
  - Open Tasks page
  - Each assigned user page
  - Each Completed Tasks child page
- Interpret `taskItem.attrs.checked` on managed task appearances:
  - `open` or `assigned` checked means complete.
  - `completed` unchecked means uncomplete/restore.

Pros:

- Aligns with existing checkbox behavior.

Risks:

- User page appearances should not accept text edits in MVP. The server must canonicalize user-page content back to the Open Tasks task text, or avoid treating user-page text edits as canonical.

## 9. Synchronization Strategy

### Detect Open Tasks changes

- On persisted Open Tasks content, parse all taskItem nodes.
- For each task item:
  - If it has `managedTaskId`, load that task.
  - If it lacks `managedTaskId`, create a managed task row and schedule/perform an attr writeback to the Open Tasks page.
  - Extract trailing assignment mention by inspecting ProseMirror JSON, not rendered text.
  - Store canonical task item JSON with task-management attrs normalized.
- If a previously active task is missing from Open Tasks and not completed, mark it deleted or removed from Open Tasks and remove assigned appearances.

### Prevent duplicates

- Use `managedTaskId` as canonical identity.
- Use `managed_task_appearances` unique constraints to prevent duplicate active appearances.
- Task sync should be reconciliation-based:
  - Compute expected appearances from DB state.
  - Parse actual appearances from page JSON.
  - Add missing expected appearances.
  - Remove unexpected appearances.
  - Do nothing if expected equals actual.

### Detect mention removal

- If an Open Tasks managed task no longer has a trailing user mention:
  - Set `managed_tasks.current_assignee_user_id = null`.
  - Close/deactivate active `managed_task_assignees`.
  - Remove assigned-page appearance.
  - Keep Open Tasks appearance.

### Handle reassignment

- If trailing user mention changes:
  - Verify the new user has space access.
  - Update canonical assignment.
  - Remove old assigned-page appearance.
  - Create new assigned-page appearance on new user's page.
  - Keep the same `managedTaskId`.

### Handle deletion

- If a task disappears from Open Tasks and is not in completion flow:
  - Mark `managed_tasks.status = 'deleted'`, set `deleted_at` and `deleted_by_id` if available.
  - Remove assigned appearances.
  - Do not move to Completed Tasks.
  - Retain DB row for idempotency/debugging.

### Move to Completed Tasks

- Completion can originate from Open Tasks or assigned user page.
- Set `status = 'completed'`, `completed_at`, and `completed_by_id` if user context is available.
- Remove Open Tasks and assigned-page appearances through Yjs mutation.
- Append a completed taskItem to the user's Completed Tasks page with the same `managedTaskId`, `managedTaskOrigin = 'completed'`, and `assignedUserId`.
- Do not hard-delete the canonical task.

### Restore from Completed Tasks

- Unchecking a completed appearance sets `status = 'open'`.
- Remove Completed Tasks appearance.
- Restore Open Tasks appearance.
- Restore assigned user page appearance if still assigned and the user still has access.
- Keep `managedTaskId`.

### Avoid infinite sync loops

- Add idempotent reconciliation before every mutation.
- Mark system-initiated sync jobs with a reason/origin in job data and/or collaboration context.
- On `onStoreDocument`, enqueue sync only when:
  - The page belongs to a task-enabled mapping.
  - The normalized managed task snapshot changed, or a managed-task attr writeback is missing.
- Maintain a short-lived in-memory or Redis lock per page/task space during sync.
- Use DB transactions and row locks around canonical task updates.
- When sync mutates a page, the next persisted content pass should see "already reconciled" and perform no further mutation.

### Keep future text sync possible

- Store normalized task item JSON in `managed_tasks.task_item_json`.
- In MVP, only Open Tasks edits update canonical `task_item_json`.
- Assigned/completed appearances should be overwritten from canonical content during reconciliation except for checked/unchecked state.
- Future bidirectional sync can compare per-appearance hashes and conflict timestamps without changing identity tables.

## 10. Phase Plan Review

### Proposed Phase 1 - Backend task-space setting + bootstrap

Decision: modify and likely split if implementation time is constrained.

Why:

- The concept is correct, but it needs DB tables/repos first.
- Bootstrap must be idempotent and permission-aware.
- Member lifecycle handling is closely related but may be large if group membership is included.

Prerequisites:

- Final schema decisions.
- Decide whether `managed_task_assignees` is created now.
- Decide how to expose the backend toggle before UI.

Likely files:

- `apps/server/src/database/migrations/*`
- `apps/server/src/database/types/entity.types.ts` after codegen
- `apps/server/src/database/repos/task-management/*`
- `apps/server/src/core/task-management/*`
- `apps/server/src/core/space/dto/update-space.dto.ts`
- `apps/server/src/core/space/services/space.service.ts`
- `apps/server/src/database/repos/space/space.repo.ts`
- `apps/server/src/core/space/services/space-member.service.ts`

Verification:

- `pnpm --filter ./apps/server run migration:latest`
- `pnpm --filter ./apps/server run migration:codegen`
- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Proposed Phase 2 - Task item identity + parser

Decision: accept with one addition: add the shared task metadata extension in this phase before parser writeback.

Why:

- The parser depends on registered attrs in client and server schemas.
- `taskItem` does not currently have stable IDs, so backend-generated `managedTaskId` must be the first stable identity.

Prerequisites:

- Phase 1 task space mapping tables.
- Shared editor metadata attrs.

Likely files:

- `packages/editor-ext/src/lib/managed-task-metadata/*` or equivalent
- `packages/editor-ext/src/index.ts`
- `apps/client/src/features/editor/extensions/extensions.ts`
- `apps/server/src/collaboration/collaboration.util.ts`
- `apps/server/src/core/task-management/services/parser/*`
- `apps/server/src/common/helpers/prosemirror/*` if shared parser helpers are appropriate

Verification:

- `pnpm --filter ./packages/editor-ext run build`
- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`
- `pnpm --filter ./apps/client run build`

### Proposed Phase 3 - Assignment sync

Decision: split. Add a new "safe page mutation and sync infrastructure" phase before assignment sync.

Why:

- Assignment sync must add/remove task items on other pages.
- Current page update helpers are not enough for precise task appearance reconciliation.
- Redis-disabled collaboration event behavior must be fixed or bypassed safely.

Prerequisites:

- Parser can identify managed tasks.
- Collaboration mutation strategy validated.

Likely files for infrastructure:

- `apps/server/src/collaboration/collaboration.gateway.ts`
- `apps/server/src/collaboration/collaboration.handler.ts`
- `apps/server/src/core/task-management/services/task-page-mutation.service.ts`
- `apps/server/src/core/task-management/services/task-page-sync.service.ts`
- Queue constants/processors if async sync is used.

Verification:

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Proposed Phase 4 - Completion flow

Decision: accept but move after assignment sync and mutation infrastructure.

Why:

- Completion requires the same reconciliation primitives as assignment, plus canonical status transitions.
- It must parse both Open Tasks and user pages.

Prerequisites:

- Assigned appearances exist and are idempotent.
- Mutation infrastructure can remove/append task appearances safely.

Likely files:

- `apps/server/src/core/task-management/services/managed-task.service.ts`
- `apps/server/src/core/task-management/services/task-page-sync.service.ts`
- `apps/server/src/core/task-management/services/task-page-mutation.service.ts`
- Tests under `apps/server/src/core/task-management`

Verification:

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Proposed Phase 5 - Uncomplete flow

Decision: accept as its own phase.

Why:

- It is a separate state transition from Completed Tasks back to Open Tasks.
- Keeping it separate reduces risk around restore semantics.

Prerequisites:

- Completion flow stable.
- Completed Tasks appearance parsing works.

Likely files:

- Same task-management service files as completion.

Verification:

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Proposed Phase 6 - Hardening/tests

Decision: accept but start focused tests earlier in each phase.

Why:

- Parser/idempotency/service tests should be added as behavior is implemented.
- A final hardening phase should include cross-flow tests and production build/start.

Prerequisites:

- MVP assignment/completion/uncompletion implemented.

Likely files:

- `apps/server/src/core/task-management/**/*.spec.ts`
- Existing page/space tests if service integration needs extension.

Verification:

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`
- `pnpm --filter ./apps/client run build`
- `pnpm --filter ./packages/editor-ext run build`
- `pnpm run build`
- `pnpm run server:start` and `GET /api/health` when runtime dependencies are available

### Future Phase 7 - Multiple assignees

Decision: accept as future work, but let it influence schema now via `managed_task_assignees`.

Why:

- Multiple assignees change assignment cardinality and appearance generation.
- Having `managed_task_assignees` now reduces later migration risk.

### Future Phase 8 - Bidirectional text sync

Decision: accept as future work.

Why:

- It changes conflict handling and canonical edit authority.
- MVP should keep Open Tasks as the only canonical text edit source.

## 11. Final Recommended Phase Breakdown

1. Phase 1A - Database foundation and backend module skeleton
   - Add task-management tables, repos, generated types, and module shell.
   - No assignment/completion sync.

2. Phase 1B - Backend space setting enablement
   - Add `spaces.settings.taskManagement.enabled` support without UI.
   - Keep `task_spaces` as canonical backend metadata.

3. Phase 1C - Task space bootstrap
   - Ensure Open Tasks, Archive, user pages, and Completed Tasks pages.

4. Phase 1D - Member lifecycle
   - Create pages for added users.
   - Move removed users' pages under Archive.
   - Leave task unassignment implementation to the assignment phase.

5. Phase 2 - Editor metadata and parser
   - Add shared taskItem metadata attrs.
   - Parse Open Tasks taskItems and trailing user mentions.
   - Persist parsed task snapshots only when `managedTaskId` is already present.
   - Mark task items missing `managedTaskId` as needing writeback, but defer actual page-content mutation until Phase 3 safe Yjs/collaboration mutation infrastructure exists.
   - No assigned-page sync yet.

6. Phase 3 - Safe sync/mutation infrastructure
   - Add page mutation service using Yjs/Hocuspocus direct connection or robust custom events.
   - Add minimal idempotency guards.
   - Add missing `managedTaskId` writeback for Open Tasks task items.
   - Add tests proving repeated writeback does not duplicate managed task identities.

7. Phase 4 - Assignment sync
   - Add assigned task appearances on user pages.
   - Handle mention removal, reassignment, deleted Open Tasks items, and removed member cleanup.

8. Phase 5 - Completion flow
   - Complete from Open Tasks or assigned user page.
   - Remove open/assigned appearances.
   - Append to Completed Tasks.
   - Record completion metadata.

9. Phase 6 - Uncomplete flow
   - Uncheck from Completed Tasks.
   - Restore Open Tasks and assigned-page appearances.
   - Keep `managedTaskId`.

10. Phase 7 - Hardening and full verification
   - Parser tests, service tests, idempotency tests, deleted/reassigned/removed-member tests, build/start checks.

11. Future - Multiple assignees
   - Loosen active-assignee uniqueness and create one appearance per assignee.

12. Future - Bidirectional text sync
   - Allow user-page edits to update canonical task text with conflict handling.

## 12. Verification Plan

Use only repo-verified commands from `AGENTS.md`, root `package.json`, and app package files.

### Phase 1A

- `pnpm --filter ./apps/server run migration:latest`
- `pnpm --filter ./apps/server run migration:codegen`
- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Phase 1B

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Phase 2

- `pnpm --filter ./packages/editor-ext run build`
- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`
- `pnpm --filter ./apps/client run build`

### Phase 3

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Phase 4

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Phase 5

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Phase 6

- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`

### Phase 7 final verification

- `pnpm --filter ./packages/editor-ext run build`
- `pnpm --filter ./apps/client run build`
- `pnpm --filter ./apps/server run test`
- `pnpm --filter ./apps/server run build`
- `pnpm run build`
- If PostgreSQL and Redis are available: `pnpm run server:start`, then verify `GET /api/health`.

Avoid `pnpm --filter ./apps/server run lint` unless intentionally ready to review auto-fix diffs, because the script uses `--fix`.

## 13. Risks and Open Questions

- TaskItem attrs preservation: likely safe because Tiptap `TaskItem` spreads existing attrs when toggling `checked`, but it must be verified after adding schema attrs and after collaboration round trips.
- Yjs/collaboration persistence: direct DB content edits are unsafe. All page mutations must update Yjs state and let persistence update JSON.
- Automated page mutations causing sync loops: high risk. Needs idempotent reconciliation, locks, and origin/context guards.
- Permission boundaries: task services must reuse existing space/page permission assumptions and never bypass workspace/space isolation.
- Deleted/renamed/moved pages: internal mappings must use page IDs. If managed pages are moved or renamed, sync should continue. If managed pages are deleted, service should recreate or mark config degraded based on policy.
- Removed members: user removal should archive pages only when the user no longer has space access through direct or group membership.
- Concurrent edits: full-doc replacement is risky. Prefer direct Yjs transformation against the currently loaded document or a locked direct connection.
- Redis-disabled mode: `CollaborationGateway.handleYjsEvent` needs fallback behavior before task sync depends on it.
- Existing page trash vs Archive page: do not use trash for removed users because history must remain visible under Archive. Use page move under Archive, not soft delete.
- Page duplicate/copy: managed attrs may be copied. Parser must ignore or sanitize managed attrs outside their original task space or expected managed pages.
- Future multiple assignees: recommended schema should include `managed_task_assignees` now, with MVP enforcing one active assignee.
- Future bidirectional sync: store canonical task item JSON and appearance hashes now so future conflict handling has data.
- Completion semantics with future multiple assignees remain open: completion may be global per task or per assignee. MVP should implement global completion.
- User display name changes: page titles can lag or be manually renamed; do not rely on titles after initial page creation.
- System actor: automated sync needs a user/context for collaboration updates and audit/history. Decide whether to use the initiating user, last editor, or a dedicated system user/context.

## 14. Recommended Next Prompts

### Phase 1A — Database Foundation and Backend Module Skeleton

Implement only:
- Task-management database tables/migration.
- Kysely repos.
- Backend module/service skeletons.
- Generated DB types/codegen.
- Compile-safe exports/imports only if needed.

Do not implement:
- Space settings enable/disable behavior.
- Page bootstrapping.
- Member lifecycle hooks.
- Task parsing.
- Editor metadata.
- Assignment sync.
- Completion/uncompletion.
- Frontend UI.

### Phase 1B — Backend Space Setting Enablement

Implement only:
- Backend support for `taskManagement.enabled` in space settings.
- Keep `task_spaces` as canonical backend metadata.
- Keep `spaces.settings.taskManagement.enabled` as API/UI-facing setting.
- Keep both consistent when enabling/disabling task mode.
- No page bootstrap yet unless explicitly moved into Phase 1C.

### Phase 1C — Task Space Bootstrap

Implement only:
- When a space is task-enabled, ensure:
  - Open Tasks page
  - Archive page
  - user root pages
  - Completed Tasks child pages
  - ID-based mappings
- Make bootstrap idempotent.
- No task parsing or assignment sync yet.

### Phase 1D — Member Lifecycle

Implement only:
- When users are added to a task-enabled space, ensure their user page and Completed Tasks page.
- When users are removed and no longer have space access, move their user page under Archive.
- Do not implement task unassignment from page content yet unless task parser/state already exists.
