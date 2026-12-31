// @effect-diagnostics nodeBuiltinImport:off -- Electron safeStorage uses Buffers and the signed-in CLI needs piped stdin and JSONL stdout.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
import type { HarnessyRequest, HarnessyResult } from "@t3tools/contracts";

const endpoint = "https://harnessy.abdom.me/harnessy-cloud/v1";
type Conversation = { id: string; title: string; status: string; answer: string };
type Profile = {
  id: string;
  name: string;
  environment?: string;
  grant?: string;
  tasks: Conversation[];
};
type Snapshot = {
  repository: string;
  files: string[];
  max_files: number;
  accounts?: { name: string; available: boolean }[];
  can_publish: boolean;
  tasks: Array<
    Conversation & {
      revision: string;
      decision: string | null;
      publication: string | null;
      account: string | null;
      pr_number: number | null;
      patch_sha256: string | null;
    }
  >;
};
const standard: Profile = { id: "default", name: "Codex Cloud", tasks: [] };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
class Notice extends Schema.TaggedError<Notice>()("HarnessyCloudNotice", {
  message: Schema.String,
}) {}
const isNotice = Schema.is(Notice);
const notice = (message: string) => new Notice({ message });
const unsure = "Delivery unclear. Check Cloud history before sending again.";
const digest = (patch: string) => NodeCrypto.createHash("sha256").update(patch).digest("hex");

async function post<T>(grant: string, body: Record<string, unknown>): Promise<T> {
  if (!/^h[ci]_[a-zA-Z0-9_-]{43}$/.test(grant)) throw notice("Invalid invitation or device token.");
  const response = await Electron.net.fetch(endpoint, {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + grant },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  if (response.status === 401) throw notice("Access expired or revoked. Reconnect this project.");
  if (response.status === 400)
    throw notice("The gateway declined this action. Refresh and check the project and account.");
  if (!response.ok || !response.body) throw new Error();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 524288) {
      await reader.cancel();
      throw new Error();
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

export function codexCloudArguments(environment?: string, thread?: string) {
  if (thread && !uuid.test(thread)) throw notice("Unknown Cloud chat.");
  if (environment && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(environment))
    throw notice("Enter the saved Codex environment ID.");
  return [
    "exec",
    ...(thread ? ["resume"] : []),
    "--cloud",
    "--json",
    "--ignore-user-config",
    "--skip-git-repo-check",
    ...(thread ? [thread] : environment ? ["--env", environment] : []),
    "-",
  ];
}

function run(file: string, args: string[], cwd: string, input = "", home?: string) {
  return new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      file,
      args,
      {
        cwd,
        ...(home
          ? {
              env: {
                SystemRoot: "C:/Windows",
                USERPROFILE: home,
                APPDATA: NodePath.join(home, "AppData/Roaming"),
                LOCALAPPDATA: NodePath.join(home, "AppData/Local"),
                TEMP: NodeOS.tmpdir(),
                TMP: NodeOS.tmpdir(),
                CODEX_HOME: NodePath.join(home, ".codex"),
              },
            }
          : {}),
        windowsHide: true,
        timeout: 900000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout) => {
        if (error) reject(new Error());
        else resolve(stdout);
      },
    );
    child.stdin?.on("error", () => {}).end(input);
  });
}

export function readCloudTurn(output: string, previous?: string) {
  let id = "",
    answer = "",
    done = false;
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line) as {
      type: string;
      thread_id?: string;
      item?: { type: string; phase?: string; text?: string };
    };
    if (event.type === "thread.started") id = event.thread_id ?? "";
    if (event.type === "turn.failed" || event.type === "error") throw notice(unsure);
    if (
      event.type === "item.completed" &&
      event.item?.type === "agent_message" &&
      event.item.phase !== "commentary"
    )
      answer = event.item.text ?? "";
    if (event.type === "turn.completed") done = true;
  }
  if (!uuid.test(id) || (previous && previous !== id) || !done || !answer.trim())
    throw notice(unsure);
  return { id, answer };
}

