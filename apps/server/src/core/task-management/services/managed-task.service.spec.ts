import { ManagedTaskRepo } from '@docmost/db/repos/task-management/managed-task.repo';
import { ManagedTaskService } from './managed-task.service';
import { ManagedTaskSnapshot } from './task-page-parser';

describe('ManagedTaskService', () => {
  let service: ManagedTaskService;
  let managedTaskRepo: {
    findById: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
  };

  const snapshot = (
    overrides: Partial<ManagedTaskSnapshot> = {},
  ): ManagedTaskSnapshot => ({
    taskSpaceId: 'task-space-id',
    workspaceId: 'workspace-id',
    spaceId: 'space-id',
    pageId: 'open-page-id',
    path: [0, 0],
    checked: false,
    managedTaskId: 'task-id',
    managedAttrs: {
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'open',
      assignedUserId: null,
      managedTaskAppearanceId: null,
      sourcePageId: null,
      sourceNodeId: 'source-node-id',
    },
    assignedUserId: 'user-id',
    trailingUserMention: {
      mentionId: 'mention-id',
      userId: 'user-id',
      label: 'Alice',
      creatorId: 'creator-id',
    },
    textContent: 'Fix login @Alice',
    taskItemJson: {
      type: 'taskItem',
      attrs: {
        checked: false,
        managedTaskId: 'task-id',
      },
      content: [{ type: 'paragraph' }],
    },
    sourcePageId: null,
    sourceNodeId: 'source-node-id',
    needsManagedTaskId: false,
    openTaskHash: 'hash',
    ...overrides,
  });

  beforeEach(() => {
    managedTaskRepo = {
      findById: jest.fn(),
      insert: jest.fn(),
      update: jest.fn(),
    };
    service = new ManagedTaskService(
      managedTaskRepo as unknown as ManagedTaskRepo,
    );
  });

  it('does not persist snapshots that still need managedTaskId writeback', async () => {
    const result = await service.upsertFromParsedOpenTaskSnapshot(
      snapshot({
        managedTaskId: null,
        needsManagedTaskId: true,
      }),
      'actor-id',
    );

    expect(result).toBeUndefined();
    expect(managedTaskRepo.findById).not.toHaveBeenCalled();
    expect(managedTaskRepo.insert).not.toHaveBeenCalled();
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
  });

  it('creates a managed task row for a parsed task that already has managedTaskId', async () => {
    const createdTask = { id: 'task-id' };
    managedTaskRepo.findById.mockResolvedValue(undefined);
    managedTaskRepo.insert.mockResolvedValue(createdTask);

    const result = await service.upsertFromParsedOpenTaskSnapshot(
      snapshot(),
      'actor-id',
    );

    expect(result).toBe(createdTask);
    expect(managedTaskRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'task-id',
        taskSpaceId: 'task-space-id',
        workspaceId: 'workspace-id',
        spaceId: 'space-id',
        openPageId: 'open-page-id',
        createdFromPageId: 'open-page-id',
        createdFromNodeId: 'source-node-id',
        currentAssigneeUserId: 'user-id',
        status: 'open',
        textContent: 'Fix login @Alice',
        lastOpenTaskHash: 'hash',
        createdById: 'actor-id',
        lastUpdatedById: 'actor-id',
      }),
      undefined,
    );
    expect(managedTaskRepo.update).not.toHaveBeenCalled();
  });

  it('updates an existing managed task without inserting a duplicate', async () => {
    const existingTask = {
      id: 'task-id',
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    };
    const updatedTask = { ...existingTask, textContent: 'Fix login @Alice' };
    managedTaskRepo.findById.mockResolvedValue(existingTask);
    managedTaskRepo.update.mockResolvedValue(updatedTask);

    const result = await service.upsertFromParsedOpenTaskSnapshot(
      snapshot(),
      'actor-id',
    );

    expect(result).toBe(updatedTask);
    expect(managedTaskRepo.insert).not.toHaveBeenCalled();
    expect(managedTaskRepo.update).toHaveBeenCalledWith(
      'task-id',
      expect.objectContaining({
        openPageId: 'open-page-id',
        currentAssigneeUserId: 'user-id',
        status: 'open',
        textContent: 'Fix login @Alice',
        lastOpenTaskHash: 'hash',
        lastUpdatedById: 'actor-id',
      }),
      undefined,
    );
  });

  it('stores unassigned status when the parsed task has no final user mention', async () => {
    managedTaskRepo.findById.mockResolvedValue(undefined);

    await service.upsertFromParsedOpenTaskSnapshot(
      snapshot({
        assignedUserId: null,
        trailingUserMention: null,
      }),
    );

    expect(managedTaskRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        currentAssigneeUserId: null,
        status: 'unassigned',
      }),
      undefined,
    );
  });

  it('creates identity-only managed task rows without assigning trailing mentions', async () => {
    const createdTask = { id: 'task-id' };
    managedTaskRepo.findById.mockResolvedValue(undefined);
    managedTaskRepo.insert.mockResolvedValue(createdTask);

    const result = await service.upsertOpenTaskIdentitySnapshot(
      snapshot(),
      'actor-id',
    );

    expect(result).toBe(createdTask);
    expect(managedTaskRepo.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'task-id',
        currentAssigneeUserId: null,
        status: 'unassigned',
        createdById: 'actor-id',
        lastUpdatedById: 'actor-id',
      }),
      undefined,
    );
  });

  it('rejects updates when a reused managedTaskId belongs to another scope', async () => {
    managedTaskRepo.findById.mockResolvedValue({
      id: 'task-id',
      taskSpaceId: 'other-task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
    });

    await expect(
      service.upsertFromParsedOpenTaskSnapshot(snapshot()),
    ).rejects.toThrow('Managed task snapshot scope does not match task row');

    expect(managedTaskRepo.update).not.toHaveBeenCalled();
    expect(managedTaskRepo.insert).not.toHaveBeenCalled();
  });
});
