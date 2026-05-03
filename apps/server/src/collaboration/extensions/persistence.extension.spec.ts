import * as Y from 'yjs';
import { TiptapTransformer } from '@hocuspocus/transformer';
import { executeTx } from '@docmost/db/utils';
import { PageRepo } from '@docmost/db/repos/page/page.repo';
import { PersistenceExtension } from './persistence.extension';
import { CollabHistoryService } from '../services/collab-history.service';
import { TaskPageSyncSchedulerService } from '../../core/task-management/services/task-page-sync-scheduler.service';
import { QueueJob } from '../../integrations/queue/constants';

jest.mock('@hocuspocus/transformer', () => ({
  TiptapTransformer: {
    fromYdoc: jest.fn(),
    toYdoc: jest.fn(),
  },
}));

jest.mock('@docmost/db/utils', () => ({
  executeTx: jest.fn((_db, callback) => callback('trx')),
}));

jest.mock('../collaboration.util', () => ({
  getPageId: (documentName: string) => documentName.replace('page.', ''),
  jsonToText: jest.fn().mockReturnValue('Hello Mentioned User'),
  tiptapExtensions: [],
}));

jest.mock('../../common/helpers/prosemirror/utils', () => ({
  extractMentions: jest.fn((doc) =>
    JSON.stringify(doc).includes('mentioned-user-id')
      ? [
          {
            id: 'mention-id',
            entityType: 'user',
            entityId: 'mentioned-user-id',
            creatorId: 'actor-id',
          },
        ]
      : [],
  ),
  extractUserMentions: jest.fn((mentions) =>
    mentions.filter((mention) => mention.entityType === 'user'),
  ),
}));

const newDoc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Hello ' },
        {
          type: 'mention',
          attrs: {
            id: 'mention-id',
            label: 'Mentioned User',
            entityType: 'user',
            entityId: 'mentioned-user-id',
            creatorId: 'actor-id',
          },
        },
      ],
    },
  ],
};

const oldDoc = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Old' }] }],
};

