import { createHash } from 'crypto';

export interface ProseMirrorJsonNode {
  type?: string;
  text?: string;
  attrs?: Record<string, any> | null;
  content?: ProseMirrorJsonNode[];
  marks?: any[];
  [key: string]: any;
}

export interface ManagedTaskNodeAttrs {
  managedTaskId: string | null;
  managedTaskSpaceId: string | null;
  managedTaskOrigin: string | null;
  assignedUserId: string | null;
  managedTaskAppearanceId: string | null;
  sourcePageId: string | null;
  sourceNodeId: string | null;
}

export interface ManagedTaskMentionSnapshot {
  mentionId: string | null;
  userId: string;
  label: string | null;
  creatorId: string | null;
}

export interface ManagedTaskSnapshot {
  taskSpaceId: string;
  workspaceId: string;
  spaceId: string;
  pageId: string;
  path: number[];
  checked: boolean;
  managedTaskId: string | null;
  managedAttrs: ManagedTaskNodeAttrs;
  assignedUserId: string | null;
  trailingUserMention: ManagedTaskMentionSnapshot | null;
  textContent: string;
  taskItemJson: ProseMirrorJsonNode;
  sourcePageId: string | null;
  sourceNodeId: string | null;
  needsManagedTaskId: boolean;
  openTaskHash: string;
}

export interface ParseManagedTaskPageInput {
  doc: ProseMirrorJsonNode | null | undefined;
  taskSpaceId: string;
  workspaceId: string;
  spaceId: string;
  pageId: string;
}

type MeaningfulInlineNode =
  | { kind: 'text'; node: ProseMirrorJsonNode }
  | { kind: 'mention'; node: ProseMirrorJsonNode }
  | { kind: 'other'; node: ProseMirrorJsonNode };

const managedTaskAttrNames: Array<keyof ManagedTaskNodeAttrs> = [
  'managedTaskId',
  'managedTaskSpaceId',
  'managedTaskOrigin',
  'assignedUserId',
  'managedTaskAppearanceId',
  'sourcePageId',
  'sourceNodeId',
];

export function parseManagedTaskPageContent(
  input: ParseManagedTaskPageInput,
): ManagedTaskSnapshot[] {
  const snapshots: ManagedTaskSnapshot[] = [];

  walkProseMirrorJson(input.doc, (node, path) => {
    if (node.type !== 'taskItem') {
      return;
    }

    const managedAttrs = extractManagedTaskAttrs(node);
    const trailingUserMention = extractTrailingUserMention(node);
    const managedTaskId = managedAttrs.managedTaskId;

    const snapshot: Omit<ManagedTaskSnapshot, 'openTaskHash'> = {
      taskSpaceId: input.taskSpaceId,
      workspaceId: input.workspaceId,
      spaceId: input.spaceId,
      pageId: input.pageId,
      path,
      checked: node.attrs?.checked === true,
      managedTaskId,
      managedAttrs,
      assignedUserId: trailingUserMention?.userId ?? null,
      trailingUserMention,
      textContent: extractTaskItemTextContent(node),
      taskItemJson: cloneJson(node),
      sourcePageId: managedAttrs.sourcePageId,
      sourceNodeId: managedAttrs.sourceNodeId,
      needsManagedTaskId: !managedTaskId,
    };

    snapshots.push({
      ...snapshot,
      openTaskHash: hashTaskSnapshot(snapshot),
    });
  });

  return snapshots;
}

export function extractManagedTaskAttrs(
  node: ProseMirrorJsonNode,
): ManagedTaskNodeAttrs {
  const attrs = node.attrs ?? {};

  return managedTaskAttrNames.reduce((result, name) => {
    result[name] = typeof attrs[name] === 'string' ? attrs[name] : null;
    return result;
  }, {} as ManagedTaskNodeAttrs);
}

export function extractTrailingUserMention(
  taskItemNode: ProseMirrorJsonNode,
): ManagedTaskMentionSnapshot | null {
  const meaningfulNodes = collectMeaningfulInlineNodes(taskItemNode);
  const lastNode = meaningfulNodes[meaningfulNodes.length - 1];

  if (lastNode?.kind !== 'mention') {
    return null;
  }

  const attrs = lastNode.node.attrs ?? {};
  if (attrs.entityType !== 'user' || !attrs.entityId) {
    return null;
  }

  return {
    mentionId: typeof attrs.id === 'string' ? attrs.id : null,
    userId: attrs.entityId,
    label: typeof attrs.label === 'string' ? attrs.label : null,
    creatorId: typeof attrs.creatorId === 'string' ? attrs.creatorId : null,
  };
}

export function extractTaskItemTextContent(
  taskItemNode: ProseMirrorJsonNode,
): string {
  const textParts: string[] = [];

  visitOwnTaskItemContent(taskItemNode, (node) => {
    if (node.type === 'text' && typeof node.text === 'string') {
      textParts.push(node.text);
      return;
    }

    if (node.type === 'mention') {
      const attrs = node.attrs ?? {};
      const prefix = attrs.entityType === 'user' ? '@' : '';
      textParts.push(`${prefix}${attrs.label ?? attrs.entityId ?? ''}`);
    }
  });

  return textParts.join('').trim();
}

function collectMeaningfulInlineNodes(
  taskItemNode: ProseMirrorJsonNode,
): MeaningfulInlineNode[] {
  const nodes: MeaningfulInlineNode[] = [];

  visitOwnTaskItemContent(taskItemNode, (node) => {
    if (node.type === 'text') {
      if (typeof node.text === 'string' && node.text.trim().length > 0) {
        nodes.push({ kind: 'text', node });
      }
      return;
    }

    if (node.type === 'mention') {
      nodes.push({ kind: 'mention', node });
      return;
    }

    if (!node.content || node.content.length === 0) {
      nodes.push({ kind: 'other', node });
    }
  });

  return nodes;
}

function visitOwnTaskItemContent(
  taskItemNode: ProseMirrorJsonNode,
  visitor: (node: ProseMirrorJsonNode) => void,
): void {
  const visit = (node: ProseMirrorJsonNode) => {
    if (!node || node.type === 'taskItem') {
      return;
    }

    visitor(node);

    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        visit(child);
      }
    }
  };

  if (!Array.isArray(taskItemNode.content)) {
    return;
  }

  for (const child of taskItemNode.content) {
    visit(child);
  }
}

function walkProseMirrorJson(
  node: ProseMirrorJsonNode | null | undefined,
  visitor: (node: ProseMirrorJsonNode, path: number[]) => void,
  path: number[] = [],
): void {
  if (!node || typeof node !== 'object') {
    return;
  }

  visitor(node, path);

  if (!Array.isArray(node.content)) {
    return;
  }

  node.content.forEach((child, index) => {
    walkProseMirrorJson(child, visitor, [...path, index]);
  });
}

function hashTaskSnapshot(
  snapshot: Omit<ManagedTaskSnapshot, 'openTaskHash'>,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        checked: snapshot.checked,
        managedAttrs: snapshot.managedAttrs,
        assignedUserId: snapshot.assignedUserId,
        textContent: snapshot.textContent,
        taskItemJson: snapshot.taskItemJson,
      }),
    )
    .digest('hex');
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}
