import {
  extractTrailingUserMention,
  parseManagedTaskPageContent,
  ProseMirrorJsonNode,
} from './task-page-parser';

const userMention = (
  userId: string,
  label = 'Alice',
  attrs: Record<string, any> = {},
): ProseMirrorJsonNode => ({
  type: 'mention',
  attrs: {
    id: `mention-${userId}`,
    label,
    entityType: 'user',
    entityId: userId,
    creatorId: 'creator-id',
    ...attrs,
  },
});

const pageMention = (): ProseMirrorJsonNode => ({
  type: 'mention',
  attrs: {
    id: 'page-mention-id',
    label: 'Roadmap',
    entityType: 'page',
    entityId: 'page-id',
  },
});

const text = (value: string): ProseMirrorJsonNode => ({
  type: 'text',
  text: value,
});

const taskItem = (
  content: ProseMirrorJsonNode[],
  attrs: Record<string, any> = {},
): ProseMirrorJsonNode => ({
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

const parse = (doc: ProseMirrorJsonNode | null) =>
  parseManagedTaskPageContent({
    doc,
    taskSpaceId: 'task-space-id',
    workspaceId: 'workspace-id',
    spaceId: 'space-id',
    pageId: 'open-page-id',
  });

describe('task page parser', () => {
  it('finds task item nodes and extracts checked state, managed attrs, text, and path', () => {
    const snapshots = parse({
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            taskItem(
              [text('Fix login '), userMention('user-id')],
              {
                checked: true,
                managedTaskId: 'task-id',
                managedTaskSpaceId: 'task-space-id',
                managedTaskOrigin: 'open',
                assignedUserId: 'old-user-id',
                managedTaskAppearanceId: 'appearance-id',
                sourcePageId: 'source-page-id',
                sourceNodeId: 'source-node-id',
              },
            ),
          ],
        },
      ],
    });

    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({
      taskSpaceId: 'task-space-id',
      workspaceId: 'workspace-id',
      spaceId: 'space-id',
      pageId: 'open-page-id',
      path: [0, 0],
      checked: true,
      managedTaskId: 'task-id',
      assignedUserId: 'user-id',
      textContent: 'Fix login @Alice',
      sourcePageId: 'source-page-id',
      sourceNodeId: 'source-node-id',
      needsManagedTaskId: false,
    });
    expect(snapshots[0].managedAttrs).toMatchObject({
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'open',
      assignedUserId: 'old-user-id',
      managedTaskAppearanceId: 'appearance-id',
      sourcePageId: 'source-page-id',
      sourceNodeId: 'source-node-id',
    });
    expect(snapshots[0].openTaskHash).toHaveLength(64);
  });

  it('marks tasks without managedTaskId as needing id writeback without generating one', () => {
    const [snapshot] = parse({
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [taskItem([text('Needs identity')])],
        },
      ],
    });

    expect(snapshot.managedTaskId).toBeNull();
    expect(snapshot.needsManagedTaskId).toBe(true);
  });

  it('extracts a final trailing user mention and ignores trailing whitespace text', () => {
    const mention = extractTrailingUserMention(
      taskItem([text('Fix login '), userMention('user-id'), text('   ')]),
    );

    expect(mention).toMatchObject({
      mentionId: 'mention-user-id',
      userId: 'user-id',
      label: 'Alice',
      creatorId: 'creator-id',
    });
  });

  it('does not assign when punctuation or text follows the mention', () => {
    expect(
      extractTrailingUserMention(
        taskItem([text('Fix login '), userMention('user-id'), text('.')]),
      ),
    ).toBeNull();
    expect(
      extractTrailingUserMention(
        taskItem([
          text('Fix login '),
          userMention('user-id'),
          text(' urgent'),
        ]),
      ),
    ).toBeNull();
  });

  it('uses the last final user mention and ignores earlier mentions', () => {
    const mention = extractTrailingUserMention(
      taskItem([
        text('Ask '),
        userMention('bob-id', 'Bob'),
        text(' to help '),
        userMention('alice-id', 'Alice'),
      ]),
    );

    expect(mention?.userId).toBe('alice-id');
  });

  it('does not assign from earlier mentions when the final meaningful node is text', () => {
    const mention = extractTrailingUserMention(
      taskItem([text('Ask '), userMention('bob-id', 'Bob'), text(' to help')]),
    );

    expect(mention).toBeNull();
  });

  it('ignores non-user mentions as assignees', () => {
    const mention = extractTrailingUserMention(
      taskItem([text('Review '), pageMention()]),
    );

    expect(mention).toBeNull();
  });

  it('finds nested task items without treating nested assignees as parent assignees', () => {
    const snapshots = parse({
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [
                {
                  type: 'paragraph',
                  content: [text('Parent task')],
                },
                {
                  type: 'taskList',
                  content: [
                    taskItem([text('Nested task '), userMention('user-id')]),
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toMatchObject({
      path: [0, 0],
      textContent: 'Parent task',
      assignedUserId: null,
    });
    expect(snapshots[1]).toMatchObject({
      path: [0, 0, 1, 0],
      textContent: 'Nested task @Alice',
      assignedUserId: 'user-id',
    });
  });

  it('handles malformed input safely', () => {
    expect(parse(null)).toEqual([]);
    expect(
      parse({
        type: 'doc',
        content: [{ type: 'taskList', content: [null as any] }],
      }),
    ).toEqual([]);
  });
});
