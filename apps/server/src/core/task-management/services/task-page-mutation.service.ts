import { Injectable, Logger } from '@nestjs/common';
import { TiptapTransformer } from '@hocuspocus/transformer';
import * as Y from 'yjs';
import { CollaborationGateway } from '../../../collaboration/collaboration.gateway';
import {
  ManagedTaskNodeAttrs,
  ProseMirrorJsonNode,
} from './task-page-parser';

export interface TaskItemAttrUpdate {
  path: number[];
  attrs: Partial<ManagedTaskNodeAttrs>;
  skipIfManagedTaskIdPresent?: boolean;
}

export interface TaskPageMutationResult {
  changed: boolean;
  appliedUpdateCount: number;
  doc: ProseMirrorJsonNode;
}

export interface AssignedTaskAppearanceMutationInput {
  pageId: string;
  actorId?: string | null;
  taskItemJson: ProseMirrorJsonNode;
}

export interface ManagedTaskAppearanceMutationInput {
  pageId: string;
  actorId?: string | null;
  taskItemJson: ProseMirrorJsonNode;
}

export interface RemoveManagedTaskAppearanceInput {
  pageId: string;
  actorId?: string | null;
  managedTaskId: string;
  origin: 'open' | 'assigned' | 'completed';
  managedTaskAppearanceId?: string | null;
}

const TASK_ITEM_NODE_TYPE = 'taskItem';
const TASK_LIST_NODE_TYPE = 'taskList';
const DOCUMENT_FRAGMENT_NAME = 'default';

export function applyTaskItemAttrUpdatesToYdoc(
  document: Y.Doc,
  updates: TaskItemAttrUpdate[],
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_NAME);
  let appliedUpdateCount = 0;

  for (const update of updates) {
    const yNode = getYXmlElementAtPath(fragment, update.path);
    if (!yNode || yNode.nodeName !== TASK_ITEM_NODE_TYPE) {
      continue;
    }
    if (
      update.skipIfManagedTaskIdPresent &&
      yNode.getAttribute('managedTaskId')
    ) {
      continue;
    }

    let nodeChanged = false;

    for (const [name, value] of Object.entries(update.attrs)) {
      const currentValue = yNode.getAttribute(name);
      if (value) {
        if (currentValue !== value) {
          yNode.setAttribute(name, value);
          nodeChanged = true;
        }
      } else if (currentValue !== undefined) {
        yNode.removeAttribute(name);
        nodeChanged = true;
      }
    }

    if (nodeChanged) {
      appliedUpdateCount += 1;
    }
  }

  return {
    changed: appliedUpdateCount > 0,
    appliedUpdateCount,
  };
}

export function upsertAssignedTaskItemInYdoc(
  document: Y.Doc,
  taskItemJson: ProseMirrorJsonNode,
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  return upsertManagedTaskItemInYdoc(document, taskItemJson, 'assigned');
}

export function upsertOpenTaskItemInYdoc(
  document: Y.Doc,
  taskItemJson: ProseMirrorJsonNode,
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  return upsertManagedTaskItemInYdoc(document, taskItemJson, 'open');
}

export function upsertCompletedTaskItemInYdoc(
  document: Y.Doc,
  taskItemJson: ProseMirrorJsonNode,
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  return upsertManagedTaskItemInYdoc(document, taskItemJson, 'completed');
}

export function upsertManagedTaskItemInYdoc(
  document: Y.Doc,
  taskItemJson: ProseMirrorJsonNode,
  origin: 'open' | 'assigned' | 'completed',
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  const managedTaskId = taskItemJson.attrs?.managedTaskId;
  if (!managedTaskId) {
    return { changed: false, appliedUpdateCount: 0 };
  }

  const currentDoc = TiptapTransformer.fromYdoc(
    document,
    DOCUMENT_FRAGMENT_NAME,
  ) as ProseMirrorJsonNode;
  const currentPaths = findTaskItemPaths(currentDoc, (node) => {
    const attrs = node.attrs ?? {};
    return (
      attrs.managedTaskId === managedTaskId &&
      attrs.managedTaskOrigin === origin
    );
  });
  const currentPath = currentPaths[0] ?? null;

  if (currentPath) {
    const currentNode = getJsonNodeAtPath(currentDoc, currentPath);
    if (jsonEqual(currentNode, taskItemJson) && currentPaths.length === 1) {
      return { changed: false, appliedUpdateCount: 0 };
    }

    const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_NAME);
    if (currentPaths.length > 1) {
      for (const path of sortPathsDescending(currentPaths)) {
        removeYXmlElementAtPath(fragment, path);
      }
      appendTaskItemToDocument(document, taskItemJson);
    } else {
      replaceYXmlElementAtPath(
        fragment,
        currentPath,
        prosemirrorNodeToYElement(taskItemJson),
      );
    }

    return { changed: true, appliedUpdateCount: currentPaths.length };
  }

  appendTaskItemToDocument(document, taskItemJson);

  return { changed: true, appliedUpdateCount: 1 };
}

