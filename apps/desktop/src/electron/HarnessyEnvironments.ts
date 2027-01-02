// @effect-diagnostics nodeBuiltinImport:off -- Electron safeStorage uses Buffers and the signed-in CLI needs piped stdin and JSONL stdout.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Electron from "electron";
import type {
  HarnessyCloudModel,
  HarnessyCloudTurn,
  HarnessyRequest,
  HarnessyResult,
} from "@t3tools/contracts";

const endpoint = "https://harnessy.abdom.me/harnessy-cloud/v1";
const CLOUD_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]);
const DEFAULT_CLOUD_MODELS: readonly HarnessyCloudModel[] = [
  {
    id: "gpt-6.3-astra",
    name: "GPT-6.3-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
    defaultEffort: "low",
  },
  {
    id: "gpt-6.2-astra",
    name: "GPT-6.2-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    defaultEffort: "low",
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    defaultEffort: "medium",
  },
  {
    id: "gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    defaultEffort: "low",
  },
  {
    id: "gpt-6.1-sol",
    name: "GPT-6.1-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    defaultEffort: "medium",
  },
  {
    id: "gpt-6-astra",
    name: "GPT-6-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    defaultEffort: "low",
  },
  {
    id: "gpt-6-sol",
    name: "GPT-6-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    defaultEffort: "medium",
  },
  {
    id: "gpt-6-luna",
    name: "GPT-6-Luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "medium",
  },
  {
    id: "gpt-5.6-luna",
    name: "GPT-5.6-Luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "medium",
  },
];
type Conversation = {
  id: string;
  title: string;
  status: string;
  answer: string;
  replyLength?: number;
  turns?: Array<HarnessyCloudTurn & { threadKey: string }>;
};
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
  models?: Array<{
    id: string;
    name: string;
    efforts: string[];
    default_effort?: string;
  }>;
  accounts?: { name: string; available: boolean }[];
  can_publish: boolean;
  tasks: Array<
    Conversation & {
      created?: number;
      path?: string;
      revision: string;
      decision: string | null;
      publication: string | null;
      account: string | null;
      model?: string | null;
      effort?: string | null;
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
const unsure =
  "Cloud delivery could not be confirmed. Check Codex Cloud history before sending again. No automatic retry.";
const quotaUnknown =
  "Could not verify usage for the Windows Codex sign-in. Check your connection and CLI login, then refresh. Nothing sent.";
const loginRequired = "Sign in to the Windows Codex CLI with ChatGPT, then refresh. Nothing sent.";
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

export function codexCloudArguments(
  environment?: string,
  thread?: string,
  model?: string,
  effort?: string,
) {
  if (thread && !uuid.test(thread)) throw notice("Unknown Cloud chat.");
  if (environment && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(environment))
    throw notice("Enter the saved Codex environment ID.");
  if (model && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(model))
    throw notice("Choose a valid Codex model.");
  if (effort && !CLOUD_EFFORTS.has(effort)) throw notice("Choose a valid reasoning effort.");
  return [
    "exec",
    ...(thread ? ["resume"] : []),
    "--cloud",
    "--json",
    "--ignore-user-config",
    "--skip-git-repo-check",
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
    ...(thread ? [thread] : environment ? ["--env", environment] : []),
    "-",
  ];
}

type WindowLimit = { usedPercent?: number; windowDurationMins?: number; resetsAt?: number };
type QuotaResponse = {
  ordinaryUsageAllowed?: boolean;
  rateLimits?: {
    primary?: WindowLimit | null;
    secondary?: WindowLimit | null;
    rateLimitReachedType?: string | null;
  };
};
export function describeCloudQuota(response: QuotaResponse) {
  const limits = response.rateLimits;
  const windows = [limits?.primary, limits?.secondary].filter(
    (value): value is WindowLimit =>
      typeof value?.usedPercent === "number" &&
      Number.isFinite(value.usedPercent) &&
      value.usedPercent >= 0,
  );
  const reason = limits?.rateLimitReachedType;
  const exhausted = windows.some((w) => Number(w.usedPercent) >= 100);
  if (typeof response.ordinaryUsageAllowed !== "boolean" && !reason && !exhausted)
    throw notice(quotaUnknown);
  const blocked =
    response.ordinaryUsageAllowed === false ||
    !!reason ||
    (exhausted && response.ordinaryUsageAllowed !== true);
  const detail = windows.map((w) => {
    const mins = w.windowDurationMins;
    const label =
      mins === 10080
        ? "7d"
        : mins && mins % 60 === 0
          ? mins / 60 + "h"
          : mins
            ? mins + "m"
            : "Usage";
    const reset =
      w.resetsAt && Number.isFinite(w.resetsAt)
        ? new Intl.DateTimeFormat(undefined, {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          }).format(w.resetsAt * 1000)
        : "";
    return label + " " + w.usedPercent + "% used" + (reset ? " · resets " + reset : "");
  });
  const status =
    reason === "workspace_owner_credits_depleted"
      ? "Workspace credits depleted. Contact the workspace owner."
      : blocked
        ? "Codex usage is unavailable. Check your plan and limits."
        : exhausted
          ? "Included quota used. Additional usage may consume credits."
          : "";
  return { blocked, quota: ["Windows Codex", ...detail, status].filter(Boolean).join(" · ") };
}

function windowsEnv(home: string) {
  return {
    SystemRoot: "C:/Windows",
    USERPROFILE: home,
    APPDATA: NodePath.join(home, "AppData/Roaming"),
    LOCALAPPDATA: NodePath.join(home, "AppData/Local"),
    TEMP: NodeOS.tmpdir(),
    TMP: NodeOS.tmpdir(),
    CODEX_HOME: NodePath.join(home, ".codex"),
  };
}

type RawModelListItem = {
  id?: string;
  model?: string;
  displayName?: string;
  name?: string;
  hidden?: boolean;
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: Array<string | { reasoningEffort?: string }>;
};

function normalizeCodexModels(
  items: readonly RawModelListItem[] | undefined,
): HarnessyCloudModel[] {
  const models: HarnessyCloudModel[] = [];
  for (const item of items ?? []) {
    if (item.hidden) continue;
    const id = (item.id ?? item.model ?? "").trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)) continue;
    const efforts = (item.supportedReasoningEfforts ?? [])
      .map((entry) => (typeof entry === "string" ? entry : (entry.reasoningEffort ?? "")))
      .filter((effort) => CLOUD_EFFORTS.has(effort));
    const defaultEffort =
      item.defaultReasoningEffort && CLOUD_EFFORTS.has(item.defaultReasoningEffort)
        ? item.defaultReasoningEffort
        : undefined;
    models.push({
      id,
      name: (item.displayName ?? item.name ?? id).trim() || id,
      efforts,
      ...(defaultEffort ? { defaultEffort } : {}),
    });
  }
  return models.length ? models : [...DEFAULT_CLOUD_MODELS];
}

