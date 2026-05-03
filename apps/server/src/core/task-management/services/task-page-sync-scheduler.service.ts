import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Job, Queue } from 'bullmq';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { QueueJob, QueueName } from '../../../integrations/queue/constants';
import { ITaskPageSyncJob } from '../../../integrations/queue/constants/queue.interface';

export interface ScheduleTaskPageSyncInput {
  pageId: string;
  workspaceId: string;
  spaceId: string;
  actorId?: string | null;
  origin?: string;
  reason?: string;
  persistedAt?: string | Date;
}

export interface ScheduleTaskPageSyncResult {
  status: 'enqueued' | 'deduped' | 'skipped';
  jobId: string;
  reason?: string;
}

type ExistingJobState =
  | 'active'
  | 'delayed'
  | 'prioritized'
  | 'waiting'
  | 'waiting-children'
  | string
  | undefined;

@Injectable()
export class TaskPageSyncSchedulerService {
  constructor(
    @InjectQueue(QueueName.TASK_SYNC_QUEUE)
    private readonly taskSyncQueue: Queue<ITaskPageSyncJob>,
    private readonly taskSpaceRepo: TaskSpaceRepo,
  ) {}

  async schedulePersistedPageSync(
    input: ScheduleTaskPageSyncInput,
  ): Promise<ScheduleTaskPageSyncResult> {
    const taskSpace = await this.taskSpaceRepo.findBySpaceId(input.spaceId);
    const primaryJobId = this.buildJobId({
      pageId: input.pageId,
      spaceId: input.spaceId,
      taskSpaceId: taskSpace?.id,
    });

    if (taskSpace?.enabled === false) {
      return {
        status: 'skipped',
        jobId: primaryJobId,
        reason: 'task-space-disabled',
      };
    }

    const followUpJobId = `${primaryJobId}__next`;
    const existingJobs = await Promise.all([
      this.getExistingJobState(primaryJobId),
      this.getExistingJobState(followUpJobId),
    ]);
    const queuedJob = existingJobs.find(({ state }) =>
      this.isQueuedJobState(state),
    );

    if (queuedJob) {
      return {
        status: 'deduped',
        jobId: queuedJob.jobId,
        reason: 'job-already-pending',
      };
    }

    const reusableJob = existingJobs.find(({ state }) => state === undefined);
    if (!reusableJob) {
      return {
        status: 'deduped',
        jobId: primaryJobId,
        reason: 'job-slots-unavailable',
      };
    }

    const payload: ITaskPageSyncJob = {
      pageId: input.pageId,
      workspaceId: input.workspaceId,
      spaceId: input.spaceId,
      taskSpaceId: taskSpace?.id,
      actorId: input.actorId ?? undefined,
      origin: input.origin,
      reason: input.reason,
      persistedAt: this.normalizePersistedAt(input.persistedAt),
    };

    const job = await this.taskSyncQueue.add(QueueJob.TASK_PAGE_SYNC, payload, {
      jobId: reusableJob.jobId,
    });

    const result: ScheduleTaskPageSyncResult = {
      status: 'enqueued',
      jobId: String(job.id ?? reusableJob.jobId),
    };
    if (existingJobs.some(({ state }) => state === 'active')) {
      result.reason = 'active-job-follow-up';
    }

    return result;
  }

  private buildJobId(input: {
    pageId: string;
    spaceId: string;
    taskSpaceId?: string;
  }): string {
    const scopeId = input.taskSpaceId ?? `space__${input.spaceId}`;
    return `task-page-sync__${scopeId}__${input.pageId}`;
  }

  private async getExistingJobState(
    jobId: string,
  ): Promise<{ jobId: string; state: ExistingJobState }> {
    const job = await this.taskSyncQueue.getJob(jobId);
    return {
      jobId,
      state: job ? await this.getJobState(job) : undefined,
    };
  }

  private async getJobState(
    job: Job<ITaskPageSyncJob>,
  ): Promise<ExistingJobState> {
    return job.getState();
  }

  private isQueuedJobState(state: ExistingJobState): boolean {
    return [
      'delayed',
      'prioritized',
      'waiting',
      'waiting-children',
    ].includes(state);
  }

  private normalizePersistedAt(value: string | Date | undefined): string {
    if (value instanceof Date) {
      return value.toISOString();
    }

    return value ?? new Date().toISOString();
  }
}
