import { Injectable } from '@nestjs/common';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import { SpaceAccessUser } from '@docmost/db/repos/space/types';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { TaskSpaceUserPageRepo } from '@docmost/db/repos/task-management/task-space-user-page.repo';
import {
  InsertablePage,
  Page,
  TaskSpace,
  TaskSpaceUserPage,
  UpdatablePage,
} from '@docmost/db/types/entity.types';
import { KyselyDB, KyselyTransaction } from '@docmost/db/types/kysely.types';
import { executeTx } from '@docmost/db/utils';
import { generateSlugId } from '../../../common/helpers';
import { InjectKysely } from 'nestjs-kysely';

const OPEN_TASKS_PAGE_TITLE = 'Open Tasks';
const ARCHIVE_PAGE_TITLE = 'Archive';
const COMPLETED_TASKS_PAGE_TITLE = 'Completed Tasks';

@Injectable()
export class TaskSpaceBootstrapService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly taskSpaceRepo: TaskSpaceRepo,
    private readonly taskSpaceUserPageRepo: TaskSpaceUserPageRepo,
    private readonly pageRepo: PageRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
  ) {}

  async ensureTaskSpacePages(
    input: {
      taskSpace: TaskSpace;
      actorId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<TaskSpace> {
    return executeTx(
      this.db,
      async (trx) => {
        let taskSpace =
          (await this.taskSpaceRepo.findById(input.taskSpace.id, trx)) ??
          input.taskSpace;

        const openTasksPage = await this.ensureRootPage(
          taskSpace.openTasksPageId,
          OPEN_TASKS_PAGE_TITLE,
          taskSpace,
          input.actorId,
          trx,
        );
        const archivePage = await this.ensureRootPage(
          taskSpace.archivePageId,
          ARCHIVE_PAGE_TITLE,
          taskSpace,
          input.actorId,
          trx,
        );

        if (
          taskSpace.openTasksPageId !== openTasksPage.id ||
          taskSpace.archivePageId !== archivePage.id
        ) {
          const updatedTaskSpace = await this.taskSpaceRepo.update(
            taskSpace.id,
            {
              openTasksPageId: openTasksPage.id,
              archivePageId: archivePage.id,
              updatedById: input.actorId,
            },
            trx,
          );
          taskSpace = updatedTaskSpace ?? {
            ...taskSpace,
            openTasksPageId: openTasksPage.id,
            archivePageId: archivePage.id,
            updatedById: input.actorId,
          };
        }

        const users = await this.spaceMemberRepo.getUsersWithSpaceAccess(
          taskSpace.spaceId,
          taskSpace.workspaceId,
          trx,
        );

        await this.ensurePagesForUsers(
          {
            taskSpace,
            userIds: users.map((user) => user.id),
            actorId: input.actorId,
          },
          trx,
        );

        return taskSpace;
      },
      trx,
    );
  }

  async ensurePagesForUsers(
    input: {
      taskSpace: TaskSpace;
      userIds: string[];
      actorId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<void> {
    if (input.userIds.length === 0) {
      return;
    }

    await executeTx(
      this.db,
      async (trx) => {
        const taskSpace =
          (await this.taskSpaceRepo.findById(input.taskSpace.id, trx)) ??
          input.taskSpace;
        const userIdSet = new Set(input.userIds);
        const users = (
          await this.spaceMemberRepo.getUsersWithSpaceAccess(
            taskSpace.spaceId,
            taskSpace.workspaceId,
            trx,
          )
        ).filter((user) => userIdSet.has(user.id));

        for (const user of users) {
          await this.ensureUserPages(taskSpace, user, input.actorId, trx);
        }
      },
      trx,
    );
  }

  async archiveUserPagesForRemovedUsers(
    input: {
      taskSpace: TaskSpace;
      userIds: string[];
      actorId?: string;
    },
    trx?: KyselyTransaction,
  ): Promise<void> {
    if (input.userIds.length === 0) {
      return;
    }

    await executeTx(
      this.db,
      async (trx) => {
        let taskSpace =
          (await this.taskSpaceRepo.findById(input.taskSpace.id, trx)) ??
          input.taskSpace;
        const remainingAccessUserIds =
          await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
            input.userIds,
            taskSpace.spaceId,
            trx,
          );
        const removedUserIds = input.userIds.filter(
          (userId) => !remainingAccessUserIds.has(userId),
        );

        if (removedUserIds.length === 0) {
          return;
        }

        const archiveResult = await this.ensureArchivePage(
          taskSpace,
          input.actorId,
          trx,
        );
        taskSpace = archiveResult.taskSpace;

        for (const userId of removedUserIds) {
          const mapping = await this.taskSpaceUserPageRepo.findActiveByUserId(
            taskSpace.id,
            userId,
            trx,
          );
          if (!mapping) {
            continue;
          }

          const archivedAt = new Date();
          const userPage = await this.findValidMappedPage(
            mapping.userPageId,
            taskSpace.workspaceId,
            taskSpace.spaceId,
            trx,
          );

          if (userPage && userPage.parentPageId !== archiveResult.page.id) {
            const pageUpdate: UpdatablePage = {
              parentPageId: archiveResult.page.id,
              position: await this.pageRepo.nextPagePosition(
                taskSpace.spaceId,
                archiveResult.page.id,
                trx,
              ),
              workspaceId: taskSpace.workspaceId,
            };
            if (input.actorId) {
              pageUpdate.lastUpdatedById = input.actorId;
            }

            await this.pageRepo.updatePage(
              pageUpdate,
              userPage.id,
              trx,
            );
          }

          await this.taskSpaceUserPageRepo.update(
            mapping.id,
            { archivedAt },
            trx,
          );
        }
      },
      trx,
    );
  }

  private async ensureArchivePage(
    taskSpace: TaskSpace,
    actorId: string | undefined,
    trx: KyselyTransaction,
  ): Promise<{ taskSpace: TaskSpace; page: Page }> {
    const archivePage = await this.ensureRootPage(
      taskSpace.archivePageId,
      ARCHIVE_PAGE_TITLE,
      taskSpace,
      actorId,
      trx,
    );

    if (taskSpace.archivePageId === archivePage.id) {
      return { taskSpace, page: archivePage };
    }

    const updatedTaskSpace = await this.taskSpaceRepo.update(
      taskSpace.id,
      {
        archivePageId: archivePage.id,
        updatedById: actorId,
      },
      trx,
    );

    return {
      taskSpace: updatedTaskSpace ?? {
        ...taskSpace,
        archivePageId: archivePage.id,
        updatedById: actorId,
      },
      page: archivePage,
    };
  }

  private async ensureRootPage(
    pageId: string | null | undefined,
    title: string,
    taskSpace: TaskSpace,
    actorId: string | undefined,
    trx: KyselyTransaction,
  ): Promise<Page> {
    const mappedPage = await this.findValidMappedPage(
      pageId,
      taskSpace.workspaceId,
      taskSpace.spaceId,
      trx,
    );

    if (mappedPage) {
      return mappedPage;
    }

    return this.createManagedPage(
      {
        title,
        parentPageId: null,
        workspaceId: taskSpace.workspaceId,
        spaceId: taskSpace.spaceId,
        actorId,
      },
      trx,
    );
  }

  private async ensureUserPages(
    taskSpace: TaskSpace,
    user: SpaceAccessUser,
    actorId: string | undefined,
    trx: KyselyTransaction,
  ): Promise<TaskSpaceUserPage> {
    const mapping = await this.taskSpaceUserPageRepo.findByUserId(
      taskSpace.id,
      user.id,
      trx,
    );
    const displayName = this.getUserDisplayName(user);

    const userPage =
      (await this.findValidMappedPage(
        mapping?.userPageId,
        taskSpace.workspaceId,
        taskSpace.spaceId,
        trx,
      )) ??
      (await this.createManagedPage(
        {
          title: displayName,
          parentPageId: null,
          workspaceId: taskSpace.workspaceId,
          spaceId: taskSpace.spaceId,
          actorId,
        },
        trx,
      ));
    if (mapping?.archivedAt && userPage.parentPageId) {
      const pageUpdate: UpdatablePage = {
        parentPageId: null,
        position: await this.pageRepo.nextPagePosition(
          taskSpace.spaceId,
          null,
          trx,
        ),
        workspaceId: taskSpace.workspaceId,
      };
      if (actorId) {
        pageUpdate.lastUpdatedById = actorId;
      }

      await this.pageRepo.updatePage(
        pageUpdate,
        userPage.id,
        trx,
      );
    }

    const completedPage =
      (await this.findValidMappedPage(
        mapping?.completedPageId,
        taskSpace.workspaceId,
        taskSpace.spaceId,
        trx,
      )) ??
      (await this.createManagedPage(
        {
          title: COMPLETED_TASKS_PAGE_TITLE,
          parentPageId: userPage.id,
          workspaceId: taskSpace.workspaceId,
          spaceId: taskSpace.spaceId,
          actorId,
        },
        trx,
      ));

    if (!mapping) {
      return (await this.taskSpaceUserPageRepo.insert(
        {
          taskSpaceId: taskSpace.id,
          workspaceId: taskSpace.workspaceId,
          spaceId: taskSpace.spaceId,
          userId: user.id,
          userPageId: userPage.id,
          completedPageId: completedPage.id,
          displayNameSnapshot: displayName,
        },
        trx,
      )) as TaskSpaceUserPage;
    }

    if (
      mapping.userPageId !== userPage.id ||
      mapping.completedPageId !== completedPage.id ||
      mapping.archivedAt !== null ||
      !mapping.displayNameSnapshot
    ) {
      return (
        (await this.taskSpaceUserPageRepo.update(
          mapping.id,
          {
            userPageId: userPage.id,
            completedPageId: completedPage.id,
            archivedAt: null,
            displayNameSnapshot: mapping.displayNameSnapshot ?? displayName,
          },
          trx,
        )) ?? mapping
      );
    }

    return mapping;
  }

  private async findValidMappedPage(
    pageId: string | null | undefined,
    workspaceId: string,
    spaceId: string,
    trx: KyselyTransaction,
  ): Promise<Page | undefined> {
    if (!pageId) {
      return undefined;
    }

    const page = await this.pageRepo.findById(pageId, { trx });
    if (
      page &&
      !page.deletedAt &&
      page.workspaceId === workspaceId &&
      page.spaceId === spaceId
    ) {
      return page;
    }

    return undefined;
  }

  private async createManagedPage(
    input: {
      title: string;
      parentPageId: string | null;
      workspaceId: string;
      spaceId: string;
      actorId?: string;
    },
    trx: KyselyTransaction,
  ): Promise<Page> {
    const page: InsertablePage = {
      slugId: generateSlugId(),
      title: input.title,
      position: await this.pageRepo.nextPagePosition(
        input.spaceId,
        input.parentPageId,
        trx,
      ),
      parentPageId: input.parentPageId,
      spaceId: input.spaceId,
      workspaceId: input.workspaceId,
      creatorId: input.actorId ?? null,
      lastUpdatedById: input.actorId ?? null,
    };

    return this.pageRepo.insertPage(page, trx);
  }

  private getUserDisplayName(user: SpaceAccessUser): string {
    return user.name || user.email;
  }
}
