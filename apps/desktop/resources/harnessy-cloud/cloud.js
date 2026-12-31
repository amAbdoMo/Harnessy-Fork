/** Private, single-project client. Keep the grant and pending requests in memory only. */
const labels = {
  title: ["Cloud", "云端"],
  local: ["Local", "本地"],
  connect: ["Connect", "连接"],
  disconnect: ["Disconnect", "断开连接"],
  origin: ["Gateway HTTPS address", "网关 HTTPS 地址"],
  token: ["Device token or invitation code", "设备令牌或邀请码"],
  help: [
    "Use your private gateway and a token for this device. Closing this view clears your sign-in.",
    "使用私有网关和本设备的令牌。关闭此页面后将清除登录信息。",
  ],
  auth: ["Check the HTTPS address and device token.", "请检查 HTTPS 地址和设备令牌。"],
  git_error: [
    "Check the read-only GitHub connection and refresh the commit.",
    "请检查 GitHub 只读连接并刷新提交。",
  ],
  conflict: ["Already reviewed. Refresh to see the decision.", "已完成审核。请刷新查看结果。"],
  error: [
    "The gateway declined the request. Refresh and check project access or queue capacity.",
    "网关拒绝了请求。请刷新并检查项目权限或队列容量。",
  ],
  network: [
    "Could not verify the response. Check the connection and refresh.",
    "无法验证响应。请检查连接并刷新。",
  ],
  unknown: [
    "Delivery unclear. Refresh and check history before sending again.",
    "发送状态未知。再次发送前，请刷新并查看历史记录。",
  ],
  resolve: ["Get latest commit", "获取最新提交"],
  draft: ["Describe the change", "描述所需更改"],
  send: ["Run in Codex Cloud", "在 Codex Cloud 中运行"],
  notice: [
    "Selected files and instructions will be sent to Codex Cloud. No automatic commits or pushes.",
    "所选文件和指令将发送至 Codex Cloud。不会自动提交或推送。",
  ],
  history: ["Recent tasks", "最近的任务"],
  empty: ["No tasks yet", "暂无任务"],
  refresh: ["Refresh", "刷新"],
  cancel: ["Cancel", "取消"],
  preview: ["View patch", "查看补丁"],
  back: ["Back to tasks", "返回任务列表"],
  review: [
    "Your decision is final for this patch. Approval allows export. It does not change GitHub.",
    "此补丁的审核结果无法更改。通过后可导出，不会更改 GitHub。",
  ],
  approve: ["Approve", "通过"],
  reject: ["Reject", "拒绝"],
  export: ["Save patch", "保存补丁"],
  queued: ["Queued", "已排队"],
  fetching: ["Fetching file", "正在获取文件"],
  requesting: ["Running in Codex Cloud", "正在 Codex Cloud 中运行"],
  verifying: ["Verifying patch", "正在验证补丁"],
  failed: ["Failed", "失败"],
  cancelled: ["Cancelled", "已取消"],
  uncertain: ["Outcome unknown · Check Codex before retrying", "结果未知 · 重试前请检查 Codex"],
  ready: ["Ready for review", "待审核"],
  approved: ["Approved", "已通过"],
  declined: ["Rejected", "已拒绝"],
  file: ["Source files", "源文件"],
  selected: ["selected", "已选择"],
  publish: ["Create draft pull request", "创建草稿拉取请求"],
  create: ["Create draft", "创建草稿"],
  warning: [
    "This will commit the approved changes on a new branch and open a draft PR. GitHub workflows may run. The default branch stays unchanged.",
    "将在新分支提交已批准的更改并创建草稿拉取请求，可能会触发 GitHub 工作流。默认分支不会更改。",
  ],
  pending: ["Waiting to publish", "等待发布"],
  publishing: ["Creating draft…", "正在创建草稿…"],
  prUnknown: [
    "Check GitHub before taking further action. Publication outcome unknown.",
    "发布结果未知，请先查看 GitHub。",
  ],
  prFailed: ["Could not prepare draft", "无法准备草稿"],
  expired: [
    "Invitation expired or already used. Request a new code.",
    "邀请码已过期或已使用，请申请新码。",
  ],
  account: ["Codex account", "Codex 账号"],
  auto: ["Automatic", "自动选择"],
  route: ["Use the first available account below", "按顺序选择用量低于以下阈值的可用账号"],
  pin: ["Use this account only. Stop at", "仅使用此账号。达到以下阈值时停止"],
  checking: ["Checking usage…", "正在检查用量…"],
  unavailable: ["Usage unavailable", "无法获取用量"],
  blocked: ["Unavailable", "不可用"],
  checked: ["Checked", "检查时间"],
  used: ["used", "已使用"],
  resets: ["Resets", "重置时间"],
  window: ["Quota", "配额"],
  no_available_account: [
    "No account has verified capacity. Check usage and sign-in.",
    "没有用量符合条件的账号。请检查用量和登录状态。",
  ],
  account_unavailable: [
    "Selected account unavailable. Check its usage or sign-in.",
    "所选账号不可用。请检查用量或登录状态。",
  ],
  newtask: ["New task", "新任务"],
};
const language = new URL(location.href).searchParams.get("lang") === "zh-CN" ? 1 : 0;
document.documentElement.lang = language ? "zh-CN" : "en";
const text = (key) => labels[key]?.[language] ?? key;
const get = (selector) => document.querySelector(selector);
for (const node of document.querySelectorAll("[data-label]"))
  node.textContent = text(node.dataset.label);

