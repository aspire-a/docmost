import { TaskPageSyncService } from './task-page-sync.service';

jest.mock('../../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class {},
}));

let mockInTransaction = false;

jest.mock('@docmost/db/utils', () => ({
  executeTx: async (_db: unknown, cb: (trx: unknown) => Promise<void>) => {
    mockInTransaction = true;
    try {
      return await cb('trx');
    } finally {
      mockInTransaction = false;
    }
  },
}));

jest.mock('uuid', () => ({
  v7: jest.fn(() => 'generated-task-id'),
}));

const taskSpace = {
  id: 'task-space-id',
  enabled: true,
  workspaceId: 'workspace-id',
  spaceId: 'space-id',
  openTasksPageId: 'open-page-id',
};

const page = {
  id: 'open-page-id',
  workspaceId: 'workspace-id',
  spaceId: 'space-id',
  deletedAt: null,
};

const text = (value: string) => ({
  type: 'text',
  text: value,
});

const userMention = (userId = 'user-id') => ({
  type: 'mention',
  attrs: {
    id: `mention-${userId}`,
    label: 'Alice',
    entityType: 'user',
    entityId: userId,
    creatorId: 'creator-id',
  },
});

const pageMention = () => ({
  type: 'mention',
  attrs: {
    id: 'page-mention-id',
    label: 'Roadmap',
    entityType: 'page',
    entityId: 'page-id',
  },
});

const taskItem = (content: any[], attrs: Record<string, any> = {}) => ({
  type: 'taskItem',
  attrs: {
    checked: false,
    ...attrs,
  },
  content: [
    {
      type: 'paragraph',
      content,
    },
  ],
});

const doc = (items: any[]) => ({
  type: 'doc',
  content: [
    {
      type: 'taskList',
      content: items,
    },
  ],
});

