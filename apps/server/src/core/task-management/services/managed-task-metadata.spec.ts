import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { StarterKit } from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import {
  ManagedTaskMetadata,
  emptyManagedTaskAttrs,
  managedTaskAttributeNames,
} from '@docmost/editor-ext';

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

describe('ManagedTaskMetadata', () => {
  it('adds null defaults to normal task items', () => {
    const schema = getSchema(extensions);
    const doc = Node.fromJSON(schema, {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              content: [{ type: 'paragraph' }],
            },
          ],
        },
      ],
    });

    const taskItem = doc.child(0).child(0);

    expect(taskItem.attrs).toMatchObject({
      checked: false,
      ...emptyManagedTaskAttrs,
    });
  });

  it('does not render managed data attributes for normal task items', () => {
    const attrs = getManagedTaskGlobalAttributes();

    for (const name of managedTaskAttributeNames) {
      expect(attrs[name].renderHTML({ [name]: null })).toEqual({});
    }
  });

  it('renders and parses managed task attrs as data attributes', () => {
    const attrs = getManagedTaskGlobalAttributes();
    const htmlAttrs = {
      managedTaskId: 'data-managed-task-id',
      managedTaskSpaceId: 'data-managed-task-space-id',
      managedTaskOrigin: 'data-managed-task-origin',
      assignedUserId: 'data-assigned-user-id',
      managedTaskAppearanceId: 'data-managed-task-appearance-id',
      sourcePageId: 'data-source-page-id',
      sourceNodeId: 'data-source-node-id',
    };

    for (const name of managedTaskAttributeNames) {
      const value = `${name}-value`;
      const element = {
        getAttribute: jest.fn((attrName: string) =>
          attrName === htmlAttrs[name] ? value : null,
        ),
      } as unknown as HTMLElement;

      expect(attrs[name].renderHTML({ [name]: value })).toEqual({
        [htmlAttrs[name]]: value,
      });
      expect(attrs[name].parseHTML(element)).toBe(value);
    }
  });

  it('preserves managed attrs when checked changes through setNodeMarkup-style attrs', () => {
    const schema = getSchema(extensions);
    const taskItem = schema.nodes.taskItem.create(
      {
        checked: false,
        managedTaskId: 'task-id',
        managedTaskSpaceId: 'task-space-id',
        managedTaskOrigin: 'open',
      },
      schema.nodes.paragraph.create(),
    );

    const toggledTaskItem = schema.nodes.taskItem.create(
      {
        ...taskItem.attrs,
        checked: true,
      },
      taskItem.content,
    );

    expect(toggledTaskItem.attrs).toMatchObject({
      checked: true,
      managedTaskId: 'task-id',
      managedTaskSpaceId: 'task-space-id',
      managedTaskOrigin: 'open',
    });
  });
});

function getManagedTaskGlobalAttributes() {
  return (ManagedTaskMetadata.config.addGlobalAttributes as any)()[0]
    .attributes;
}
