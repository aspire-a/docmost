import { TiptapTransformer } from '@hocuspocus/transformer';
import { getSchema } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Node } from '@tiptap/pm/model';
import { StarterKit } from '@tiptap/starter-kit';
import * as Y from 'yjs';
import { ManagedTaskMetadata } from '@docmost/editor-ext';
import {
  applyTaskItemAttrUpdatesToYdoc,
  removeManagedTaskItemsFromYdoc,
  removeAssignedTaskItemsFromYdoc,
  upsertOpenTaskItemInYdoc,
  upsertAssignedTaskItemInYdoc,
  upsertCompletedTaskItemInYdoc,
} from './task-page-mutation.service';

jest.mock('../../../collaboration/collaboration.gateway', () => ({
  CollaborationGateway: class {},
}));

const extensions = [
  StarterKit.configure({
    heading: false,
  }),
  TaskList,
  TaskItem.configure({
    nested: true,
  }),
  ManagedTaskMetadata,
] as any;

const text = (value: string) => ({
  type: 'text',
  text: value,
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

const toYdoc = (prosemirrorJson: any) =>
  TiptapTransformer.toYdoc(prosemirrorJson, 'default', extensions);

const fromYdoc = (ydoc: Y.Doc) =>
  TiptapTransformer.fromYdoc(ydoc, 'default') as any;

describe('TaskPageMutationService Yjs helpers', () => {
  it('writes managed task attrs to a taskItem through the Yjs document', () => {
    const ydoc = toYdoc(doc([taskItem([text('Needs id')])]));

    const result = applyTaskItemAttrUpdatesToYdoc(ydoc, [
      {
        path: [0, 0],
        attrs: {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
          sourcePageId: 'open-page-id',
        },
      },
    ]);
    const updatedDoc = fromYdoc(ydoc);

    expect(result).toEqual({ changed: true, appliedUpdateCount: 1 });
    expect(updatedDoc.content[0].content[0].attrs).toMatchObject({
      checked: false,
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'open',
      sourcePageId: 'open-page-id',
    });
  });

  it('is idempotent when the desired attrs are already present', () => {
    const ydoc = toYdoc(
      doc([
        taskItem([text('Already has id')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    const result = applyTaskItemAttrUpdatesToYdoc(ydoc, [
      {
        path: [0, 0],
        attrs: {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        },
      },
    ]);

    expect(result).toEqual({ changed: false, appliedUpdateCount: 0 });
  });

  it('preserves existing managed task attrs when missing-id writeback is skipped', () => {
    const ydoc = toYdoc(
      doc([
        taskItem([text('Existing id')], {
          managedTaskId: 'existing-task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    const result = applyTaskItemAttrUpdatesToYdoc(ydoc, [
      {
        path: [0, 0],
        skipIfManagedTaskIdPresent: true,
        attrs: {
          managedTaskId: 'new-task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        },
      },
    ]);
    const updatedDoc = fromYdoc(ydoc);

    expect(result).toEqual({ changed: false, appliedUpdateCount: 0 });
    expect(updatedDoc.content[0].content[0].attrs).toMatchObject({
      managedTaskId: 'existing-task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'open',
    });
  });

  it('ignores paths that do not point at taskItem nodes', () => {
    const ydoc = toYdoc(doc([taskItem([text('Needs id')])]));

    const result = applyTaskItemAttrUpdatesToYdoc(ydoc, [
      {
        path: [0],
        attrs: {
          managedTaskId: 'task-id',
        },
      },
    ]);
    const updatedDoc = fromYdoc(ydoc);

    expect(result).toEqual({ changed: false, appliedUpdateCount: 0 });
    expect(updatedDoc.content[0].attrs?.managedTaskId).toBeUndefined();
  });

  it('preserves valid ProseMirror JSON after Yjs attr mutation', () => {
    const ydoc = toYdoc(doc([taskItem([text('Needs id')])]));

    applyTaskItemAttrUpdatesToYdoc(ydoc, [
      {
        path: [0, 0],
        attrs: {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        },
      },
    ]);

    const schema = getSchema(extensions);
    expect(() => Node.fromJSON(schema, fromYdoc(ydoc))).not.toThrow();
  });

  it('appends assigned task appearances and does not rewrite unchanged appearances', () => {
    const ydoc = toYdoc({ type: 'doc', content: [] });
    const assignedTaskItem = taskItem([text('Assigned task')], {
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'assigned',
      assignedUserId: 'user-id',
      managedTaskAppearanceId: 'appearance-id',
      sourcePageId: 'open-page-id',
    });

    expect(upsertAssignedTaskItemInYdoc(ydoc, assignedTaskItem)).toEqual({
      changed: true,
      appliedUpdateCount: 1,
    });
    expect(upsertAssignedTaskItemInYdoc(ydoc, assignedTaskItem)).toEqual({
      changed: false,
      appliedUpdateCount: 0,
    });

    const updatedDoc = fromYdoc(ydoc);
    expect(updatedDoc.content).toHaveLength(1);
    expect(updatedDoc.content[0].content[0].attrs).toMatchObject({
      managedTaskId: 'task-id',
      managedTaskOrigin: 'assigned',
      managedTaskAppearanceId: 'appearance-id',
    });
  });

  it('removes assigned task appearances by appearance id', () => {
    const ydoc = toYdoc(
      doc([
        taskItem([text('Assigned task')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'assigned',
          assignedUserId: 'user-id',
          managedTaskAppearanceId: 'appearance-id',
        }),
      ]),
    );

    expect(
      removeAssignedTaskItemsFromYdoc(ydoc, {
        managedTaskId: 'task-id',
        managedTaskAppearanceId: 'appearance-id',
      }),
    ).toEqual({ changed: true, appliedUpdateCount: 1 });
    expect(
      removeAssignedTaskItemsFromYdoc(ydoc, {
        managedTaskId: 'task-id',
        managedTaskAppearanceId: 'appearance-id',
      }),
    ).toEqual({ changed: false, appliedUpdateCount: 0 });

    expect(fromYdoc(ydoc).content ?? []).toEqual([]);
  });

  it('removes open task appearances by managed task id', () => {
    const ydoc = toYdoc(
      doc([
        taskItem([text('Open task')], {
          managedTaskId: 'task-id',
          managedTaskSpaceId: 'task-space-id',
          managedTaskOrigin: 'open',
        }),
      ]),
    );

    expect(
      removeManagedTaskItemsFromYdoc(ydoc, {
        managedTaskId: 'task-id',
        origin: 'open',
      }),
    ).toEqual({ changed: true, appliedUpdateCount: 1 });
    expect(
      removeManagedTaskItemsFromYdoc(ydoc, {
        managedTaskId: 'task-id',
        origin: 'open',
      }),
    ).toEqual({ changed: false, appliedUpdateCount: 0 });
    expect(fromYdoc(ydoc).content ?? []).toEqual([]);
  });

  it('upserts one Open Tasks appearance and removes duplicate open items', () => {
    const openTaskItem = taskItem([text('Restored task')], {
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'open',
      assignedUserId: 'user-id',
      sourcePageId: 'open-page-id',
    });
    const ydoc = toYdoc(doc([
      openTaskItem,
      taskItem([text('Duplicate restored task')], {
        managedTaskId: 'task-id',
        managedTaskSpaceId: 'task-space-id',
        managedTaskOrigin: 'open',
      }),
    ]));

    expect(upsertOpenTaskItemInYdoc(ydoc, openTaskItem)).toEqual({
      changed: true,
      appliedUpdateCount: 2,
    });
    expect(upsertOpenTaskItemInYdoc(ydoc, openTaskItem)).toEqual({
      changed: false,
      appliedUpdateCount: 0,
    });

    const updatedDoc = fromYdoc(ydoc);
    expect(updatedDoc.content[0].content).toHaveLength(1);
    expect(updatedDoc.content[0].content[0].attrs).toMatchObject({
      checked: false,
      managedTaskId: 'task-id',
      managedTaskOrigin: 'open',
      assignedUserId: 'user-id',
    });
  });

  it('upserts one completed task appearance and preserves checked state', () => {
    const ydoc = toYdoc({ type: 'doc', content: [] });
    const completedTaskItem = taskItem([text('Completed task')], {
      checked: true,
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'completed',
      assignedUserId: 'user-id',
      managedTaskAppearanceId: 'completed-appearance-id',
      sourcePageId: 'open-page-id',
    });

    expect(upsertCompletedTaskItemInYdoc(ydoc, completedTaskItem)).toEqual({
      changed: true,
      appliedUpdateCount: 1,
    });
    expect(upsertCompletedTaskItemInYdoc(ydoc, completedTaskItem)).toEqual({
      changed: false,
      appliedUpdateCount: 0,
    });

    const updatedDoc = fromYdoc(ydoc);
    expect(updatedDoc.content).toHaveLength(1);
    expect(updatedDoc.content[0].content).toHaveLength(1);
    expect(updatedDoc.content[0].content[0].attrs).toMatchObject({
      checked: true,
      managedTaskId: 'task-id',
      managedTaskOrigin: 'completed',
      managedTaskAppearanceId: 'completed-appearance-id',
    });
  });
});
