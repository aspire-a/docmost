import { Queue } from 'bullmq';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { QueueJob } from '../../../integrations/queue/constants';
import { ITaskPageSyncJob } from '../../../integrations/queue/constants/queue.interface';
import { TaskPageSyncSchedulerService } from './task-page-sync-scheduler.service';

describe('TaskPageSyncSchedulerService', () => {
  let taskSyncQueue: {
    add: jest.Mock;
    getJob: jest.Mock;
  };
  let taskSpaceRepo: {
    findBySpaceId: jest.Mock;
  };
  let service: TaskPageSyncSchedulerService;

  beforeEach(() => {
    taskSyncQueue = {
      add: jest.fn().mockImplementation(
        async (_name: string, _payload: ITaskPageSyncJob, opts: any) => {
          if (opts?.jobId?.includes(':')) {
            throw new Error('Custom Id cannot contain :');
          }
          return { id: opts.jobId };
        },
      ),
      getJob: jest.fn().mockResolvedValue(undefined),
    };
    taskSpaceRepo = {
      findBySpaceId: jest.fn().mockResolvedValue({
        id: 'task-space-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
      }),
    };

    service = new TaskPageSyncSchedulerService(
      taskSyncQueue as unknown as Queue<ITaskPageSyncJob>,
      taskSpaceRepo as unknown as TaskSpaceRepo,
    );
  });

  it('enqueues one task page sync job with a BullMQ-safe deterministic task-space/page job id', async () => {
    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
      origin: 'persistence',
      reason: 'page-stored',
      persistedAt: new Date('2026-05-03T10:00:00.000Z'),
    });

    expect(result).toEqual({
      status: 'enqueued',
      jobId: 'task-page-sync__task-space-id__page-id',
    });
    expect(taskSyncQueue.getJob).toHaveBeenCalledWith(
      'task-page-sync__task-space-id__page-id',
    );
    expect(taskSyncQueue.add).toHaveBeenCalledTimes(1);
    expect(taskSyncQueue.add).toHaveBeenCalledWith(
      QueueJob.TASK_PAGE_SYNC,
      {
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: 'task-space-id',
        actorId: 'actor-id',
        origin: 'persistence',
        reason: 'page-stored',
        persistedAt: '2026-05-03T10:00:00.000Z',
      },
      {
        jobId: 'task-page-sync__task-space-id__page-id',
      },
    );
    expectSafeAddedJobIds();
  });

  it('dedupes repeated schedule calls while the same task-space/page job is pending', async () => {
    await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });
    taskSyncQueue.getJob.mockImplementation(async (jobId: string) =>
      jobId === 'task-page-sync__task-space-id__page-id'
        ? {
            getState: jest.fn().mockResolvedValue('waiting'),
          }
        : undefined,
    );

    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toEqual({
      status: 'deduped',
      jobId: 'task-page-sync__task-space-id__page-id',
      reason: 'job-already-pending',
    });
    expect(taskSyncQueue.add).toHaveBeenCalledTimes(1);
    expectSafeAddedJobIds();
  });

  it('enqueues one BullMQ-safe follow-up job when a new event arrives while the primary job is active', async () => {
    taskSyncQueue.getJob.mockImplementation(async (jobId: string) =>
      jobId === 'task-page-sync__task-space-id__page-id'
        ? {
            getState: jest.fn().mockResolvedValue('active'),
          }
        : undefined,
    );

    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
      origin: 'persistence',
    });

    expect(result).toEqual({
      status: 'enqueued',
      jobId: 'task-page-sync__task-space-id__page-id__next',
      reason: 'active-job-follow-up',
    });
    expect(taskSyncQueue.add).toHaveBeenCalledWith(
      QueueJob.TASK_PAGE_SYNC,
      expect.objectContaining({
        pageId: 'page-id',
        actorId: 'actor-id',
      }),
      {
        jobId: 'task-page-sync__task-space-id__page-id__next',
      },
    );
    expectSafeAddedJobIds();
  });

  it('dedupes later events when the follow-up job is already pending', async () => {
    taskSyncQueue.getJob.mockImplementation(async (jobId: string) => {
      if (jobId === 'task-page-sync__task-space-id__page-id') {
        return {
          getState: jest.fn().mockResolvedValue('active'),
        };
      }

      if (jobId === 'task-page-sync__task-space-id__page-id__next') {
        return {
          getState: jest.fn().mockResolvedValue('waiting'),
        };
      }

      return undefined;
    });

    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toEqual({
      status: 'deduped',
      jobId: 'task-page-sync__task-space-id__page-id__next',
      reason: 'job-already-pending',
    });
    expect(taskSyncQueue.add).not.toHaveBeenCalled();
  });

  it('uses a BullMQ-safe space/page job id when a task space row does not exist yet', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue(undefined);

    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: null,
      origin: 'persistence',
    });

    expect(result).toEqual({
      status: 'enqueued',
      jobId: 'task-page-sync__space__space-id__page-id',
    });
    expect(taskSyncQueue.add).toHaveBeenCalledWith(
      QueueJob.TASK_PAGE_SYNC,
      expect.objectContaining({
        pageId: 'page-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        taskSpaceId: undefined,
        actorId: undefined,
        origin: 'persistence',
      }),
      {
        jobId: 'task-page-sync__space__space-id__page-id',
      },
    );
    expectSafeAddedJobIds();
  });

  it('skips enqueueing when the task space is disabled', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue({
      id: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      enabled: false,
    });

    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
      origin: 'persistence',
    });

    expect(result).toEqual({
      status: 'skipped',
      jobId: 'task-page-sync__task-space-id__page-id',
      reason: 'task-space-disabled',
    });
    expect(taskSyncQueue.getJob).not.toHaveBeenCalled();
    expect(taskSyncQueue.add).not.toHaveBeenCalled();
  });

  it('allows a new job when an existing job id has already completed', async () => {
    taskSyncQueue.getJob.mockImplementation(async (jobId: string) =>
      jobId === 'task-page-sync__task-space-id__page-id'
        ? {
            getState: jest.fn().mockResolvedValue('completed'),
          }
        : undefined,
    );

    const result = await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expect(result).toEqual({
      status: 'enqueued',
      jobId: 'task-page-sync__task-space-id__page-id__next',
    });
    expect(taskSyncQueue.add).toHaveBeenCalledWith(
      QueueJob.TASK_PAGE_SYNC,
      expect.any(Object),
      {
        jobId: 'task-page-sync__task-space-id__page-id__next',
      },
    );
    expectSafeAddedJobIds();
  });

  it('never asks BullMQ to create a custom job id containing a colon', async () => {
    await service.schedulePersistedPageSync({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    expectSafeAddedJobIds();
  });

  function expectSafeAddedJobIds() {
    for (const call of taskSyncQueue.add.mock.calls) {
      const jobId = call[2]?.jobId;
      expect(jobId).toBeDefined();
      expect(jobId).not.toContain(':');
    }
  }
});
