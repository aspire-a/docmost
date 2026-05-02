import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx } from '@docmost/db/utils';
import {
  InsertableTaskSpace,
  TaskSpace,
  UpdatableTaskSpace,
} from '@docmost/db/types/entity.types';
import { sql } from 'kysely';

@Injectable()
export class TaskSpaceRepo {
  private baseFields: Array<keyof TaskSpace> = [
    'id',
    'workspaceId',
    'spaceId',
    'enabled',
    'openTasksPageId',
    'archivePageId',
    'settings',
    'createdById',
    'updatedById',
    'createdAt',
    'updatedAt',
    'disabledAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async findById(
    taskSpaceId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpace | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaces')
      .select(this.baseFields)
      .where('id', '=', taskSpaceId)
      .executeTakeFirst();
  }

  async findBySpaceId(
    spaceId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpace | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaces')
      .select(this.baseFields)
      .where('spaceId', '=', spaceId)
      .executeTakeFirst();
  }

  async insert(
    taskSpace: InsertableTaskSpace,
    trx?: KyselyTransaction,
  ): Promise<TaskSpace | undefined> {
    return dbOrTx(this.db, trx)
      .insertInto('taskSpaces')
      .values(taskSpace)
      .returning(this.baseFields)
      .executeTakeFirst();
  }

  async upsertEnabled(
    taskSpace: InsertableTaskSpace,
    trx?: KyselyTransaction,
  ): Promise<TaskSpace | undefined> {
    return dbOrTx(this.db, trx)
      .insertInto('taskSpaces')
      .values(taskSpace)
      .onConflict((oc) =>
        oc.column('spaceId').doUpdateSet({
          enabled: true,
          disabledAt: null,
          updatedById: taskSpace.updatedById,
          updatedAt: sql`now()`,
        }),
      )
      .returning(this.baseFields)
      .executeTakeFirst();
  }

  async update(
    taskSpaceId: string,
    taskSpace: UpdatableTaskSpace,
    trx?: KyselyTransaction,
  ): Promise<TaskSpace | undefined> {
    return dbOrTx(this.db, trx)
      .updateTable('taskSpaces')
      .set({ ...taskSpace, updatedAt: new Date() })
      .where('id', '=', taskSpaceId)
      .returning(this.baseFields)
      .executeTakeFirst();
  }
}