export function removeAssignedTaskItemsFromYdoc(
  document: Y.Doc,
  input: {
    managedTaskId: string;
    managedTaskAppearanceId?: string | null;
  },
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  return removeManagedTaskItemsFromYdoc(document, {
    ...input,
    origin: 'assigned',
  });
}

export function removeManagedTaskItemsFromYdoc(
  document: Y.Doc,
  input: {
    managedTaskId: string;
    origin: 'open' | 'assigned' | 'completed';
    managedTaskAppearanceId?: string | null;
  },
): Pick<TaskPageMutationResult, 'changed' | 'appliedUpdateCount'> {
  const currentDoc = TiptapTransformer.fromYdoc(
    document,
    DOCUMENT_FRAGMENT_NAME,
  ) as ProseMirrorJsonNode;
  const paths = findTaskItemPaths(currentDoc, (node) => {
    const attrs = node.attrs ?? {};
    if (attrs.managedTaskOrigin !== input.origin) {
      return false;
    }
    if (input.managedTaskAppearanceId) {
      return attrs.managedTaskAppearanceId === input.managedTaskAppearanceId;
    }
    return attrs.managedTaskId === input.managedTaskId;
  });

  if (paths.length === 0) {
    return { changed: false, appliedUpdateCount: 0 };
  }

  const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_NAME);
  for (const path of sortPathsDescending(paths)) {
    removeYXmlElementAtPath(fragment, path);
  }

  return { changed: true, appliedUpdateCount: paths.length };
}

@Injectable()
export class TaskPageMutationService {
  private readonly logger = new Logger(TaskPageMutationService.name);

  constructor(private readonly collaborationGateway: CollaborationGateway) {}

  async readPageDocument(input: {
    pageId: string;
    actorId?: string | null;
  }): Promise<ProseMirrorJsonNode> {
    let doc: ProseMirrorJsonNode;

    await this.withPageConnection(input, (document) => {
      doc = TiptapTransformer.fromYdoc(
        document,
        DOCUMENT_FRAGMENT_NAME,
      ) as ProseMirrorJsonNode;
    });

    return doc;
  }

  async updateTaskItemAttrs(input: {
    pageId: string;
    actorId?: string | null;
    updates: TaskItemAttrUpdate[];
  }): Promise<TaskPageMutationResult> {
    if (input.updates.length === 0) {
      return {
        changed: false,
        appliedUpdateCount: 0,
        doc: await this.readPageDocument(input),
      };
    }

    let mutationResult: Pick<
      TaskPageMutationResult,
      'changed' | 'appliedUpdateCount'
    > = { changed: false, appliedUpdateCount: 0 };
    let doc: ProseMirrorJsonNode;

    await this.withPageConnection(input, (document) => {
      mutationResult = applyTaskItemAttrUpdatesToYdoc(
        document,
        input.updates,
      );
      doc = TiptapTransformer.fromYdoc(
        document,
        DOCUMENT_FRAGMENT_NAME,
      ) as ProseMirrorJsonNode;
    });

    if (mutationResult.changed) {
      this.logger.debug(
        `Applied ${mutationResult.appliedUpdateCount} managed task attr updates to page ${input.pageId}`,
      );
    }

    return {
      ...mutationResult,
      doc,
    };
  }

