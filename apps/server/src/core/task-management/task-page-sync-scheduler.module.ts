import { Module } from '@nestjs/common';
import { TaskPageSyncSchedulerService } from './services/task-page-sync-scheduler.service';

@Module({
  providers: [TaskPageSyncSchedulerService],
  exports: [TaskPageSyncSchedulerService],
})
export class TaskPageSyncSchedulerModule {}
