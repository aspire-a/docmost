import { Injectable } from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { v7 as uuidv7 } from 'uuid';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { SpaceMemberRepo } from '@docmost/db/repos/space/space-member.repo';
import {
  ManagedTaskAppearanceOrigin,
  ManagedTaskAppearanceRepo,
} from '@docmost/db/repos/task-management/managed-task-appearance.repo';
import {
  ManagedTaskAssigneeRepo,
  ManagedTaskAssigneeStatus,
} from '@docmost/db/repos/task-management/managed-task-assignee.repo';
import {
  ManagedTaskRepo,
  ManagedTaskStatus,
} from '@docmost/db/repos/task-management/managed-task.repo';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { TaskSpaceUserPageRepo } from '@docmost/db/repos/task-management/task-space-user-page.repo';
import {
  ManagedTask,
  ManagedTaskAppearance,
  TaskSpace,
  TaskSpaceUserPage,
} from '@docmost/db/types/entity.types';
import { KyselyDB } from '@docmost/db/types/kysely.types';
import { executeTx } from '@docmost/db/utils';
import { ManagedTaskService } from './managed-task.service';
import { TaskSpaceBootstrapService } from './task-space-bootstrap.service';
import {
  ManagedTaskSnapshot,
  parseManagedTaskPageContent,
  ProseMirrorJsonNode,
} from './task-page-parser';
import {
  AssignedTaskAppearanceMutationInput,
  ManagedTaskAppearanceMutationInput,
  TaskItemAttrUpdate,
  TaskPageMutationService,
  RemoveManagedTaskAppearanceInput,
} from './task-page-mutation.service';

export interface OpenTasksMissingIdWritebackResult {
  changed: boolean;
  skippedReason?: string;
  parsedTaskCount: number;
  missingIdCount: number;
  mutatedTaskCount: number;
  managedTaskCount: number;
}

export interface AssignmentSyncResult {
  changed: boolean;
  skippedReason?: string;
  parsedTaskCount: number;
  assignedCount: number;
  unassignedCount: number;
  deletedCount: number;
  appearanceMutationCount: number;
}

export interface CompletionSyncResult {
  changed: boolean;
  skippedReason?: string;
  parsedTaskCount: number;
  completedCount: number;
  skippedCompletionCount: number;
  appearanceMutationCount: number;
}

export interface RestoreSyncResult {
  changed: boolean;
  skippedReason?: string;
  parsedTaskCount: number;
  restoredCount: number;
  skippedRestoreCount: number;
  appearanceMutationCount: number;
}

type DeferredPageMutation =
  | {
      kind: 'upsert-open';
      input: ManagedTaskAppearanceMutationInput;
    }
  | {
      kind: 'upsert-assigned';
      input: AssignedTaskAppearanceMutationInput;
    }
  | {
      kind: 'upsert-completed';
      input: ManagedTaskAppearanceMutationInput;
    }
  | {
      kind: 'remove-managed';
      input: RemoveManagedTaskAppearanceInput;
      markRemovedAppearanceIds?: string[];
    }
  | {
      kind: 'remove-assigned';
      input: Omit<RemoveManagedTaskAppearanceInput, 'origin'>;
      markRemovedAppearanceIds?: string[];
    };