  async upsertAssignedTaskAppearance(
    input: AssignedTaskAppearanceMutationInput,
  ): Promise<TaskPageMutationResult> {
    let mutationResult: Pick<
      TaskPageMutationResult,
      'changed' | 'appliedUpdateCount'
    > = { changed: false, appliedUpdateCount: 0 };
    let doc: ProseMirrorJsonNode;

    await this.withPageConnection(input, (document) => {
      mutationResult = upsertAssignedTaskItemInYdoc(
        document,
        input.taskItemJson,
      );
      doc = TiptapTransformer.fromYdoc(
        document,
        DOCUMENT_FRAGMENT_NAME,
      ) as ProseMirrorJsonNode;
    });

    return {
      ...mutationResult,
      doc,
    };
  }

  async upsertOpenTaskAppearance(
    input: ManagedTaskAppearanceMutationInput,
  ): Promise<TaskPageMutationResult> {
    let mutationResult: Pick<
      TaskPageMutationResult,
      'changed' | 'appliedUpdateCount'
    > = { changed: false, appliedUpdateCount: 0 };
    let doc: ProseMirrorJsonNode;

    await this.withPageConnection(input, (document) => {
      mutationResult = upsertOpenTaskItemInYdoc(
        document,
        input.taskItemJson,
      );
      doc = TiptapTransformer.fromYdoc(
        document,
        DOCUMENT_FRAGMENT_NAME,
      ) as ProseMirrorJsonNode;
    });

    return {
      ...mutationResult,
      doc,
    };
  }

  async removeAssignedTaskAppearances(
    input: Omit<RemoveManagedTaskAppearanceInput, 'origin'>,
  ): Promise<TaskPageMutationResult> {
    return this.removeManagedTaskAppearances({
      ...input,
      origin: 'assigned',
    });
  }

  async upsertCompletedTaskAppearance(
    input: ManagedTaskAppearanceMutationInput,
  ): Promise<TaskPageMutationResult> {
    let mutationResult: Pick<
      TaskPageMutationResult,
      'changed' | 'appliedUpdateCount'
    > = { changed: false, appliedUpdateCount: 0 };
    let doc: ProseMirrorJsonNode;

    await this.withPageConnection(input, (document) => {
      mutationResult = upsertCompletedTaskItemInYdoc(
        document,
        input.taskItemJson,
      );
      doc = TiptapTransformer.fromYdoc(
        document,
        DOCUMENT_FRAGMENT_NAME,
      ) as ProseMirrorJsonNode;
    });

    return {
      ...mutationResult,
      doc,
    };
  }

  async removeManagedTaskAppearances(
    input: RemoveManagedTaskAppearanceInput,
  ): Promise<TaskPageMutationResult> {
    let mutationResult: Pick<
      TaskPageMutationResult,
      'changed' | 'appliedUpdateCount'
    > = { changed: false, appliedUpdateCount: 0 };
    let doc: ProseMirrorJsonNode;

    await this.withPageConnection(input, (document) => {
      mutationResult = removeManagedTaskItemsFromYdoc(document, input);
      doc = TiptapTransformer.fromYdoc(
        document,
        DOCUMENT_FRAGMENT_NAME,
      ) as ProseMirrorJsonNode;
    });

    return {
      ...mutationResult,
      doc,
    };
  }

  private async withPageConnection(
    input: { pageId: string; actorId?: string | null },
    fn: (document: Y.Doc) => void,
  ): Promise<void> {
    const connection = await this.collaborationGateway.openDirectConnection(
      `page.${input.pageId}`,
      this.buildContext(input.actorId),
    );

    try {
      await connection.transact(fn);
    } finally {
      await connection.disconnect();
    }
  }

  private buildContext(actorId?: string | null): { user?: { id: string } } {
    if (!actorId) {
      return {};
    }

    return {
      user: { id: actorId },
    };
  }
}

function findTaskItemPath(
  node: ProseMirrorJsonNode,
  predicate: (node: ProseMirrorJsonNode) => boolean,
): number[] | null {
  return findTaskItemPaths(node, predicate)[0] ?? null;
}

function findTaskItemPaths(
  node: ProseMirrorJsonNode,
  predicate: (node: ProseMirrorJsonNode) => boolean,
  path: number[] = [],
): number[][] {
  if (!node || typeof node !== 'object') {
    return [];
  }

  const paths: number[][] = [];
  if (node.type === TASK_ITEM_NODE_TYPE && predicate(node)) {
    paths.push(path);
  }

  if (Array.isArray(node.content)) {
    node.content.forEach((child, index) => {
      paths.push(...findTaskItemPaths(child, predicate, [...path, index]));
    });
  }

  return paths;
}