let repository;
let threshold;
let canPublish = false;
let maxFiles = 1;
const selectedFiles = () =>
  Array.from(document.querySelectorAll("#files input:checked"), (node) => node.value);
const publishing = (task) => ["pending", "publishing"].includes(task.publication);
function publicationLabel(task) {
  switch (task.publication) {
    case "created":
      return "https://github.com/" + repository + "/pull/" + task.pr_number;
    case "failed":
      return text("prFailed") + " · " + task.pr_error;
    case "uncertain":
      return text("prUnknown") + " harnessy/" + task.id;
    case "pending":
    case "publishing":
      return text(task.publication);
    default:
      return "";
  }
}
let endpoint;
let token;
let busy = false;
let uncertain = false;
let active = false;
let revision = "";
let preview;
let pending;
let timer;
let request;

function renderControls() {
  get("progress").hidden = !busy;
  const count = selectedFiles().length;
  get("#count").textContent = count + " / " + maxFiles + " " + text("selected");
  for (const field of document.querySelectorAll("input, button, select, textarea")) {
    field.disabled = busy && field.id !== "disconnect" && !(field.id === "draft" && !sending);
    if (field.type === "checkbox" && !field.checked && count >= maxFiles && maxFiles > 1)
      field.disabled = true;
    if (uncertain && field.matches("#approve, #reject, .cancel, #publish, #create"))
      field.disabled = true;
  }
  const draft = get("#draft").value;
  get("#send").disabled =
    busy ||
    uncertain ||
    !count ||
    count > maxFiles ||
    !revision ||
    !draft.trim() ||
    new TextEncoder().encode(draft).length > 4096;
}

function report(message) {
  get("#error").textContent = message;
  get("#error").hidden = !message;
}

class Refused extends Error {}

async function post(action, fields = {}) {
  const response = await fetch(endpoint, {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(22000)]),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...fields }),
  });
  if (response.status === 401) throw new Refused(text(action === "redeem" ? "expired" : "auth"));
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 524288) {
      await reader.cancel();
      throw new Error();
    }
    raw += decoder.decode(value, { stream: true });
  }
  const data = JSON.parse(raw + decoder.decode());
  if (response.status === 400) {
    if (["github_unavailable", "refresh_revision"].includes(data.error))
      throw new Refused(text("git_error"));
    throw new Refused(text(data.error === "review_conflict" ? "conflict" : "error"));
  }
  if (!response.ok) throw new Error();
  return data;
}

let sending = false;
async function run(operation, mutation = false) {
  if (busy || (mutation && uncertain)) return;
  clearTimeout(timer);
  busy = true;
  sending = mutation;
  request = new AbortController();
  report("");
  renderControls();
  try {
    await operation();
    if (mutation) {
      mutation = false;
      await sync();
    }
    if ((active || threshold) && (!preview || publishing(preview.task)) && !uncertain) {
      timer = setTimeout(() => run(sync), active ? 5000 : 60000);
    }
  } catch (error) {
    if (get("#connected").hidden) token = undefined;
    if (mutation && !(error instanceof Refused)) uncertain = true;
    report(
      uncertain ? text("unknown") : error instanceof Refused ? error.message : text("network"),
    );
  } finally {
    busy = false;
    sending = false;
    renderControls();
  }
}

