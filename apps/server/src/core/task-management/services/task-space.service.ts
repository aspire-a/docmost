import { Injectable } from '@nestjs/common';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { TaskSpace } from '@docmost/db/types/entity.types';
import { KyselyTransaction } from '@docmost/db/types/kysely.types';
import { TaskSpaceBootstrapService } from './task-space-bootstrap.service';

@Injectable()
export class TaskSpaceService {
  constructor(
    private readonly taskSpaceRepo: TaskSpaceRepo,
    private readonly taskSpaceBootstrapService: TaskSpaceBootstrapService,
  ) {}

  async findBySpaceId(spaceId: string): Promise<TaskSpace | undefined> {
    return this.taskSpaceRepo.findBySpaceId(spaceId);
  }

  async setTaskManagementEnabled(
    input: {
      workspaceId: string;
      spaceId: string;
      enabled: boolean;
      actorId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<TaskSpace | undefined> {
    if (input.enabled) {
      const taskSpace = await this.taskSpaceRepo.upsertEnabled(
        {
          workspaceId: input.workspaceId,
          spaceId: input.spaceId,
          enabled: true,
          disabledAt: null,
          createdById: input.actorId,
          updatedById: input.actorId,
        },
        trx,
      );

      if (!taskSpace) {
        return undefined;
      }

      return this.taskSpaceBootstrapService.ensureTaskSpacePages(
        {
          taskSpace,
          actorId: input.actorId,
        },
        trx,
      );
    }

    const taskSpace = await this.taskSpaceRepo.findBySpaceId(
      input.spaceId,
      trx,
    );

    if (!taskSpace) {
      return undefined;
    }

    return this.taskSpaceRepo.update(
      taskSpace.id,
      {
        enabled: false,
        disabledAt: taskSpace.disabledAt ?? new Date(),
        updatedById: input.actorId,
      },
      trx,
    );
  }

  async handleMembersAdded(
    input: {
      workspaceId: string;
      spaceId: string;
      userIds: string[];
      actorId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<void> {
    const taskSpace = await this.taskSpaceRepo.findBySpaceId(
      input.spaceId,
      trx,
    );

    if (!taskSpace?.enabled || input.userIds.length === 0) {
      return;
    }

    await this.taskSpaceBootstrapService.ensurePagesForUsers(
      {
        taskSpace,
        userIds: input.userIds,
        actorId: input.actorId,
      },
      trx,
    );
  }

  async handleMembersRemoved(
    input: {
      workspaceId: string;
      spaceId: string;
      userIds: string[];
      actorId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<void> {
    const taskSpace = await this.taskSpaceRepo.findBySpaceId(
      input.spaceId,
      trx,
    );

    if (!taskSpace?.enabled || input.userIds.length === 0) {
      return;
    }

    await this.taskSpaceBootstrapService.archiveUserPagesForRemovedUsers(
      {
        taskSpace,
        userIds: input.userIds,
        actorId: input.actorId,
      },
      trx,
    );
  }
}
