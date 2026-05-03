import { Logger, OnModuleDestroy } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QueueJob, QueueName } from '../../../integrations/queue/constants';
import { ITaskPageSyncJob } from '../../../integrations/queue/constants/queue.interface';
import {
  TaskPageSyncTriggerService,
  TriggerTaskPageSyncResult,
} from '../services/task-page-sync-trigger.service';

@Processor(QueueName.TASK_SYNC_QUEUE)
export class TaskPageSyncProcessor
  extends WorkerHost
  implements OnModuleDestroy
{
  private readonly logger = new Logger(TaskPageSyncProcessor.name);
  private readonly activeKeys = new Set<string>();

  constructor(
    private readonly taskPageSyncTriggerService: TaskPageSyncTriggerService,
  ) {
    super();
  }

  async process(
    job: Job<ITaskPageSyncJob, TriggerTaskPageSyncResult | undefined>,
  ): Promise<TriggerTaskPageSyncResult | undefined> {
    if (job.name !== QueueJob.TASK_PAGE_SYNC) {
      return undefined;
    }

    const lockKey = this.buildLockKey(job.data);
    if (this.activeKeys.has(lockKey)) {
      return {
        route: 'none',
        pageId: job.data.pageId,
        taskSpaceId: job.data.taskSpaceId,
        skippedReason: 'task-page-sync-already-running',
      };
    }

    this.activeKeys.add(lockKey);
    try {
      return await this.taskPageSyncTriggerService.syncPersistedPage({
        pageId: job.data.pageId,
        workspaceId: job.data.workspaceId,
        spaceId: job.data.spaceId,
        actorId: job.data.actorId,
        origin: job.data.origin,
        reason: job.data.reason,
        persistedAt: job.data.persistedAt,
      });
    } finally {
      this.activeKeys.delete(lockKey);
    }
  }

  @OnWorkerEvent('active')
  onActive(job: Job<ITaskPageSyncJob>) {
    this.logger.debug(`Processing task page sync for page: ${job.data.pageId}`);
  }

  @OnWorkerEvent('failed')
  onError(job: Job<ITaskPageSyncJob>) {
    this.logger.error(
      `Failed task page sync for page: ${job.data.pageId}. Reason: ${job.failedReason}`,
    );
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job<ITaskPageSyncJob>) {
    this.logger.debug(`Completed task page sync for page: ${job.data.pageId}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
    }
  }

  private buildLockKey(data: ITaskPageSyncJob): string {
    return `${data.taskSpaceId ?? `space__${data.spaceId}`}__${data.pageId}`;
  }
}
