import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx } from '@docmost/db/utils';
import {
  InsertableManagedTask,
  ManagedTask,
  UpdatableManagedTask,
} from '@docmost/db/types/entity.types';

export const ManagedTaskStatus = {
  OPEN: 'open',
  UNASSIGNED: 'unassigned',
  COMPLETED: 'completed',
  DELETED: 'deleted',
} as const;

export type ManagedTaskStatus =
  (typeof ManagedTaskStatus)[keyof typeof ManagedTaskStatus];

@Injectable()
export class ManagedTaskRepo {
  private baseFields: Array<keyof ManagedTask> = [
    'id',
    'taskSpaceId',
    'workspaceId',
    'spaceId',
    'openPageId',
    'createdFromPageId',
    'createdFromNodeId',
    'currentAssigneeUserId',
    'status',
    'taskItemJson',
    'textContent',
    'lastOpenTaskHash',
    'createdById',
    'lastUpdatedById',
    'completedAt',
    'completedById',
    'deletedAt',
    'deletedById',
    'createdAt',
    'updatedAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async findById(
    taskId: string,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('managedTasks')
      .select(this.baseFields)
      .where('id', '=', taskId)
      .executeTakeFirst();
  }

  async findByTaskSpaceId(
    taskSpaceId: string,
    status?: ManagedTaskStatus,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask[]> {
    return dbOrTx(this.db, trx)
      .selectFrom('managedTasks')
      .select(this.baseFields)
      .where('taskSpaceId', '=', taskSpaceId)
      .$if(Boolean(status), (qb) => qb.where('status', '=', status))
      .execute();
  }

  async insert(
    task: InsertableManagedTask,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask | undefined> {
    return dbOrTx(this.db, trx)
      .insertInto('managedTasks')
      .values(task)
      .returning(this.baseFields)
      .executeTakeFirst();
  }

  async update(
    taskId: string,
    task: UpdatableManagedTask,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask | undefined> {
    return dbOrTx(this.db, trx)
      .updateTable('managedTasks')
      .set({ ...task, updatedAt: new Date() })
      .where('id', '=', taskId)
      .returning(this.baseFields)
      .executeTakeFirst();
  }
}
