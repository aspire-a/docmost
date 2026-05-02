import { Module } from '@nestjs/common';
import { CollaborationModule } from '../../collaboration/collaboration.module';
import { TaskSpaceService } from './services/task-space.service';
import { TaskSpaceBootstrapService } from './services/task-space-bootstrap.service';
import { ManagedTaskService } from './services/managed-task.service';
import { TaskPageSyncService } from './services/task-page-sync.service';
import { TaskPageMutationService } from './services/task-page-mutation.service';

@Module({
  imports: [CollaborationModule],
  providers: [
    TaskSpaceService,
    TaskSpaceBootstrapService,
    ManagedTaskService,
    TaskPageSyncService,
    TaskPageMutationService,
  ],
  exports: [
    TaskSpaceService,
    TaskSpaceBootstrapService,
    ManagedTaskService,
    TaskPageSyncService,
    TaskPageMutationService,
  ],
})
export class TaskManagementModule {}