function checkCloudQuota(cli: string, home: string, cwd: string) {
  return new Promise<
    ReturnType<typeof describeCloudQuota> & { models: readonly HarnessyCloudModel[] }
  >((resolve, reject) => {
    const child = NodeChildProcess.spawn(cli, ["app-server", "--stdio"], {
      cwd,
      env: windowsEnv(home),
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 15000,
    });
    let buffer = "",
      finished = false,
      initialized = false;
    let quotaResult: ReturnType<typeof describeCloudQuota> | undefined;
    let modelsResult: readonly HarnessyCloudModel[] | undefined;
    function finish(
      value?: ReturnType<typeof describeCloudQuota> & { models: readonly HarnessyCloudModel[] },
      message = quotaUnknown,
    ) {
      if (finished) return;
      finished = true;
      child.stdin.end();
      if (value) resolve(value);
      else reject(notice(message));
    }
    function tryResolve() {
      if (quotaResult && modelsResult) {
        finish({ ...quotaResult, models: modelsResult });
      }
    }
    function send(method: string, params: object, id?: number) {
      child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    }
    child.once("error", () => finish());
    child.once("close", () =>
      quotaResult
        ? finish({ ...quotaResult, models: modelsResult ?? DEFAULT_CLOUD_MODELS })
        : finish(),
    );
    child.stdin.on("error", () => finish());
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (part: string) => {
      if (finished) return;
      buffer += part;
      if (buffer.length > 1048576) return finish();
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim() || finished) continue;
        try {
          const msg = JSON.parse(line) as {
            id?: number;
            error?: { message?: string };
            result?: QuotaResponse & {
              data?: RawModelListItem[];
              models?: RawModelListItem[];
            };
          };
          if (msg.id !== 1 && msg.id !== 2 && msg.id !== 3) continue;
          if (msg.id === 3) {
            modelsResult = msg.error
              ? DEFAULT_CLOUD_MODELS
              : normalizeCodexModels(msg.result?.data ?? msg.result?.models);
            tryResolve();
            continue;
          }
          if (msg.error)
            return finish(
              undefined,
              /authenticat|sign.in|not logged|login required|401/i.test(msg.error.message ?? "")
                ? loginRequired
                : quotaUnknown,
            );
          if (msg.id === 1 && !initialized) {
            initialized = true;
            send("initialized", {});
            send("account/rateLimits/read", {}, 2);
            send("model/list", {}, 3);
          } else if (msg.id === 2 && initialized && msg.result) {
            quotaResult = describeCloudQuota(msg.result);
            tryResolve();
          }
        } catch {
          return finish();
        }
      }
    });
    send(
      "initialize",
      {
        clientInfo: { name: "harnessy_cloud", version: "1.0.0" },
        capabilities: { experimentalApi: true },
      },
      1,
    );
  });
}

