import { expect, it, vi, beforeEach } from "vite-plus/test";
import * as NodeCrypto from "node:crypto";
import {
  cancelTask,
  connectProject,
  forgetProject,
  latestCommit,
  loadPatch,
  queueTask,
  reviewPatch,
  savedProject,
  syncProject,
} from "./projectGateway";

const { send, vault } = vi.hoisted(() => ({ send: vi.fn(), vault: new Map<string, string>() }));
vi.mock("expo/fetch", () => ({ fetch: send }));
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: (k: string, v: string) => vault.set(k, v),
  getItemAsync: (k: string) => vault.get(k),
  deleteItemAsync: (k: string) => vault.delete(k),
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  getRandomBytes: (n: number) => new Uint8Array(n),
  digestStringAsync: (alg: string, s: string) => NodeCrypto.createHash(alg).update(s).digest("hex"),
}));
const token = "hc_" + "a".repeat(43),
  code = "hi_" + "b".repeat(43),
  id = "a".repeat(32),
  revision = "2".repeat(40);
const patch = "diff --git a/add.js b/add.js\n",
  sha = NodeCrypto.createHash("sha256").update(patch).digest("hex");
const row = {
  id,
  status: "ready",
  patch_sha256: sha,
  revision,
  title: "Add",
  path: "add.js",
  account: null,
  decision: null,
  pr_number: null,
  reason: null,
};
beforeEach(() => {
  send.mockReset();
  vault.clear();
});
it("exchanges only invitations, stores only a device grant, and forgets it", async () => {
  await expect(connectProject(token)).rejects.toMatchObject({ message: "auth" });
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json({ token }));
  expect(await connectProject(code)).toBe(token);
  expect([...vault.values()]).toEqual([token]);
  expect(await savedProject()).toBe(token);
  expect(send.mock.calls[0]?.[1]).toMatchObject({
    redirect: "error",
    headers: { Authorization: "Bearer " + code },
    body: JSON.stringify({ action: "redeem" }),
  });
  await forgetProject();
  expect(vault.size).toBe(0);
});
it("loads gateway history without a desktop and sends only the selected paths and commit", async () => {
  send
    .mockResolvedValueOnce(
      Response.json({
        repository: "demo/test",
        files: ["add.js", "b.js"],
        max_files: 2,
        tasks: [row],
      }),
    )
    .mockResolvedValueOnce(Response.json({ revision }))
    .mockResolvedValueOnce(Response.json({ id }));
  expect((await syncProject(token)).tasks).toEqual([row]);
  const head = await latestCommit(token);
  await queueTask(token, head.revision, ["add.js"], "  fix  ", "");
  expect(JSON.parse(send.mock.calls[2]?.[1].body)).toEqual({
    action: "submit",
    instruction: "fix",
    paths: ["add.js"],
    revision,
    request: "0".repeat(32),
  });
});
it("never retries a lost submission or silently reroutes a pinned account", async () => {
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(queueTask(token, revision, ["add.js"], "fix", "Work1")).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0]?.[1].body).account).toBe("Work1");
  expect(() => queueTask(token, revision, ["add.js"], "é".repeat(2049), "")).toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
it("checks patch bytes and identity, then reviews only that digest", async () => {
  for (const bad of [{ patch: patch + "!" }, { id: "b".repeat(32) }, { sha: "c".repeat(64) }]) {
    send.mockResolvedValueOnce(Response.json({ id, patch, sha, decision: null, ...bad }));
    await expect(loadPatch(token, row)).rejects.toMatchObject({ message: "changed" });
  }
  send
    .mockResolvedValueOnce(Response.json({ id, patch, sha, decision: null }))
    .mockResolvedValueOnce(Response.json({ id, decision: "approved" }));
  const preview = await loadPatch(token, row);
  await reviewPatch(token, preview, "approved");
  expect(JSON.parse(send.mock.calls.at(-1)?.[1].body)).toEqual({
    action: "review",
    id,
    sha,
    decision: "approved",
  });
  await expect(
    reviewPatch(token, { ...preview, decision: "approved" }, "rejected"),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(5);
});
it("fails closed on a revoked grant", async () => {
  send.mockResolvedValueOnce(new Response("", { status: 401 }));
  await expect(cancelTask(token, id)).rejects.toMatchObject({ message: "auth" });
});
