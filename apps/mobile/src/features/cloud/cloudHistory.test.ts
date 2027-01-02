import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { makeThreadShellFixture } from "../../test-fixtures";
import { buildThreadListV2Items, buildThreadListV2ListItems } from "../threads/threadListV2";
import { chatItemsAreEqual, mergeCloudHistory, type CloudItem } from "./cloudHistory";
import type { CloudProject, CloudTask } from "./projectGateway";

function makeCloudTask(overrides: Partial<CloudTask> & { id: string }): CloudTask {
  return {
    status: "ready",
    title: "Fix arithmetic",
    path: "add.js",
    account: null,
    decision: null,
    reason: null,
    pr_number: null,
    revision: "1".repeat(40),
    patch_sha256: null,
    created: 1700000000,
    ...overrides,
  };
}

const task = makeCloudTask({ id: "a".repeat(32) });
const pilot: CloudProject = {
  repository: "owner/pilot",
  tasks: [task],
  files: ["add.js"],
  max_files: 8,
};

function makePendingTask(): PendingNewTask {
  const creation = {
    projectId: ProjectId.make("project-1"),
    projectTitle: "Project 1",
    projectCwd: "/workspace",
    workspaceMode: "local" as const,
    branch: null,
    worktreePath: null,
  };
  return {
    kind: "pending",
    key: "pending:1",
    environmentId: EnvironmentId.make("machine"),
    projectId: ProjectId.make("project-1"),
    projectTitle: "Project 1",
    projectCwd: "/workspace",
    branch: null,
    title: "Queued local task",
    createdAt: "2023-11-14T22:20:00.000Z",
    creation,
    message: {
      environmentId: EnvironmentId.make("machine"),
      threadId: ThreadId.make("pending-thread"),
      messageId: MessageId.make("msg-1"),
      commandId: CommandId.make("cmd-1"),
      text: "Queued local task",
      attachments: [],
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
      runtimeMode: "full-access",
      interactionMode: "default",
      creation,
      createdAt: "2023-11-14T22:20:00.000Z",
    },
  };
}