function element(tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function routingHint() {
  get("#routing").textContent =
    text(get("#account").value ? "pin" : "route") + " " + threshold + "%";
}

get("#account").onchange = routingHint;

function windowLabel(minutes) {
  if (!minutes) return text("window");
  const [value, unit] =
    minutes % 1440 === 0
      ? [minutes / 1440, "day"]
      : minutes % 60 === 0
        ? [minutes / 60, "hour"]
        : [minutes, "minute"];
  return new Intl.NumberFormat(document.documentElement.lang, {
    style: "unit",
    unit,
    unitDisplay: "narrow",
  }).format(value);
}

function usageRow(profile) {
  const row = element("div", "");
  row.append(element("strong", profile.name));
  const status = profile.pending
    ? "checking"
    : !profile.windows?.length
      ? "unavailable"
      : !profile.available
        ? "blocked"
        : "";
  if (status) row.append(element("span", text(status)));
  if (!profile.pending && !profile.available) row.className = "unavailable";
  if (profile.checked)
    row.append(
      element(
        "small",
        text("checked") +
          " " +
          new Date(profile.checked * 1000).toLocaleTimeString(document.documentElement.lang),
      ),
    );
  for (const { used, minutes, reset } of profile.windows || []) {
    const label = windowLabel(minutes) + " · " + used + "% " + text("used");
    const line = element("div", "");
    line.append(element("span", label));
    const bar = document.createElement("meter");
    bar.max = 100;
    bar.high = threshold - 1;
    bar.optimum = 0;
    bar.value = used;
    bar.setAttribute("aria-label", label);
    line.append(bar);
    if (reset)
      line.append(
        element(
          "span",
          text("resets") +
            " " +
            new Date(reset * 1000).toLocaleString(document.documentElement.lang, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
        ),
      );
    row.append(line);
  }
  return row;
}

function renderAccounts(data) {
  const profiles = data.accounts || [];
  get("#profiles").hidden = !profiles.length;
  threshold = profiles.length ? data.threshold : undefined;
  const select = get("#account");
  if (!profiles.length) return;
  if (!select.options.length) {
    select.add(new Option(text("auto"), ""));
    for (const { name } of profiles) select.add(new Option(name, name));
  }
  routingHint();
  get("#usage").replaceChildren(...profiles.map(usageRow));
}

function taskRow(task) {
  const row = document.createElement("div");
  const status = task.decision === "rejected" ? "declined" : task.decision || task.status;
  row.append(
    element("b", text(status)),
    element("strong", task.title),
    element(
      "small",
      task.path.split(",").join(", ") +
        " · " +
        task.revision.slice(0, 12) +
        " · " +
        new Date(task.created * 1000).toLocaleString(document.documentElement.lang),
    ),
  );
  if (task.account || task.requested)
    row.append(element("small", text("account") + " · " + (task.account || task.requested)));
  if (task.publication) row.append(element("small", publicationLabel(task)));
  if (task.reason) row.append(element("small", text(task.reason)));
  if (["queued", "fetching"].includes(task.status)) {
    const cancel = element("button", text("cancel"));
    cancel.className = "cancel";
    cancel.onclick = () => run(() => post("cancel", { id: task.id }), true);
    row.append(cancel);
  }
  if (task.status === "ready") {
    const button = element("button", text("preview"));
    button.onclick = () =>
      run(async () => {
        const data = await post("preview", { id: task.id });
        const bytes = new TextEncoder().encode(data.patch);
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const sha = Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join("");
        if (data.id !== task.id || sha !== task.patch_sha256 || sha !== data.sha) throw new Error();
        showPreview({ ...data, task });
        get("#back").focus();
      });
    row.append(button);
  }
  return row;
}

function showPreview(data) {
  preview = data;
  get("article").hidden = !data;
  get(".columns").hidden = Boolean(data);
  get("#patch").textContent = data?.patch ?? "";
  if (!data) return;
  get("#subject").textContent = data.task.title;
  get("#commit").textContent = data.task.path.split(",").join(", ") + " @ " + data.task.revision;
  get("#checksum").textContent = "SHA-256 " + data.sha;
  get("#decision").textContent = text(
    data.decision === "rejected" ? "declined" : data.decision || "review",
  );
  get("#approve").hidden = get("#reject").hidden = Boolean(data.decision);
  get("#export").hidden = data.decision !== "approved";
  get("#publication").textContent = publicationLabel(data.task);
  get("#publish").hidden =
    !canPublish ||
    data.decision !== "approved" ||
    Boolean(data.task.publication && data.task.publication !== "failed");
}

async function sync() {
  const data = await post("sync");
  repository = data.repository;
  canPublish = data.can_publish === true;
  maxFiles = Math.min(data.max_files || 1, 8);
  renderAccounts(data);
  const rows = data.tasks.map(taskRow);
  if (rows.length === 0) rows.push(element("p", text("empty")));
  get("#tasks").replaceChildren(...rows);
  get("#repo").textContent = data.repository;
  const list = get("#files");
  if (!list.childElementCount) {
    data.files.forEach((file, i) => {
      const label = element("label", "");
      const box = document.createElement("input");
      box.type = maxFiles === 1 ? "radio" : "checkbox";
      box.name = "source";
      box.checked = i === 0;
      box.value = file;
      box.onchange = renderControls;
      label.append(box, element("span", file));
      list.append(label);
    });
  }
  if (preview) {
    const task = data.tasks.find(
      (item) => item.id === preview.id && item.patch_sha256 === preview.sha,
    );
    showPreview(task && { ...preview, task, decision: task.decision });
  }
  active =
    data.accounts?.some((profile) => profile.pending) ||
    data.tasks.some(
      (task) =>
        publishing(task) || ["queued", "fetching", "requesting", "verifying"].includes(task.status),
    );
  get("#login").hidden = true;
  get("#disconnect").hidden = get("#connected").hidden = false;
  uncertain = false;
}

get("#login").onsubmit = (event) => {
  event.preventDefault();
  const origin = get("#origin").value.trim();
  const secret = get("#token").value.trim();
  get("#token").value = "";
  if (
    !/^https:\/\/[A-Za-z0-9.-]+(:[0-9]+)?\/?$/u.test(origin) ||
    !URL.canParse(origin) ||
    !/^h[ci]_[a-zA-Z0-9_-]{43}$/u.test(secret)
  )
    return report(text("auth"));
  endpoint = new URL("/harnessy-cloud/v1", origin).href;
  token = secret;
  void run(async () => {
    if (secret.startsWith("hi_")) {
      token = (await post("redeem")).token;
      if (!/^hc_[a-zA-Z0-9_-]{43}$/u.test(token)) throw new Error();
    }
    await sync();
  });
};
get("#disconnect").onclick = () => {
  token = undefined;
  request?.abort();
  clearTimeout(timer);
  location.reload();
};
get("#refresh").onclick = () => run(sync);
get("#back").onclick = () => {
  showPreview();
  void run(sync);
};
get("#draft").oninput = renderControls;
get("#resolve").onclick = () =>
  run(async () => {
    revision = "";
    get("#revision").textContent = "";
    const data = await post("head");
    if (!/^[a-f0-9]{40}$/u.test(data.revision)) throw new Error();
    revision = data.revision;
    get("#revision").textContent = revision.slice(0, 12);
    get("#revision").title = revision;
  });
get("#compose").onsubmit = (event) => {
  event.preventDefault();
  if (get("#send").disabled) return;
  void run(async () => {
    const paths = selectedFiles();
    const fields = {
      revision,
      instruction: get("#draft").value,
      ...(paths.length === 1 ? { path: paths[0] } : { paths }),
    };
    if (get("#account").value) fields.account = get("#account").value;
    const key = JSON.stringify(fields);
    if (pending?.key !== key) pending = { key, id: crypto.randomUUID().replaceAll("-", "") };
    const result = await post("submit", { ...fields, request: pending.id });
    if (!result.id) throw new Error();
    pending = undefined;
    get("#draft").value = "";
  }, true);
};
for (const [selector, decision] of [
  ["#approve", "approved"],
  ["#reject", "rejected"],
]) {
  get(selector).onclick = () =>
    run(async () => {
      const { id, sha } = preview;
      await post("review", { id, sha, decision });
      showPreview({ ...preview, decision });
    }, true);
}
get("#publish").onclick = () => {
  get("#destination").textContent = repository + " · harnessy/" + preview.id;
  get("#confirm").showModal();
};
get("#dismiss").onclick = () => get("#confirm").close();
get("#create").onclick = () => {
  get("#confirm").close();
  if (get("#publish").hidden || preview?.decision !== "approved") return;
  const { id, sha } = preview;
  void run(() => post("publish", { id, sha }), true);
};
get("#export").onclick = () => {
  if (preview?.decision !== "approved") return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([preview.patch], { type: "application/octet-stream" }));
  link.download = "harnessy-" + preview.sha.slice(0, 12) + ".diff";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
};