async function applyPatch(repository: string, revision: string, patch: string) {
  const folder = await Electron.dialog.showOpenDialog({
    title: "Select the local checkout of " + repository,
    properties: ["openDirectory"],
  });
  const cwd = folder.filePaths[0];
  if (folder.canceled || !cwd) return { notice: "Cancelled" };
  const git = (args: string[], input?: string) =>
    run("C:/Program Files/Git/cmd/git.exe", ["-c", "core.fsmonitor=false", ...args], cwd, input);
  const check = async () => {
    const remote = (await git(["remote", "get-url", "origin"]))
      .trim()
      .replace(/\.git$/i, "")
      .toLowerCase();
    if (
      !["https://github.com/", "git@github.com:", "ssh://git@github.com/"].some(
        (prefix) => remote === prefix + repository.toLowerCase(),
      ) ||
      (await git(["rev-parse", "--show-prefix"])).trim() ||
      (await git(["rev-parse", "HEAD"])).trim() !== revision ||
      (await git(["status", "--porcelain", "--untracked-files=normal"])).trim()
    )
      throw notice(
        "Choose the matching repository at the exact base commit with a clean working tree.",
      );
    await git(["apply", "--check", "-"], patch);
  };
  try {
    await check();
    const confirm = await Electron.dialog.showMessageBox({
      type: "question",
      buttons: ["Cancel", "Apply patch"],
      cancelId: 0,
      defaultId: 0,
      message: "Apply the reviewed patch to " + repository + "?",
      detail: cwd + "\n" + revision + "\nSHA-256 " + digest(patch),
    });
    if (confirm.response !== 1) return { notice: "Cancelled" };
    await check();
    await git(["apply", "-"], patch);
    return { notice: "Applied to " + cwd + ". Review the local changes before committing." };
  } catch (error) {
    if (isNotice(error)) throw error;
    throw notice(
      "Could not verify or apply the patch. Check local Git status and the base revision.",
    );
  }
}

const active = new Set<string>();
async function readProfiles(file: string): Promise<Profile[]> {
  if (!Electron.safeStorage.isEncryptionAvailable())
    throw notice("Windows encrypted storage is unavailable.");
  try {
    const data = await NodeFSP.readFile(file);
    return JSON.parse(Electron.safeStorage.decryptString(data)) as Profile[];
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return [{ ...standard, tasks: [] }];
    throw notice("Could not open encrypted Cloud profiles.");
  }
}

let writes = Promise.resolve();
function update(file: string, edit: (profiles: Profile[]) => void) {
  const write = writes.then(async () => {
    const profiles = await readProfiles(file);
    edit(profiles);
    const tmp = file + "." + NodeCrypto.randomUUID();
    try {
      await NodeFSP.writeFile(tmp, Electron.safeStorage.encryptString(JSON.stringify(profiles)), {
        flag: "wx",
      });
      await NodeFSP.rename(tmp, file);
    } finally {
      await NodeFSP.rm(tmp, { force: true });
    }
  });
  writes = write.catch(() => {});
  return write;
}

