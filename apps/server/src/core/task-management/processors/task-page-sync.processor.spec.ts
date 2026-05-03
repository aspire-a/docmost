import { Job } from 'bullmq';
import { QueueJob } from '../../../integrations/queue/constants';
import { ITaskPageSyncJob } from '../../../integrations/queue/constants/queue.interface';
import { TaskPageSyncTriggerService } from '../services/task-page-sync-trigger.service';
import { TaskPageSyncProcessor } from './task-page-sync.processor';

jest.mock('../../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class {},
}));

describe('TaskPageSyncProcessor', () => {
  let taskPageSyncTriggerService: {
    syncPersistedPage: jest.Mock;
  };
  let processor: TaskPageSyncProcessor;

  beforeEach(() => {
    taskPageSyncTriggerService = {
      syncPersistedPage: jest.fn().mockResolvedValue({
        route: 'none',
        pageId: 'page-id',
        taskSpaceId: 'task-space-id',
        skippedReason: 'unmapped-page',
      }),
    };

    processor = new TaskPageSyncProcessor(
      taskPageSyncTriggerService as unknown as TaskPageSyncTriggerService,
    );
  });

  it('calls TaskPageSyncTriggerService with the queued payload', async () => {
    const result = await processor.process(
      job({
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: 'task-space-id',
        actorId: 'actor-id',
        origin: 'persistence',
        reason: 'page-stored',
        persistedAt: '2026-05-03T10:00:00.000Z',
      }),
    );

    expect(result).toEqual({
      route: 'none',
      pageId: 'page-id',
      taskSpaceId: 'task-space-id',
      skippedReason: 'unmapped-page',
    });
    expect(taskPageSyncTriggerService.syncPersistedPage).toHaveBeenCalledWith({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
      origin: 'persistence',
      reason: 'page-stored',
      persistedAt: '2026-05-03T10:00:00.000Z',
    });
  });

  it('propagates missing actorId as undefined', async () => {
    await processor.process(
      job({
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: 'task-space-id',
      }),
    );

    expect(taskPageSyncTriggerService.syncPersistedPage).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: undefined,
      }),
    );
  });

  it('returns no-op trigger results without throwing', async () => {
    taskPageSyncTriggerService.syncPersistedPage.mockResolvedValue({
      route: 'disabled',
      pageId: 'page-id',
      taskSpaceId: 'task-space-id',
      skippedReason: 'task-space-disabled',
    });

    const result = await processor.process(
      job({
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: 'task-space-id',
      }),
    );

    expect(result).toMatchObject({
      route: 'disabled',
      skippedReason: 'task-space-disabled',
    });
  });

  it('lets trigger errors propagate to BullMQ retry and failure handling', async () => {
    taskPageSyncTriggerService.syncPersistedPage.mockRejectedValue(
      new Error('sync failed'),
    );

    await expect(
      processor.process(
        job({
          pageId: 'page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          taskSpaceId: 'task-space-id',
        }),
      ),
    ).rejects.toThrow('sync failed');
  });

  it('releases the active lock after trigger errors propagate', async () => {
    taskPageSyncTriggerService.syncPersistedPage
      .mockRejectedValueOnce(new Error('sync failed'))
      .mockResolvedValueOnce({
        route: 'none',
        pageId: 'page-id',
        taskSpaceId: 'task-space-id',
        skippedReason: 'unmapped-page',
      });

    await expect(
      processor.process(
        job({
          pageId: 'page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          taskSpaceId: 'task-space-id',
        }),
      ),
    ).rejects.toThrow('sync failed');

    await expect(
      processor.process(
        job({
          pageId: 'page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          taskSpaceId: 'task-space-id',
        }),
      ),
    ).resolves.toMatchObject({
      route: 'none',
      skippedReason: 'unmapped-page',
    });
    expect(taskPageSyncTriggerService.syncPersistedPage).toHaveBeenCalledTimes(
      2,
    );
  });

  it('does not run two concurrent sync executions for the same task-space/page', async () => {
    let releaseFirstSync: () => void = () => undefined;
    const firstSync = new Promise((resolve) => {
      releaseFirstSync = () =>
        resolve({
          route: 'none',
          pageId: 'page-id',
          taskSpaceId: 'task-space-id',
          skippedReason: 'unmapped-page',
        });
    });
    taskPageSyncTriggerService.syncPersistedPage.mockReturnValue(firstSync);

    const first = processor.process(
      job({
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: 'task-space-id',
      }),
    );
    const second = await processor.process(
      job({
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: 'task-space-id',
      }),
    );

    expect(second).toEqual({
      route: 'none',
      pageId: 'page-id',
      taskSpaceId: 'task-space-id',
      skippedReason: 'task-page-sync-already-running',
    });
    expect(taskPageSyncTriggerService.syncPersistedPage).toHaveBeenCalledTimes(
      1,
    );

    releaseFirstSync();
    await first;
  });

  it('ignores jobs with a different job name', async () => {
    const result = await processor.process({
      name: 'other-job',
      data: {
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
      },
    } as Job<ITaskPageSyncJob>);

    expect(result).toBeUndefined();
    expect(taskPageSyncTriggerService.syncPersistedPage).not.toHaveBeenCalled();
  });

  function job(data: ITaskPageSyncJob): Job<ITaskPageSyncJob> {
    return {
      name: QueueJob.TASK_PAGE_SYNC,
      data,
    } as Job<ITaskPageSyncJob>;
  }
});
