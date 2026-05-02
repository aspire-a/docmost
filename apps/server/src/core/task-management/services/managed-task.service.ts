import { Injectable } from '@nestjs/common';
import {
  ManagedTaskRepo,
  ManagedTaskStatus,
} from '@docmost/db/repos/task-management/managed-task.repo';
import { ManagedTask } from '@docmost/db/types/entity.types';
import { KyselyTransaction } from '@docmost/db/types/kysely.types';
import { ManagedTaskSnapshot } from './task-page-parser';

@Injectable()
export class ManagedTaskService {
  constructor(private readonly managedTaskRepo: ManagedTaskRepo) {}

  async findById(taskId: string): Promise<ManagedTask | undefined> {
    return this.managedTaskRepo.findById(taskId);
  }

  async upsertOpenTaskIdentitySnapshot(
    snapshot: ManagedTaskSnapshot,
    actorId?: string,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask | undefined> {
    if (!snapshot.managedTaskId) {
      return undefined;
    }

    const existing = await this.managedTaskRepo.findById(
      snapshot.managedTaskId,
      trx,
    );

    if (existing) {
      this.assertSnapshotMatchesTaskScope(snapshot, existing);

      return this.managedTaskRepo.update(
        existing.id,
        {
          openPageId: snapshot.pageId,
          taskItemJson: snapshot.taskItemJson,
          textContent: snapshot.textContent,
          lastOpenTaskHash: snapshot.openTaskHash,
          lastUpdatedById: actorId,
        },
        trx,
      );
    }

    return this.managedTaskRepo.insert(
      {
        id: snapshot.managedTaskId,
        taskSpaceId: snapshot.taskSpaceId,
        workspaceId: snapshot.workspaceId,
        spaceId: snapshot.spaceId,
        openPageId: snapshot.pageId,
        createdFromPageId: snapshot.sourcePageId ?? snapshot.pageId,
        createdFromNodeId: snapshot.sourceNodeId,
        currentAssigneeUserId: null,
        status: ManagedTaskStatus.UNASSIGNED,
        taskItemJson: snapshot.taskItemJson,
        textContent: snapshot.textContent,
        lastOpenTaskHash: snapshot.openTaskHash,
        createdById: actorId,
        lastUpdatedById: actorId,
      },
      trx,
    );
  }

  async upsertFromParsedOpenTaskSnapshot(
    snapshot: ManagedTaskSnapshot,
    actorId?: string,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask | undefined> {
    if (!snapshot.managedTaskId) {
      return undefined;
    }

    const status = snapshot.assignedUserId
      ? ManagedTaskStatus.OPEN
      : ManagedTaskStatus.UNASSIGNED;
    const existing = await this.managedTaskRepo.findById(
      snapshot.managedTaskId,
      trx,
    );

    if (existing) {
      this.assertSnapshotMatchesTaskScope(snapshot, existing);

      return this.managedTaskRepo.update(
        existing.id,
        {
          openPageId: snapshot.pageId,
          currentAssigneeUserId: snapshot.assignedUserId,
          status,
          taskItemJson: snapshot.taskItemJson,
          textContent: snapshot.textContent,
          lastOpenTaskHash: snapshot.openTaskHash,
          lastUpdatedById: actorId,
        },
        trx,
      );
    }

    return this.managedTaskRepo.insert(
      {
        id: snapshot.managedTaskId,
        taskSpaceId: snapshot.taskSpaceId,
        workspaceId: snapshot.workspaceId,
        spaceId: snapshot.spaceId,
        openPageId: snapshot.pageId,
        createdFromPageId: snapshot.pageId,
        createdFromNodeId: snapshot.sourceNodeId,
        currentAssigneeUserId: snapshot.assignedUserId,
        status,
        taskItemJson: snapshot.taskItemJson,
        textContent: snapshot.textContent,
        lastOpenTaskHash: snapshot.openTaskHash,
        createdById: actorId,
        lastUpdatedById: actorId,
      },
      trx,
    );
  }

  async upsertFromParsedOpenTaskSnapshots(
    snapshots: ManagedTaskSnapshot[],
    actorId?: string,
    trx?: KyselyTransaction,
  ): Promise<ManagedTask[]> {
    const tasks: ManagedTask[] = [];

    for (const snapshot of snapshots) {
      const task = await this.upsertFromParsedOpenTaskSnapshot(
        snapshot,
        actorId,
        trx,
      );
      if (task) {
        tasks.push(task);
      }
    }

    return tasks;
  }

  private assertSnapshotMatchesTaskScope(
    snapshot: ManagedTaskSnapshot,
    task: ManagedTask,
  ): void {
    if (
      task.taskSpaceId !== snapshot.taskSpaceId ||
      task.workspaceId !== snapshot.workspaceId ||
      task.spaceId !== snapshot.spaceId
    ) {
      throw new Error('Managed task snapshot scope does not match task row');
    }
  }
}
