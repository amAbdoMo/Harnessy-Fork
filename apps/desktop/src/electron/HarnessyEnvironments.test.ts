// @effect-diagnostics nodeBuiltinImport:off -- Isolated Windows Git checkout and Electron IPC test.
import * as NodeFSP from "node:fs/promises";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import { expect, it, vi } from "vite-plus/test";
import {
  describeCloudQuota,
  cloudFailure,
  codexCloudArguments,
  manageEnvironment,
  readCloudTurn,
} from "./HarnessyEnvironments.ts";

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
  expect(codexCloudArguments("env_1", undefined, "gpt-6.3-astra", "high")).toEqual([
    "exec",
    "--cloud",
    "--json",
    "--ignore-user-config",
    "--skip-git-repo-check",
    "--model",
    "gpt-6.3-astra",
    "--effort",
    "high",
    "--env",
    "env_1",
    "-",
  ]);
  expect(() => codexCloudArguments("env_1", undefined, "--bad")).toThrow();
  expect(() => codexCloudArguments("env_1", undefined, "gpt-6.3-astra", "bogus")).toThrow();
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

const onWindows = it.runIf(HostProcess.Platform.defaultValue() === "win32");
async function withCloudCheckout(
  check: (fixture: {
    git: (...args: string[]) => string;
    base: string;
    file: string;
    save: (answer: string, replyLength?: number) => Promise<void>;
    transcript: string;
    prepare: () => ReturnType<typeof manageEnvironment>;
    apply: () => ReturnType<typeof manageEnvironment>;
    patch: string;
    reviewId: string;
  }) => Promise<void>,
) {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hy-handoff-"));
  try {
    const repo = NodePath.join(dir, "checkout");
    await NodeFSP.mkdir(repo);
    const git = (...args: string[]) =>
      NodeChildProcess.execFileSync(
        "C:/Program Files/Git/cmd/git.exe",
        [
          "-c",
          "commit.gpgsign=false",
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.org",
          ...args,
        ],
        { cwd: repo, encoding: "utf8", windowsHide: true },
      ).trim();
    git("init", "-q");
    git("config", "core.autocrlf", "false");
    git("remote", "add", "origin", "git@github.com:Example/Pilot.git");
    const file = NodePath.join(repo, "add.js");
    await NodeFSP.writeFile(file, "old\n");
    git("add", "add.js");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    git("config", "core.autocrlf", "true");
    const patch =
      "diff --git a/add.js b/add.js\n--- a/add.js\n+++ b/add.js\n@@ -1 +1 @@\n-old\n+new\n";
    const transcript =
      "› Fix example/pilot at commit " +
      base +
      ".\n\nBefore 0/8, after 8/8\nBEGIN_PATCH\n" +
      patch +
      "END_PATCH";
    const save = (answer: string, replyLength?: number) =>
      NodeFSP.writeFile(
        NodePath.join(dir, "harnessy-cloud.bin"),
        JSON.stringify([
          {
            id: "default",
            name: "Codex Cloud",
            tasks: [{ id, status: "completed", answer, replyLength }],
          },
        ]),
      );
    const task = { profile: "default", task: id };
    const prepare = () =>
      manageEnvironment(dir, dir, { ...task, action: "prepareLocal", roots: [dir, repo, repo] });
    api.showOpenDialog.mockReset().mockResolvedValue({ canceled: true, filePaths: [] });
    api.showMessageBox.mockReset().mockResolvedValue({ response: 0 });
    await save(transcript);
    const preview = await prepare();
    expect(preview).toMatchObject({
      repository: "example/pilot",
      revision: base,
      patch,
      directory: await NodeFSP.realpath(repo),
    });
    expect(api.showOpenDialog).not.toHaveBeenCalled();
    expect(git("status", "--porcelain")).toBe("");
    const apply = () =>
      manageEnvironment(dir, dir, {
        ...task,
        action: "applyLocal",
        directory: preview.directory!,
        reviewId: preview.reviewId!,
      });
    await check({
      git,
      base,
      file,
      save,
      transcript,
      prepare,
      apply,
      patch,
      reviewId: preview.reviewId!,
    });
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
}

onWindows("binds a direct handoff to the latest reply and exact patch", () =>
  withCloudCheckout(async ({ base, patch, save, transcript, reviewId, prepare, apply }) => {
    const reply =
      "Repository: example/pilot\nBase: " + base + "\n\x60\x60\x60diff\n" + patch + "\x60\x60\x60";
    await save("› Compare src/index.ts and lib/demo.js.\n\n" + reply, reply.length);
    expect((await prepare()).reviewId).toBe(reviewId);
    await save(transcript.replace("+new", "+changed"));
    expect((await apply()).error).toContain("changed");
    expect(api.showMessageBox).not.toHaveBeenCalled();
    await save(transcript + "\n\n› next\n\nThere is no patch");
    expect((await prepare()).error).toContain("unified Git diff");
    await save(transcript.replace("at commit", "and other/pilot at commit"));
    expect((await prepare()).error).toContain("unified Git diff");
    await save(transcript.replaceAll("add.js", "../add.js"));
    expect((await prepare()).error).toBeTruthy();
    await save(transcript.replace("-old", "-conflict"));
    expect((await prepare()).error).toBeTruthy();
    await save(transcript);
  }),
);
onWindows("refuses a different origin or base and respects cancellation", () =>
  withCloudCheckout(async ({ git, apply, base }) => {
    git("remote", "set-url", "origin", "https://github.com/example/wrong.git");
    expect((await apply()).error).toContain("origin");
    git("remote", "set-url", "origin", "https://github.com/example/pilot.git");
    git("commit", "--allow-empty", "-qm", "other");
    expect((await apply()).error).toContain("Base commit mismatch");
    git("checkout", "-q", "--detach", base);
    expect((await apply()).notice).toBe("Cancelled");
    expect(git("status", "--porcelain")).toBe("");
  }),
);
onWindows("applies only the approved patch without staging or changing LF", () =>
  withCloudCheckout(async ({ git, apply, file, base }) => {
    api.showMessageBox.mockResolvedValue({ response: 1 });
    expect((await apply()).applied).toBe(true);
    expect(await NodeFSP.readFile(file, "utf8")).toBe("new\n");
    expect(git("diff", "--cached", "--name-only")).toBe("");
    expect(git("rev-parse", "HEAD")).toBe(base);
    expect((await apply()).error).toContain("clean working tree");
  }),
);
onWindows("preserves existing CRLF in a Windows checkout", () =>
  withCloudCheckout(async ({ git, apply, file }) => {
    api.showMessageBox.mockResolvedValue({ response: 1 });
    await NodeFSP.unlink(file);
    git("checkout-index", "-f", "-u", "--", "add.js");
    expect(await NodeFSP.readFile(file, "utf8")).toBe("old\r\n");
    expect(git("status", "--porcelain")).toBe("");
    expect(await apply()).toMatchObject({ applied: true });
    expect(await NodeFSP.readFile(file, "utf8")).toBe("new\r\n");
  }),
);

it("blocks depleted ordinary usage, shows resets and never includes raw provider errors", () => {
  const limits = {
    primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1798747194 },
    secondary: { usedPercent: 61, windowDurationMins: 10080 },
  };
  const result = describeCloudQuota({
    ordinaryUsageAllowed: false,
    rateLimits: { ...limits, rateLimitReachedType: "workspace_owner_credits_depleted" },
  });
  expect(result.blocked).toBe(true);
  expect(result.quota).toMatch(/5h 100% used.*resets.*7d 61% used.*Workspace credits depleted/);
  expect(
    describeCloudQuota({
      ordinaryUsageAllowed: true,
      rateLimits: { ...limits, primary: { usedPercent: 20 } },
    }).blocked,
  ).toBe(false);
  expect(describeCloudQuota({ ordinaryUsageAllowed: false }).blocked).toBe(true);
  expect(() => describeCloudQuota({})).toThrow("Nothing sent");
  expect(cloudFailure("rate limit reached: private")).not.toContain("private");
  expect(cloudFailure("403 Forbidden")).toContain("Access denied");
  expect(() =>
    readCloudTurn('{"type":"turn.failed","error":{"message":"usage limit reached"}}'),
  ).toThrow("usage limit reached");
});
it("returns ordered Cloud turns only for the requested local thread", async () => {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "hy-history-"));
  try {
    const turn = (threadKey: string, n: number) => ({
      threadKey,
      id: String(n),
      createdAt: String(n),
      prompt: "only " + n,
      reply: "result " + n,
      name: "Cloud",
      task: id,
      profile: "default",
    });
    await NodeFSP.writeFile(
      NodePath.join(dir, "harnessy-cloud.bin"),
      JSON.stringify([
        {
          id: "default",
          name: "Cloud",
          tasks: [{ id, turns: [turn("a", 3), turn("b", 2), turn("a", 1)] }],
        },
      ]),
    );
    const result = await manageEnvironment(dir, dir, {
      action: "history",
      profile: "",
      threadKey: "a",
    });
    expect(result.turns?.map((x) => x.id)).toEqual(["1", "3"]);
    await manageEnvironment(dir, dir, {
      action: "ackHistory",
      profile: "",
      threadKey: "b",
      turnId: "1",
    });
    const history = () =>
      manageEnvironment(dir, dir, { action: "history", profile: "", threadKey: "a" });
    expect((await history()).turns?.[0]?.synced).toBeUndefined();
    await manageEnvironment(dir, dir, {
      action: "ackHistory",
      profile: "",
      threadKey: "a",
      turnId: "1",
    });
    expect((await history()).turns?.map((x) => x.synced)).toEqual([true, undefined]);
    expect(
      await manageEnvironment(dir, dir, { action: "history", profile: "", threadKey: "other" }),
    ).toEqual({ turns: [] });
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});
