import { type Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('task_spaces')
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_uuid_v7()`),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('space_id', 'uuid', (col) =>
      col.notNull().references('spaces.id').onDelete('cascade'),
    )
    .addColumn('enabled', 'boolean', (col) => col.notNull().defaultTo(true))
    .addColumn('open_tasks_page_id', 'uuid', (col) =>
      col.references('pages.id').onDelete('set null'),
    )
    .addColumn('archive_page_id', 'uuid', (col) =>
      col.references('pages.id').onDelete('set null'),
    )
    .addColumn('settings', 'jsonb')
    .addColumn('created_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('updated_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('disabled_at', 'timestamptz')
    .addUniqueConstraint('task_spaces_space_id_unique', ['space_id'])
    .execute();

  await db.schema
    .createIndex('idx_task_spaces_workspace_enabled')
    .on('task_spaces')
    .columns(['workspace_id', 'enabled'])
    .execute();

  await db.schema
    .createTable('task_space_user_pages')
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_uuid_v7()`),
    )
    .addColumn('task_space_id', 'uuid', (col) =>
      col.notNull().references('task_spaces.id').onDelete('cascade'),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('space_id', 'uuid', (col) =>
      col.notNull().references('spaces.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('user_page_id', 'uuid', (col) =>
      col.references('pages.id').onDelete('set null'),
    )
    .addColumn('completed_page_id', 'uuid', (col) =>
      col.references('pages.id').onDelete('set null'),
    )
    .addColumn('display_name_snapshot', 'varchar')
    .addColumn('archived_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createIndex('idx_task_space_user_pages_active_user')
    .on('task_space_user_pages')
    .columns(['task_space_id', 'user_id'])
    .unique()
    .where('user_id', 'is not', null)
    .where(sql.ref('archived_at'), 'is', null)
    .execute();

  await db.schema
    .createIndex('idx_task_space_user_pages_active_page')
    .on('task_space_user_pages')
    .columns(['task_space_id', 'user_page_id'])
    .unique()
    .where('user_page_id', 'is not', null)
    .where(sql.ref('archived_at'), 'is', null)
    .execute();

  await db.schema
    .createIndex('idx_task_space_user_pages_archived')
    .on('task_space_user_pages')
    .columns(['task_space_id', 'archived_at'])
    .execute();

  await db.schema
    .createTable('managed_tasks')
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_uuid_v7()`),
    )
    .addColumn('task_space_id', 'uuid', (col) =>
      col.notNull().references('task_spaces.id').onDelete('cascade'),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('space_id', 'uuid', (col) =>
      col.notNull().references('spaces.id').onDelete('cascade'),
    )
    .addColumn('open_page_id', 'uuid', (col) =>
      col.references('pages.id').onDelete('set null'),
    )
    .addColumn('created_from_page_id', 'uuid', (col) =>
      col.references('pages.id').onDelete('set null'),
    )
    .addColumn('created_from_node_id', 'varchar')
    .addColumn('current_assignee_user_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('status', 'varchar', (col) =>
      col.notNull().defaultTo('open'),
    )
    .addColumn('task_item_json', 'jsonb')
    .addColumn('text_content', 'text')
    .addColumn('last_open_task_hash', 'varchar')
    .addColumn('created_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('last_updated_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('completed_at', 'timestamptz')
    .addColumn('completed_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('deleted_at', 'timestamptz')
    .addColumn('deleted_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createIndex('idx_managed_tasks_task_space_status')
    .on('managed_tasks')
    .columns(['task_space_id', 'status'])
    .execute();

  await db.schema
    .createIndex('idx_managed_tasks_task_space_assignee')
    .on('managed_tasks')
    .columns(['task_space_id', 'current_assignee_user_id'])
    .execute();

  await db.schema
    .createIndex('idx_managed_tasks_workspace_space')
    .on('managed_tasks')
    .columns(['workspace_id', 'space_id'])
    .execute();

  await db.schema
    .createTable('managed_task_assignees')
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_uuid_v7()`),
    )
    .addColumn('task_id', 'uuid', (col) =>
      col.notNull().references('managed_tasks.id').onDelete('cascade'),
    )
    .addColumn('task_space_id', 'uuid', (col) =>
      col.notNull().references('task_spaces.id').onDelete('cascade'),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('space_id', 'uuid', (col) =>
      col.notNull().references('spaces.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('status', 'varchar', (col) =>
      col.notNull().defaultTo('active'),
    )
    .addColumn('assigned_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('assigned_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('unassigned_at', 'timestamptz')
    .addColumn('unassigned_by_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createIndex('idx_managed_task_assignees_active_task')
    .on('managed_task_assignees')
    .column('task_id')
    .unique()
    .where(sql.ref('status'), '=', 'active')
    .execute();

  await db.schema
    .createIndex('idx_managed_task_assignees_user_status')
    .on('managed_task_assignees')
    .columns(['task_space_id', 'user_id', 'status'])
    .execute();

  await db.schema
    .createTable('managed_task_appearances')
    .addColumn('id', 'uuid', (col) =>
      col.primaryKey().defaultTo(sql`gen_uuid_v7()`),
    )
    .addColumn('task_id', 'uuid', (col) =>
      col.notNull().references('managed_tasks.id').onDelete('cascade'),
    )
    .addColumn('task_space_id', 'uuid', (col) =>
      col.notNull().references('task_spaces.id').onDelete('cascade'),
    )
    .addColumn('workspace_id', 'uuid', (col) =>
      col.notNull().references('workspaces.id').onDelete('cascade'),
    )
    .addColumn('space_id', 'uuid', (col) =>
      col.notNull().references('spaces.id').onDelete('cascade'),
    )
    .addColumn('page_id', 'uuid', (col) =>
      col.notNull().references('pages.id').onDelete('cascade'),
    )
    .addColumn('user_id', 'uuid', (col) =>
      col.references('users.id').onDelete('set null'),
    )
    .addColumn('origin', 'varchar', (col) => col.notNull())
    .addColumn('node_id', 'varchar')
    .addColumn('appearance_task_item_json', 'jsonb')
    .addColumn('last_seen_at', 'timestamptz')
    .addColumn('removed_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createIndex('idx_managed_task_appearances_active')
    .on('managed_task_appearances')
    .columns(['task_id', 'page_id', 'origin'])
    .unique()
    .where(sql.ref('removed_at'), 'is', null)
    .execute();

  await db.schema
    .createIndex('idx_managed_task_appearances_page_origin')
    .on('managed_task_appearances')
    .columns(['page_id', 'origin', 'removed_at'])
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('managed_task_appearances').execute();
  await db.schema.dropTable('managed_task_assignees').execute();
  await db.schema.dropTable('managed_tasks').execute();
  await db.schema.dropTable('task_space_user_pages').execute();
  await db.schema.dropTable('task_spaces').execute();
}
