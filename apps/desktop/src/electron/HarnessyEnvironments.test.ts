// @effect-diagnostics nodeBuiltinImport:off -- Isolated Windows Git checkout and Electron IPC test.
import * as NodeFSP from "node:fs/promises";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import { codexCloudArguments, manageEnvironment, readCloudTurn } from "./HarnessyEnvironments.ts";

const api = vi.hoisted(() => ({
  fetch: vi.fn(),
  showOpenDialog: vi.fn(),
  showMessageBox: vi.fn(),
}));
vi.mock("electron", () => ({
  net: api,
  dialog: api,
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s, "utf8"),
    decryptString: (b: Buffer) => b.toString("utf8"),
  },
}));
const id = "12345678-1234-1234-1234-123456789012";
it("pins named environments on start and thread IDs on resume", () => {
  expect(codexCloudArguments("env_1")).toContain("--env");
  expect(codexCloudArguments("env_1", id)).toEqual([
    "exec",
    "resume",
    "--cloud",
    "--json",
    "--ignore-user-config",
    "--skip-git-repo-check",
    id,
    "-",
  ]);
  expect(() => codexCloudArguments("--help")).toThrow();
  expect(() => codexCloudArguments(undefined, "bad")).toThrow();
});
it("rejects incomplete, failed and mismatched Cloud turns", () => {
  const lines = [
    { type: "thread.started", thread_id: id },
    {
      type: "item.completed",
      item: { type: "agent_message", text: "answer", phase: "final_answer" },
    },
    { type: "turn.completed" },
  ].map((row) => JSON.stringify(row));
  expect(readCloudTurn(lines.join("\n"), id)).toEqual({ id, answer: "answer" });
  expect(() => readCloudTurn(lines.slice(0, 2).join("\n"))).toThrow();
  expect(() => readCloudTurn(lines.join("\n"), "another")).toThrow();
  expect(() => readCloudTurn([...lines, '{"type":"turn.failed"}'].join("\n"))).toThrow();
});
it.runIf(HostProcess.Platform.defaultValue() === "win32")(
  "keeps grants out of results, verifies the digest and checks for local edits again after confirmation",
  async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hy-git-"));
    try {
      const repo = NodePath.join(dir, "repo");
      await NodeFSP.mkdir(repo);
      const git = (...args: string[]) =>
        NodeChildProcess.execFileSync(
          "C:/Program Files/Git/cmd/git.exe",
          [
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.org",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.autocrlf=false",
            ...args,
          ],
          { cwd: repo, encoding: "utf8", windowsHide: true },
        ).trim();
      git("init", "-q");
      git("config", "core.autocrlf", "false");
      git("remote", "add", "origin", "https://github.com/example/fixture.git");
      const path = NodePath.join(repo, "a.txt");
      await NodeFSP.writeFile(path, "old\n");
      git("add", "a.txt");
      git("commit", "-qm", "base");
      const revision = git("rev-parse", "HEAD");
      const grant = "hc_" + "a".repeat(43);
      const patch =
        "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
      const sha = NodeCrypto.createHash("sha256").update(patch).digest("hex");
      const snapshot = {
        repository: "example/fixture",
        files: ["a.txt"],
        max_files: 2,
        can_publish: false,
        tasks: [{ id, revision, title: "change", status: "ready", patch_sha256: sha }],
      };
      let body = patch + "!";
      api.fetch.mockImplementation(async (_url: string, options: { body: string }) => {
        const request = JSON.parse(options.body) as { action: string };
        return Response.json(
          request.action === "sync"
            ? snapshot
            : request.action === "head"
              ? { revision }
              : { id, sha, patch: body, decision: "approved" },
        );
      });
      const saved = await manageEnvironment(dir, dir, {
        action: "save",
        profile: "vps",
        credential: grant,
      });
      expect(JSON.stringify(saved)).not.toContain(grant);
      const profile = saved.profiles![0]!.id;
      expect(await manageEnvironment(dir, dir, { action: "head", profile })).toEqual({ revision });
      const apply = () => manageEnvironment(dir, dir, { action: "apply", profile, task: id, sha });
      expect((await apply()).error).toContain("verification failed");
      expect(api.showOpenDialog).not.toHaveBeenCalled();
      body = patch;
      api.showOpenDialog.mockResolvedValue({ filePaths: [repo] });
      api.showMessageBox.mockImplementationOnce(async () => {
        await NodeFSP.writeFile(path, "mine\n");
        return { response: 1 };
      });
      expect((await apply()).error).toContain("clean working tree");
      expect(await NodeFSP.readFile(path, "utf8")).toBe("mine\n");
      await NodeFSP.writeFile(path, "old\n");
      api.showMessageBox.mockResolvedValue({ response: 1 });
      expect((await apply()).notice).toContain("Applied");
      expect(await NodeFSP.readFile(path, "utf8")).toBe("new\n");
      await manageEnvironment(dir, dir, { action: "forget", profile });
      expect(
        (await manageEnvironment(dir, dir, { action: "list", profile })).profiles,
      ).toHaveLength(1);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  },
);
