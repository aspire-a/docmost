import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { dbOrTx } from '@docmost/db/utils';
import {
  InsertableTaskSpaceUserPage,
  TaskSpaceUserPage,
  UpdatableTaskSpaceUserPage,
} from '@docmost/db/types/entity.types';

@Injectable()
export class TaskSpaceUserPageRepo {
  private baseFields: Array<keyof TaskSpaceUserPage> = [
    'id',
    'taskSpaceId',
    'workspaceId',
    'spaceId',
    'userId',
    'userPageId',
    'completedPageId',
    'displayNameSnapshot',
    'archivedAt',
    'createdAt',
    'updatedAt',
  ];

  constructor(@InjectKysely() private readonly db: KyselyDB) {}

  async findActiveByUserId(
    taskSpaceId: string,
    userId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaceUserPages')
      .select(this.baseFields)
      .where('taskSpaceId', '=', taskSpaceId)
      .where('userId', '=', userId)
      .where('archivedAt', 'is', null)
      .executeTakeFirst();
  }

  async findByUserId(
    taskSpaceId: string,
    userId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage | undefined> {
    const activeMapping = await this.findActiveByUserId(
      taskSpaceId,
      userId,
      trx,
    );
    if (activeMapping) {
      return activeMapping;
    }

    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaceUserPages')
      .select(this.baseFields)
      .where('taskSpaceId', '=', taskSpaceId)
      .where('userId', '=', userId)
      .orderBy('createdAt', 'desc')
      .executeTakeFirst();
  }

  async findByTaskSpaceId(
    taskSpaceId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage[]> {
    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaceUserPages')
      .select(this.baseFields)
      .where('taskSpaceId', '=', taskSpaceId)
      .execute();
  }

  async findActiveByUserPageId(
    taskSpaceId: string,
    userPageId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaceUserPages')
      .select(this.baseFields)
      .where('taskSpaceId', '=', taskSpaceId)
      .where('userPageId', '=', userPageId)
      .where('archivedAt', 'is', null)
      .executeTakeFirst();
  }

  async findActiveByCompletedPageId(
    taskSpaceId: string,
    completedPageId: string,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage | undefined> {
    return dbOrTx(this.db, trx)
      .selectFrom('taskSpaceUserPages')
      .select(this.baseFields)
      .where('taskSpaceId', '=', taskSpaceId)
      .where('completedPageId', '=', completedPageId)
      .where('archivedAt', 'is', null)
      .executeTakeFirst();
  }

  async insert(
    userPage: InsertableTaskSpaceUserPage,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage | undefined> {
    return dbOrTx(this.db, trx)
      .insertInto('taskSpaceUserPages')
      .values(userPage)
      .returning(this.baseFields)
      .executeTakeFirst();
  }

  async update(
    userPageId: string,
    userPage: UpdatableTaskSpaceUserPage,
    trx?: KyselyTransaction,
  ): Promise<TaskSpaceUserPage | undefined> {
    return dbOrTx(this.db, trx)
      .updateTable('taskSpaceUserPages')
      .set({ ...userPage, updatedAt: new Date() })
      .where('id', '=', userPageId)
      .returning(this.baseFields)
      .executeTakeFirst();
  }
}
