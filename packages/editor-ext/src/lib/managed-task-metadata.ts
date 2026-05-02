import { Extension } from "@tiptap/core";

export const managedTaskAttributeNames = [
  "managedTaskId",
  "managedTaskSpaceId",
  "managedTaskOrigin",
  "assignedUserId",
  "managedTaskAppearanceId",
  "sourcePageId",
  "sourceNodeId",
] as const;

export type ManagedTaskAttributeName =
  (typeof managedTaskAttributeNames)[number];

const dataAttributeByName: Record<ManagedTaskAttributeName, string> = {
  managedTaskId: "data-managed-task-id",
  managedTaskSpaceId: "data-managed-task-space-id",
  managedTaskOrigin: "data-managed-task-origin",
  assignedUserId: "data-assigned-user-id",
  managedTaskAppearanceId: "data-managed-task-appearance-id",
  sourcePageId: "data-source-page-id",
  sourceNodeId: "data-source-node-id",
};

export type ManagedTaskAttrs = Record<ManagedTaskAttributeName, string | null>;

export const emptyManagedTaskAttrs: ManagedTaskAttrs =
  managedTaskAttributeNames.reduce((attrs, name) => {
    attrs[name] = null;
    return attrs;
  }, {} as ManagedTaskAttrs);

export const ManagedTaskMetadata = Extension.create({
  name: "managedTaskMetadata",

  addGlobalAttributes() {
    return [
      {
        types: ["taskItem"],
        attributes: Object.fromEntries(
          managedTaskAttributeNames.map((name) => [
            name,
            {
              default: null,
              parseHTML: (element: HTMLElement) =>
                element.getAttribute(dataAttributeByName[name]),
              renderHTML: (attributes: Record<string, string | null>) => {
                const value = attributes[name];
                if (!value) {
                  return {};
                }

                return {
                  [dataAttributeByName[name]]: value,
                };
              },
            },
          ]),
        ),
      },
    ];
  },
});