@Injectable()
export class TaskPageSyncService {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly taskSpaceRepo: TaskSpaceRepo,
    private readonly pageRepo: PageRepo,
    private readonly taskPageMutationService: TaskPageMutationService,
    private readonly managedTaskService: ManagedTaskService,
    private readonly managedTaskRepo: ManagedTaskRepo,
    private readonly managedTaskAssigneeRepo: ManagedTaskAssigneeRepo,
    private readonly managedTaskAppearanceRepo: ManagedTaskAppearanceRepo,
    private readonly taskSpaceUserPageRepo: TaskSpaceUserPageRepo,
    private readonly spaceMemberRepo: SpaceMemberRepo,
    private readonly taskSpaceBootstrapService: TaskSpaceBootstrapService,
  ) {}

  async writeMissingManagedTaskIdsForOpenTasksPage(input: {
    taskSpaceId: string;
    pageId: string;
    actorId?: string;
  }): Promise<OpenTasksMissingIdWritebackResult> {
    const taskSpace = await this.taskSpaceRepo.findById(input.taskSpaceId);

    if (!taskSpace?.enabled) {
      return this.skipped('task-space-disabled');
    }

    if (taskSpace.openTasksPageId !== input.pageId) {
      return this.skipped('not-open-tasks-page');
    }

    const page = await this.pageRepo.findById(input.pageId);
    if (
      !page ||
      page.deletedAt ||
      page.workspaceId !== taskSpace.workspaceId ||
      page.spaceId !== taskSpace.spaceId
    ) {
      return this.skipped('invalid-open-tasks-page');
    }

    const doc = await this.taskPageMutationService.readPageDocument({
      pageId: input.pageId,
      actorId: input.actorId,
    });
    const snapshots = this.parseOpenTasksPage(taskSpace, input.pageId, doc);
    const missingIdSnapshots = snapshots.filter(
      (snapshot) => snapshot.needsManagedTaskId,
    );

    if (missingIdSnapshots.length === 0) {
      return {
        changed: false,
        parsedTaskCount: snapshots.length,
        missingIdCount: 0,
        mutatedTaskCount: 0,
        managedTaskCount: 0,
      };
    }

    const generatedIdsByPath = new Map<string, string>();
    const updates: TaskItemAttrUpdate[] = missingIdSnapshots.map((snapshot) => {
      const managedTaskId = uuidv7();
      generatedIdsByPath.set(this.pathKey(snapshot.path), managedTaskId);

      return {
        path: snapshot.path,
        skipIfManagedTaskIdPresent: true,
        attrs: {
          managedTaskId,
          managedTaskSpaceId: taskSpace.id,
          managedTaskOrigin: 'open',
          sourcePageId: input.pageId,
        },
      };
    });

    const mutationResult =
      await this.taskPageMutationService.updateTaskItemAttrs({
        pageId: input.pageId,
        actorId: input.actorId,
        updates,
      });

    const updatedSnapshots = this.parseOpenTasksPage(
      taskSpace,
      input.pageId,
      mutationResult.doc,
    );
    const generatedSnapshots = updatedSnapshots.filter((snapshot) => {
      const generatedId = generatedIdsByPath.get(this.pathKey(snapshot.path));
      return Boolean(generatedId && snapshot.managedTaskId === generatedId);
    });

    if (generatedSnapshots.length > 0) {
      await executeTx(this.db, async (trx) => {
        for (const snapshot of generatedSnapshots) {
          await this.managedTaskService.upsertOpenTaskIdentitySnapshot(
            snapshot,
            input.actorId,
            trx,
          );
        }
      });
    }

    return {
      changed: mutationResult.changed || generatedSnapshots.length > 0,
      parsedTaskCount: snapshots.length,
      missingIdCount: missingIdSnapshots.length,
      mutatedTaskCount: mutationResult.appliedUpdateCount,
      managedTaskCount: generatedSnapshots.length,
    };
  }

  async syncOpenTasksAssignments(input: {
    taskSpaceId: string;
    pageId: string;
    actorId?: string;
  }): Promise<AssignmentSyncResult> {
    const writebackResult =
      await this.writeMissingManagedTaskIdsForOpenTasksPage(input);

    const taskSpace = await this.taskSpaceRepo.findById(input.taskSpaceId);
    const skippedReason = await this.getOpenTasksSkipReason(
      taskSpace,
      input.pageId,
    );
    if (skippedReason) {
      return this.skippedAssignment(skippedReason);
    }

    const doc = await this.taskPageMutationService.readPageDocument({
      pageId: input.pageId,
      actorId: input.actorId,
    });
    const snapshots = this.parseOpenTasksPage(taskSpace, input.pageId, doc);
    const managedSnapshots = snapshots.filter(
      (snapshot) => snapshot.managedTaskId,
    );
    const currentOpenTaskIds = new Set(
      managedSnapshots.map((snapshot) => snapshot.managedTaskId),
    );

    const result: AssignmentSyncResult = {
      changed: writebackResult.changed,
      parsedTaskCount: snapshots.length,
      assignedCount: 0,
      unassignedCount: 0,
      deletedCount: 0,
      appearanceMutationCount: 0,
    };
    const pendingPageMutations: DeferredPageMutation[] = [];

    await executeTx(this.db, async (trx) => {
      for (const snapshot of managedSnapshots) {
        await this.managedTaskService.upsertOpenTaskIdentitySnapshot(
          snapshot,
          input.actorId,
          trx,
        );
      }

      for (const snapshot of managedSnapshots) {
        const assignmentTarget = await this.resolveAssignmentTarget(
          taskSpace,
          snapshot.assignedUserId,
          input.actorId,
          trx,
        );

        if (!assignmentTarget) {
          const changed = await this.unassignTask(
            snapshot.managedTaskId,
            input.actorId,
            trx,
            pendingPageMutations,
          );
          if (changed) {
            result.changed = true;
            result.unassignedCount += 1;
          }
          continue;
        }

        const assignmentResult = await this.assignTask(
          snapshot,
          assignmentTarget,
          input.actorId,
          trx,
          pendingPageMutations,
        );
        if (assignmentResult.changed) {
          result.changed = true;
        }
        result.assignedCount += assignmentResult.assigned ? 1 : 0;
        result.appearanceMutationCount +=
          assignmentResult.appearanceMutationCount;
      }

      if (writebackResult.missingIdCount === 0) {
        const existingTasks = await this.managedTaskRepo.findByTaskSpaceId(
          taskSpace.id,
          undefined,
          trx,
        );
        const deletedTasks = existingTasks.filter(
          (task) =>
            task.openPageId === input.pageId &&
            task.status !== ManagedTaskStatus.COMPLETED &&
            task.status !== ManagedTaskStatus.DELETED &&
            !currentOpenTaskIds.has(task.id),
        );

        for (const task of deletedTasks) {
          const deleted = await this.markTaskDeleted(
            task,
            input.actorId,
            trx,
            pendingPageMutations,
          );
          if (deleted) {
            result.changed = true;
            result.deletedCount += 1;
          }
        }
      }
    });

    await this.applyDeferredPageMutations(pendingPageMutations, result);

    return result;
  }

  async completeCheckedTasksForOpenTasksPage(input: {
    taskSpaceId: string;
    pageId: string;
    actorId?: string;
  }): Promise<CompletionSyncResult> {
    const writebackResult =
      await this.writeMissingManagedTaskIdsForOpenTasksPage(input);

    const taskSpace = await this.taskSpaceRepo.findById(input.taskSpaceId);
    const skippedReason = await this.getOpenTasksSkipReason(
      taskSpace,
      input.pageId,
    );
    if (skippedReason) {
      return this.skippedCompletion(skippedReason);
    }

    const doc = await this.taskPageMutationService.readPageDocument({
      pageId: input.pageId,
      actorId: input.actorId,
    });
    const snapshots = this.parseOpenTasksPage(taskSpace, input.pageId, doc);
    const checkedOpenSnapshots = snapshots.filter(
      (snapshot) =>
        snapshot.checked &&
        snapshot.managedTaskId &&
        snapshot.managedAttrs.managedTaskOrigin ===
          ManagedTaskAppearanceOrigin.OPEN,
    );

    const result: CompletionSyncResult = {
      changed: writebackResult.changed,
      parsedTaskCount: snapshots.length,
      completedCount: 0,
      skippedCompletionCount: 0,
      appearanceMutationCount: 0,
    };
    const pendingPageMutations: DeferredPageMutation[] = [];
    const processedTaskIds = new Set(
      checkedOpenSnapshots.map((snapshot) => snapshot.managedTaskId),
    );

    await executeTx(this.db, async (trx) => {
      for (const snapshot of checkedOpenSnapshots) {
        const completion = await this.completeManagedTask(
          {
            taskSpace,
            taskId: snapshot.managedTaskId,
            sourceSnapshot: snapshot,
            actorId: input.actorId,
          },
          trx,
          pendingPageMutations,
        );
        result.changed = result.changed || completion.changed;
        result.appearanceMutationCount += completion.appearanceMutationCount;
        if (completion.completed) {
          result.completedCount += 1;
        } else if (completion.skippedReason) {
          result.skippedCompletionCount += 1;
        }
      }
      const staleCleanupCount = await this.queueStaleSourceAppearanceCleanup(
        {
          taskSpace,
          pageId: input.pageId,
          origin: ManagedTaskAppearanceOrigin.OPEN,
          taskStatus: ManagedTaskStatus.COMPLETED,
          actorId: input.actorId,
          excludeTaskIds: processedTaskIds,
        },
        trx,
        pendingPageMutations,
      );
      if (staleCleanupCount > 0) {
        result.changed = true;
      }
    });

    await this.applyDeferredPageMutations(pendingPageMutations, result);

    return result;
  }

  async completeCheckedTasksForAssignedUserPage(input: {
    taskSpaceId: string;
    pageId: string;
    actorId?: string;
  }): Promise<CompletionSyncResult> {
    const taskSpace = await this.taskSpaceRepo.findById(input.taskSpaceId);
    if (!taskSpace?.enabled) {
      return this.skippedCompletion('task-space-disabled');
    }

    const mapping = await this.taskSpaceUserPageRepo.findActiveByUserPageId(
      taskSpace.id,
      input.pageId,
    );
    if (
      !mapping?.userId ||
      mapping.userPageId !== input.pageId ||
      !(await this.isValidMappedUserPage(taskSpace, mapping.userPageId, undefined))
    ) {
      return this.skippedCompletion('not-assigned-user-page');
    }

    const doc = await this.taskPageMutationService.readPageDocument({
      pageId: input.pageId,
      actorId: input.actorId,
    });
    const snapshots = this.parseManagedTaskPage(taskSpace, input.pageId, doc);
    const checkedAssignedSnapshots = snapshots.filter(
      (snapshot) =>
        snapshot.checked &&
        snapshot.managedTaskId &&
        snapshot.managedAttrs.managedTaskOrigin ===
          ManagedTaskAppearanceOrigin.ASSIGNED,
    );

    const result: CompletionSyncResult = {
      changed: false,
      parsedTaskCount: snapshots.length,
      completedCount: 0,
      skippedCompletionCount: 0,
      appearanceMutationCount: 0,
    };
    const pendingPageMutations: DeferredPageMutation[] = [];
    const processedTaskIds = new Set(
      checkedAssignedSnapshots.map((snapshot) => snapshot.managedTaskId),
    );

    await executeTx(this.db, async (trx) => {
      for (const snapshot of checkedAssignedSnapshots) {
        const completion = await this.completeManagedTask(
          {
            taskSpace,
            taskId: snapshot.managedTaskId,
            sourceSnapshot: snapshot,
            actorId: input.actorId,
          },
          trx,
          pendingPageMutations,
        );
        result.changed = result.changed || completion.changed;
        result.appearanceMutationCount += completion.appearanceMutationCount;
        if (completion.completed) {
          result.completedCount += 1;
        } else if (completion.skippedReason) {
          result.skippedCompletionCount += 1;
        }
      }
      const staleCleanupCount = await this.queueStaleSourceAppearanceCleanup(
        {
          taskSpace,
          pageId: input.pageId,
          origin: ManagedTaskAppearanceOrigin.ASSIGNED,
          taskStatus: ManagedTaskStatus.COMPLETED,
          actorId: input.actorId,
          excludeTaskIds: processedTaskIds,
        },
        trx,
        pendingPageMutations,
      );
      if (staleCleanupCount > 0) {
        result.changed = true;
      }
    });

    await this.applyDeferredPageMutations(pendingPageMutations, result);

    return result;
  }

  async restoreUncheckedTasksForCompletedTasksPage(input: {
    taskSpaceId: string;
    pageId: string;
    actorId?: string;
  }): Promise<RestoreSyncResult> {
    const taskSpace = await this.taskSpaceRepo.findById(input.taskSpaceId);
    if (!taskSpace?.enabled) {
      return this.skippedRestore('task-space-disabled');
    }

    const mapping =
      await this.taskSpaceUserPageRepo.findActiveByCompletedPageId(
        taskSpace.id,
        input.pageId,
      );
    if (
      !mapping?.userId ||
      mapping.completedPageId !== input.pageId ||
      !(await this.isValidMappedUserPage(
        taskSpace,
        mapping.completedPageId,
        undefined,
      ))
    ) {
      return this.skippedRestore('not-completed-tasks-page');
    }

    const doc = await this.taskPageMutationService.readPageDocument({
      pageId: input.pageId,
      actorId: input.actorId,
    });
    const snapshots = this.parseManagedTaskPage(taskSpace, input.pageId, doc);
    const uncheckedCompletedSnapshots = snapshots.filter(
      (snapshot) =>
        !snapshot.checked &&
        snapshot.managedTaskId &&
        snapshot.managedAttrs.managedTaskOrigin ===
          ManagedTaskAppearanceOrigin.COMPLETED,
    );

    const result: RestoreSyncResult = {
      changed: false,
      parsedTaskCount: snapshots.length,
      restoredCount: 0,
      skippedRestoreCount: 0,
      appearanceMutationCount: 0,
    };
    const pendingPageMutations: DeferredPageMutation[] = [];
    const processedTaskIds = new Set(
      uncheckedCompletedSnapshots.map((snapshot) => snapshot.managedTaskId),
    );

    await executeTx(this.db, async (trx) => {
      for (const snapshot of uncheckedCompletedSnapshots) {
        const restore = await this.restoreManagedTask(
          {
            taskSpace,
            completedPageId: input.pageId,
            completedMapping: mapping,
            sourceSnapshot: snapshot,
            actorId: input.actorId,
          },
          trx,
          pendingPageMutations,
        );
        result.changed = result.changed || restore.changed;
        result.appearanceMutationCount += restore.appearanceMutationCount;
        if (restore.restored) {
          result.restoredCount += 1;
        } else if (restore.skippedReason) {
          result.skippedRestoreCount += 1;
        }
      }
      const staleCleanupCount = await this.queueStaleSourceAppearanceCleanup(
        {
          taskSpace,
          pageId: input.pageId,
          origin: ManagedTaskAppearanceOrigin.COMPLETED,
          taskStatus: ManagedTaskStatus.OPEN,
          actorId: input.actorId,
          excludeTaskIds: processedTaskIds,
        },
        trx,
        pendingPageMutations,
      );
      if (staleCleanupCount > 0) {
        result.changed = true;
      }
    });

    await this.applyDeferredPageMutations(pendingPageMutations, result);

    return result;
  }

  private parseOpenTasksPage(
    taskSpace: TaskSpace,
    pageId: string,
    doc: any,
  ): ManagedTaskSnapshot[] {
    return this.parseManagedTaskPage(taskSpace, pageId, doc);
  }

  private parseManagedTaskPage(
    taskSpace: TaskSpace,
    pageId: string,
    doc: any,
  ): ManagedTaskSnapshot[] {
    return parseManagedTaskPageContent({
      doc,
      taskSpaceId: taskSpace.id,
      workspaceId: taskSpace.workspaceId,
      spaceId: taskSpace.spaceId,
      pageId,
    });
  }

  private skipped(
    skippedReason: string,
  ): OpenTasksMissingIdWritebackResult {
    return {
      changed: false,
      skippedReason,
      parsedTaskCount: 0,
      missingIdCount: 0,
      mutatedTaskCount: 0,
      managedTaskCount: 0,
    };
  }

  private pathKey(path: number[]): string {
    return path.join('.');
  }

  private async getOpenTasksSkipReason(
    taskSpace: TaskSpace | undefined,
    pageId: string,
  ): Promise<string | undefined> {
    if (!taskSpace?.enabled) {
      return 'task-space-disabled';
    }

    if (taskSpace.openTasksPageId !== pageId) {
      return 'not-open-tasks-page';
    }

    const page = await this.pageRepo.findById(pageId);
    if (
      !page ||
      page.deletedAt ||
      page.workspaceId !== taskSpace.workspaceId ||
      page.spaceId !== taskSpace.spaceId
    ) {
      return 'invalid-open-tasks-page';
    }

    return undefined;
  }

  private skippedAssignment(skippedReason: string): AssignmentSyncResult {
    return {
      changed: false,
      skippedReason,
      parsedTaskCount: 0,
      assignedCount: 0,
      unassignedCount: 0,
      deletedCount: 0,
      appearanceMutationCount: 0,
    };
  }

  private skippedCompletion(skippedReason: string): CompletionSyncResult {
    return {
      changed: false,
      skippedReason,
      parsedTaskCount: 0,
      completedCount: 0,
      skippedCompletionCount: 0,
      appearanceMutationCount: 0,
    };
  }

  private skippedRestore(skippedReason: string): RestoreSyncResult {
    return {
      changed: false,
      skippedReason,
      parsedTaskCount: 0,
      restoredCount: 0,
      skippedRestoreCount: 0,
      appearanceMutationCount: 0,
    };
  }

  private async resolveAssignmentTarget(
    taskSpace: TaskSpace,
    userId: string | null,
    actorId: string | undefined,
    trx: any,
  ): Promise<TaskSpaceUserPage | undefined> {
    if (!userId) {
      return undefined;
    }

    const accessUserIds = await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
      [userId],
      taskSpace.spaceId,
      trx,
    );
    if (!accessUserIds.has(userId)) {
      return undefined;
    }

    const mapping = await this.taskSpaceUserPageRepo.findByUserId(
      taskSpace.id,
      userId,
      trx,
    );
    if (mapping?.archivedAt) {
      return undefined;
    }

    if (
      !mapping ||
      !(await this.isValidMappedUserPage(taskSpace, mapping.userPageId, trx))
    ) {
      await this.taskSpaceBootstrapService.ensurePagesForUsers(
        {
          taskSpace,
          userIds: [userId],
          actorId,
        },
        trx,
      );
    }

    const activeMapping = await this.taskSpaceUserPageRepo.findActiveByUserId(
      taskSpace.id,
      userId,
      trx,
    );
    if (!activeMapping?.userId || !activeMapping.userPageId) {
      return undefined;
    }
    if (
      !(await this.isValidMappedUserPage(
        taskSpace,
        activeMapping.userPageId,
        trx,
      ))
    ) {
      return undefined;
    }

    return activeMapping;
  }

  private async isValidMappedUserPage(
    taskSpace: TaskSpace,
    pageId: string | null | undefined,
    trx: any,
  ): Promise<boolean> {
    if (!pageId) {
      return false;
    }

    const page = await this.pageRepo.findById(pageId, { trx });
    return Boolean(
      page &&
        !page.deletedAt &&
        page.workspaceId === taskSpace.workspaceId &&
        page.spaceId === taskSpace.spaceId,
    );
  }

  private async assignTask(
    snapshot: ManagedTaskSnapshot,
    target: TaskSpaceUserPage,
    actorId: string | undefined,
    trx: any,
    pendingPageMutations: DeferredPageMutation[],
  ): Promise<{
    changed: boolean;
    assigned: boolean;
    appearanceMutationCount: number;
  }> {
    let changed = false;
    let appearanceMutationCount = 0;
    const taskId = snapshot.managedTaskId;
    const userId = target.userId;
    if (!taskId || !userId || !target.userPageId) {
      return {
        changed: false,
        assigned: false,
        appearanceMutationCount: 0,
      };
    }

    const activeAssignee =
      await this.managedTaskAssigneeRepo.findActiveByTaskId(taskId, trx);
    if (activeAssignee?.userId !== userId) {
      if (activeAssignee) {
        await this.managedTaskAssigneeRepo.update(
          activeAssignee.id,
          {
            status: ManagedTaskAssigneeStatus.UNASSIGNED,
            unassignedAt: new Date(),
            unassignedById: actorId,
          },
          trx,
        );
      }

      await this.managedTaskAssigneeRepo.insert(
        {
          taskId,
          taskSpaceId: snapshot.taskSpaceId,
          workspaceId: snapshot.workspaceId,
          spaceId: snapshot.spaceId,
          userId,
          status: ManagedTaskAssigneeStatus.ACTIVE,
          assignedById: actorId,
        },
        trx,
      );
      changed = true;
    }

    const task = await this.managedTaskRepo.findById(taskId, trx);
    if (
      task?.currentAssigneeUserId !== userId ||
      task?.status !== ManagedTaskStatus.OPEN ||
      task?.lastOpenTaskHash !== snapshot.openTaskHash
    ) {
      await this.managedTaskRepo.update(
        taskId,
        {
          openPageId: snapshot.pageId,
          currentAssigneeUserId: userId,
          status: ManagedTaskStatus.OPEN,
          taskItemJson: snapshot.taskItemJson,
          textContent: snapshot.textContent,
          lastOpenTaskHash: snapshot.openTaskHash,
          lastUpdatedById: actorId,
        },
        trx,
      );
      changed = true;
    }

    let appearance =
      await this.managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin(
        {
          taskId,
          pageId: target.userPageId,
          origin: ManagedTaskAppearanceOrigin.ASSIGNED,
        },
        trx,
      );

    if (!appearance) {
      appearance = await this.managedTaskAppearanceRepo.insert(
        {
          taskId,
          taskSpaceId: snapshot.taskSpaceId,
          workspaceId: snapshot.workspaceId,
          spaceId: snapshot.spaceId,
          pageId: target.userPageId,
          userId,
          origin: ManagedTaskAppearanceOrigin.ASSIGNED,
          nodeId: snapshot.sourceNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }
    if (!appearance) {
      return {
        changed,
        assigned: false,
        appearanceMutationCount,
      };
    }

    const assignedTaskItemJson = this.buildAssignedTaskItemJson(
      snapshot,
      userId,
      appearance.id,
    );
    if (!jsonEqual(appearance.appearanceTaskItemJson, assignedTaskItemJson)) {
      await this.managedTaskAppearanceRepo.update(
        appearance.id,
        {
          userId,
          appearanceTaskItemJson: assignedTaskItemJson,
          nodeId: snapshot.sourceNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }

    const oldAppearances =
      await this.managedTaskAppearanceRepo.findActiveByTaskId(
        taskId,
        ManagedTaskAppearanceOrigin.ASSIGNED,
        trx,
      );
    for (const oldAppearance of oldAppearances) {
      if (oldAppearance.id === appearance.id) {
        continue;
      }
      appearanceMutationCount += await this.removeAssignedAppearance(
        oldAppearance,
        taskId,
        actorId,
        trx,
        pendingPageMutations,
      );
      changed = true;
    }

    pendingPageMutations.push({
      kind: 'upsert-assigned',
      input: {
        pageId: target.userPageId,
        actorId,
        taskItemJson: assignedTaskItemJson,
      },
    });

    return {
      changed,
      assigned: true,
      appearanceMutationCount,
    };
  }

  private async unassignTask(
    taskId: string,
    actorId: string | undefined,
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<boolean> {
    let changed = false;
    const task = await this.managedTaskRepo.findById(taskId, trx);
    if (!task || task.status === ManagedTaskStatus.DELETED) {
      return false;
    }

    const activeAssignee =
      await this.managedTaskAssigneeRepo.findActiveByTaskId(taskId, trx);
    if (activeAssignee) {
      await this.managedTaskAssigneeRepo.update(
        activeAssignee.id,
        {
          status: ManagedTaskAssigneeStatus.UNASSIGNED,
          unassignedAt: new Date(),
          unassignedById: actorId,
        },
        trx,
      );
      changed = true;
    }

    if (
      task.currentAssigneeUserId !== null ||
      task.status !== ManagedTaskStatus.UNASSIGNED
    ) {
      await this.managedTaskRepo.update(
        taskId,
        {
          currentAssigneeUserId: null,
          status: ManagedTaskStatus.UNASSIGNED,
          lastUpdatedById: actorId,
        },
        trx,
      );
      changed = true;
    }

    const activeAppearances =
      await this.managedTaskAppearanceRepo.findActiveByTaskId(
        taskId,
        ManagedTaskAppearanceOrigin.ASSIGNED,
        trx,
      );
    for (const appearance of activeAppearances) {
      await this.removeAssignedAppearance(
        appearance,
        taskId,
        actorId,
        trx,
        pendingPageMutations,
      );
      changed = true;
    }

    return changed;
  }

  private async completeManagedTask(
    input: {
      taskSpace: TaskSpace;
      taskId: string;
      sourceSnapshot: ManagedTaskSnapshot;
      actorId?: string;
    },
    trx: any,
    pendingPageMutations: DeferredPageMutation[],
  ): Promise<{
    changed: boolean;
    completed: boolean;
    skippedReason?: string;
    appearanceMutationCount: number;
  }> {
    let changed = false;
    let appearanceMutationCount = 0;
    const task = await this.managedTaskRepo.findById(input.taskId, trx);
    if (!task || !this.taskMatchesTaskSpace(task, input.taskSpace)) {
      return {
        changed: false,
        completed: false,
        skippedReason: 'invalid-managed-task',
        appearanceMutationCount: 0,
      };
    }
    if (task.status === ManagedTaskStatus.DELETED) {
      return {
        changed: false,
        completed: false,
        skippedReason: 'deleted-managed-task',
        appearanceMutationCount: 0,
      };
    }
    const activeAssignee =
      await this.managedTaskAssigneeRepo.findActiveByTaskId(task.id, trx);
    const sourceOrigin = input.sourceSnapshot.managedAttrs.managedTaskOrigin;
    const assignedUserId =
      task.currentAssigneeUserId ??
      activeAssignee?.userId ??
      (sourceOrigin === ManagedTaskAppearanceOrigin.OPEN
        ? input.sourceSnapshot.managedAttrs.assignedUserId ??
          input.sourceSnapshot.assignedUserId
        : null);
    if (!assignedUserId) {
      return {
        changed: false,
        completed: false,
        skippedReason: 'missing-current-assignee',
        appearanceMutationCount: 0,
      };
    }
    if (sourceOrigin === ManagedTaskAppearanceOrigin.ASSIGNED) {
      const activeAssignedAppearance =
        await this.managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin(
          {
            taskId: task.id,
            pageId: input.sourceSnapshot.pageId,
            origin: ManagedTaskAppearanceOrigin.ASSIGNED,
          },
          trx,
        );
      if (
        !activeAssignedAppearance ||
        (input.sourceSnapshot.managedAttrs.managedTaskAppearanceId &&
          activeAssignedAppearance.id !==
            input.sourceSnapshot.managedAttrs.managedTaskAppearanceId) ||
        (activeAssignedAppearance.userId &&
          activeAssignedAppearance.userId !== assignedUserId)
      ) {
        return {
          changed: false,
          completed: false,
          skippedReason: 'invalid-assigned-appearance',
          appearanceMutationCount: 0,
        };
      }
    }

    const target = await this.resolveCompletionTarget(
      input.taskSpace,
      assignedUserId,
      input.actorId,
      trx,
    );
    if (!target?.userId || !target.completedPageId) {
      return {
        changed: false,
        completed: false,
        skippedReason: 'invalid-completed-tasks-page',
        appearanceMutationCount: 0,
      };
    }

    const completedAt = task.completedAt ?? new Date();
    const completedTaskItemJson =
      input.sourceSnapshot.managedAttrs.managedTaskOrigin ===
      ManagedTaskAppearanceOrigin.OPEN
        ? input.sourceSnapshot.taskItemJson
        : task.taskItemJson;
    const completedTextContent =
      input.sourceSnapshot.managedAttrs.managedTaskOrigin ===
      ManagedTaskAppearanceOrigin.OPEN
        ? input.sourceSnapshot.textContent
        : task.textContent;
    const completedOpenTaskHash =
      input.sourceSnapshot.managedAttrs.managedTaskOrigin ===
      ManagedTaskAppearanceOrigin.OPEN
        ? input.sourceSnapshot.openTaskHash
        : task.lastOpenTaskHash;
    const completedTask = {
      ...task,
      currentAssigneeUserId: assignedUserId,
      status: ManagedTaskStatus.COMPLETED,
      taskItemJson: completedTaskItemJson,
      textContent: completedTextContent,
      lastOpenTaskHash: completedOpenTaskHash,
      completedAt,
      completedById: task.completedById ?? input.actorId ?? null,
    };

    await this.managedTaskRepo.update(
      task.id,
      {
        currentAssigneeUserId: assignedUserId,
        status: ManagedTaskStatus.COMPLETED,
        taskItemJson: completedTaskItemJson,
        textContent: completedTextContent,
        lastOpenTaskHash: completedOpenTaskHash,
        completedAt,
        completedById: task.completedById ?? input.actorId ?? null,
        lastUpdatedById: input.actorId,
      },
      trx,
    );
    changed = true;

    if (activeAssignee) {
      await this.managedTaskAssigneeRepo.update(
        activeAssignee.id,
        {
          status: ManagedTaskAssigneeStatus.COMPLETED,
          unassignedAt: new Date(),
          unassignedById: input.actorId,
        },
        trx,
      );
    }

    const completedAppearance = await this.upsertCompletedAppearance(
      {
        task: completedTask,
        taskSpace: input.taskSpace,
        completedPageId: target.completedPageId,
        assignedUserId: target.userId,
        sourceSnapshot: input.sourceSnapshot,
        actorId: input.actorId,
      },
      trx,
      pendingPageMutations,
    );
    changed = changed || completedAppearance.changed;
    appearanceMutationCount += completedAppearance.appearanceMutationCount;

    const assignedAppearances =
      await this.managedTaskAppearanceRepo.findActiveByTaskId(
        task.id,
        ManagedTaskAppearanceOrigin.ASSIGNED,
        trx,
      );
    if (sourceOrigin === ManagedTaskAppearanceOrigin.OPEN) {
      for (const appearance of assignedAppearances) {
        appearanceMutationCount += await this.removeAssignedAppearance(
          appearance,
          task.id,
          input.actorId,
          trx,
          pendingPageMutations,
        );
      }
      appearanceMutationCount += await this.removeOpenAppearance(
        task,
        input.taskSpace,
        input.actorId,
        trx,
        pendingPageMutations,
      );
    } else {
      appearanceMutationCount += await this.removeOpenAppearance(
        task,
        input.taskSpace,
        input.actorId,
        trx,
        pendingPageMutations,
      );
      const sourceAppearanceId =
        input.sourceSnapshot.managedAttrs.managedTaskAppearanceId;
      const sourceAssignedAppearances: ManagedTaskAppearance[] = [];
      const nonSourceAssignedAppearances: ManagedTaskAppearance[] = [];
      for (const appearance of assignedAppearances) {
        if (
          (sourceAppearanceId && appearance.id === sourceAppearanceId) ||
          (!sourceAppearanceId &&
            appearance.pageId === input.sourceSnapshot.pageId)
        ) {
          sourceAssignedAppearances.push(appearance);
        } else {
          nonSourceAssignedAppearances.push(appearance);
        }
      }
      for (const appearance of [
        ...nonSourceAssignedAppearances,
        ...sourceAssignedAppearances,
      ]) {
        appearanceMutationCount += await this.removeAssignedAppearance(
          appearance,
          task.id,
          input.actorId,
          trx,
          pendingPageMutations,
        );
      }
    }

    return {
      changed,
      completed: true,
      appearanceMutationCount,
    };
  }

  private async restoreManagedTask(
    input: {
      taskSpace: TaskSpace;
      completedPageId: string;
      completedMapping: TaskSpaceUserPage;
      sourceSnapshot: ManagedTaskSnapshot;
      actorId?: string;
    },
    trx: any,
    pendingPageMutations: DeferredPageMutation[],
  ): Promise<{
    changed: boolean;
    restored: boolean;
    skippedReason?: string;
    appearanceMutationCount: number;
  }> {
    let changed = false;
    let appearanceMutationCount = 0;
    const taskId = input.sourceSnapshot.managedTaskId;
    if (!taskId) {
      return {
        changed: false,
        restored: false,
        skippedReason: 'missing-managed-task-id',
        appearanceMutationCount: 0,
      };
    }

    const task = await this.managedTaskRepo.findById(taskId, trx);
    if (!task || !this.taskMatchesTaskSpace(task, input.taskSpace)) {
      return {
        changed: false,
        restored: false,
        skippedReason: 'invalid-managed-task',
        appearanceMutationCount: 0,
      };
    }
    if (task.status === ManagedTaskStatus.DELETED || task.deletedAt) {
      return {
        changed: false,
        restored: false,
        skippedReason: 'deleted-managed-task',
        appearanceMutationCount: 0,
      };
    }
    const completedAppearance =
      await this.managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin(
        {
          taskId: task.id,
          pageId: input.completedPageId,
          origin: ManagedTaskAppearanceOrigin.COMPLETED,
        },
        trx,
      );
    if (!completedAppearance) {
      if (task.status !== ManagedTaskStatus.COMPLETED) {
        return {
          changed: false,
          restored: false,
          appearanceMutationCount: 0,
        };
      }
      return {
        changed: false,
        restored: false,
        skippedReason: 'invalid-completed-appearance',
        appearanceMutationCount: 0,
      };
    }
    if (
      (input.sourceSnapshot.managedAttrs.managedTaskAppearanceId &&
        completedAppearance.id !==
          input.sourceSnapshot.managedAttrs.managedTaskAppearanceId) ||
      (completedAppearance.userId &&
        completedAppearance.userId !== input.completedMapping.userId)
    ) {
      return {
        changed: false,
        restored: false,
        skippedReason: 'invalid-completed-appearance',
        appearanceMutationCount: 0,
      };
    }
    if (
      task.status !== ManagedTaskStatus.COMPLETED &&
      task.status !== ManagedTaskStatus.OPEN
    ) {
      return {
        changed: false,
        restored: false,
        appearanceMutationCount: 0,
      };
    }

    const openPageId = input.taskSpace.openTasksPageId;
    if (
      !openPageId ||
      !(await this.isValidMappedUserPage(input.taskSpace, openPageId, trx))
    ) {
      return {
        changed: false,
        restored: false,
        skippedReason: 'invalid-open-tasks-page',
        appearanceMutationCount: 0,
      };
    }

    const candidateAssignedUserId =
      task.currentAssigneeUserId ??
      completedAppearance.userId ??
      input.sourceSnapshot.managedAttrs.assignedUserId ??
      input.completedMapping.userId;
    const assignmentTarget = await this.resolveExistingAssignmentTarget(
      input.taskSpace,
      candidateAssignedUserId,
      trx,
    );
    const restoredAssignedUserId = assignmentTarget?.userId ?? null;

    const restoredTask = {
      ...task,
      openPageId,
      currentAssigneeUserId: restoredAssignedUserId,
      status: ManagedTaskStatus.OPEN,
      completedAt: null,
      completedById: null,
    };

    await this.managedTaskRepo.update(
      task.id,
      {
        openPageId,
        currentAssigneeUserId: restoredAssignedUserId,
        status: ManagedTaskStatus.OPEN,
        completedAt: null,
        completedById: null,
        lastUpdatedById: input.actorId,
      },
      trx,
    );
    changed = true;

    const activeAssignee =
      await this.managedTaskAssigneeRepo.findActiveByTaskId(task.id, trx);
    if (restoredAssignedUserId) {
      if (activeAssignee?.userId !== restoredAssignedUserId) {
        if (activeAssignee) {
          await this.managedTaskAssigneeRepo.update(
            activeAssignee.id,
            {
              status: ManagedTaskAssigneeStatus.UNASSIGNED,
              unassignedAt: new Date(),
              unassignedById: input.actorId,
            },
            trx,
          );
        }

        await this.managedTaskAssigneeRepo.insert(
          {
            taskId: task.id,
            taskSpaceId: input.taskSpace.id,
            workspaceId: input.taskSpace.workspaceId,
            spaceId: input.taskSpace.spaceId,
            userId: restoredAssignedUserId,
            status: ManagedTaskAssigneeStatus.ACTIVE,
            assignedById: input.actorId,
          },
          trx,
        );
      }
    } else if (activeAssignee) {
      await this.managedTaskAssigneeRepo.update(
        activeAssignee.id,
        {
          status: ManagedTaskAssigneeStatus.UNASSIGNED,
          unassignedAt: new Date(),
          unassignedById: input.actorId,
        },
        trx,
      );
    }

    const openAppearance = await this.upsertOpenAppearance(
      {
        task: restoredTask,
        taskSpace: input.taskSpace,
        openPageId,
        assignedUserId: restoredAssignedUserId,
        sourceSnapshot: input.sourceSnapshot,
        actorId: input.actorId,
      },
      trx,
      pendingPageMutations,
    );
    changed = changed || openAppearance.changed;
    appearanceMutationCount += openAppearance.appearanceMutationCount;

    if (assignmentTarget?.userId && assignmentTarget.userPageId) {
      const assignedAppearance = await this.upsertRestoredAssignedAppearance(
        {
          task: restoredTask,
          taskSpace: input.taskSpace,
          target: assignmentTarget,
          sourceSnapshot: input.sourceSnapshot,
          actorId: input.actorId,
        },
        trx,
        pendingPageMutations,
      );
      changed = changed || assignedAppearance.changed;
      appearanceMutationCount += assignedAppearance.appearanceMutationCount;
    } else {
      const activeAssignedAppearances =
        await this.managedTaskAppearanceRepo.findActiveByTaskId(
          task.id,
          ManagedTaskAppearanceOrigin.ASSIGNED,
          trx,
        );
      for (const appearance of activeAssignedAppearances) {
        appearanceMutationCount += await this.removeAssignedAppearance(
          appearance,
          task.id,
          input.actorId,
          trx,
          pendingPageMutations,
        );
        changed = true;
      }
    }

    pendingPageMutations.push({
      kind: 'remove-managed',
      input: {
        pageId: input.completedPageId,
        actorId: input.actorId,
        managedTaskId: task.id,
        origin: ManagedTaskAppearanceOrigin.COMPLETED,
      },
      markRemovedAppearanceIds: [completedAppearance.id],
    });

    return {
      changed,
      restored: true,
      appearanceMutationCount,
    };
  }

  private async resolveCompletionTarget(
    taskSpace: TaskSpace,
    userId: string,
    actorId: string | undefined,
    trx: any,
  ): Promise<TaskSpaceUserPage | undefined> {
    const accessUserIds = await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
      [userId],
      taskSpace.spaceId,
      trx,
    );
    if (!accessUserIds.has(userId)) {
      return undefined;
    }

    const mapping = await this.taskSpaceUserPageRepo.findByUserId(
      taskSpace.id,
      userId,
      trx,
    );
    if (mapping?.archivedAt) {
      return undefined;
    }

    if (
      !mapping ||
      !(await this.isValidMappedUserPage(taskSpace, mapping.userPageId, trx)) ||
      !(await this.isValidMappedUserPage(
        taskSpace,
        mapping.completedPageId,
        trx,
      ))
    ) {
      await this.taskSpaceBootstrapService.ensurePagesForUsers(
        {
          taskSpace,
          userIds: [userId],
          actorId,
        },
        trx,
      );
    }

    const activeMapping = await this.taskSpaceUserPageRepo.findActiveByUserId(
      taskSpace.id,
      userId,
      trx,
    );
    if (!activeMapping?.userId || !activeMapping.completedPageId) {
      return undefined;
    }
    if (
      !(await this.isValidMappedUserPage(
        taskSpace,
        activeMapping.userPageId,
        trx,
      )) ||
      !(await this.isValidMappedUserPage(
        taskSpace,
        activeMapping.completedPageId,
        trx,
      ))
    ) {
      return undefined;
    }

    return activeMapping;
  }

  private async resolveExistingAssignmentTarget(
    taskSpace: TaskSpace,
    userId: string | null,
    trx: any,
  ): Promise<TaskSpaceUserPage | undefined> {
    if (!userId) {
      return undefined;
    }

    const accessUserIds = await this.spaceMemberRepo.getUserIdsWithSpaceAccess(
      [userId],
      taskSpace.spaceId,
      trx,
    );
    if (!accessUserIds.has(userId)) {
      return undefined;
    }

    const activeMapping = await this.taskSpaceUserPageRepo.findActiveByUserId(
      taskSpace.id,
      userId,
      trx,
    );
    if (!activeMapping?.userId || !activeMapping.userPageId) {
      return undefined;
    }
    if (
      !(await this.isValidMappedUserPage(
        taskSpace,
        activeMapping.userPageId,
        trx,
      ))
    ) {
      return undefined;
    }

    return activeMapping;
  }

  private async removeOpenAppearance(
    task: ManagedTask,
    taskSpace: TaskSpace,
    actorId: string | undefined,
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<number> {
    let mutationCount = 0;
    const openAppearances =
      await this.managedTaskAppearanceRepo.findActiveByTaskId(
        task.id,
        ManagedTaskAppearanceOrigin.OPEN,
        trx,
      );

    const pageIds = new Set(
      openAppearances.map((appearance) => appearance.pageId),
    );
    if (task.openPageId) {
      pageIds.add(task.openPageId);
    } else if (taskSpace.openTasksPageId) {
      pageIds.add(taskSpace.openTasksPageId);
    }

    for (const pageId of pageIds) {
      const appearanceIds = openAppearances
        .filter((appearance) => appearance.pageId === pageId)
        .map((appearance) => appearance.id);
      const input = {
        pageId,
        actorId,
        managedTaskId: task.id,
        origin: ManagedTaskAppearanceOrigin.OPEN,
      };

      if (pendingPageMutations) {
        pendingPageMutations.push({
          kind: 'remove-managed',
          input,
          markRemovedAppearanceIds: appearanceIds,
        });
      } else {
        const mutationResult =
          await this.taskPageMutationService.removeManagedTaskAppearances({
            ...input,
          });
        mutationCount += mutationResult.appliedUpdateCount;
      }
    }

    if (pendingPageMutations) {
      return 0;
    }

    for (const appearance of openAppearances) {
      await this.managedTaskAppearanceRepo.update(
        appearance.id,
        { removedAt: new Date() },
        trx,
      );
    }

    return mutationCount;
  }

  private async queueStaleSourceAppearanceCleanup(
    input: {
      taskSpace: TaskSpace;
      pageId: string;
      origin: ManagedTaskAppearanceOrigin;
      taskStatus: ManagedTaskStatus;
      actorId?: string;
      excludeTaskIds: Set<string>;
    },
    trx: any,
    pendingPageMutations: DeferredPageMutation[],
  ): Promise<number> {
    const activeAppearances =
      await this.managedTaskAppearanceRepo.findActiveByPageId(
        input.pageId,
        input.origin,
        trx,
      );
    let cleanupCount = 0;

    for (const appearance of activeAppearances) {
      if (input.excludeTaskIds.has(appearance.taskId)) {
        continue;
      }

      const task = await this.managedTaskRepo.findById(appearance.taskId, trx);
      if (
        !task ||
        !this.taskMatchesTaskSpace(task, input.taskSpace) ||
        task.status !== input.taskStatus
      ) {
        continue;
      }

      if (input.origin === ManagedTaskAppearanceOrigin.ASSIGNED) {
        await this.removeAssignedAppearance(
          appearance,
          appearance.taskId,
          input.actorId,
          trx,
          pendingPageMutations,
        );
      } else {
        pendingPageMutations.push({
          kind: 'remove-managed',
          input: {
            pageId: appearance.pageId,
            actorId: input.actorId,
            managedTaskId: appearance.taskId,
            origin: input.origin,
          },
          markRemovedAppearanceIds: [appearance.id],
        });
      }
      cleanupCount += 1;
    }

    return cleanupCount;
  }

  private async upsertOpenAppearance(
    input: {
      task: ManagedTask;
      taskSpace: TaskSpace;
      openPageId: string;
      assignedUserId: string | null;
      sourceSnapshot: ManagedTaskSnapshot;
      actorId?: string;
    },
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<{ changed: boolean; appearanceMutationCount: number }> {
    let changed = false;
    let appearanceMutationCount = 0;
    let appearance =
      await this.managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin(
        {
          taskId: input.task.id,
          pageId: input.openPageId,
          origin: ManagedTaskAppearanceOrigin.OPEN,
        },
        trx,
      );

    if (!appearance) {
      appearance = await this.managedTaskAppearanceRepo.insert(
        {
          taskId: input.task.id,
          taskSpaceId: input.taskSpace.id,
          workspaceId: input.taskSpace.workspaceId,
          spaceId: input.taskSpace.spaceId,
          pageId: input.openPageId,
          userId: input.assignedUserId,
          origin: ManagedTaskAppearanceOrigin.OPEN,
          nodeId:
            input.task.createdFromNodeId ??
            input.sourceSnapshot.sourceNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }
    if (!appearance) {
      return { changed, appearanceMutationCount };
    }

    const openTaskItemJson = this.buildOpenTaskItemJson(
      input.task,
      input.taskSpace,
      input.openPageId,
      input.assignedUserId,
      input.sourceSnapshot,
    );
    if (
      appearance.userId !== input.assignedUserId ||
      !jsonEqual(appearance.appearanceTaskItemJson, openTaskItemJson)
    ) {
      await this.managedTaskAppearanceRepo.update(
        appearance.id,
        {
          userId: input.assignedUserId,
          appearanceTaskItemJson: openTaskItemJson,
          nodeId:
            input.task.createdFromNodeId ??
            input.sourceSnapshot.sourceNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }

    const oldOpenAppearances =
      await this.managedTaskAppearanceRepo.findActiveByTaskId(
        input.task.id,
        ManagedTaskAppearanceOrigin.OPEN,
        trx,
      );
    for (const oldAppearance of oldOpenAppearances) {
      if (oldAppearance.id === appearance.id) {
        continue;
      }

      const removeInput = {
        pageId: oldAppearance.pageId,
        actorId: input.actorId,
        managedTaskId: input.task.id,
        origin: ManagedTaskAppearanceOrigin.OPEN,
      };
      if (pendingPageMutations) {
        pendingPageMutations.push({
          kind: 'remove-managed',
          input: removeInput,
          markRemovedAppearanceIds: [oldAppearance.id],
        });
      } else {
        const mutationResult =
          await this.taskPageMutationService.removeManagedTaskAppearances({
            ...removeInput,
          });
        appearanceMutationCount += mutationResult.appliedUpdateCount;
        await this.managedTaskAppearanceRepo.update(
          oldAppearance.id,
          { removedAt: new Date() },
          trx,
        );
      }
      changed = true;
    }

    if (pendingPageMutations) {
      pendingPageMutations.push({
        kind: 'upsert-open',
        input: {
          pageId: input.openPageId,
          actorId: input.actorId,
          taskItemJson: openTaskItemJson,
        },
      });
    } else {
      const mutationResult =
        await this.taskPageMutationService.upsertOpenTaskAppearance({
          pageId: input.openPageId,
          actorId: input.actorId,
          taskItemJson: openTaskItemJson,
        });
      if (mutationResult.changed) {
        appearanceMutationCount += mutationResult.appliedUpdateCount;
        changed = true;
      }
    }

    return { changed, appearanceMutationCount };
  }

  private async upsertCompletedAppearance(
    input: {
      task: ManagedTask;
      taskSpace: TaskSpace;
      completedPageId: string;
      assignedUserId: string;
      sourceSnapshot: ManagedTaskSnapshot;
      actorId?: string;
    },
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<{ changed: boolean; appearanceMutationCount: number }> {
    let changed = false;
    let appearanceMutationCount = 0;
    let appearance =
      await this.managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin(
        {
          taskId: input.task.id,
          pageId: input.completedPageId,
          origin: ManagedTaskAppearanceOrigin.COMPLETED,
        },
        trx,
      );

    if (!appearance) {
      appearance = await this.managedTaskAppearanceRepo.insert(
        {
          taskId: input.task.id,
          taskSpaceId: input.taskSpace.id,
          workspaceId: input.taskSpace.workspaceId,
          spaceId: input.taskSpace.spaceId,
          pageId: input.completedPageId,
          userId: input.assignedUserId,
          origin: ManagedTaskAppearanceOrigin.COMPLETED,
          nodeId:
            input.sourceSnapshot.sourceNodeId ??
            input.task.createdFromNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }
    if (!appearance) {
      return { changed, appearanceMutationCount };
    }

    const completedTaskItemJson = this.buildCompletedTaskItemJson(
      input.task,
      input.taskSpace,
      input.assignedUserId,
      appearance.id,
      input.sourceSnapshot,
    );
    if (!jsonEqual(appearance.appearanceTaskItemJson, completedTaskItemJson)) {
      await this.managedTaskAppearanceRepo.update(
        appearance.id,
        {
          userId: input.assignedUserId,
          appearanceTaskItemJson: completedTaskItemJson,
          nodeId:
            input.sourceSnapshot.sourceNodeId ??
            input.task.createdFromNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }

    if (pendingPageMutations) {
      pendingPageMutations.push({
        kind: 'upsert-completed',
        input: {
          pageId: input.completedPageId,
          actorId: input.actorId,
          taskItemJson: completedTaskItemJson,
        },
      });
    } else {
      const mutationResult =
        await this.taskPageMutationService.upsertCompletedTaskAppearance({
          pageId: input.completedPageId,
          actorId: input.actorId,
          taskItemJson: completedTaskItemJson,
        });
      if (mutationResult.changed) {
        appearanceMutationCount += mutationResult.appliedUpdateCount;
        changed = true;
      }
    }

    return { changed, appearanceMutationCount };
  }

  private async upsertRestoredAssignedAppearance(
    input: {
      task: ManagedTask;
      taskSpace: TaskSpace;
      target: TaskSpaceUserPage;
      sourceSnapshot: ManagedTaskSnapshot;
      actorId?: string;
    },
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<{ changed: boolean; appearanceMutationCount: number }> {
    let changed = false;
    let appearanceMutationCount = 0;
    if (!input.target.userId || !input.target.userPageId) {
      return { changed: false, appearanceMutationCount: 0 };
    }

    let appearance =
      await this.managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin(
        {
          taskId: input.task.id,
          pageId: input.target.userPageId,
          origin: ManagedTaskAppearanceOrigin.ASSIGNED,
        },
        trx,
      );

    if (!appearance) {
      appearance = await this.managedTaskAppearanceRepo.insert(
        {
          taskId: input.task.id,
          taskSpaceId: input.taskSpace.id,
          workspaceId: input.taskSpace.workspaceId,
          spaceId: input.taskSpace.spaceId,
          pageId: input.target.userPageId,
          userId: input.target.userId,
          origin: ManagedTaskAppearanceOrigin.ASSIGNED,
          nodeId:
            input.task.createdFromNodeId ??
            input.sourceSnapshot.sourceNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }
    if (!appearance) {
      return { changed, appearanceMutationCount };
    }

    const assignedTaskItemJson = this.buildAssignedTaskItemJsonFromTask(
      input.task,
      input.taskSpace,
      input.target.userId,
      appearance.id,
      input.sourceSnapshot,
    );
    if (
      appearance.userId !== input.target.userId ||
      !jsonEqual(appearance.appearanceTaskItemJson, assignedTaskItemJson)
    ) {
      await this.managedTaskAppearanceRepo.update(
        appearance.id,
        {
          userId: input.target.userId,
          appearanceTaskItemJson: assignedTaskItemJson,
          nodeId:
            input.task.createdFromNodeId ??
            input.sourceSnapshot.sourceNodeId,
          lastSeenAt: new Date(),
        },
        trx,
      );
      changed = true;
    }

    const oldAssignedAppearances =
      await this.managedTaskAppearanceRepo.findActiveByTaskId(
        input.task.id,
        ManagedTaskAppearanceOrigin.ASSIGNED,
        trx,
      );
    for (const oldAppearance of oldAssignedAppearances) {
      if (oldAppearance.id === appearance.id) {
        continue;
      }
      appearanceMutationCount += await this.removeAssignedAppearance(
        oldAppearance,
        input.task.id,
        input.actorId,
        trx,
        pendingPageMutations,
      );
      changed = true;
    }

    if (pendingPageMutations) {
      pendingPageMutations.push({
        kind: 'upsert-assigned',
        input: {
          pageId: input.target.userPageId,
          actorId: input.actorId,
          taskItemJson: assignedTaskItemJson,
        },
      });
    } else {
      const mutationResult =
        await this.taskPageMutationService.upsertAssignedTaskAppearance({
          pageId: input.target.userPageId,
          actorId: input.actorId,
          taskItemJson: assignedTaskItemJson,
        });
      if (mutationResult.changed) {
        appearanceMutationCount += mutationResult.appliedUpdateCount;
        changed = true;
      }
    }

    return { changed, appearanceMutationCount };
  }

  private taskMatchesTaskSpace(task: ManagedTask, taskSpace: TaskSpace): boolean {
    return (
      task.taskSpaceId === taskSpace.id &&
      task.workspaceId === taskSpace.workspaceId &&
      task.spaceId === taskSpace.spaceId
    );
  }

  private async markTaskDeleted(
    task: ManagedTask,
    actorId: string | undefined,
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<boolean> {
    await this.unassignTask(task.id, actorId, trx, pendingPageMutations);
    await this.managedTaskRepo.update(
      task.id,
      {
        currentAssigneeUserId: null,
        status: ManagedTaskStatus.DELETED,
        deletedAt: task.deletedAt ?? new Date(),
        deletedById: actorId,
        lastUpdatedById: actorId,
      },
      trx,
    );
    return true;
  }

  private async removeAssignedAppearance(
    appearance: ManagedTaskAppearance,
    taskId: string,
    actorId: string | undefined,
    trx: any,
    pendingPageMutations?: DeferredPageMutation[],
  ): Promise<number> {
    if (pendingPageMutations) {
      pendingPageMutations.push({
        kind: 'remove-assigned',
        input: {
          pageId: appearance.pageId,
          actorId,
          managedTaskId: taskId,
          managedTaskAppearanceId: appearance.id,
        },
        markRemovedAppearanceIds: [appearance.id],
      });
    } else {
      const mutationResult =
        await this.taskPageMutationService.removeAssignedTaskAppearances({
          pageId: appearance.pageId,
          actorId,
          managedTaskId: taskId,
          managedTaskAppearanceId: appearance.id,
        });
      await this.managedTaskAppearanceRepo.update(
        appearance.id,
        { removedAt: new Date() },
        trx,
      );

      return mutationResult.appliedUpdateCount;
    }

    return 0;
  }

  private async applyDeferredPageMutations(
    pendingPageMutations: DeferredPageMutation[],
    result: { changed: boolean; appearanceMutationCount: number },
  ): Promise<void> {
    for (const mutation of pendingPageMutations) {
      let mutationResult;
      if (mutation.kind === 'upsert-open') {
        mutationResult =
          await this.taskPageMutationService.upsertOpenTaskAppearance(
            mutation.input,
          );
      } else if (mutation.kind === 'upsert-assigned') {
        mutationResult =
          await this.taskPageMutationService.upsertAssignedTaskAppearance(
            mutation.input,
          );
      } else if (mutation.kind === 'upsert-completed') {
        mutationResult =
          await this.taskPageMutationService.upsertCompletedTaskAppearance(
            mutation.input,
          );
      } else if (mutation.kind === 'remove-managed') {
        mutationResult =
          await this.taskPageMutationService.removeManagedTaskAppearances(
            mutation.input,
          );
      } else {
        mutationResult =
          await this.taskPageMutationService.removeAssignedTaskAppearances(
            mutation.input,
          );
      }

      if (mutationResult.changed) {
        result.changed = true;
        result.appearanceMutationCount += mutationResult.appliedUpdateCount;
      }
      const markRemovedAppearanceIds =
        'markRemovedAppearanceIds' in mutation
          ? mutation.markRemovedAppearanceIds
          : undefined;
      for (const appearanceId of markRemovedAppearanceIds ?? []) {
        await this.managedTaskAppearanceRepo.update(appearanceId, {
          removedAt: new Date(),
        });
        result.changed = true;
      }
    }
  }

  private buildAssignedTaskItemJson(
    snapshot: ManagedTaskSnapshot,
    userId: string,
    appearanceId: string,
  ): ProseMirrorJsonNode {
    const taskItemJson = cloneJson(snapshot.taskItemJson);
    taskItemJson.attrs = {
      ...(taskItemJson.attrs ?? {}),
      managedTaskId: snapshot.managedTaskId,
      managedTaskSpaceId: snapshot.taskSpaceId,
      managedTaskOrigin: ManagedTaskAppearanceOrigin.ASSIGNED,
      assignedUserId: userId,
      managedTaskAppearanceId: appearanceId,
      sourcePageId: snapshot.pageId,
      sourceNodeId: snapshot.sourceNodeId,
    };

    return taskItemJson;
  }

  private buildOpenTaskItemJson(
    task: ManagedTask,
    taskSpace: TaskSpace,
    openPageId: string,
    assignedUserId: string | null,
    sourceSnapshot: ManagedTaskSnapshot,
  ): ProseMirrorJsonNode {
    const taskItemJson = cloneJson(
      task.taskItemJson ?? sourceSnapshot.taskItemJson,
    ) as ProseMirrorJsonNode;
    const attrs = { ...(taskItemJson.attrs ?? {}) };
    delete attrs.managedTaskAppearanceId;

    taskItemJson.attrs = {
      ...attrs,
      checked: false,
      managedTaskId: task.id,
      managedTaskSpaceId: taskSpace.id,
      managedTaskOrigin: ManagedTaskAppearanceOrigin.OPEN,
      assignedUserId,
      sourcePageId: openPageId,
      sourceNodeId:
        task.createdFromNodeId ??
        sourceSnapshot.sourceNodeId,
    };

    return taskItemJson;
  }

  private buildAssignedTaskItemJsonFromTask(
    task: ManagedTask,
    taskSpace: TaskSpace,
    userId: string,
    appearanceId: string,
    sourceSnapshot: ManagedTaskSnapshot,
  ): ProseMirrorJsonNode {
    const taskItemJson = this.buildOpenTaskItemJson(
      task,
      taskSpace,
      task.openPageId ?? taskSpace.openTasksPageId ?? sourceSnapshot.pageId,
      userId,
      sourceSnapshot,
    );

    taskItemJson.attrs = {
      ...(taskItemJson.attrs ?? {}),
      managedTaskOrigin: ManagedTaskAppearanceOrigin.ASSIGNED,
      assignedUserId: userId,
      managedTaskAppearanceId: appearanceId,
      sourcePageId:
        task.openPageId ??
        taskSpace.openTasksPageId ??
        sourceSnapshot.managedAttrs.sourcePageId,
      sourceNodeId:
        task.createdFromNodeId ??
        sourceSnapshot.sourceNodeId,
    };

    return taskItemJson;
  }

  private buildCompletedTaskItemJson(
    task: ManagedTask,
    taskSpace: TaskSpace,
    userId: string,
    appearanceId: string,
    sourceSnapshot: ManagedTaskSnapshot,
  ): ProseMirrorJsonNode {
    const taskItemJson = cloneJson(
      task.taskItemJson ?? sourceSnapshot.taskItemJson,
    ) as ProseMirrorJsonNode;
    taskItemJson.attrs = {
      ...(taskItemJson.attrs ?? {}),
      checked: true,
      managedTaskId: task.id,
      managedTaskSpaceId: taskSpace.id,
      managedTaskOrigin: ManagedTaskAppearanceOrigin.COMPLETED,
      assignedUserId: userId,
      managedTaskAppearanceId: appearanceId,
      sourcePageId:
        task.openPageId ??
        task.createdFromPageId ??
        sourceSnapshot.pageId,
      sourceNodeId:
        sourceSnapshot.sourceNodeId ??
        task.createdFromNodeId,
    };

    return taskItemJson;
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

function jsonEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}
