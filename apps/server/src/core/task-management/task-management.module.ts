import { Module } from '@nestjs/common';
import { CollaborationModule } from '../../collaboration/collaboration.module';
import { TaskSpaceService } from './services/task-space.service';
import { TaskSpaceBootstrapService } from './services/task-space-bootstrap.service';
import { ManagedTaskService } from './services/managed-task.service';
import { TaskPageSyncService } from './services/task-page-sync.service';
import { TaskPageMutationService } from './services/task-page-mutation.service';
import { TaskPageSyncTriggerService } from './services/task-page-sync-trigger.service';
import { TaskPageSyncProcessor } from './processors/task-page-sync.processor';
import { TaskPageSyncSchedulerModule } from './task-page-sync-scheduler.module';

@Module({
  imports: [CollaborationModule, TaskPageSyncSchedulerModule],
  providers: [
    TaskSpaceService,
    TaskSpaceBootstrapService,
    ManagedTaskService,
    TaskPageSyncService,
    TaskPageSyncTriggerService,
    TaskPageMutationService,
    TaskPageSyncProcessor,
  ],
  exports: [
    TaskSpaceService,
    TaskSpaceBootstrapService,
    ManagedTaskService,
    TaskPageSyncService,
    TaskPageSyncTriggerService,
    TaskPageSyncSchedulerModule,
    TaskPageMutationService,
  ],
})
export class TaskManagementModule {}
