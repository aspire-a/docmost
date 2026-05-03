import { Injectable } from '@nestjs/common';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { TaskSpaceUserPageRepo } from '@docmost/db/repos/task-management/task-space-user-page.repo';
import {
  AssignmentSyncResult,
  CompletionSyncResult,
  OpenTasksMissingIdWritebackResult,
  RestoreSyncResult,
  TaskPageSyncService,
} from './task-page-sync.service';

export type TaskPageSyncRoute =
  | 'openTasks'
  | 'assignedUserPage'
  | 'completedTasksPage'
  | 'none'
  | 'disabled'
  | 'conflict';

export interface TriggerTaskPageSyncInput {
  pageId: string;
  workspaceId: string;
  spaceId: string;
  actorId?: string | null;
  reason?: string;
  origin?: string;
  persistedAt?: string;
}

export interface TriggerTaskPageSyncResult {
  route: TaskPageSyncRoute;
  taskSpaceId?: string;
  pageId: string;
  skippedReason?: string;
  matchedRoutes?: TaskPageSyncRoute[];
  writeback?: OpenTasksMissingIdWritebackResult;
  assignment?: AssignmentSyncResult;
  completion?: CompletionSyncResult;
  restore?: RestoreSyncResult;
}

@Injectable()
export class TaskPageSyncTriggerService {
  constructor(
    private readonly taskSpaceRepo: TaskSpaceRepo,
    private readonly taskSpaceUserPageRepo: TaskSpaceUserPageRepo,
    private readonly taskPageSyncService: TaskPageSyncService,
  ) {}

  async syncPersistedPage(
    input: TriggerTaskPageSyncInput,
  ): Promise<TriggerTaskPageSyncResult> {
    const taskSpace = await this.taskSpaceRepo.findBySpaceId(input.spaceId);

    if (!taskSpace) {
      return this.noop(input, 'no-task-space');
    }

    if (taskSpace.workspaceId !== input.workspaceId) {
      return this.noop(input, 'workspace-mismatch', taskSpace.id);
    }

    if (!taskSpace.enabled) {
      return {
        route: 'disabled',
        pageId: input.pageId,
        taskSpaceId: taskSpace.id,
        skippedReason: 'task-space-disabled',
      };
    }

    const matches: TaskPageSyncRoute[] = [];

    if (taskSpace.openTasksPageId === input.pageId) {
      matches.push('openTasks');
    }

    const assignedUserPage =
      await this.taskSpaceUserPageRepo.findActiveByUserPageId(
        taskSpace.id,
        input.pageId,
      );
    if (
      assignedUserPage?.userId &&
      assignedUserPage.userPageId === input.pageId
    ) {
      matches.push('assignedUserPage');
    }

    const completedTasksPage =
      await this.taskSpaceUserPageRepo.findActiveByCompletedPageId(
        taskSpace.id,
        input.pageId,
      );
    if (
      completedTasksPage?.userId &&
      completedTasksPage.completedPageId === input.pageId
    ) {
      matches.push('completedTasksPage');
    }

    if (matches.length === 0) {
      return this.noop(input, 'unmapped-page', taskSpace.id);
    }

    if (matches.length > 1) {
      return {
        route: 'conflict',
        pageId: input.pageId,
        taskSpaceId: taskSpace.id,
        skippedReason: 'multiple-managed-page-roles',
        matchedRoutes: matches,
      };
    }

    const actorId = input.actorId ?? undefined;
    const syncInput = {
      taskSpaceId: taskSpace.id,
      pageId: input.pageId,
      actorId,
    };

    if (matches[0] === 'openTasks') {
      const writeback =
        await this.taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage(
          syncInput,
        );
      const assignment =
        await this.taskPageSyncService.syncOpenTasksAssignments(syncInput);
      const completion =
        await this.taskPageSyncService.completeCheckedTasksForOpenTasksPage(
          syncInput,
        );

      return {
        route: 'openTasks',
        pageId: input.pageId,
        taskSpaceId: taskSpace.id,
        writeback,
        assignment,
        completion,
      };
    }

    if (matches[0] === 'assignedUserPage') {
      const completion =
        await this.taskPageSyncService.completeCheckedTasksForAssignedUserPage(
          syncInput,
        );

      return {
        route: 'assignedUserPage',
        pageId: input.pageId,
        taskSpaceId: taskSpace.id,
        completion,
      };
    }

    const restore =
      await this.taskPageSyncService.restoreUncheckedTasksForCompletedTasksPage(
        syncInput,
      );

    return {
      route: 'completedTasksPage',
      pageId: input.pageId,
      taskSpaceId: taskSpace.id,
      restore,
    };
  }

  private noop(
    input: TriggerTaskPageSyncInput,
    skippedReason: string,
    taskSpaceId?: string,
  ): TriggerTaskPageSyncResult {
    return {
      route: 'none',
      pageId: input.pageId,
      taskSpaceId,
      skippedReason,
    };
  }
}