describe('TaskPageSyncService', () => {
  let taskSpaceRepo: { findById: jest.Mock };
  let pageRepo: { findById: jest.Mock };
  let taskPageMutationService: {
    readPageDocument: jest.Mock;
    updateTaskItemAttrs: jest.Mock;
    upsertOpenTaskAppearance: jest.Mock;
    upsertAssignedTaskAppearance: jest.Mock;
    removeAssignedTaskAppearances: jest.Mock;
    upsertCompletedTaskAppearance: jest.Mock;
    removeManagedTaskAppearances: jest.Mock;
  };
  let managedTaskService: { upsertOpenTaskIdentitySnapshot: jest.Mock };
  let managedTaskRepo: {
    findById: jest.Mock;
    findByTaskSpaceId: jest.Mock;
    update: jest.Mock;
  };
  let managedTaskAssigneeRepo: {
    findActiveByTaskId: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
  };
  let managedTaskAppearanceRepo: {
    findActiveByPageId: jest.Mock;
    findActiveByTaskPageAndOrigin: jest.Mock;
    findActiveByTaskId: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
  };
  let taskSpaceUserPageRepo: {
    findByUserId: jest.Mock;
    findActiveByUserId: jest.Mock;
    findActiveByUserPageId: jest.Mock;
    findActiveByCompletedPageId: jest.Mock;
  };
  let spaceMemberRepo: { getUserIdsWithSpaceAccess: jest.Mock };
  let taskSpaceBootstrapService: { ensurePagesForUsers: jest.Mock };
  let service: TaskPageSyncService;

  beforeEach(() => {
    taskSpaceRepo = {
      findById: jest.fn().mockResolvedValue(taskSpace),
    };
    pageRepo = {
      findById: jest.fn().mockResolvedValue(page),
    };
    taskPageMutationService = {
      readPageDocument: jest.fn(),
      updateTaskItemAttrs: jest.fn(),
      upsertOpenTaskAppearance: jest
        .fn()
        .mockResolvedValue({ changed: false, appliedUpdateCount: 0, doc: doc([]) }),
      upsertAssignedTaskAppearance: jest
        .fn()
        .mockResolvedValue({ changed: false, appliedUpdateCount: 0, doc: doc([]) }),
      removeAssignedTaskAppearances: jest
        .fn()
        .mockResolvedValue({ changed: false, appliedUpdateCount: 0, doc: doc([]) }),
      upsertCompletedTaskAppearance: jest
        .fn()
        .mockResolvedValue({ changed: false, appliedUpdateCount: 0, doc: doc([]) }),
      removeManagedTaskAppearances: jest
        .fn()
        .mockResolvedValue({ changed: false, appliedUpdateCount: 0, doc: doc([]) }),
    };
    managedTaskService = {
      upsertOpenTaskIdentitySnapshot: jest.fn().mockResolvedValue({}),
    };
    managedTaskRepo = {
      findById: jest.fn().mockResolvedValue({
        id: 'task-id',
        taskSpaceId: 'task-space-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        openPageId: 'open-page-id',
        currentAssigneeUserId: null,
        status: 'unassigned',
      }),
      findByTaskSpaceId: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
    };
    managedTaskAssigneeRepo = {
      findActiveByTaskId: jest.fn().mockResolvedValue(undefined),
      insert: jest.fn().mockResolvedValue({ id: 'assignee-id' }),
      update: jest.fn().mockResolvedValue({}),
    };
    managedTaskAppearanceRepo = {
      findActiveByPageId: jest.fn().mockResolvedValue([]),
      findActiveByTaskPageAndOrigin: jest.fn().mockResolvedValue(undefined),
      findActiveByTaskId: jest.fn().mockResolvedValue([]),
      insert: jest.fn().mockResolvedValue({ id: 'appearance-id' }),
      update: jest.fn().mockResolvedValue({}),
    };
    taskSpaceUserPageRepo = {
      findByUserId: jest.fn().mockResolvedValue({
        id: 'mapping-id',
        taskSpaceId: 'task-space-id',
        userId: 'assignee-id',
        userPageId: 'user-page-id',
        completedPageId: 'completed-page-id',
        archivedAt: null,
      }),
      findActiveByUserId: jest.fn().mockResolvedValue({
        id: 'mapping-id',
        taskSpaceId: 'task-space-id',
        userId: 'assignee-id',
        userPageId: 'user-page-id',
        completedPageId: 'completed-page-id',
        archivedAt: null,
      }),
      findActiveByUserPageId: jest.fn().mockResolvedValue({
        id: 'mapping-id',
        taskSpaceId: 'task-space-id',
        userId: 'assignee-id',
        userPageId: 'user-page-id',
        completedPageId: 'completed-page-id',
        archivedAt: null,
      }),
      findActiveByCompletedPageId: jest.fn().mockResolvedValue({
        id: 'mapping-id',
        taskSpaceId: 'task-space-id',
        userId: 'assignee-id',
        userPageId: 'user-page-id',
        completedPageId: 'completed-page-id',
        archivedAt: null,
      }),
    };
    spaceMemberRepo = {
      getUserIdsWithSpaceAccess: jest.fn().mockResolvedValue(
        new Set(['assignee-id']),
      ),
    };
    taskSpaceBootstrapService = {
      ensurePagesForUsers: jest.fn().mockResolvedValue(undefined),
    };

    service = new TaskPageSyncService(
      {} as any,
      taskSpaceRepo as any,
      pageRepo as any,
      taskPageMutationService as any,
      managedTaskService as any,
      managedTaskRepo as any,
      managedTaskAssigneeRepo as any,
      managedTaskAppearanceRepo as any,
      taskSpaceUserPageRepo as any,
      spaceMemberRepo as any,
      taskSpaceBootstrapService as any,
    );
  });

  it('no-ops on non-task-enabled pages', async () => {
    taskSpaceRepo.findById.mockResolvedValue({ ...taskSpace, enabled: false });

    const result = await service.writeMissingManagedTaskIdsForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      changed: false,
      skippedReason: 'task-space-disabled',
    });
    expect(taskPageMutationService.readPageDocument).not.toHaveBeenCalled();
    expect(taskPageMutationService.updateTaskItemAttrs).not.toHaveBeenCalled();
  });

  it('does not mutate normal task items outside the mapped Open Tasks page', async () => {
    const result = await service.writeMissingManagedTaskIdsForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'user-page-id',
    });

    expect(result).toMatchObject({
      changed: false,
      skippedReason: 'not-open-tasks-page',
    });
    expect(pageRepo.findById).not.toHaveBeenCalled();
    expect(taskPageMutationService.updateTaskItemAttrs).not.toHaveBeenCalled();
  });

  it('no-ops when the Open Tasks page has no missing managedTaskIds', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Already managed')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    const result = await service.writeMissingManagedTaskIdsForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      changed: false,
      parsedTaskCount: 1,
      missingIdCount: 0,
      mutatedTaskCount: 0,
      managedTaskCount: 0,
    });
    expect(taskPageMutationService.updateTaskItemAttrs).not.toHaveBeenCalled();
    expect(managedTaskService.upsertOpenTaskIdentitySnapshot).not.toHaveBeenCalled();
  });

  it('writes missing managedTaskIds and creates identity-only managed task records', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([taskItem([text('Needs id ')])]),
    );
    taskPageMutationService.updateTaskItemAttrs.mockImplementation(
      async ({ updates }) => ({
        changed: true,
        appliedUpdateCount: updates.length,
        doc: doc([
          taskItem([text('Needs id ')], {
            ...updates[0].attrs,
          }),
        ]),
      }),
    );

    const result = await service.writeMissingManagedTaskIdsForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result).toMatchObject({
      changed: true,
      parsedTaskCount: 1,
      missingIdCount: 1,
      mutatedTaskCount: 1,
      managedTaskCount: 1,
    });
    expect(taskPageMutationService.updateTaskItemAttrs).toHaveBeenCalledWith({
      pageId: 'open-page-id',
      actorId: 'actor-id',
      updates: [
        {
          path: [0, 0],
          skipIfManagedTaskIdPresent: true,
          attrs: {
            managedTaskId: 'generated-task-id',
            managedTaskSpaceId: 'task-space-id',
            managedTaskOrigin: 'open',
            sourcePageId: 'open-page-id',
          },
        },
      ],
    });
    expect(
      managedTaskService.upsertOpenTaskIdentitySnapshot,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        managedTaskId: 'generated-task-id',
        managedAttrs: expect.objectContaining({
          managedTaskId: 'generated-task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        }),
        assignedUserId: null,
      }),
      'actor-id',
      'trx',
    );
  });

  it('is idempotent when re-run after writeback', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Already generated')], {
          managedTaskId: 'generated-task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );

    const result = await service.writeMissingManagedTaskIdsForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result.changed).toBe(false);
    expect(taskPageMutationService.updateTaskItemAttrs).not.toHaveBeenCalled();
    expect(managedTaskService.upsertOpenTaskIdentitySnapshot).not.toHaveBeenCalled();
  });

  it('does not assign or copy tasks when parser sees a trailing mention', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([taskItem([text('Mentioned task '), userMention('assignee-id')])]),
    );
    taskPageMutationService.updateTaskItemAttrs.mockImplementation(
      async ({ updates }) => ({
        changed: true,
        appliedUpdateCount: 1,
        doc: doc([
          taskItem([text('Mentioned task '), userMention('assignee-id')], {
            ...updates[0].attrs,
          }),
        ]),
      }),
    );

    await service.writeMissingManagedTaskIdsForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(
      taskPageMutationService.updateTaskItemAttrs.mock.calls[0][0].updates[0]
        .attrs,
    ).not.toHaveProperty('assignedUserId');
    expect(
      managedTaskService.upsertOpenTaskIdentitySnapshot,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        assignedUserId: 'assignee-id',
      }),
      undefined,
      'trx',
    );
    expect(taskPageMutationService.updateTaskItemAttrs).toHaveBeenCalledTimes(1);
  });

  it('assignment sync creates assigned appearance for a final trailing user mention', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Assigned task '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );

    const result = await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result).toMatchObject({
      changed: true,
      parsedTaskCount: 1,
      assignedCount: 1,
      deletedCount: 0,
    });
    expect(managedTaskAssigneeRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'task-id',
        userId: 'assignee-id',
        status: 'active',
      }),
      'trx',
    );
    expect(managedTaskAppearanceRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'task-id',
        pageId: 'user-page-id',
        userId: 'assignee-id',
        origin: 'assigned',
      }),
      'trx',
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
        actorId: 'actor-id',
        taskItemJson: expect.objectContaining({
          attrs: expect.objectContaining({
            managedTaskId: 'task-id',
            managedTaskSpaceId: 'task-space-id',
            managedTaskOrigin: 'assigned',
            assignedUserId: 'assignee-id',
            managedTaskAppearanceId: 'appearance-id',
            sourcePageId: 'open-page-id',
          }),
        }),
      }),
    );
  });

  it('runs assigned page mutations after the assignment transaction commits', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Assigned task '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );
    taskPageMutationService.upsertAssignedTaskAppearance.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: true, appliedUpdateCount: 1, doc: doc([]) };
      },
    );

    const result = await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result.appearanceMutationCount).toBe(1);
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalledTimes(1);
  });

  it('non-final mention does not assign', async () => {
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      currentAssigneeUserId: 'old-user-id',
      status: 'open',
    });
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Ask '), userMention('assignee-id'), text(' to help')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).not.toHaveBeenCalled();
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        currentAssigneeUserId: null,
        status: 'unassigned',
      }),
      'trx',
    );
  });

  it('page mention does not assign', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Review '), pageMention()], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).not.toHaveBeenCalled();
  });

  it('re-running sync does not duplicate appearance or active assignee', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Assigned task '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue({
      id: 'active-assignee-id',
      taskId: 'task-id',
      userId: 'assignee-id',
      status: 'active',
    });
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
    });
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockResolvedValue({
      id: 'appearance-id',
      taskId: 'task-id',
      pageId: 'user-page-id',
      userId: 'assignee-id',
      origin: 'assigned',
      appearanceTaskItemJson: null,
    });

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
    expect(managedTaskAppearanceRepo.insert).not.toHaveBeenCalled();
  });

  it('mention removal unassigns and removes assigned appearance', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('No assignee now')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      currentAssigneeUserId: 'old-user-id',
      status: 'open',
    });
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue({
      id: 'active-assignee-id',
      userId: 'old-user-id',
      status: 'active',
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([
      {
        id: 'old-appearance-id',
        taskId: 'task-id',
        pageId: 'old-user-page-id',
        origin: 'assigned',
      },
    ]);

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(managedTaskAssigneeRepo.update).toHaveBeenCalledWith(
      'active-assignee-id',
      expect.objectContaining({
        status: 'unassigned',
        unassignedById: 'actor-id',
      }),
      'trx',
    );
    expect(
      taskPageMutationService.removeAssignedTaskAppearances,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'old-user-page-id',
        managedTaskId: 'task-id',
        managedTaskAppearanceId: 'old-appearance-id',
      }),
    );
    expect(managedTaskAppearanceRepo.update).toHaveBeenCalledWith(
      'old-appearance-id',
      expect.objectContaining({ removedAt: expect.any(Date) }),
    );
  });

  it('reassignment moves from old user page to new user page', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Reassign '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue({
      id: 'old-assignee-id',
      userId: 'old-user-id',
      status: 'active',
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([
      {
        id: 'old-appearance-id',
        taskId: 'task-id',
        pageId: 'old-user-page-id',
        origin: 'assigned',
      },
      {
        id: 'appearance-id',
        taskId: 'task-id',
        pageId: 'user-page-id',
        origin: 'assigned',
      },
    ]);
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockResolvedValue({
      id: 'appearance-id',
      taskId: 'task-id',
      pageId: 'user-page-id',
      origin: 'assigned',
      appearanceTaskItemJson: null,
    });

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(managedTaskAssigneeRepo.update).toHaveBeenCalledWith(
      'old-assignee-id',
      expect.objectContaining({ status: 'unassigned' }),
      'trx',
    );
    expect(managedTaskAssigneeRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'assignee-id', status: 'active' }),
      'trx',
    );
    expect(
      taskPageMutationService.removeAssignedTaskAppearances,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'old-user-page-id',
        managedTaskAppearanceId: 'old-appearance-id',
      }),
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
      }),
    );
  });

  it('deleted Open Tasks item marks task deleted and removes assigned appearance', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(doc([]));
    managedTaskRepo.findByTaskSpaceId.mockResolvedValue([
      {
        id: 'task-id',
        openPageId: 'open-page-id',
        status: 'open',
        currentAssigneeUserId: 'assignee-id',
      },
    ]);
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([
      {
        id: 'appearance-id',
        taskId: 'task-id',
        pageId: 'user-page-id',
        origin: 'assigned',
      },
    ]);

    const result = await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result.deletedCount).toBe(1);
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        status: 'deleted',
        currentAssigneeUserId: null,
        deletedById: 'actor-id',
      }),
      'trx',
    );
    expect(
      taskPageMutationService.removeAssignedTaskAppearances,
    ).toHaveBeenCalled();
  });

  it('does not mark missing existing task IDs deleted during the same sync pass as id writeback', async () => {
    taskPageMutationService.readPageDocument
      .mockResolvedValueOnce(doc([taskItem([text('Needs id')])]))
      .mockResolvedValueOnce(
        doc([
          taskItem([text('Needs id')], {
            managedTaskId: 'generated-task-id',
            managedTaskSpaceId: 'task-space-id',
            managedTaskOrigin: 'open',
            sourcePageId: 'open-page-id',
          }),
        ]),
      );
    taskPageMutationService.updateTaskItemAttrs.mockImplementation(
      async ({ updates }) => ({
        changed: true,
        appliedUpdateCount: updates.length,
        doc: doc([
          taskItem([text('Needs id')], {
            ...updates[0].attrs,
          }),
        ]),
      }),
    );
    managedTaskRepo.findByTaskSpaceId.mockResolvedValue([
      {
        id: 'old-task-id',
        openPageId: 'open-page-id',
        status: 'open',
      },
    ]);

    const result = await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result.deletedCount).toBe(0);
    expect(managedTaskRepo.findByTaskSpaceId).not.toHaveBeenCalled();
    expect(managedTaskRepo.update).not.toHaveBeenCalledWith(
      'old-task-id',
      expect.objectContaining({ status: 'deleted' }),
      'trx',
    );
  });

  it('invalid/no-access user mention does not create assigned appearance', async () => {
    spaceMemberRepo.getUserIdsWithSpaceAccess.mockResolvedValue(new Set());
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Invalid assignee '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).not.toHaveBeenCalled();
  });

  it('archived user mapping is not assigned', async () => {
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'user-page-id',
      archivedAt: new Date(),
    });
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Archived assignee '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(taskSpaceBootstrapService.ensurePagesForUsers).not.toHaveBeenCalled();
    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
  });

  it('bootstraps a valid assignee when the active user page mapping points at a deleted page', async () => {
    pageRepo.findById.mockImplementation(async (pageId: string) => {
      if (pageId === 'open-page-id') {
        return page;
      }
      if (pageId === 'deleted-user-page-id') {
        return {
          id: 'deleted-user-page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          deletedAt: new Date(),
        };
      }
      if (pageId === 'user-page-id') {
        return {
          id: 'user-page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          deletedAt: null,
        };
      }
      return undefined;
    });
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'deleted-user-page-id',
      archivedAt: null,
    });
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'user-page-id',
      archivedAt: null,
    });
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Needs remapped page '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(taskSpaceBootstrapService.ensurePagesForUsers).toHaveBeenCalledWith(
      {
        taskSpace,
        userIds: ['assignee-id'],
        actorId: 'actor-id',
      },
      'trx',
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
      }),
    );
  });

  it('bootstraps a valid assignee when the active user page mapping points at a wrong-workspace page', async () => {
    pageRepo.findById.mockImplementation(async (pageId: string) => {
      if (pageId === 'open-page-id') {
        return page;
      }
      if (pageId === 'wrong-workspace-user-page-id') {
        return {
          id: 'wrong-workspace-user-page-id',
          workspaceId: 'other-workspace-id',
          spaceId: 'space-id',
          deletedAt: null,
        };
      }
      if (pageId === 'user-page-id') {
        return {
          id: 'user-page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          deletedAt: null,
        };
      }
      return undefined;
    });
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'wrong-workspace-user-page-id',
      archivedAt: null,
    });
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'user-page-id',
      archivedAt: null,
    });
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Wrong workspace mapping '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(taskSpaceBootstrapService.ensurePagesForUsers).toHaveBeenCalledWith(
      {
        taskSpace,
        userIds: ['assignee-id'],
        actorId: 'actor-id',
      },
      'trx',
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
      }),
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).not.toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'wrong-workspace-user-page-id',
      }),
    );
  });

  it('bootstraps a valid assignee when the active user page mapping points at a wrong-space page', async () => {
    pageRepo.findById.mockImplementation(async (pageId: string) => {
      if (pageId === 'open-page-id') {
        return page;
      }
      if (pageId === 'wrong-space-user-page-id') {
        return {
          id: 'wrong-space-user-page-id',
          workspaceId: 'workspace-id',
          spaceId: 'other-space-id',
          deletedAt: null,
        };
      }
      if (pageId === 'user-page-id') {
        return {
          id: 'user-page-id',
          workspaceId: 'workspace-id',
          spaceId: 'space-id',
          deletedAt: null,
        };
      }
      return undefined;
    });
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'wrong-space-user-page-id',
      archivedAt: null,
    });
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'user-page-id',
      archivedAt: null,
    });
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Wrong space mapping '), userMention('assignee-id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(taskSpaceBootstrapService.ensurePagesForUsers).toHaveBeenCalledWith(
      {
        taskSpace,
        userIds: ['assignee-id'],
        actorId: 'actor-id',
      },
      'trx',
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
      }),
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).not.toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'wrong-space-user-page-id',
      }),
    );
  });

  it('normal non-task-enabled pages are untouched by assignment sync', async () => {
    taskSpaceRepo.findById.mockResolvedValue({ ...taskSpace, enabled: false });

    const result = await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      changed: false,
      skippedReason: 'task-space-disabled',
    });
    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).not.toHaveBeenCalled();
  });

  it('does not perform completion even if the Open Tasks checkbox is checked', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Checked task '), userMention('assignee-id')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    await service.syncOpenTasksAssignments({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.not.objectContaining({
        status: 'completed',
        completedAt: expect.any(Date),
      }),
      'trx',
    );
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance.mock.calls[0][0]
        .taskItemJson.attrs.checked,
    ).toBe(true);
  });

  it('completes a checked Open Tasks appearance and moves it to Completed Tasks', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Done task '), userMention('assignee-id')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      createdFromPageId: 'open-page-id',
      createdFromNodeId: 'source-node-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
      taskItemJson: taskItem([text('Done task '), userMention('assignee-id')], {
        checked: false,
        managedTaskId: 'task-id',
      }),
      completedAt: null,
      completedById: null,
    });
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue({
      id: 'assignee-row-id',
      taskId: 'task-id',
      userId: 'assignee-id',
      status: 'active',
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockImplementation(
      async (_taskId: string, origin: string) => {
        if (origin === 'open') {
          return [
            {
              id: 'open-appearance-id',
              taskId: 'task-id',
              pageId: 'open-page-id',
              origin: 'open',
            },
          ];
        }
        if (origin === 'assigned') {
          return [
            {
              id: 'assigned-appearance-id',
              taskId: 'task-id',
              pageId: 'user-page-id',
              origin: 'assigned',
            },
          ];
        }
        return [];
      },
    );
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockResolvedValue(
      undefined,
    );
    managedTaskAppearanceRepo.insert.mockResolvedValue({
      id: 'completed-appearance-id',
      taskId: 'task-id',
      pageId: 'completed-page-id',
      userId: 'assignee-id',
      origin: 'completed',
      appearanceTaskItemJson: null,
    });
    taskPageMutationService.removeManagedTaskAppearances.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });
    taskPageMutationService.removeAssignedTaskAppearances.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });
    taskPageMutationService.upsertCompletedTaskAppearance.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result).toMatchObject({
      changed: true,
      parsedTaskCount: 1,
      completedCount: 1,
      skippedCompletionCount: 0,
      appearanceMutationCount: 3,
    });
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        status: 'completed',
        currentAssigneeUserId: 'assignee-id',
        completedAt: expect.any(Date),
        completedById: 'actor-id',
      }),
      'trx',
    );
    expect(managedTaskAssigneeRepo.update).toHaveBeenCalledWith(
      'assignee-row-id',
      expect.objectContaining({
        status: 'completed',
        unassignedById: 'actor-id',
      }),
      'trx',
    );
    expect(taskPageMutationService.removeManagedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'open-page-id',
        managedTaskId: 'task-id',
        origin: 'open',
      }),
    );
    expect(taskPageMutationService.removeAssignedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
        managedTaskId: 'task-id',
        managedTaskAppearanceId: 'assigned-appearance-id',
      }),
    );
    expect(managedTaskAppearanceRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'task-id',
        pageId: 'completed-page-id',
        userId: 'assignee-id',
        origin: 'completed',
      }),
      'trx',
    );
    expect(taskPageMutationService.upsertCompletedTaskAppearance).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'completed-page-id',
        actorId: 'actor-id',
        taskItemJson: expect.objectContaining({
          attrs: expect.objectContaining({
            checked: true,
            managedTaskId: 'task-id',
            managedTaskOrigin: 'completed',
            assignedUserId: 'assignee-id',
            managedTaskAppearanceId: 'completed-appearance-id',
          }),
        }),
      }),
    );
  });

  it('runs completion page mutations after the completion transaction commits', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Done task '), userMention('assignee-id')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
      taskItemJson: taskItem([text('Done task')]),
      completedAt: null,
      completedById: null,
    });
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue({
      id: 'assignee-row-id',
      taskId: 'task-id',
      userId: 'assignee-id',
      status: 'active',
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([]);
    managedTaskAppearanceRepo.insert.mockResolvedValue({
      id: 'completed-appearance-id',
      taskId: 'task-id',
      pageId: 'completed-page-id',
      userId: 'assignee-id',
      origin: 'completed',
      appearanceTaskItemJson: null,
    });
    taskPageMutationService.upsertCompletedTaskAppearance.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: true, appliedUpdateCount: 1, doc: doc([]) };
      },
    );

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result.appearanceMutationCount).toBe(1);
    expect(
      taskPageMutationService.upsertCompletedTaskAppearance,
    ).toHaveBeenCalledTimes(1);
  });

  it('completes a checked assigned user-page appearance', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Assigned done')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'assigned',
          assignedUserId: 'assignee-id',
          managedTaskAppearanceId: 'assigned-appearance-id',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
      taskItemJson: taskItem([text('Canonical task')], {
        managedTaskId: 'task-id',
        managedTaskOrigin: 'open',
      }),
      textContent: 'Canonical task',
      lastOpenTaskHash: 'canonical-hash',
      completedAt: null,
      completedById: null,
    });
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockImplementation(
      async (input: { origin: string }) => {
        if (input.origin === 'assigned') {
          return {
            id: 'assigned-appearance-id',
            taskId: 'task-id',
            pageId: 'user-page-id',
            userId: 'assignee-id',
            origin: 'assigned',
          };
        }
        return {
          id: 'completed-appearance-id',
          taskId: 'task-id',
          pageId: 'completed-page-id',
          origin: 'completed',
          appearanceTaskItemJson: null,
        };
      },
    );

    const result = await service.completeCheckedTasksForAssignedUserPage({
      taskSpaceId: 'task-space-id',
      pageId: 'user-page-id',
      actorId: 'actor-id',
    });

    expect(result.completedCount).toBe(1);
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        status: 'completed',
        taskItemJson: taskItem([text('Canonical task')], {
          managedTaskId: 'task-id',
          managedTaskOrigin: 'open',
        }),
        textContent: 'Canonical task',
        lastOpenTaskHash: 'canonical-hash',
      }),
      'trx',
    );
    expect(taskPageMutationService.upsertCompletedTaskAppearance).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'completed-page-id',
        taskItemJson: expect.objectContaining({
          content: [
            expect.objectContaining({
              content: [text('Canonical task')],
            }),
          ],
          attrs: expect.objectContaining({
            checked: true,
            managedTaskId: 'task-id',
            managedTaskOrigin: 'completed',
          }),
        }),
      }),
    );
  });

  it('marks stale assigned appearances removed when the source item was already removed', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(doc([]));
    managedTaskAppearanceRepo.findActiveByPageId.mockResolvedValue([
      {
        id: 'assigned-appearance-id',
        taskId: 'task-id',
        pageId: 'user-page-id',
        origin: 'assigned',
      },
    ]);
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'completed',
    });
    taskPageMutationService.removeAssignedTaskAppearances.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: false, appliedUpdateCount: 0, doc: doc([]) };
      },
    );

    const result = await service.completeCheckedTasksForAssignedUserPage({
      taskSpaceId: 'task-space-id',
      pageId: 'user-page-id',
      actorId: 'actor-id',
    });

    expect(result.changed).toBe(true);
    expect(taskPageMutationService.removeAssignedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
        managedTaskId: 'task-id',
        managedTaskAppearanceId: 'assigned-appearance-id',
      }),
    );
    expect(managedTaskAppearanceRepo.update).toHaveBeenCalledWith(
      'assigned-appearance-id',
      expect.objectContaining({ removedAt: expect.any(Date) }),
    );
  });

  it('repairs stale checked source appearances without duplicating completed appearances', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Already completed')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'completed',
      currentAssigneeUserId: 'assignee-id',
    });
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockResolvedValue({
      id: 'completed-appearance-id',
      taskId: 'task-id',
      pageId: 'completed-page-id',
      userId: 'assignee-id',
      origin: 'completed',
      appearanceTaskItemJson: null,
    });

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      completedCount: 1,
      skippedCompletionCount: 0,
      appearanceMutationCount: 0,
    });
    expect(managedTaskAppearanceRepo.insert).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertCompletedTaskAppearance).toHaveBeenCalled();
  });

  it('marks stale Open Tasks appearances removed when the source item was already removed', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(doc([]));
    managedTaskAppearanceRepo.findActiveByPageId.mockResolvedValue([
      {
        id: 'open-appearance-id',
        taskId: 'task-id',
        pageId: 'open-page-id',
        origin: 'open',
      },
    ]);
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'completed',
    });
    taskPageMutationService.removeManagedTaskAppearances.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: false, appliedUpdateCount: 0, doc: doc([]) };
      },
    );

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
      actorId: 'actor-id',
    });

    expect(result.changed).toBe(true);
    expect(taskPageMutationService.removeManagedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'open-page-id',
        managedTaskId: 'task-id',
        origin: 'open',
      }),
    );
    expect(managedTaskAppearanceRepo.update).toHaveBeenCalledWith(
      'open-appearance-id',
      expect.objectContaining({ removedAt: expect.any(Date) }),
    );
  });

  it('missing assigned appearance does not block completion from Open Tasks', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Open done')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
      taskItemJson: taskItem([text('Open done')]),
      completedAt: null,
      completedById: null,
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([]);
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockImplementation(
      async (input: { origin: string }) => {
        if (input.origin === 'assigned') {
          return {
            id: 'assigned-appearance-id',
            taskId: 'task-id',
            pageId: 'user-page-id',
            userId: 'assignee-id',
            origin: 'assigned',
          };
        }
        return undefined;
      },
    );
    managedTaskAppearanceRepo.insert.mockResolvedValue({
      id: 'completed-appearance-id',
      appearanceTaskItemJson: null,
    });

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result.completedCount).toBe(1);
    expect(taskPageMutationService.removeAssignedTaskAppearances).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertCompletedTaskAppearance).toHaveBeenCalled();
  });

  it('missing Open Tasks appearance does not block completion from assigned page', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Assigned done')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'assigned',
          assignedUserId: 'assignee-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: null,
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
      taskItemJson: taskItem([text('Canonical task')]),
      completedAt: null,
      completedById: null,
    });
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([]);
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockImplementation(
      async (input: { origin: string }) => {
        if (input.origin === 'assigned') {
          return {
            id: 'assigned-appearance-id',
            taskId: 'task-id',
            pageId: 'user-page-id',
            userId: 'assignee-id',
            origin: 'assigned',
          };
        }
        return undefined;
      },
    );
    managedTaskAppearanceRepo.insert.mockResolvedValue({
      id: 'completed-appearance-id',
      appearanceTaskItemJson: null,
    });

    const result = await service.completeCheckedTasksForAssignedUserPage({
      taskSpaceId: 'task-space-id',
      pageId: 'user-page-id',
    });

    expect(result.completedCount).toBe(1);
    expect(taskPageMutationService.upsertCompletedTaskAppearance).toHaveBeenCalled();
  });

  it('stale assigned user-page appearance without an active appearance row does not complete', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Stale assigned copy')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'assigned',
          assignedUserId: 'assignee-id',
          managedTaskAppearanceId: 'stale-appearance-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
      taskItemJson: taskItem([text('Canonical task')]),
      completedAt: null,
      completedById: null,
    });
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockResolvedValue(
      undefined,
    );

    const result = await service.completeCheckedTasksForAssignedUserPage({
      taskSpaceId: 'task-space-id',
      pageId: 'user-page-id',
      actorId: 'actor-id',
    });

    expect(result).toMatchObject({
      completedCount: 0,
      skippedCompletionCount: 1,
      appearanceMutationCount: 0,
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertCompletedTaskAppearance).not.toHaveBeenCalled();
  });

  it('invalid Completed Tasks mapping is handled conservatively', async () => {
    taskSpaceUserPageRepo.findByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'user-page-id',
      completedPageId: null,
      archivedAt: null,
    });
    taskSpaceUserPageRepo.findActiveByUserId.mockResolvedValue({
      id: 'mapping-id',
      userId: 'assignee-id',
      userPageId: 'user-page-id',
      completedPageId: null,
      archivedAt: null,
    });
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Cannot move')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'open',
    });

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      completedCount: 0,
      skippedCompletionCount: 1,
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertCompletedTaskAppearance).not.toHaveBeenCalled();
  });

  it('checked unassigned Open Tasks item does not create a Completed Tasks entry', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('No assignee')], {
          checked: true,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      currentAssigneeUserId: null,
      status: 'unassigned',
    });
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue(undefined);

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      completedCount: 0,
      skippedCompletionCount: 1,
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(managedTaskAppearanceRepo.insert).not.toHaveBeenCalled();
  });

  it('normal non-task-enabled pages are untouched by completion sync', async () => {
    taskSpaceRepo.findById.mockResolvedValue({ ...taskSpace, enabled: false });

    const result = await service.completeCheckedTasksForOpenTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'open-page-id',
    });

    expect(result).toMatchObject({
      changed: false,
      skippedReason: 'task-space-disabled',
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertCompletedTaskAppearance).not.toHaveBeenCalled();
  });

  it('restores an unchecked Completed Tasks appearance to Open Tasks and assigned user page', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Restore task')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
          assignedUserId: 'assignee-id',
          managedTaskAppearanceId: 'completed-appearance-id',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      createdFromPageId: 'open-page-id',
      createdFromNodeId: 'source-node-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'completed',
      taskItemJson: taskItem([text('Canonical restore task')], {
        checked: true,
        managedTaskId: 'task-id',
        managedTaskOrigin: 'open',
      }),
      completedAt: new Date('2026-05-01T00:00:00.000Z'),
      completedById: 'actor-id',
      deletedAt: null,
    });
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue(undefined);
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockImplementation(
      async (input: { origin: string }) => {
        if (input.origin === 'completed') {
          return {
            id: 'completed-appearance-id',
            taskId: 'task-id',
            pageId: 'completed-page-id',
            userId: 'assignee-id',
            origin: 'completed',
            appearanceTaskItemJson: null,
          };
        }
        return undefined;
      },
    );
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([]);
    managedTaskAppearanceRepo.insert.mockImplementation(async (input: any) => ({
      id: `${input.origin}-appearance-id`,
      ...input,
      appearanceTaskItemJson: null,
    }));
    taskPageMutationService.removeManagedTaskAppearances.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });
    taskPageMutationService.upsertOpenTaskAppearance.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });
    taskPageMutationService.upsertAssignedTaskAppearance.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
      actorId: 'restorer-id',
    });

    expect(result).toMatchObject({
      changed: true,
      parsedTaskCount: 1,
      restoredCount: 1,
      skippedRestoreCount: 0,
      appearanceMutationCount: 3,
    });
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        status: 'open',
        openPageId: 'open-page-id',
        currentAssigneeUserId: 'assignee-id',
        completedAt: null,
        completedById: null,
      }),
      'trx',
    );
    expect(managedTaskAssigneeRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: 'task-id',
        userId: 'assignee-id',
        status: 'active',
      }),
      'trx',
    );
    expect(taskPageMutationService.removeManagedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'completed-page-id',
        managedTaskId: 'task-id',
        origin: 'completed',
      }),
    );
    expect(managedTaskAppearanceRepo.update).toHaveBeenCalledWith(
      'completed-appearance-id',
      expect.objectContaining({ removedAt: expect.any(Date) }),
    );
    expect(taskPageMutationService.upsertOpenTaskAppearance).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'open-page-id',
        taskItemJson: expect.objectContaining({
          attrs: expect.objectContaining({
            checked: false,
            managedTaskId: 'task-id',
            managedTaskOrigin: 'open',
            assignedUserId: 'assignee-id',
          }),
        }),
      }),
    );
    expect(taskPageMutationService.upsertAssignedTaskAppearance).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'user-page-id',
        taskItemJson: expect.objectContaining({
          attrs: expect.objectContaining({
            checked: false,
            managedTaskId: 'task-id',
            managedTaskOrigin: 'assigned',
            assignedUserId: 'assignee-id',
          }),
        }),
      }),
    );
  });

  it('runs restore page mutations after the restore transaction commits', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Restore task')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
          assignedUserId: 'assignee-id',
          managedTaskAppearanceId: 'completed-appearance-id',
          sourcePageId: 'open-page-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'completed',
      taskItemJson: taskItem([text('Canonical restore task')]),
      completedAt: new Date('2026-05-01T00:00:00.000Z'),
      completedById: 'actor-id',
      deletedAt: null,
    });
    managedTaskAssigneeRepo.findActiveByTaskId.mockResolvedValue(undefined);
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockImplementation(
      async (input: { origin: string }) =>
        input.origin === 'completed'
          ? {
              id: 'completed-appearance-id',
              taskId: 'task-id',
              pageId: 'completed-page-id',
              userId: 'assignee-id',
              origin: 'completed',
              appearanceTaskItemJson: null,
            }
          : undefined,
    );
    managedTaskAppearanceRepo.findActiveByTaskId.mockResolvedValue([]);
    managedTaskAppearanceRepo.insert.mockImplementation(async (input: any) => ({
      id: `${input.origin}-appearance-id`,
      ...input,
      appearanceTaskItemJson: null,
    }));
    taskPageMutationService.upsertOpenTaskAppearance.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: true, appliedUpdateCount: 1, doc: doc([]) };
      },
    );
    taskPageMutationService.upsertAssignedTaskAppearance.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: true, appliedUpdateCount: 1, doc: doc([]) };
      },
    );
    taskPageMutationService.removeManagedTaskAppearances.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: true, appliedUpdateCount: 1, doc: doc([]) };
      },
    );

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
      actorId: 'actor-id',
    });

    expect(result.appearanceMutationCount).toBe(3);
    expect(taskPageMutationService.upsertOpenTaskAppearance).toHaveBeenCalled();
    expect(
      taskPageMutationService.upsertAssignedTaskAppearance,
    ).toHaveBeenCalled();
    expect(
      taskPageMutationService.removeManagedTaskAppearances,
    ).toHaveBeenCalled();
  });

  it('marks stale Completed Tasks appearances removed when the source item was already removed', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(doc([]));
    managedTaskAppearanceRepo.findActiveByPageId.mockResolvedValue([
      {
        id: 'completed-appearance-id',
        taskId: 'task-id',
        pageId: 'completed-page-id',
        userId: 'assignee-id',
        origin: 'completed',
      },
    ]);
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'open',
      deletedAt: null,
    });
    taskPageMutationService.removeManagedTaskAppearances.mockImplementation(
      async () => {
        expect(mockInTransaction).toBe(false);
        return { changed: false, appliedUpdateCount: 0, doc: doc([]) };
      },
    );

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
      actorId: 'actor-id',
    });

    expect(result.changed).toBe(true);
    expect(taskPageMutationService.removeManagedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'completed-page-id',
        managedTaskId: 'task-id',
        origin: 'completed',
      }),
    );
    expect(managedTaskAppearanceRepo.update).toHaveBeenCalledWith(
      'completed-appearance-id',
      expect.objectContaining({ removedAt: expect.any(Date) }),
    );
  });

  it('restore is idempotent for an already open task', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Already restored')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'open',
      deletedAt: null,
    });

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
    });

    expect(result).toMatchObject({
      restoredCount: 0,
      skippedRestoreCount: 0,
      appearanceMutationCount: 0,
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertOpenTaskAppearance).not.toHaveBeenCalled();
  });

  it('restore requires a matching active completed appearance row', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Missing appearance')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'completed',
      deletedAt: null,
    });
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockResolvedValue(
      undefined,
    );

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
    });

    expect(result).toMatchObject({
      restoredCount: 0,
      skippedRestoreCount: 1,
      appearanceMutationCount: 0,
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(taskPageMutationService.removeManagedTaskAppearances).not.toHaveBeenCalled();
  });

  it('restore only writes Open Tasks when the completed assignee is no longer valid', async () => {
    spaceMemberRepo.getUserIdsWithSpaceAccess.mockResolvedValue(new Set());
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Invalid assignee')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
          assignedUserId: 'assignee-id',
          managedTaskAppearanceId: 'completed-appearance-id',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      openPageId: 'open-page-id',
      currentAssigneeUserId: 'assignee-id',
      status: 'completed',
      taskItemJson: taskItem([text('Canonical invalid assignee')]),
      completedAt: new Date('2026-05-01T00:00:00.000Z'),
      completedById: 'actor-id',
      deletedAt: null,
    });
    managedTaskAppearanceRepo.findActiveByTaskPageAndOrigin.mockImplementation(
      async (input: { origin: string }) =>
        input.origin === 'completed'
          ? {
              id: 'completed-appearance-id',
              taskId: 'task-id',
              pageId: 'completed-page-id',
              userId: 'assignee-id',
              origin: 'completed',
              appearanceTaskItemJson: null,
            }
          : undefined,
    );
    managedTaskAppearanceRepo.findActiveByTaskId.mockImplementation(
      async (_taskId: string, origin: string) =>
        origin === 'assigned'
          ? [
              {
                id: 'stale-assigned-appearance-id',
                taskId: 'task-id',
                pageId: 'stale-user-page-id',
                origin: 'assigned',
              },
            ]
          : [],
    );
    managedTaskAppearanceRepo.insert.mockImplementation(async (input: any) => ({
      id: `${input.origin}-appearance-id`,
      ...input,
      appearanceTaskItemJson: null,
    }));
    taskPageMutationService.removeAssignedTaskAppearances.mockResolvedValue({
      changed: true,
      appliedUpdateCount: 1,
      doc: doc([]),
    });

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
    });

    expect(result.restoredCount).toBe(1);
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        status: 'open',
        currentAssigneeUserId: null,
        completedAt: null,
        completedById: null,
      }),
      'trx',
    );
    expect(managedTaskAssigneeRepo.insert).not.toHaveBeenCalled();
    expect(taskSpaceBootstrapService.ensurePagesForUsers).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertOpenTaskAppearance).toHaveBeenCalled();
    expect(taskPageMutationService.upsertAssignedTaskAppearance).not.toHaveBeenCalled();
    expect(taskPageMutationService.removeAssignedTaskAppearances).toHaveBeenCalledWith(
      expect.objectContaining({
        pageId: 'stale-user-page-id',
        managedTaskId: 'task-id',
        managedTaskAppearanceId: 'stale-assigned-appearance-id',
      }),
    );
  });

  it('does not restore deleted tasks', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Deleted task')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
        }),
      ]),
    );
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      status: 'deleted',
      deletedAt: new Date('2026-05-01T00:00:00.000Z'),
    });

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
    });

    expect(result).toMatchObject({
      restoredCount: 0,
      skippedRestoreCount: 1,
    });
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
  });

  it('does not treat unchecked open or assigned items as restore events', async () => {
    taskPageMutationService.readPageDocument.mockResolvedValue(
      doc([
        taskItem([text('Open unchecked')], {
          checked: false,
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
        taskItem([text('Assigned unchecked')], {
          checked: false,
          managedTaskId: 'assigned-task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'assigned',
        }),
        taskItem([text('Completed checked')], {
          checked: true,
          managedTaskId: 'completed-task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'completed',
        }),
      ]),
    );

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
    });

    expect(result).toMatchObject({
      parsedTaskCount: 3,
      restoredCount: 0,
      skippedRestoreCount: 0,
    });
    expect(managedTaskRepo.findById).not.toHaveBeenCalled();
    expect(taskPageMutationService.upsertOpenTaskAppearance).not.toHaveBeenCalled();
  });

  it('normal non-task-enabled pages are untouched by restore sync', async () => {
    taskSpaceRepo.findById.mockResolvedValue({ ...taskSpace, enabled: false });

    const result = await service.restoreUncheckedTasksForCompletedTasksPage({
      taskSpaceId: 'task-space-id',
      pageId: 'completed-page-id',
    });

    expect(result).toMatchObject({
      changed: false,
      skippedReason: 'task-space-disabled',
    });
    expect(taskPageMutationService.readPageDocument).not.toHaveBeenCalled();
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
  });
});
