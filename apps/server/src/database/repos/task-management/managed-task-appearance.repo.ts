import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx } from '@docmost/db/utils';
import {
  InsertableManagedTaskAppearance,
  ManagedTaskAppearance,
  UpdatableManagedTaskAppearance,
} from '@docmost/db/types/entity.types';

export const ManagedTaskAppearanceOrigin = {
  OPEN: 'open',
  ASSIGNED: 'assigned',
  COMPLETED: 'completed',
} as const;

export type ManagedTaskAppearanceOrigin =
  (typeof ManagedTaskAppearanceOrigin)[keyof typeof ManagedTaskAppearanceOrigin];

@Injectable()
export class ManagedTaskAppearanceRepo {
  private baseFields: Array<keyof ManagedTaskAppearance> = [
    'id',
    'taskId',
    'taskSpaceId',
    'workspaceId',
    'spaceId',
    'pageId',
    'userId',
    'origin',
    'nodeId',
    'appearanceTaskItemJson',
    'lastSeenAt',
    'removedAt',
    'createdAt',
    'updatedAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async findActiveByPageId(
    pageId: string,
    origin?: ManagedTaskAppearanceOrigin,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAppearance[]> {
    return dbOrTx(this.db, trx)
      .selectFrom('managedTaskAppearances')
      .select(this.baseFields)
      .where('pageId', '=', pageId)
      .where('removedAt', 'is', null)
      .$if(Boolean(origin), (qb) => qb.where('origin', '=', origin))
      .execute();
  }

  async findActiveByTaskId(
    taskId: string,
    origin?: ManagedTaskAppearanceOrigin,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAppearance[]> {
    return dbOrTx(this.db, trx)
      .selectFrom('managedTaskAppearances')
      .select(this.baseFields)
      .where('taskId', '=', taskId)
      .where('removedAt', 'is', null)
      .$if(Boolean(origin), (qb) => qb.where('origin', '=', origin))
      .execute();
  }

  async findActiveByTaskPageAndOrigin(
    input: {
      taskId: string;
      pageId: string;
      origin: ManagedTaskAppearanceOrigin;
    },
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAppearance | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('managedTaskAppearances')
      .select(this.baseFields)
      .where('taskId', '=', input.taskId)
      .where('pageId', '=', input.pageId)
      .where('origin', '=', input.origin)
      .where('removedAt', 'is', null)
      .executeTakeFirst();
  }

  async insert(
    appearance: InsertableManagedTaskAppearance,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAppearance | undefined> {
    return dbOrTx(this.db, trx)
      .insertInto('managedTaskAppearances')
      .values(appearance)
      .returning(this.baseFields)
      .executeTakeFirst();
  }

  async update(
    appearanceId: string,
    appearance: UpdatableManagedTaskAppearance,
    trx?: KyselyTransaction,
  ): Promise<ManagedTaskAppearance | undefined> {
    return dbOrTx(this.db, trx)
      .updateTable('managedTaskAppearances')
      .set({ ...appearance, updatedAt: new Date() })
      .where('id', '=', appearanceId)
      .returning(this.baseFields)
      .executeTakeFirst();
  }
}
