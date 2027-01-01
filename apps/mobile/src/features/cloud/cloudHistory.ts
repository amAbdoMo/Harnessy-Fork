import { activeThreadSortKey } from "@t3tools/client-runtime/state/thread-sort";
import type { CloudProject, CloudTask } from "./projectGateway";
import type { ThreadListV2ListItem } from "../threads/threadListV2";

export type CloudItem = { type: "cloud"; key: string; task: CloudTask; repository: string };
export type ChatItem = ThreadListV2ListItem | CloudItem;

export function mergeCloudHistory(
  local: readonly ThreadListV2ListItem[],
  project: CloudProject | null,
  query: string,
): readonly ChatItem[] {
  if (!project?.tasks.length) return local;
  const repository = project.repository;
  const filter = query.trim().toLowerCase();
  const tasks = project.tasks
    .filter(
      (row) =>
        !filter ||
        [row.title, repository, row.path].some((value) => value.toLowerCase().includes(filter)),
    )
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  if (!tasks.length) return local;
  const result: ChatItem[] = [];
  let index = 0;
  function insertUntil(key?: string) {
    while (index < tasks.length) {
      const task = tasks[index];
      if (
        !task ||
        (key &&
          (!task.created ||
            activeThreadSortKey({ createdAt: new Date(task.created * 1000).toISOString() }) > key))
      )
        break;
      result.push({ type: "cloud", key: "cloud:" + task.id, task, repository });
      index++;
    }
  }
  for (const row of local) {
    if (row.type === "v2-thread") {
      if (!row.item.pinned) insertUntil(activeThreadSortKey(row.item.thread));
    } else if (row.type !== "v2-pending") insertUntil();
    result.push(row);
  }
  insertUntil();
  return result;
}
