import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx } from '@docmost/db/utils';
import {
  InsertableManagedTaskAssignee,
  ManagedTaskAssignee,
  UpdatableManagedTaskAssignee,
} from '@docmost/db/types/entity.types';

export const ManagedTaskAssigneeStatus = {
  ACTIVE: 'active',
  UNASSIGNED: 'unassigned',
  COMPLETED: 'completed',
} as const;

export type ManagedTaskAssigneeStatus =
  (typeof ManagedTaskAssigneeStatus)[keyof typeof ManagedTaskAssigneeStatus];

@Injectable()
export class ManagedTaskAssigneeRepo {
  private baseFields: Array<keyof ManagedTaskAssignee> = [
    'id',
    'taskId',
    'taskSpaceId',
    'workspaceId',
    'spaceId',
    'userId',
    'status',
    'assignedAt',
    'assignedById',
    'unassignedAt',
    'unassignedById',
    'createdAt',
    'updatedAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async findActiveByTaskId(
    taskId: string,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAssignee | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('managedTaskAssignees')
      .select(this.baseFields)
      .where('taskId', '=', taskId)
      .where('status', '=', ManagedTaskAssigneeStatus.ACTIVE)
      .executeTakeFirst();
  }

  async insert(
    assignee: InsertableManagedTaskAssignee,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAssignee | undefined> {
    return dbOrTx(this.db, trx)
      .insertInto('managedTaskAssignees')
      .values(assignee)
      .returning(this.baseFields)
      .executeTakeFirst();
  }

  async update(
    assigneeId: string,
    assignee: UpdatableManagedTaskAssignee,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAssignee | undefined> {
    return dbOrTx(this.db, trx)
      .updateTable('managedTaskAssignees')
      .set({ ...assignee, updatedAt: new Date() })
      .where('id', '=', assigneeId)
      .returning(this.baseFields)
      .executeTakeFirst();
  }
}