function getJsonNodeAtPath(
  doc: ProseMirrorJsonNode,
  path: number[],
): ProseMirrorJsonNode | null {
  let current: ProseMirrorJsonNode = doc;

  for (const index of path) {
    if (!Array.isArray(current.content) || !current.content[index]) {
      return null;
    }
    current = current.content[index];
  }

  return current;
}

function replaceYXmlElementAtPath(
  fragment: Y.XmlFragment,
  path: number[],
  element: Y.XmlElement | Y.XmlText,
): void {
  const parent = getYParentAtPath(fragment, path);
  const index = path[path.length - 1];
  if (!parent || index < 0 || index >= parent.length) {
    return;
  }

  parent.delete(index, 1);
  parent.insert(index, [element]);
}

function removeYXmlElementAtPath(
  fragment: Y.XmlFragment,
  path: number[],
): void {
  const parentPath = path.slice(0, -1);
  const parent = getYParentAtPath(fragment, path);
  const index = path[path.length - 1];
  if (!parent || index < 0 || index >= parent.length) {
    return;
  }

  if (
    parent instanceof Y.XmlElement &&
    parent.nodeName === TASK_LIST_NODE_TYPE &&
    parent.length === 1
  ) {
    removeYXmlElementAtPath(fragment, parentPath);
    return;
  }

  parent.delete(index, 1);
}

function getYParentAtPath(
  fragment: Y.XmlFragment,
  path: number[],
): Y.XmlFragment | Y.XmlElement | null {
  if (path.length === 0) {
    return null;
  }

  let current: any = fragment;
  for (const index of path.slice(0, -1)) {
    if (
      typeof current?.get !== 'function' ||
      typeof current.length !== 'number' ||
      index < 0 ||
      index >= current.length
    ) {
      return null;
    }
    current = current.get(index);
  }

  return current;
}

function sortPathsDescending(paths: number[][]): number[][] {
  return [...paths].sort((a, b) => {
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      const aValue = a[i] ?? -1;
      const bValue = b[i] ?? -1;
      if (aValue !== bValue) {
        return bValue - aValue;
      }
    }
    return b.length - a.length;
  });
}

function appendTaskItemToDocument(
  document: Y.Doc,
  taskItemJson: ProseMirrorJsonNode,
): void {
  const taskList = new Y.XmlElement(TASK_LIST_NODE_TYPE);
  taskList.insert(0, [prosemirrorNodeToYElement(taskItemJson)]);
  const fragment = document.getXmlFragment(DOCUMENT_FRAGMENT_NAME);
  fragment.insert(fragment.length, [taskList]);
}

function prosemirrorNodeToYElement(
  node: ProseMirrorJsonNode,
): Y.XmlElement | Y.XmlText {
  if (node.type === 'text') {
    const ytext = new Y.XmlText();
    ytext.insert(0, node.text || '');
    if (node.marks?.length > 0) {
      const attrs: Record<string, any> = {};
      for (const mark of node.marks) {
        attrs[mark.type] = mark.attrs || true;
      }
      ytext.format(0, node.text?.length || 0, attrs);
    }
    return ytext;
  }

  const element = new Y.XmlElement(node.type);
  if (node.attrs) {
    for (const [key, value] of Object.entries(node.attrs)) {
      if (value !== null && value !== undefined) {
        element.setAttribute(key, value as any);
      }
    }
  }
  if (node.content?.length > 0) {
    const children = node.content.map(prosemirrorNodeToYElement);
    element.insert(0, children);
  }
  return element;
}

function jsonEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function getYXmlElementAtPath(
  fragment: Y.XmlFragment,
  path: number[],
): Y.XmlElement | null {
  let current: any = fragment;

  for (const index of path) {
    if (
      typeof current?.get !== 'function' ||
      typeof current.length !== 'number' ||
      index < 0 ||
      index >= current.length
    ) {
      return null;
    }

    current = current.get(index);
  }

  return current instanceof Y.XmlElement ? current : null;
}