export function cloudFailure(raw: string) {
  if (/workspace_owner_credits_depleted|workspace credits (?:are )?depleted/i.test(raw))
    return "Workspace credits depleted. Contact the workspace owner.";
  if (/usage_limit_reached|usage limit|rate.limit|quota exceeded|429 Too Many Requests/i.test(raw))
    return "Codex usage limit reached. Refresh to check reset times.";
  if (/unauthorized|not logged|sign.in required|401 Unauthorized/i.test(raw))
    return "Windows Codex sign-in expired. Sign in again.";
  if (/permission.denied|RpcStatus \{ code: 7|403 Forbidden/i.test(raw))
    return "Access denied. Check the Windows account, workspace and Cloud environment.";
  return "";
}

function run(file: string, args: string[], cwd: string, input = "", home?: string) {
  return new Promise<string>((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      file,
      args,
      {
        cwd,
        ...(home ? { env: windowsEnv(home) } : {}),
        windowsHide: true,
        timeout: 900000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error && home)
          reject(notice([cloudFailure(stdout + "\n" + stderr), unsure].filter(Boolean).join(" ")));
        else if (error) reject(new Error());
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
    if (event.type === "turn.failed" || event.type === "error")
      throw notice([cloudFailure(line), unsure].filter(Boolean).join(" "));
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

type LocalPatch = { repository: string; revision: string; patch: string };

function directPatch(conversation: Conversation): LocalPatch {
  // Old profiles stored the prompt and reply in one transcript. Never reuse an older turn's patch.
  const latest = conversation.answer.split("\n\n› ").at(-1) ?? "";
  const turn = latest.replace(/\r\n/g, "\n");
  const split = turn.indexOf("\n\n");
  const response =
    conversation.replyLength === undefined
      ? split < 0
        ? ""
        : turn.slice(split + 2)
      : conversation.answer.slice(-conversation.replyLength).replace(/\r\n/g, "\n");
  const hint =
    "Ask Codex for one unified Git diff between BEGIN_PATCH and END_PATCH lines, with a separate Repository: owner/repo line and the full 40-character base commit.";
  if (!response || conversation.replyLength === 0) throw notice(hint);
  const marked = Array.from(response.matchAll(/^BEGIN_PATCH[ \t]*\n([\s\S]*?)^END_PATCH[ \t]*$/gm));
  const fenced = Array.from(
    response.matchAll(/^\x60{3}(?:diff|patch)[ \t]*\n([\s\S]*?)^\x60{3}[ \t]*$/gm),
  );
  const body =
    marked[0]?.[1] ?? fenced[0]?.[1] ?? (response.startsWith("diff --git ") ? response : "");
  if (
    !body ||
    marked.length + fenced.length > 1 ||
    !body.startsWith("diff --git ") ||
    response.split(/^diff --git /m).length !== body.split(/^diff --git /m).length
  )
    throw notice(hint);
  const patch = body.endsWith("\n") ? body : body + "\n";
  const context = turn.replace(body, "");
  const revisions = new Set(
    Array.from(context.matchAll(/\b[0-9a-f]{40}\b/gi), (m) => m[0].toLowerCase()),
  );
  // An explicit repository label disambiguates paths such as src/index.ts in the request.
  const labels = Array.from(context.matchAll(/^(?:repository|repo):[ \t]*(.+)$/gim), (m) => m[1]);
  const repositoryText = labels.length ? labels.join("\n") : context;
  const repos = new Set(
    Array.from(
      repositoryText.matchAll(
        /(?:^|[\s\x60(<]|github\.com[/:])([a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100})(?=$|[\s\x60)>:,]|\/(?:commit|tree|blob)\/)/gim,
      ),
      (m) =>
        m[1]!
          .replace(/\.$/, "")
          .replace(/\.git$/i, "")
          .toLowerCase(),
    ).filter((name) => !/^\d+\/\d+$/.test(name)),
  );
  const [repository] = repos;
  const [revision] = revisions;
  if (!repository || !revision || repos.size !== 1 || revisions.size !== 1) throw notice(hint);
  if (
    /[\x00\r\u202a-\u202e\u2066-\u2069]|^(?:GIT binary patch|Binary files |rename |copy |old mode |new mode |(?:new file|deleted file) mode (?!100(?:644|755)))/m.test(
      patch,
    )
  )
    throw notice(
      "Only ordinary text file changes are supported. Review this response in a local draft.",
    );
  return { repository, revision, patch };
}

function gitAt(cwd: string, args: string[], input?: string) {
  return run(
    "C:/Program Files/Git/cmd/git.exe",
    [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=NUL",
      "-c",
      "apply.whitespace=nowarn",
      ...args,
    ],
    cwd,
    input,
  );
}

async function matchesRepository(cwd: string, repository: string) {
  if (!/^[a-z]:[\\/]/i.test(cwd)) return false;
  await NodeFSP.access(NodePath.join(cwd, ".git"));
  const remote = (await gitAt(cwd, ["config", "--get", "remote.origin.url"]))
    .trim()
    .replace(/\.git$/i, "")
    .toLowerCase();
  return (
    ["https://github.com/", "git@github.com:", "ssh://git@github.com/"].some(
      (prefix) => remote === prefix + repository.toLowerCase(),
    ) && !(await gitAt(cwd, ["rev-parse", "--show-prefix"])).trim()
  );
}

async function findCheckout(roots: readonly string[], repository: string, revision: string) {
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const path of roots.slice(0, 64)) {
    if (!/^[a-z]:[\\/]/i.test(path)) continue;
    try {
      const root = await NodeFSP.realpath(path);
      const key = root.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (
        (await matchesRepository(root, repository)) &&
        (await gitAt(root, ["rev-parse", "HEAD"])).trim() === revision
      )
        matches.push(root);
      if (matches.length > 1) return undefined;
    } catch {
      continue;
    }
  }
  return matches[0];
}

async function localHandoff(
  input: HarnessyRequest,
  { repository, revision, patch }: LocalPatch,
): Promise<HarnessyResult> {
  const preparing = input.action === "prepareLocal" || input.action === "chooseLocal";
  let target =
    input.action === "prepareLocal"
      ? await findCheckout(input.roots ?? [], repository, revision)
      : input.action === "applyLocal"
        ? input.directory
        : undefined;
  if (!target && input.action !== "applyLocal") {
    const folder = await Electron.dialog.showOpenDialog({
      title: "Select the local checkout of " + repository,
      properties: ["openDirectory"],
    });
    if (folder.canceled || !folder.filePaths[0]) return { notice: "Cancelled" };
    target = folder.filePaths[0];
  }
  if (!target || !/^[a-z]:[\\/]/i.test(target))
    throw notice("Choose a local Git checkout on this PC.");
  const cwd = await NodeFSP.realpath(target).catch(() => {
    throw notice("This checkout is no longer available.");
  });
  const sha = digest(patch);
  const reviewId = digest(
    JSON.stringify([input.profile, input.task, repository, revision, sha, cwd]),
  );
  if (input.action === "applyLocal" && input.reviewId !== reviewId)
    throw notice("The target or patch changed. Preview it again.");
  const git = (args: string[], body?: string) => gitAt(cwd, args, body);
  const check = async () => {
    if (!(await matchesRepository(cwd, repository).catch(() => false)))
      throw notice("Choose the repository with GitHub origin " + repository + ".");
    const head = (await git(["rev-parse", "HEAD"])).trim();
    if (head !== revision)
      throw notice("Base commit mismatch. Expected " + revision + " but found " + head + ".");
    if ((await git(["status", "--porcelain", "--untracked-files=normal"])).trim())
      throw notice("Choose a clean working tree. Your local edits were left untouched.");
    const stats = await git(["apply", "--numstat", "-z", "-"], patch);
    if (!stats || stats.split("\0").some((line) => line && !/^\d+\t\d+\t[^\t\r\n]+$/.test(line)))
      throw notice("Only text patches can be applied here.");
    const paths = stats
      .split("\0")
      .filter(Boolean)
      .map((line) => line.split("\t")[2]!);
    const eols = await git(["--literal-pathspecs", "ls-files", "--eol", "-z", "--", ...paths]);
    // Git for Windows can otherwise rewrite an entire LF checkout when core.autocrlf is true.
    const formats = new Set(
      eols
        .split("\0")
        .map((row) => row.match(/^i\/lf\s+w\/(lf|crlf|mixed)\s+attr\/\s*\t/)?.[1])
        .filter(Boolean),
    );
    if (formats.has("mixed") || formats.size > 1)
      throw notice("The target files have mixed line endings. Review this patch manually.");
    const args = formats.size
      ? ["-c", formats.has("lf") ? "core.autocrlf=false" : "core.autocrlf=true"]
      : [];
    await git([...args, "apply", "--check", "--index", "-"], patch);
    return args;
  };
  try {
    await check();
    if (preparing) return { directory: cwd, repository, revision, sha, reviewId, patch };
    const confirm = await Electron.dialog.showMessageBox({
      type: "question",
      buttons: ["Cancel", "Apply patch"],
      cancelId: 0,
      defaultId: 0,
      message: "Apply the reviewed patch to " + repository + "?",
      detail: cwd + "\n" + revision + "\nSHA-256 " + sha + "\nChanges will stay uncommitted.",
    });
    if (confirm.response !== 1) return { notice: "Cancelled" };
    const args = await check();
    await git([...args, "apply", "-"], patch);
    return {
      applied: true,
      notice: "Applied to " + cwd + ". Review the local changes before committing.",
    };
  } catch (error) {
    return {
      repository,
      error: isNotice(error)
        ? error.message
        : "Could not verify or apply the patch. Check Git for Windows, local Git status and patch conflicts.",
    };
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

// Navigating unrelated local chats should not decrypt every saved Cloud transcript.
const threadIndex = new Map<string, Set<string>>();
function rememberThreads(file: string, profiles: Profile[]) {
  threadIndex.set(
    file,
    new Set(
      profiles.flatMap((p) =>
        p.tasks.flatMap((t) => (t.turns ?? []).map((turn) => turn.threadKey)),
      ),
    ),
  );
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
      rememberThreads(file, profiles);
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
  const { action, profile, task, sha } = input;
  if (
    action === "history" &&
    input.threadKey &&
    threadIndex.get(file)?.has(input.threadKey) === false
  )
    return { turns: [] };
  const profiles = await readProfiles(file);
  if (!threadIndex.has(file)) rememberThreads(file, profiles);
  if (action === "ackHistory") {
    if (!input.threadKey || !input.turnId) throw notice("Choose a thread and Cloud turn.");
    await update(file, (rows) => {
      for (const row of rows) {
        for (const conversation of row.tasks) {
          const turns = conversation.turns;
          const index =
            turns?.findIndex(
              (turn) => turn.threadKey === input.threadKey && turn.id === input.turnId,
            ) ?? -1;
          if (turns && index >= 0) {
            turns[index] = { ...turns[index]!, synced: true };
            return;
          }
        }
      }
      throw notice("Cloud turn no longer available.");
    });
    return {};
  }
  if (action === "history") {
    if (!input.threadKey) throw notice("Choose a thread.");
    const turns = profiles
      .flatMap((p) =>
        p.tasks.flatMap((t) =>
          (t.turns ?? []).filter((turn) => turn.threadKey === input.threadKey),
        ),
      )
      .sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    return { turns };
  }
  if (action === "list")
    return {
      profiles: profiles.map(({ id, name, grant }) => ({
        id,
        name,
        kind: grant ? ("vps" as const) : ("codex" as const),
        ...(grant ? { repository: name.replace(/^VPS · /, "") } : {}),
      })),
    };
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
    return {
      profiles: [
        {
          id,
          name,
          kind: profile === "vps" ? ("vps" as const) : ("codex" as const),
          ...(profile === "vps" ? { repository: name.replace(/^VPS · /, "") } : {}),
        },
      ],
    };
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
  const isLocal =
    input.action === "prepareLocal" ||
    input.action === "chooseLocal" ||
    input.action === "applyLocal";
  const grant = selected.grant;
  if (!grant) {
    if (action === "sync")
      return {
        models: [...DEFAULT_CLOUD_MODELS],
        supportsOptions: true,
        tasks: selected.tasks.map(({ id, title, answer, status }) => ({
          id,
          title,
          answer,
          status,
        })),
      };
    if (isLocal) {
      const chat = selected.tasks.find((row) => row.id === task);
      if (!chat || chat.status !== "completed") throw notice("Select a completed Cloud task.");
      return localHandoff(input, directPatch(chat));
    }
    if (
      (action !== "send" && action !== "quota") ||
      (task && !selected.tasks.some((row) => row.id === task))
    )
      throw notice("Unknown Cloud chat.");
    const cli = NodePath.join(
      home,
      "AppData/Roaming/npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    );
    await NodeFSP.access(cli).catch(() => {
      throw notice("Install the Windows Codex CLI with npm and sign in first.");
    });
    const usage = await checkCloudQuota(cli, home, NodeOS.tmpdir());
    if (action === "quota") return { ...usage, supportsOptions: true };
    if (usage.blocked) return { ...usage, error: usage.quota + " Nothing sent." };
    const args = codexCloudArguments(selected.environment, task, input.model, input.effort);
    const cwd = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "harnessy-cli-"));
    const createdAt = DateTime.formatIso(DateTime.nowUnsafe());
    let turn: ReturnType<typeof readCloudTurn>;
    try {
      turn = readCloudTurn(await run(cli, args, cwd, text, home), task);
    } catch (error) {
      return { ...usage, uncertain: true, error: isNotice(error) ? error.message : unsure };
    } finally {
      await NodeFSP.rmdir(cwd).catch(() => {});
    }
    const saved = input.threadKey
      ? {
          threadKey: input.threadKey,
          id: NodeCrypto.randomUUID(),
          task: turn.id,
          profile,
          name: selected.name,
          createdAt,
          prompt: text,
          reply: turn.answer.slice(-64000),
        }
      : undefined;
    try {
      await update(file, (rows) => {
        const row = rows.find((p) => p.id === profile);
        if (!row) throw notice(unsure);
        const previous = row.tasks.find((t) => t.id === turn.id);
        const answer = ((previous?.answer ?? "") + "\n\n› " + text + "\n\n" + turn.answer)
          .trim()
          .slice(-64000);
        row.tasks = [
          {
            id: turn.id,
            title: previous?.title ?? text.slice(0, 100),
            answer,
            replyLength: turn.answer.trimEnd().length,
            turns: saved ? [...(previous?.turns ?? []), saved].slice(-30) : (previous?.turns ?? []),
            status: "completed",
          },
          ...row.tasks.filter((t) => t.id !== turn.id),
        ].slice(0, 20);
      });
    } catch {
      return {
        uncertain: true,
        error:
          "Codex completed the task but Windows could not save it. Check Cloud history. Do not resend.",
      };
    }
    return { notice: turn.id, ...(saved ? { turns: [saved] } : {}) };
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
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
    });
    return { notice: "Queued" };
  }
  const data = await post<Snapshot>(grant, { action: "sync" });
  if (selected.name !== "VPS · " + data.repository)
    throw notice("Repository changed. Reconnect the project.");
  if (action === "sync") {
    const models = (data.models ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      efforts: m.efforts,
      ...(m.default_effort ? { defaultEffort: m.default_effort } : {}),
    }));
    return {
      repository: data.repository,
      files: data.files,
      maxFiles: data.max_files,
      models: models.length ? models : [...DEFAULT_CLOUD_MODELS],
      supportsOptions: models.length > 0,
      accounts: (data.accounts ?? []).map((a) => ({
        name: a.name,
        available: a.available === true,
      })),
      canPublish: data.can_publish,
      tasks: data.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        ...(typeof t.created === "number" ? { created: t.created } : {}),
        ...(t.path ? { path: t.path } : {}),
        revision: t.revision,
        decision: t.decision ?? "",
        account: t.account ?? "",
        ...(t.model ? { model: t.model } : {}),
        ...(t.effort ? { effort: t.effort } : {}),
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
  if (isLocal || action === "apply")
    return localHandoff(input, {
      repository: data.repository,
      revision: match.revision,
      patch: preview.patch,
    });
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
  const lock = !["list", "sync", "history", "quota"].includes(input.action);
  if (lock && active.has(input.profile))
    return { error: "An action is already running in this environment." };
  if (lock) active.add(input.profile);
  try {
    return await execute(NodePath.join(directory, "harnessy-cloud.bin"), home, input);
  } catch (error) {
    return {
      error: isNotice(error)
        ? error.message
        : input.action === "quota"
          ? quotaUnknown
          : lock
            ? unsure
            : "Check your Cloud connection.",
    };
  } finally {
    if (lock) active.delete(input.profile);
  }
}
