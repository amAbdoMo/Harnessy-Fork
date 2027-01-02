import { activeThreadSortKey } from "@t3tools/client-runtime/state/thread-sort";
import { threadListV2ListItemsAreEqual, type ThreadListV2ListItem } from "../threads/threadListV2";
import type { CloudProject, CloudTask } from "./projectGateway";

export type CloudItem = { type: "cloud"; key: string; task: CloudTask; repository: string };
export type ChatItem = ThreadListV2ListItem | CloudItem;

const RUNNING_CLOUD_STATUSES = new Set(["queued", "fetching", "requesting", "verifying"]);
const invalidationListeners = new Set<() => void>();

export function isRunning(status: string): boolean {
  return RUNNING_CLOUD_STATUSES.has(status);
}

export function isActiveCloudTask(task: CloudTask): boolean {
  if (task.decision !== null) return false;
  return isRunning(task.status) || task.status === "ready" || task.status === "uncertain";
}

export function invalidateCloudHistory(): void {
  for (const listener of invalidationListeners) {
    listener();
  }
}

export function subscribeCloudHistoryInvalidation(listener: () => void): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

function validCreatedMs(task: CloudTask): number | null {
  if (typeof task.created !== "number" || !Number.isFinite(task.created) || task.created <= 0) {
    return null;
  }
  const ms = task.created * 1000;
  return Number.isFinite(new Date(ms).getTime()) ? ms : null;
}

function compareCloudTasks(a: CloudTask, b: CloudTask): number {
  const aMs = validCreatedMs(a);
  const bMs = validCreatedMs(b);
  if (aMs !== null && bMs !== null && aMs !== bMs) return bMs - aMs;
  if (aMs !== null && bMs === null) return -1;
  if (aMs === null && bMs !== null) return 1;
  return a.id.localeCompare(b.id);
}

function toCloudItem(task: CloudTask, repository: string): CloudItem {
  return { type: "cloud", key: "cloud:" + task.id, task, repository };
}

export function cloudItemsAreEqual(a: CloudItem, b: CloudItem): boolean {
  if (a === b) return true;
  if (a.key !== b.key || a.repository !== b.repository) return false;
  const x = a.task;
  const y = b.task;
  return (
    x === y ||
    (x.id === y.id &&
      x.title === y.title &&
      x.created === y.created &&
      x.path === y.path &&
      x.revision === y.revision &&
      x.status === y.status &&
      x.decision === y.decision &&
      x.patch_sha256 === y.patch_sha256 &&
      x.account === y.account &&
      x.reason === y.reason &&
      x.pr_number === y.pr_number)
  );
}

export function chatItemsAreEqual(a: ChatItem, b: ChatItem): boolean {
  if (a.type === "cloud" || b.type === "cloud") {
    return a.type === "cloud" && b.type === "cloud" && cloudItemsAreEqual(a, b);
  }
  return threadListV2ListItemsAreEqual(a, b);
}

export function mergeCloudHistory(
  local: readonly ThreadListV2ListItem[],
  project: CloudProject | null,
  query: string,
): readonly ChatItem[] {
  if (!project?.tasks.length) return local;
  const repository = project.repository;
  const filter = query.trim().toLowerCase();
  const matching = project.tasks.filter(
    (row) =>
      !filter ||
      [row.title, repository, row.path].some((value) => value.toLowerCase().includes(filter)),
  );
  if (!matching.length) return local;

  const activeTasks: CloudTask[] = [];
  const terminalTasks: CloudTask[] = [];
  for (const row of matching) {
    if (isActiveCloudTask(row)) activeTasks.push(row);
    else terminalTasks.push(row);
  }
  activeTasks.sort(compareCloudTasks);
  terminalTasks.sort(compareCloudTasks);

  if (filter) {
    return [
      ...local,
      ...activeTasks.map((task) => toCloudItem(task, repository)),
      ...terminalTasks.map((task) => toCloudItem(task, repository)),
    ];
  }

  const result: ChatItem[] = [];
  let activeIndex = 0;
  let inShelf = false;

  function insertActiveUntil(key?: string) {
    while (activeIndex < activeTasks.length) {
      const task = activeTasks[activeIndex];
      if (!task) break;
      if (key !== undefined) {
        const ms = validCreatedMs(task);
        if (ms === null || activeThreadSortKey({ createdAt: new Date(ms).toISOString() }) > key) {
          break;
        }
      }
      result.push(toCloudItem(task, repository));
      activeIndex++;
    }
  }

  for (const row of local) {
    if (!inShelf) {
      if (row.type === "v2-thread") {
        if (!row.item.pinned) insertActiveUntil(activeThreadSortKey(row.item.thread));
      } else if (row.type !== "v2-pending") {
        inShelf = true;
        insertActiveUntil();
      }
    }
    result.push(row);
  }
  insertActiveUntil();
  for (const task of terminalTasks) {
    result.push(toCloudItem(task, repository));
  }
  return result;
}
