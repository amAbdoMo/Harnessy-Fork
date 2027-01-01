import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { makeThreadShellFixture } from "../../test-fixtures";
import { buildThreadListV2Items, buildThreadListV2ListItems } from "../threads/threadListV2";
import { mergeCloudHistory } from "./cloudHistory";
import type { CloudProject } from "./projectGateway";

const task = {
  id: "a".repeat(32),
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
};
const pilot: CloudProject = {
  repository: "owner/pilot",
  tasks: [task],
  files: ["add.js"],
  max_files: 8,
};
it("puts cloud chats between newer and older local chats and leaves the local keys alone", () => {
  const threads = [1, -1].map((delta) =>
    makeThreadShellFixture({
      environmentId: EnvironmentId.make("machine"),
      id: ThreadId.make("id" + delta),
      title: "Local",
      createdAt: new Date((task.created + delta) * 1000).toISOString(),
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
