import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { TaskSpaceUserPageRepo } from '@docmost/db/repos/task-management/task-space-user-page.repo';
import { TaskPageSyncService } from './task-page-sync.service';
import { TaskPageSyncTriggerService } from './task-page-sync-trigger.service';

jest.mock('../../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class {},
}));

const taskSpace = {
  id: 'task-space-id',
  enabled: true,
  workspaceId: 'workspace-id',
  spaceId: 'space-id',
  openTasksPageId: 'open-page-id',
};

describe('TaskPageSyncTriggerService', () => {
  let taskSpaceRepo: { findBySpaceId: jest.Mock };
  let taskSpaceUserPageRepo: {
    findActiveByUserPageId: jest.Mock;
    findActiveByCompletedPageId: jest.Mock;
  };
  let taskPageSyncService: {
    writeMissingManagedTaskIdsForOpenTasksPage: jest.Mock;
    syncOpenTasksAssignments: jest.Mock;
    completeCheckedTasksForOpenTasksPage: jest.Mock;
    completeCheckedTasksForAssignedUserPage: jest.Mock;
    restoreUncheckedTasksForCompletedTasksPage: jest.Mock;
  };
  let service: TaskPageSyncTriggerService;

  beforeEach(() => {
    taskSpaceRepo = {
      findBySpaceId: jest.fn().mockResolvedValue(taskSpace),
    };
    taskSpaceUserPageRepo = {
      findActiveByUserPageId: jest.fn().mockResolvedValue(undefined),
      findActiveByCompletedPageId: jest.fn().mockResolvedValue(undefined),
    };
    taskPageSyncService = {
      writeMissingManagedTaskIdsForOpenTasksPage: jest.fn().mockResolvedValue({
        changed: false,
        parsedTaskCount: 0,
        missingIdCount: 0,
        mutatedTaskCount: 0,
        managedTaskCount: 0,
      }),
      syncOpenTasksAssignments: jest.fn().mockResolvedValue({
        changed: false,
        parsedTaskCount: 0,
        assignedCount: 0,
        unassignedCount: 0,
        deletedCount: 0,
        appearanceMutationCount: 0,
      }),
      completeCheckedTasksForOpenTasksPage: jest.fn().mockResolvedValue({
        changed: false,
        parsedTaskCount: 0,
        completedCount: 0,
        skippedCompletionCount: 0,
        appearanceMutationCount: 0,
      }),
      completeCheckedTasksForAssignedUserPage: jest.fn().mockResolvedValue({
        changed: false,
        parsedTaskCount: 0,
        completedCount: 0,
        skippedCompletionCount: 0,
        appearanceMutationCount: 0,
      }),
      restoreUncheckedTasksForCompletedTasksPage: jest.fn().mockResolvedValue({
        changed: false,
        parsedTaskCount: 0,
        restoredCount: 0,
        skippedRestoreCount: 0,
        appearanceMutationCount: 0,
      }),
    };

    service = new TaskPageSyncTriggerService(
      taskSpaceRepo as unknown as TaskSpaceRepo,
      taskSpaceUserPageRepo as unknown as TaskSpaceUserPageRepo,
      taskPageSyncService as unknown as TaskPageSyncService,
    );
  });

  it('routes Open Tasks pages through writeback, assignment, then completion in order', async () => {
    const result = await service.syncPersistedPage({
      pageId: 'open-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
      reason: 'persisted',
    });

    expect(result.route).toBe('openTasks');
    expect(
      taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage,
    ).toHaveBeenCalledWith({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });
    expect(taskPageSyncService.syncOpenTasksAssignments).toHaveBeenCalledWith({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });
    expect(
      taskPageSyncService.completeCheckedTasksForOpenTasksPage,
    ).toHaveBeenCalledWith({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    const writebackOrder =
      taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage.mock
        .invocationCallOrder[0];
    const assignmentOrder =
      taskPageSyncService.syncOpenTasksAssignments.mock.invocationCallOrder[0];
    const completionOrder =
      taskPageSyncService.completeCheckedTasksForOpenTasksPage.mock
        .invocationCallOrder[0];

    expect(writebackOrder).toBeLessThan(assignmentOrder);
    expect(assignmentOrder).toBeLessThan(completionOrder);
    expect(
      taskPageSyncService.completeCheckedTasksForAssignedUserPage,
    ).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.restoreUncheckedTasksForCompletedTasksPage,
    ).not.toHaveBeenCalled();
  });

  it('routes assigned user root pages only to assigned-page completion', async () => {
    taskSpaceUserPageRepo.findActiveByUserPageId.mockResolvedValue({
      id: 'mapping-id',
      taskSpaceId: 'task-space-id',
      userId: 'user-id',
      userPageId: 'user-page-id',
      completedPageId: 'completed-page-id',
      archivedAt: null,
    });

    const result = await service.syncPersistedPage({
      pageId: 'user-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
    });

    expect(result.route).toBe('assignedUserPage');
    expect(
      taskPageSyncService.completeCheckedTasksForAssignedUserPage,
    ).toHaveBeenCalledWith({
      taskSpaceId: 'task-space-id',
      pageId: 'user-page-id',
      actorId: 'actor-id',
    });
    expect(
      taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage,
    ).not.toHaveBeenCalled();
    expect(taskPageSyncService.syncOpenTasksAssignments).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.completeCheckedTasksForOpenTasksPage,
    ).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.restoreUncheckedTasksForCompletedTasksPage,
    ).not.toHaveBeenCalled();
  });

  it('routes Completed Tasks pages only to restore unchecked tasks', async () => {
    taskSpaceUserPageRepo.findActiveByCompletedPageId.mockResolvedValue({
      id: 'mapping-id',
      taskSpaceId: 'task-space-id',
      userId: 'user-id',
      userPageId: 'user-page-id',
      completedPageId: 'completed-page-id',
      archivedAt: null,
    });

    const result = await service.syncPersistedPage({
      pageId: 'completed-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
    });

    expect(result.route).toBe('completedTasksPage');
    expect(
      taskPageSyncService.restoreUncheckedTasksForCompletedTasksPage,
    ).toHaveBeenCalledWith({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
      actorId: 'actor-id',
    });
    expect(
      taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage,
    ).not.toHaveBeenCalled();
    expect(taskPageSyncService.syncOpenTasksAssignments).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.completeCheckedTasksForOpenTasksPage,
    ).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.completeCheckedTasksForAssignedUserPage,
    ).not.toHaveBeenCalled();
  });

  it('no-ops for unmapped pages', async () => {
    const result = await service.syncPersistedPage({
      pageId: 'unmapped-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toMatchObject({
      route: 'none',
      taskSpaceId: 'task-space-id',
      skippedReason: 'unmapped-page',
    });
    expectNoSyncMethodsCalled();
  });

  it('no-ops for disabled task spaces', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue({
      ...taskSpace,
      enabled: false,
    });

    const result = await service.syncPersistedPage({
      pageId: 'open-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toMatchObject({
      route: 'disabled',
      taskSpaceId: 'task-space-id',
      skippedReason: 'task-space-disabled',
    });
    expectNoSyncMethodsCalled();
    expect(
      taskSpaceUserPageRepo.findActiveByUserPageId,
    ).not.toHaveBeenCalled();
    expect(
      taskSpaceUserPageRepo.findActiveByCompletedPageId,
    ).not.toHaveBeenCalled();
  });

  it('no-ops for non-task-enabled spaces with no task space row', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue(undefined);

    const result = await service.syncPersistedPage({
      pageId: 'open-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toMatchObject({
      route: 'none',
      skippedReason: 'no-task-space',
    });
    expectNoSyncMethodsCalled();
  });

  it('does not route archived or invalid user mappings', async () => {
    taskSpaceUserPageRepo.findActiveByUserPageId.mockResolvedValue(undefined);
    taskSpaceUserPageRepo.findActiveByCompletedPageId.mockResolvedValue({
      id: 'invalid-mapping-id',
      taskSpaceId: 'task-space-id',
      userId: null,
      userPageId: 'user-page-id',
      completedPageId: 'completed-page-id',
      archivedAt: null,
    });

    const result = await service.syncPersistedPage({
      pageId: 'completed-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toMatchObject({
      route: 'none',
      skippedReason: 'unmapped-page',
    });
    expectNoSyncMethodsCalled();
  });

  it('routes by page IDs, not page titles', async () => {
    const result = await service.syncPersistedPage({
      pageId: 'regular-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      title: 'Open Tasks',
    } as any);

    expect(result).toMatchObject({
      route: 'none',
      skippedReason: 'unmapped-page',
    });
    expectNoSyncMethodsCalled();
  });

  it('passes a missing actorId through as undefined', async () => {
    await service.syncPersistedPage({
      pageId: 'open-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: null,
    });

    expect(
      taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage,
    ).toHaveBeenCalledWith({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: undefined,
    });
  });

  it('no-ops deterministically when one page matches multiple managed roles', async () => {
    taskSpaceUserPageRepo.findActiveByUserPageId.mockResolvedValue({
      id: 'mapping-id',
      taskSpaceId: 'task-space-id',
      userId: 'user-id',
      userPageId: 'open-page-id',
      completedPageId: 'completed-page-id',
      archivedAt: null,
    });

    const result = await service.syncPersistedPage({
      pageId: 'open-page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
    });

    expect(result).toMatchObject({
      route: 'conflict',
      taskSpaceId: 'task-space-id',
      skippedReason: 'multiple-managed-page-roles',
      matchedRoutes: ['openTasks', 'assignedUserPage'],
    });
    expectNoSyncMethodsCalled();
  });

  function expectNoSyncMethodsCalled() {
    expect(
      taskPageSyncService.writeMissingManagedTaskIdsForOpenTasksPage,
    ).not.toHaveBeenCalled();
    expect(taskPageSyncService.syncOpenTasksAssignments).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.completeCheckedTasksForOpenTasksPage,
    ).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.completeCheckedTasksForAssignedUserPage,
    ).not.toHaveBeenCalled();
    expect(
      taskPageSyncService.restoreUncheckedTasksForCompletedTasksPage,
    ).not.toHaveBeenCalled();
  }
});
