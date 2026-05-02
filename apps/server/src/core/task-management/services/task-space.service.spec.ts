import { Test, TestingModule } from '@nestjs/testing';
import { TaskSpaceService } from './task-space.service';
import { TaskSpaceRepo } from '@docmost/db/repos/task-management/task-space.repo';
import { TaskSpaceBootstrapService } from './task-space-bootstrap.service';

describe('TaskSpaceService', () => {
  let service: TaskSpaceService;
  let taskSpaceRepo: {
    findBySpaceId: jest.Mock;
    update: jest.Mock;
    upsertEnabled: jest.Mock;
  };
  let taskSpaceBootstrapService: {
    ensureTaskSpacePages: jest.Mock;
    ensurePagesForUsers: jest.Mock;
    archiveUserPagesForRemovedUsers: jest.Mock;
  };

  beforeEach(async () => {
    taskSpaceRepo = {
      findBySpaceId: jest.fn(),
      update: jest.fn(),
      upsertEnabled: jest.fn(),
    };
    taskSpaceBootstrapService = {
      ensureTaskSpacePages: jest.fn(),
      ensurePagesForUsers: jest.fn(),
      archiveUserPagesForRemovedUsers: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TaskSpaceService,
        {
          provide: TaskSpaceRepo,
          useValue: taskSpaceRepo,
        },
        {
          provide: TaskSpaceBootstrapService,
          useValue: taskSpaceBootstrapService,
        },
      ],
    }).compile();

    service = module.get<TaskSpaceService>(TaskSpaceService);
  });

  it('creates or re-enables the canonical task space row when enabled', async () => {
    const taskSpace = {
      id: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    };
    taskSpaceRepo.upsertEnabled.mockResolvedValue(taskSpace);
    taskSpaceBootstrapService.ensureTaskSpacePages.mockResolvedValue(taskSpace);

    await service.setTaskManagementEnabled({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      enabled: true,
      actorId: 'user-id',
    });

    expect(taskSpaceRepo.upsertEnabled).toHaveBeenCalledWith(
      {
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        enabled: true,
        disabledAt: null,
        createdById: 'user-id',
        updatedById: 'user-id',
      },
      undefined,
    );
    expect(taskSpaceBootstrapService.ensureTaskSpacePages).toHaveBeenCalledWith(
      {
        taskSpace,
        actorId: 'user-id',
      },
      undefined,
    );
  });

  it('does not bootstrap when enable upsert returns no task space row', async () => {
    taskSpaceRepo.upsertEnabled.mockResolvedValue(undefined);

    await service.setTaskManagementEnabled({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      enabled: true,
      actorId: 'user-id',
    });

    expect(taskSpaceBootstrapService.ensureTaskSpacePages).not.toHaveBeenCalled();
  });

  it('does not create a row when disabling a space with no task space row', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue(undefined);

    await service.setTaskManagementEnabled({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      enabled: false,
      actorId: 'user-id',
    });

    expect(taskSpaceRepo.update).not.toHaveBeenCalled();
    expect(taskSpaceBootstrapService.ensureTaskSpacePages).not.toHaveBeenCalled();
  });

  it('marks an existing task space row disabled without overwriting disabledAt', async () => {
    const disabledAt = new Date('2026-01-01T00:00:00.000Z');
    taskSpaceRepo.findBySpaceId.mockResolvedValue({
      id: 'task-space-id',
      disabledAt,
    });

    await service.setTaskManagementEnabled({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      enabled: false,
      actorId: 'user-id',
    });

    expect(taskSpaceRepo.update).toHaveBeenCalledWith(
      'task-space-id',
      {
        enabled: false,
        disabledAt,
        updatedById: 'user-id',
      },
      undefined,
    );
    expect(taskSpaceBootstrapService.ensureTaskSpacePages).not.toHaveBeenCalled();
  });

  it('ensures pages for added members in enabled task spaces', async () => {
    const taskSpace = {
      id: 'task-space-id',
      enabled: true,
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    };
    taskSpaceRepo.findBySpaceId.mockResolvedValue(taskSpace);

    await service.handleMembersAdded({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      userIds: ['user-1'],
      actorId: 'actor-id',
    });

    expect(taskSpaceBootstrapService.ensurePagesForUsers).toHaveBeenCalledWith(
      {
        taskSpace,
        userIds: ['user-1'],
        actorId: 'actor-id',
      },
      undefined,
    );
  });

  it('does nothing for added members in non-task-enabled spaces', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue({
      id: 'task-space-id',
      enabled: false,
    });

    await service.handleMembersAdded({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      userIds: ['user-1'],
    });

    expect(taskSpaceBootstrapService.ensurePagesForUsers).not.toHaveBeenCalled();
  });

  it('archives removed members in enabled task spaces', async () => {
    const taskSpace = {
      id: 'task-space-id',
      enabled: true,
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    };
    taskSpaceRepo.findBySpaceId.mockResolvedValue(taskSpace);

    await service.handleMembersRemoved({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      userIds: ['user-1'],
    });

    expect(
      taskSpaceBootstrapService.archiveUserPagesForRemovedUsers,
    ).toHaveBeenCalledWith(
      {
        taskSpace,
        userIds: ['user-1'],
        actorId: undefined,
      },
      undefined,
    );
  });

  it('does nothing for removed members in non-task-enabled spaces', async () => {
    taskSpaceRepo.findBySpaceId.mockResolvedValue(undefined);

    await service.handleMembersRemoved({
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      userIds: ['user-1'],
    });

    expect(
      taskSpaceBootstrapService.archiveUserPagesForRemovedUsers,
    ).not.toHaveBeenCalled();
  });
});