async function execute(
  file: string,
  home: string,
  input: HarnessyRequest,
): Promise<HarnessyResult> {
  const profiles = await readProfiles(file);
  const { action, profile, task, sha } = input;
  if (action === "list") return { profiles: profiles.map(({ id, name }) => ({ id, name })) };
  if (action === "save") {
    let name = input.name?.trim() ?? "";
    const credential = input.credential?.trim() ?? "";
    const id = NodeCrypto.randomUUID();
    let entry: Profile;
    if (profile === "vps") {
      const grant = credential.startsWith("hi_")
        ? (await post<{ token: string }>(credential, { action: "redeem" })).token
        : credential;
      if (!/^hc_[a-zA-Z0-9_-]{43}$/.test(grant)) throw notice("Invalid device token.");
      const snapshot = await post<Snapshot>(grant, { action: "sync" });
      name = "VPS · " + snapshot.repository;
      entry = { id, name, grant, tasks: [] };
    } else {
      if (!name || name.length > 60 || !credential)
        throw notice("Enter a name and Codex Cloud environment ID.");
      codexCloudArguments(credential);
      name = "Codex · " + name;
      entry = { id, name, environment: credential, tasks: [] };
    }
    await update(file, (rows) => {
      if (rows.some((row) => row.name === name))
        throw notice("This name is already saved. Forget the previous connection first.");
      rows.push(entry);
    });
    return { profiles: [{ id, name }] };
  }
  const selected = profiles.find((row) => row.id === profile);
  if (!selected) throw notice("Choose a saved environment.");
  if (action === "forget" && profile !== "default") {
    await update(file, (rows) => {
      const i = rows.findIndex((row) => row.id === profile);
      if (i > 0) rows.splice(i, 1);
    });
    return { notice: "Removed from this PC. Revoke VPS access on the gateway separately." };
  }
  const text = input.text?.trim() ?? "";
  if (action === "send" && (!text || text.length > 32000))
    throw notice("Check your message length.");
  const grant = selected.grant;
  if (!grant) {
    if (action === "sync") return { tasks: selected.tasks };
    if (action !== "send" || (task && !selected.tasks.some((row) => row.id === task)))
      throw notice("Unknown Cloud chat.");
    const cli = NodePath.join(
      home,
      "AppData/Roaming/npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    );
    await NodeFSP.access(cli).catch(() => {
      throw notice("Install the Windows Codex CLI with npm and sign in first.");
    });
    const args = codexCloudArguments(selected.environment, task);
    const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "harnessy-cli-"));
    const output = await run(cli, args, cwd, text, home).finally(() =>
      NodeFSP.rmdir(cwd).catch(() => {}),
    );
    const turn = readCloudTurn(output, task);
    await update(file, (rows) => {
      const row = rows.find((p) => p.id === profile);
      if (!row) throw notice(unsure);
      const previous = row.tasks.find((t) => t.id === turn.id);
      const answer = ((previous?.answer ?? "") + "\n\n› " + text + "\n\n" + turn.answer)
        .trim()
        .slice(-64000);
      row.tasks = [
        { id: turn.id, title: previous?.title ?? text.slice(0, 100), answer, status: "completed" },
        ...row.tasks.filter((t) => t.id !== turn.id),
      ].slice(0, 20);
    });
    return { notice: turn.id };
  }
  if (action === "head") {
    const { revision } = await post<{ revision: string }>(grant, { action });
    if (!/^[a-f0-9]{40}$/.test(revision)) throw notice("Invalid base commit.");
    return { revision };
  }
  if (action === "send") {
    if (!input.paths?.length || !input.request || !input.revision)
      throw notice("Select files and refresh the base commit.");
    await post(grant, {
      action: "submit",
      paths: input.paths,
      revision: input.revision,
      instruction: text,
      request: input.request,
      ...(input.account ? { account: input.account } : {}),
    });
    return { notice: "Queued" };
  }
  const data = await post<Snapshot>(grant, { action: "sync" });
  if (selected.name !== "VPS · " + data.repository)
    throw notice("Repository changed. Reconnect the project.");
  if (action === "sync") {
    return {
      files: data.files,
      maxFiles: data.max_files,
      accounts: (data.accounts ?? []).map((a) => ({
        name: a.name,
        available: a.available === true,
      })),
      canPublish: data.can_publish,
      tasks: data.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        revision: t.revision,
        decision: t.decision ?? "",
        account: t.account ?? "",
        publication: t.publication ?? "",
        pr_number: t.pr_number ?? 0,
        patch_sha256: t.patch_sha256 ?? "",
      })),
    };
  }
  const match = data.tasks.find((t) => t.id === task);
  if (!task || !match || !sha || match.patch_sha256 !== sha)
    throw notice("Refresh the task and review the current patch.");
  const preview = await post<{ patch: string; id: string; sha: string; decision: string | null }>(
    grant,
    { action: "preview", id: task },
  );
  if (preview.id !== task || preview.sha !== sha || digest(preview.patch) !== sha)
    throw notice("Patch verification failed.");
  if (action === "preview") return { patch: preview.patch, sha, decision: preview.decision ?? "" };
  if (action === "review" && (text === "approved" || text === "rejected")) {
    await post(grant, { action, id: task, sha, decision: text });
    return { decision: text };
  }
  if (preview.decision !== "approved") throw notice("Approve this patch first.");
  if (action === "apply") return applyPatch(data.repository, match.revision, preview.patch);
  if (action === "publish" && data.can_publish) {
    const confirm = await Electron.dialog.showMessageBox({
      type: "question",
      buttons: ["Cancel", "Create draft"],
      defaultId: 0,
      cancelId: 0,
      message: "Create a draft pull request in " + data.repository + "?",
      detail: "SHA-256 " + sha,
    });
    if (confirm.response !== 1) return { notice: "Cancelled" };
    await post(grant, { action, id: task, sha });
    return { notice: "Publication queued" };
  }
  throw notice("Unavailable action.");
}

export async function manageEnvironment(
  directory: string,
  home: string,
  input: HarnessyRequest,
): Promise<HarnessyResult> {
  const lock = input.action !== "list" && input.action !== "sync";
  if (lock && active.has(input.profile))
    return { error: "An action is already running in this environment." };
  if (lock) active.add(input.profile);
  try {
    return await execute(NodePath.join(directory, "harnessy-cloud.bin"), home, input);
  } catch (error) {
    return {
      error: isNotice(error) ? error.message : lock ? unsure : "Check your Cloud connection.",
    };
  } finally {
    if (lock) active.delete(input.profile);
  }
}