describe("mergeCloudHistory", () => {
  it("puts active cloud chats between newer and older active local chats and leaves local keys alone", () => {
    const threads = [1, -1].map((delta) =>
      makeThreadShellFixture({
        environmentId: EnvironmentId.make("machine"),
        id: ThreadId.make("id" + delta),
        title: "Local",
        createdAt: new Date((task.created! + delta) * 1000).toISOString(),
      }),
    );
    const layout = buildThreadListV2Items({
      threads,
      environmentId: null,
      searchQuery: "",
      now: "2023-11-14T22:14:00.000Z",
    });
    const local = buildThreadListV2ListItems({ items: layout.items, pendingTasks: [] });
    expect(local).toHaveLength(2);
    expect(mergeCloudHistory(local, pilot, "").map((x) => x.key)).toEqual([
      local[0]?.key,
      "cloud:" + task.id,
      local[1]?.key,
    ]);
    expect(mergeCloudHistory(local, null, "")).toBe(local);
  });

  it("can find a VPS task with no paired PC history", () => {
    for (const query of ["ADD.JS", "arith", "pilot"])
      expect(mergeCloudHistory([], pilot, query)).toMatchObject([{ type: "cloud", task }]);
    expect(mergeCloudHistory([], pilot, "other")).toEqual([]);
  });

  it("orders pending, pinned, active vs older terminal cloud rows around local shelves and missing created", () => {
    const base = 1700000000;
    const pinnedThread = makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("pinned"),
      title: "Pinned",
      createdAt: new Date((base - 500) * 1000).toISOString(),
      pinnedAt: new Date((base - 500) * 1000).toISOString(),
    });
    const activeThread = makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("active"),
      title: "Active local",
      createdAt: new Date((base - 50) * 1000).toISOString(),
    });
    const snoozedThread = makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("snoozed"),
      title: "Snoozed local",
      createdAt: new Date((base + 100) * 1000).toISOString(),
      snoozedUntil: new Date((base + 3600) * 1000).toISOString(),
    });
    const settledThread = makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("settled"),
      title: "Settled local",
      createdAt: new Date((base - 300) * 1000).toISOString(),
      settledOverride: "settled",
    });
    const layout = buildThreadListV2Items({
      threads: [pinnedThread, activeThread, snoozedThread, settledThread],
      environmentId: null,
      searchQuery: "",
      now: new Date((base + 200) * 1000).toISOString(),
      snoozedShelfExpanded: true,
      settledShelfExpanded: true,
    });
    const local = buildThreadListV2ListItems({
      items: layout.items,
      pendingTasks: [makePendingTask()],
      snoozedCount: layout.snoozedCount,
      snoozedShelfExpanded: true,
      snoozedShelfHeaderIndex: layout.snoozedShelfHeaderIndex,
      settledCount: layout.settledCount,
      settledShelfExpanded: true,
      settledShelfHeaderIndex: layout.settledShelfHeaderIndex,
    });

    const activeNew = makeCloudTask({ id: "1".repeat(32), status: "queued", created: base });
    const activeOlder = makeCloudTask({ id: "2".repeat(32), status: "ready", created: base - 80 });
    const activeMissingDate = makeCloudTask({
      id: "3".repeat(32),
      status: "verifying",
      created: undefined,
    });
    const terminalRecent = makeCloudTask({
      id: "4".repeat(32),
      status: "ready",
      decision: "approved",
      created: base + 500,
    });
    const terminalOlder = makeCloudTask({
      id: "5".repeat(32),
      status: "failed",
      created: base - 1000,
    });
    const terminalMissingDate = makeCloudTask({
      id: "6".repeat(32),
      status: "cancelled",
      created: undefined,
    });

    const merged = mergeCloudHistory(
      local,
      {
        ...pilot,
        tasks: [
          terminalMissingDate,
          activeMissingDate,
          terminalOlder,
          activeOlder,
          terminalRecent,
          activeNew,
        ],
      },
      "",
    );

    expect(merged.map((item) => item.key)).toEqual([
      "v2-pending:1",
      "v2-thread:machine:pinned",
      "cloud:" + activeNew.id,
      "v2-thread:machine:active",
      "cloud:" + activeOlder.id,
      "cloud:" + activeMissingDate.id,
      "v2-snoozed-shelf",
      "v2-thread:machine:snoozed",
      "v2-settled-shelf",
      "v2-thread:machine:settled",
      "cloud:" + terminalRecent.id,
      "cloud:" + terminalOlder.id,
      "cloud:" + terminalMissingDate.id,
    ]);
  });

  it("keeps relevance-ranked local search results intact and appends cloud matches deterministically", () => {
    const base = 1700000000;
    const exactOlder = makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("exact-older"),
      title: "pilot",
      createdAt: new Date((base - 500) * 1000).toISOString(),
    });
    const partialNewer = makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("partial-newer"),
      title: "copilot helper notes",
      createdAt: new Date((base + 500) * 1000).toISOString(),
    });
    const layout = buildThreadListV2Items({
      threads: [partialNewer, exactOlder],
      environmentId: null,
      searchQuery: "pilot",
      now: new Date((base + 600) * 1000).toISOString(),
    });
    const local = buildThreadListV2ListItems({ items: layout.items, pendingTasks: [] });
    expect(local.map((item) => item.key)).toEqual([
      "v2-thread:machine:exact-older",
      "v2-thread:machine:partial-newer",
    ]);

    const activeMissing = makeCloudTask({
      id: "b".repeat(32),
      title: "Pilot task no date",
      status: "queued",
      created: undefined,
    });
    const activeDated = makeCloudTask({
      id: "c".repeat(32),
      title: "Pilot task dated",
      status: "ready",
      created: base,
    });
    const terminalDated = makeCloudTask({
      id: "d".repeat(32),
      title: "Pilot done",
      status: "ready",
      decision: "approved",
      created: base + 1000,
    });

    const merged = mergeCloudHistory(
      local,
      { ...pilot, tasks: [terminalDated, activeMissing, activeDated] },
      "pilot",
    );
    expect(merged.map((item) => item.key)).toEqual([
      "v2-thread:machine:exact-older",
      "v2-thread:machine:partial-newer",
      "cloud:" + activeDated.id,
      "cloud:" + activeMissing.id,
      "cloud:" + terminalDated.id,
    ]);
  });

  it("compares cloud items structurally for list recycling", () => {
    const first: CloudItem = { type: "cloud", key: "cloud:" + task.id, task, repository: "o/r" };
    const clone: CloudItem = {
      type: "cloud",
      key: "cloud:" + task.id,
      task: { ...task },
      repository: "o/r",
    };
    const changed: CloudItem = {
      type: "cloud",
      key: "cloud:" + task.id,
      task: { ...task, status: "queued" },
      repository: "o/r",
    };
    expect(chatItemsAreEqual(first, clone)).toBe(true);
    expect(chatItemsAreEqual(first, changed)).toBe(false);
  });
});