describe('PersistenceExtension', () => {
  let pageRepo: {
    findById: jest.Mock;
    updatePage: jest.Mock;
  };
  let aiQueue: { add: jest.Mock };
  let historyQueue: { add: jest.Mock };
  let notificationQueue: { add: jest.Mock };
  let collabHistory: { addContributors: jest.Mock };
  let taskPageSyncScheduler: { schedulePersistedPageSync: jest.Mock };
  let service: PersistenceExtension;

  beforeEach(() => {
    jest.clearAllMocks();
    (TiptapTransformer.fromYdoc as jest.Mock).mockReturnValue(newDoc);

    pageRepo = {
      findById: jest.fn().mockResolvedValue(page()),
      updatePage: jest.fn().mockResolvedValue(undefined),
    };
    aiQueue = { add: jest.fn().mockResolvedValue(undefined) };
    historyQueue = { add: jest.fn().mockResolvedValue(undefined) };
    notificationQueue = { add: jest.fn().mockResolvedValue(undefined) };
    collabHistory = { addContributors: jest.fn().mockResolvedValue(undefined) };
    taskPageSyncScheduler = {
      schedulePersistedPageSync: jest.fn().mockResolvedValue({
        status: 'enqueued',
        jobId: 'task-page-sync:task-space-id:page-id',
      }),
    };

    service = new PersistenceExtension(
      pageRepo as unknown as PageRepo,
      {} as any,
      aiQueue as any,
      historyQueue as any,
      notificationQueue as any,
      collabHistory as unknown as CollabHistoryService,
      taskPageSyncScheduler as unknown as TaskPageSyncSchedulerService,
    );
  });

  it('schedules task sync after successful page persistence with page and actor context', async () => {
    await service.onStoreDocument(storePayload());

    expect(pageRepo.updatePage).toHaveBeenCalledTimes(1);
    expect(taskPageSyncScheduler.schedulePersistedPageSync).toHaveBeenCalledWith({
      pageId: 'page-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      actorId: 'actor-id',
      origin: 'persistence:onStoreDocument',
      reason: 'page-content-persisted',
      persistedAt: expect.any(Date),
    });

    const updateOrder = pageRepo.updatePage.mock.invocationCallOrder[0];
    const scheduleOrder =
      taskPageSyncScheduler.schedulePersistedPageSync.mock.invocationCallOrder[0];
    expect(updateOrder).toBeLessThan(scheduleOrder);
  });

  it('keeps existing mention, AI, and history follow-up queues before scheduling', async () => {
    await service.onStoreDocument(storePayload());

    expect(notificationQueue.add).toHaveBeenCalledWith(
      QueueJob.PAGE_MENTION_NOTIFICATION,
      expect.objectContaining({
        pageId: 'page-id',
        spaceId: 'space-id',
        workspaceId: 'workspace-id',
        userMentions: [
          {
            userId: 'mentioned-user-id',
            mentionId: 'mention-id',
            creatorId: 'actor-id',
          },
        ],
      }),
    );
    expect(aiQueue.add).toHaveBeenCalledWith(QueueJob.PAGE_CONTENT_UPDATED, {
      pageIds: ['page-id'],
      workspaceId: 'workspace-id',
    });
    expect(historyQueue.add).toHaveBeenCalledWith(
      QueueJob.PAGE_HISTORY,
      { pageId: 'page-id' },
      expect.objectContaining({ jobId: 'page-id' }),
    );

    expect(
      historyQueue.add.mock.invocationCallOrder[0],
    ).toBeLessThan(
      taskPageSyncScheduler.schedulePersistedPageSync.mock.invocationCallOrder[0],
    );
  });

  it('logs and continues existing follow-up queues when task sync scheduling fails', async () => {
    taskPageSyncScheduler.schedulePersistedPageSync.mockRejectedValue(
      new Error('queue unavailable'),
    );

    await expect(service.onStoreDocument(storePayload())).resolves.toBeUndefined();

    expect(taskPageSyncScheduler.schedulePersistedPageSync).toHaveBeenCalled();
    expect(collabHistory.addContributors).toHaveBeenCalledWith('page-id', []);
    expect(aiQueue.add).toHaveBeenCalledWith(QueueJob.PAGE_CONTENT_UPDATED, {
      pageIds: ['page-id'],
      workspaceId: 'workspace-id',
    });
    expect(historyQueue.add).toHaveBeenCalled();
  });

  it('does not schedule task sync when the page cannot be resolved', async () => {
    pageRepo.findById.mockResolvedValue(undefined);

    await service.onStoreDocument(storePayload());

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(taskPageSyncScheduler.schedulePersistedPageSync).not.toHaveBeenCalled();
    expect(aiQueue.add).not.toHaveBeenCalled();
    expect(historyQueue.add).not.toHaveBeenCalled();
  });

  it('does not schedule task sync when persisted content has not changed', async () => {
    pageRepo.findById.mockResolvedValue(page({ content: newDoc }));

    await service.onStoreDocument(storePayload());

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(taskPageSyncScheduler.schedulePersistedPageSync).not.toHaveBeenCalled();
  });

  it('does not schedule when the existing persistence actor assumption prevents an update', async () => {
    await service.onStoreDocument(
      storePayload({
        context: {},
      }),
    );

    expect(pageRepo.updatePage).not.toHaveBeenCalled();
    expect(taskPageSyncScheduler.schedulePersistedPageSync).not.toHaveBeenCalled();
  });

  function storePayload(overrides: Record<string, unknown> = {}) {
    return {
      documentName: 'page.page-id',
      document: new Y.Doc(),
      context: { user: { id: 'actor-id' } },
      ...overrides,
    } as any;
  }

  function page(overrides: Record<string, unknown> = {}) {
    return {
      id: 'page-id',
      slugId: 'slug-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      creatorId: 'creator-id',
      contributorIds: [],
      content: oldDoc,
      createdAt: new Date('2026-05-03T09:00:00.000Z'),
      ...overrides,
    };
  }
});
