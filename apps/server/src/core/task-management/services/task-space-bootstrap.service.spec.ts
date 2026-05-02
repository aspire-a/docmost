import { TaskSpaceBootstrapService } from './task-space-bootstrap.service';

describe('TaskSpaceBootstrapService', () => {
  const trx = {} as any;
  const baseTaskSpace = {
    id: 'task-space-id',
    workspaceId: 'workspace-id',
    spaceId: 'space-id',
    enabled: true,
    openTasksPageId: null,
    archivePageId: null,
    settings: null,
    createdById: 'actor-id',
    updatedById: 'actor-id',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    disabledAt: null,
  };

  let service: TaskSpaceBootstrapService;
  let taskSpaceRepo: {
    findById: jest.Mock;
    update: jest.Mock;
  };
  let taskSpaceUserPageRepo: {
    findActiveByUserId: jest.Mock;
    findByUserId: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
  };
  let pageRepo: {
    findById: jest.Mock;
    insertPage: jest.Mock;
    nextPagePosition: jest.Mock;
    updatePage: jest.Mock;
  };
  let spaceMemberRepo: {
    getUsersWithSpaceAccess: jest.Mock;
    getUserIdsWithSpaceAccess: jest.Mock;
  };

  beforeEach(() => {
    taskSpaceRepo = {
      findById: jest.fn(),
      update: jest.fn(),
    };
    taskSpaceUserPageRepo = {
      findActiveByUserId: jest.fn(),
      findByUserId: jest.fn(),
      insert: jest.fn(),
      update: jest.fn(),
    };
    pageRepo = {
      findById: jest.fn(),
      insertPage: jest.fn(),
      nextPagePosition: jest.fn(),
      updatePage: jest.fn(),
    };
    spaceMemberRepo = {
      getUsersWithSpaceAccess: jest.fn(),
      getUserIdsWithSpaceAccess: jest.fn(),
    };

    let pageCount = 0;
    pageRepo.nextPagePosition.mockResolvedValue('a0');
    pageRepo.insertPage.mockImplementation(async (page) => {
      pageCount += 1;
      return {
        id: `page-${pageCount}`,
        deletedAt: null,
        ...page,
      };
    });
    taskSpaceUserPageRepo.insert.mockImplementation(async (mapping) => ({
      id: `mapping-${mapping.userId}`,
      archivedAt: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      ...mapping,
    }));

    service = new TaskSpaceBootstrapService(
      {} as any,
      taskSpaceRepo as any,
      taskSpaceUserPageRepo as any,
      pageRepo as any,
      spaceMemberRepo as any,
    );
  });

  it('creates root task pages and user task pages for current space users', async () => {
    taskSpaceRepo.findById.mockResolvedValue(baseTaskSpace);
    taskSpaceRepo.update.mockImplementation(async (_id, update) => ({
      ...baseTaskSpace,
      ...update,
    }));
    spaceMemberRepo.getUsersWithSpaceAccess.mockResolvedValue([
      { id: 'user-1', name: 'Ada Lovelace', email: 'ada@example.com' },
      { id: 'user-2', name: 'Grace Hopper', email: 'grace@example.com' },
    ]);
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue(undefined);
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue(undefined);

    const result = await service.ensureTaskSpacePages(
      { taskSpace: baseTaskSpace as any, actorId: 'actor-id' },
      trx,
    );

    expect(result.openTasksPageId).toBe('page-1');
    expect(result.archivePageId).toBe('page-2');
    expect(taskSpaceRepo.update).toHaveBeenCalledWith(
      'task-space-id',
      {
        openTasksPageId: 'page-1',
        archivePageId: 'page-2',
        updatedById: 'actor-id',
      },
      trx,
    );
    expect(pageRepo.insertPage).toHaveBeenCalledTimes(6);
    expect(pageRepo.insertPage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        title: 'Open Tasks',
        parentPageId: null,
        spaceId: 'space-id',
        workspaceId: 'workspace-id',
      }),
      trx,
    );
    expect(pageRepo.insertPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ title: 'Archive', parentPageId: null }),
      trx,
    );
    expect(taskSpaceUserPageRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        userPageId: 'page-3',
        completedPageId: 'page-4',
        displayNameSnapshot: 'Ada Lovelace',
      }),
      trx,
    );
    expect(taskSpaceUserPageRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-2',
        userPageId: 'page-5',
        completedPageId: 'page-6',
        displayNameSnapshot: 'Grace Hopper',
      }),
      trx,
    );
  });

  it('reuses valid mapped page IDs without creating duplicates', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: 'archive-page-id',
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    spaceMemberRepo.getUsersWithSpaceAccess.mockResolvedValue([
      { id: 'user-1', name: 'Ada Lovelace', email: 'ada@example.com' },
    ]);
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'user-1',
      userPageId: 'user-page-id',
      completedPageId: 'completed-page-id',
      displayNameSnapshot: 'Ada Lovelace',
      archivedAt: null,
    });
    pageRepo.findById.mockImplementation(async (pageId) => ({
      id: pageId,
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      deletedAt: null,
    }));

    await service.ensureTaskSpacePages(
      { taskSpace: taskSpace as any, actorId: 'actor-id' },
      trx,
    );

    expect(pageRepo.insertPage).not.toHaveBeenCalled();
    expect(taskSpaceRepo.update).not.toHaveBeenCalled();
    expect(taskSpaceUserPageRepo.insert).not.toHaveBeenCalled();
    expect(taskSpaceUserPageRepo.update).not.toHaveBeenCalled();
  });

  it('creates only missing mapped pages and stores replacement IDs', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: null,
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    taskSpaceRepo.update.mockImplementation(async (_id, update) => ({
      ...taskSpace,
      ...update,
    }));
    spaceMemberRepo.getUsersWithSpaceAccess.mockResolvedValue([
      { id: 'user-1', name: null, email: 'ada@example.com' },
    ]);
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'user-1',
      userPageId: 'user-page-id',
      completedPageId: null,
      displayNameSnapshot: null,
      archivedAt: null,
    });
    pageRepo.findById.mockImplementation(async (pageId) => ({
      id: pageId,
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      deletedAt: null,
    }));

    await service.ensureTaskSpacePages(
      { taskSpace: taskSpace as any, actorId: 'actor-id' },
      trx,
    );

    expect(pageRepo.insertPage).toHaveBeenCalledTimes(2);
    expect(pageRepo.insertPage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ title: 'Archive', parentPageId: null }),
      trx,
    );
    expect(pageRepo.insertPage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        title: 'Completed Tasks',
        parentPageId: 'user-page-id',
      }),
      trx,
    );
    expect(taskSpaceRepo.update).toHaveBeenCalledWith(
      'task-space-id',
      {
        openTasksPageId: 'open-page-id',
        archivePageId: 'page-1',
        updatedById: 'actor-id',
      },
      trx,
    );
    expect(taskSpaceUserPageRepo.update).toHaveBeenCalledWith(
      'mapping-id',
      {
        userPageId: 'user-page-id',
        completedPageId: 'page-2',
        archivedAt: null,
        displayNameSnapshot: 'ada@example.com',
      },
      trx,
    );
  });

  it('ensures pages only for the supplied newly accessible users', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: 'archive-page-id',
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    spaceMemberRepo.getUsersWithSpaceAccess.mockResolvedValue([
      { id: 'user-1', name: 'Ada Lovelace', email: 'ada@example.com' },
      { id: 'user-2', name: 'Grace Hopper', email: 'grace@example.com' },
    ]);
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue(undefined);

    await service.ensurePagesForUsers(
      {
        taskSpace: taskSpace as any,
        userIds: ['user-2'],
        actorId: 'actor-id',
      },
      trx,
    );

    expect(taskSpaceUserPageRepo.insert).toHaveBeenCalledTimes(1);
    expect(taskSpaceUserPageRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-2',
        displayNameSnapshot: 'Grace Hopper',
      }),
      trx,
    );
  });

  it('reuses an archived mapping when a user regains access', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: 'archive-page-id',
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    spaceMemberRepo.getUsersWithSpaceAccess.mockResolvedValue([
      { id: 'user-1', name: 'Ada Lovelace', email: 'ada@example.com' },
    ]);
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'user-1',
      userPageId: 'user-page-id',
      completedPageId: 'completed-page-id',
      displayNameSnapshot: 'Ada Lovelace',
      archivedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    pageRepo.findById.mockImplementation(async (pageId) => ({
      id: pageId,
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      parentPageId: pageId === 'user-page-id' ? 'archive-page-id' : null,
      deletedAt: null,
    }));

    await service.ensurePagesForUsers(
      {
        taskSpace: taskSpace as any,
        userIds: ['user-1'],
        actorId: 'actor-id',
      },
      trx,
    );

    expect(pageRepo.insertPage).not.toHaveBeenCalled();
    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      expect.objectContaining({
        parentPageId: null,
        workspaceId: 'workspace-id',
      }),
      'user-page-id',
      trx,
    );
    expect(taskSpaceUserPageRepo.update).toHaveBeenCalledWith(
      'mapping-id',
      {
        userPageId: 'user-page-id',
        completedPageId: 'completed-page-id',
        archivedAt: null,
        displayNameSnapshot: 'Ada Lovelace',
      },
      trx,
    );
  });

  it('archives a removed user mapping by moving the user page under Archive', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: 'archive-page-id',
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    spaceMemberRepo.getUserIdsWithSpaceAccess.mockResolvedValue(new Set());
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'user-1',
      userPageId: 'user-page-id',
      completedPageId: 'completed-page-id',
      displayNameSnapshot: 'Ada Lovelace',
      archivedAt: null,
    });
    pageRepo.findById.mockImplementation(async (pageId) => ({
      id: pageId,
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      parentPageId: null,
      deletedAt: null,
    }));

    await service.archiveUserPagesForRemovedUsers(
      {
        taskSpace: taskSpace as any,
        userIds: ['user-1'],
        actorId: 'actor-id',
      },
      trx,
    );

    expect(pageRepo.updatePage).toHaveBeenCalledWith(
      expect.objectContaining({
        parentPageId: 'archive-page-id',
        workspaceId: 'workspace-id',
      }),
      'user-page-id',
      trx,
    );
    expect(taskSpaceUserPageRepo.update).toHaveBeenCalledWith(
      'mapping-id',
      { archivedAt: expect.any(Date) },
      trx,
    );
  });

  it('does not archive a removed member who still has effective space access', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: 'archive-page-id',
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    spaceMemberRepo.getUserIdsWithSpaceAccess.mockResolvedValue(
      new Set(['user-1']),
    );

    await service.archiveUserPagesForRemovedUsers(
      { taskSpace: taskSpace as any, userIds: ['user-1'] },
      trx,
    );

    expect(taskSpaceUserPageRepo.findActiveByUserId).not.toHaveBeenCalled();
    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(taskSpaceUserPageRepo.update).not.toHaveBeenCalled();
  });

  it('marks a removed user mapping archived when the mapped user page is missing', async () => {
    const taskSpace = {
      ...baseTaskSpace,
      openTasksPageId: 'open-page-id',
      archivePageId: 'archive-page-id',
    };
    taskSpaceRepo.findById.mockResolvedValue(taskSpace);
    spaceMemberRepo.getUserIdsWithSpaceAccess.mockResolvedValue(new Set());
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'user-1',
      userPageId: 'missing-page-id',
      completedPageId: 'completed-page-id',
      displayNameSnapshot: 'Ada Lovelace',
      archivedAt: null,
    });
    pageRepo.findById.mockImplementation(async (pageId) => {
      if (pageId === 'archive-page-id') {
        return {
          id: pageId,
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          parentPageId: null,
          deletedAt: null,
        };
      }
      return undefined;
    });

    await service.archiveUserPagesForRemovedUsers(
      { taskSpace: taskSpace as any, userIds: ['user-1'] },
      trx,
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(taskSpaceUserPageRepo.update).toHaveBeenCalledWith(
      'mapping-id',
      { archivedAt: expect.any(Date) },
      trx,
    );
  });
});
