import { ComposerSurface } from "./ComposerSurface";
import type {
  HarnessyCloudTurn,
  HarnessyRequest,
  HarnessyResult,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  ChevronDownIcon,
  CloudIcon,
  GlobeIcon,
  MonitorIcon,
  ServerIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Textarea } from "../ui/textarea";
import { ComposerControl } from "./ComposerControl";

type Bridge = (input: HarnessyRequest) => Promise<HarnessyResult>;
type Profile = { id: string; name: string };
const shaLabel = "SHA-256";
const dev = "dev_abdom_me";
const live = "abdo_mohamed";
const defaultProfile = { id: "default", name: "Codex Cloud" };

function siteTools(tools: ThreadToolOverrides | undefined, site: string) {
  const servers = { ...tools?.mcpServers };
  if (site === "defaults") {
    delete servers[dev];
    delete servers[live];
  } else {
    servers[dev] = site === dev;
    servers[live] = site === live;
  }
  return { ...tools, mcpServers: servers };
}

interface Props {
  footer?: HTMLDivElement | null;
  thread?:
    | {
        turns: readonly HarnessyCloudTurn[];
        refresh: () => void;
        syncLocal: (() => Promise<boolean>) | undefined;
        start: (
          prompt: string,
          profile: Profile,
        ) => { key: string; finish: (turn?: HarnessyCloudTurn) => Promise<boolean> };
      }
    | undefined;
  bridge: Bridge | undefined;
  tools: ThreadToolOverrides | undefined;
  servers: Readonly<Record<string, { enabled: boolean }>>;
  disabled: boolean;
  remote: Profile | null;
  select: (profile: Profile | null) => void;
  setTools: (tools: ThreadToolOverrides) => Promise<boolean>;
  localRoots: () => readonly string[];
  readDraft: () => string;
  handoff: (text: string) => void;
}

export function HarnessyEnvironment({
  footer,
  bridge,
  thread,
  tools,
  servers,
  disabled,
  remote,
  select,
  setTools,
  readDraft,
  localRoots,
  handoff,
}: Props) {
  const gt = useGT();
  const [sending, setSending] = useState(false);
  const last = thread?.turns.at(-1);
  const [profiles, setProfiles] = useState<readonly Profile[]>([defaultProfile]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const switches = tools?.mcpServers;
  const site =
    switches?.[live] === true && switches[dev] === false
      ? live
      : switches?.[dev] === true && switches[live] === false
        ? dev
        : null;
  const sites = servers[dev]?.enabled || servers[live]?.enabled || site;
  if (!sites && !bridge) return null;
  const chooseSite = async (name: string) => {
    setPending(true);
    setError("");
    try {
      if (await setTools(siteTools(tools, name))) select(null);
      else setError(gt("Could not switch site. Check the connection."));
    } finally {
      setPending(false);
    }
  };
  const pick = (profile: Profile | null) => {
    setError("");
    select(profile);
  };
  const label =
    site === live ? gt("WordPress · Live") : site === dev ? gt("WordPress · Dev") : gt("Local");
  const Icon = remote ? CloudIcon : site ? GlobeIcon : MonitorIcon;
  const status = site
    ? (site === live ? gt("abdom.me · Live changes possible") : "dev.abdom.me") + " · MCP"
    : switches?.[dev] === false && switches[live] === false
      ? gt("WordPress off")
      : gt("Project tools");
  const controls = (
    <>
      <Menu
        onOpenChange={(open) => {
          if (open && bridge)
            void bridge({ action: "list", profile: "" })
              .then((result) => {
                if (result.profiles) setProfiles(result.profiles);
                setError(result.error ?? "");
              })
              .catch(() => setError(gt("Could not load saved environments.")));
        }}
      >
        <SharedTooltipTrigger
          label={remote?.name ?? (sites ? label + " · " + status : label)}
          render={
            <MenuTrigger
              disabled={disabled || pending || sending}
              render={
                <ComposerControl
                  size="xs"
                  className={
                    site === live && !remote
                      ? "max-w-full font-medium text-destructive"
                      : "max-w-full"
                  }
                />
              }
            />
          }
        >
          <Icon />
          <span className="sr-only">{gt("Environment")}</span>
          <span
            className={
              footer && !site ? "truncate @max-[360px]/composer-surface:sr-only" : "truncate"
            }
          >
            {remote?.name ?? label}
          </span>
          <ChevronDownIcon />
        </SharedTooltipTrigger>
        <MenuPopup align="start" side="top" width="content">
          {remote && (
            <MenuItem onClick={() => pick(null)}>
              <MonitorIcon />
              {gt("Return to chat")} · {label}
            </MenuItem>
          )}
          <MenuItem onClick={() => (sites ? void chooseSite("local") : pick(null))}>
            <MonitorIcon />
            {gt("Local")}
          </MenuItem>
          {sites && (
            <>
              {servers[dev]?.enabled && (
                <MenuItem onClick={() => void chooseSite(dev)}>
                  <GlobeIcon />
                  {gt("WordPress · Dev")} · {"dev.abdom.me"}
                </MenuItem>
              )}
              {servers[live]?.enabled && (
                <MenuItem onClick={() => void chooseSite(live)}>
                  <GlobeIcon />
                  {gt("WordPress · Live")} · {"abdom.me"}
                </MenuItem>
              )}
              {(switches?.[dev] !== undefined || switches?.[live] !== undefined) && (
                <MenuItem onClick={() => void chooseSite("defaults")}>
                  {gt("Restore project tools")}
                </MenuItem>
              )}
            </>
          )}
          {bridge && (
            <>
              <MenuSeparator />
              {profiles.map((profile) => (
                <MenuItem key={profile.id} onClick={() => pick(profile)}>
                  <CloudIcon />
                  <span className="max-w-64 truncate">{profile.name}</span>
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem onClick={() => pick({ id: "codex", name: gt("Add Codex environment") })}>
                <CloudIcon />
                {gt("Add Codex environment")}
              </MenuItem>
              <MenuItem onClick={() => pick({ id: "vps", name: gt("Connect VPS project") })}>
                <ServerIcon />
                {gt("Connect VPS project")}
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      {!remote && sites && (
        <span
          className={
            site === live
              ? "truncate font-medium text-destructive @max-[530px]/composer-surface:sr-only"
              : "truncate text-muted-foreground @max-[530px]/composer-surface:sr-only"
          }
        >
          {status}
        </span>
      )}
      {!remote && last && bridge && (
        <SharedTooltipTrigger
          label={gt("Resume Cloud")}
          render={
            <Button
              variant="ghost"
              size="xs"
              disabled={disabled || pending}
              onClick={() => pick({ id: last.profile, name: last.name })}
            />
          }
        >
          <CloudIcon />
          <span className="@max-[630px]/composer-surface:sr-only">{gt("Resume Cloud")}</span>
        </SharedTooltipTrigger>
      )}
    </>
  );
  return (
    <>
      {footer && createPortal(controls, footer)}
      <div className="relative z-10 mx-auto w-full max-w-(--chat-content-max-width) text-xs empty:hidden">
        {thread?.syncLocal && bridge && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            {gt("Some Cloud messages are only on this PC.")}
            <Button
              variant="outline"
              size="xs"
              disabled={disabled || pending || sending}
              onClick={async () => {
                setPending(true);
                setError("");
                try {
                  if (!(await thread.syncLocal?.()))
                    setError(gt("Sync failed. Retry without resending to Codex."));
                } finally {
                  setPending(false);
                }
              }}
            >
              {gt("Sync to this thread")}
            </Button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {remote && bridge && (
          <CloudComposer
            key={remote.id}
            profile={remote}
            thread={thread}
            onSending={setSending}
            onHistoryError={setError}
            disabled={disabled || pending}
            bridge={bridge}
            select={pick}
            localRoots={localRoots}
            readDraft={readDraft}
            handoff={handoff}
          />
        )}
        {!footer && <div className="flex min-w-0 items-center gap-1 pt-1">{controls}</div>}
      </div>
    </>
  );
}

function CloudComposer({
  profile,
  thread,
  onSending,
  onHistoryError,
  disabled,
  bridge,
  select,
  readDraft,
  localRoots,
  handoff,
}: Pick<Props, "select" | "readDraft" | "handoff" | "localRoots" | "thread" | "disabled"> & {
  onSending: (sending: boolean) => void;
  onHistoryError: (message: string) => void;
  profile: Profile;
  bridge: Bridge;
}) {
  const gt = useGT();
  const adding = profile.id === "codex" || profile.id === "vps";
  const [name, setName] = useState("");
  const [credential, setCredential] = useState("");
  const [data, setData] = useState<HarnessyResult>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(!adding);
  const [forget, setForget] = useState(false);
  const [text, setText] = useState("");
  const [selection, setTask] = useState<string | null>(null);
  const linked = thread?.turns.findLast((turn) => turn.profile === profile.id);
  const task = selection ?? linked?.task ?? "";
  const [limits, setLimits] = useState<HarnessyResult & { checked?: number }>({});
  const [uncertain, setUncertain] = useState(false);
  const submitted = useRef(false);
  const [refreshCount, refreshQuota] = useState(0);
  const [revision, setRevision] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [account, setAccount] = useState("");
  const [local, setLocal] = useState<HarnessyResult | null>(null);
  const [preview, setPreview] = useState<HarnessyResult>({});
  const lastRequest = useRef({ payload: "", request: "" });
  const current = data.tasks?.find((row) => row.id === task);
  const vps = data.files !== undefined;
  const direct = !!data.tasks && !vps;
  const checking = direct && limits.checked !== refreshCount;
  const inTimeline =
    !!current &&
    thread?.turns.some((turn) => turn.task === current.id && turn.profile === profile.id);
  const connectionFailed = gt("Connection failed.");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the encrypted desktop history or gateway when a profile opens.
  useEffect(() => {
    if (adding) return;
    let active = true;
    void bridge({ action: "sync", profile: profile.id })
      .then((result) => {
        if (active) {
          setData(result);
          setNotice(result.error ?? "");
        }
      })
      .catch(() => {
        if (active) setNotice(connectionFailed);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [adding, bridge, profile.id, connectionFailed]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Only direct profiles use the Windows CLI account. Check again in Electron before dispatch.
  useEffect(() => {
    if (!direct) return;
    let active = true;
    void bridge({ action: "quota", profile: profile.id })
      .then((result) => {
        if (active) setLimits({ ...result, checked: refreshCount });
      })
      .catch(() => {
        if (active) setLimits({ error: connectionFailed, checked: refreshCount });
      });
    return () => {
      active = false;
    };
  }, [bridge, profile.id, direct, refreshCount, connectionFailed]);
  const cannotSend =
    disabled ||
    busy ||
    !text.trim() ||
    (vps ? !revision || !paths.length : checking || !!limits.error || limits.blocked || uncertain);
  async function act(action: HarnessyRequest["action"], decision?: string) {
    if (busy || submitted.current || (action === "send" && cannotSend)) return;
    const sending = action === "send";
    const session = sending && !vps ? thread?.start(text, profile) : undefined;
    if (sending) {
      submitted.current = true;
      onSending(true);
    }
    let completed = false;
    setBusy(true);
    setNotice("");
    const payload = JSON.stringify([text, revision, paths, account]);
    if (action === "send" && vps && lastRequest.current.payload !== payload)
      lastRequest.current = { payload, request: randomUUID().replaceAll("-", "") };
    try {
      const result = await bridge({
        action,
        profile: profile.id,
        ...(action === "save" ? { name, credential } : {}),
        ...(action === "send"
          ? {
              text,
              ...(session ? { threadKey: session.key } : {}),
              ...(vps ? { paths, revision, account, request: lastRequest.current.request } : {}),
            }
          : {}),
        ...(action === "prepareLocal" ? { roots: localRoots() } : {}),
        ...(action === "applyLocal" && local?.reviewId && local.directory
          ? { reviewId: local.reviewId, directory: local.directory }
          : {}),
        ...(task ? { task } : {}),
        ...(current?.patch_sha256 ? { sha: current.patch_sha256 } : {}),
        ...(decision ? { text: decision } : {}),
      });
      if (action === "prepareLocal" || action === "chooseLocal" || action === "applyLocal") {
        if (result.error || result.applied || result.reviewId) setLocal(result);
        else setNotice(result.notice ?? "");
        return;
      }
      if (result.error) {
        if (result.blocked) setLimits({ ...result, checked: refreshCount });
        if (result.uncertain) {
          setUncertain(true);
          refreshQuota((n) => n + 1);
        }
        setNotice(result.blocked ? "" : result.error);
        return;
      }
      if (action === "save") {
        select(result.profiles?.[0] ?? null);
        return;
      }
      if (action === "forget") {
        thread?.refresh();
        select(null);
        return;
      }
      if (action === "head") {
        setRevision(result.revision ?? "");
        return;
      }
      if (action === "preview") {
        setPreview(result);
        return;
      }
      if (action === "sync") {
        refreshQuota((n) => n + 1);
        thread?.refresh();
      }
      if (action === "send") {
        completed = true;
        setText("");
        lastRequest.current = { payload: "", request: "" };
        setTask(vps ? "" : (result.notice ?? ""));
      }
      if (session) {
        if (!(await session.finish(result.turns?.[0])))
          onHistoryError(gt("Saved on this PC. Could not sync to the thread. Do not resend."));
        refreshQuota((n) => n + 1);
      }
      if (action !== "send" || vps) setNotice(result.notice ?? "");

      const next =
        action === "sync" ? result : await bridge({ action: "sync", profile: profile.id });
      setPreview({});
      if (next.error) setNotice(next.error);
      else setData(next);
    } catch {
      if (sending && !vps) setUncertain(true);
      setNotice(gt("Check Cloud history before trying again."));
    } finally {
      if (!completed && session) await session.finish();
      if (sending) {
        onSending(false);
        submitted.current = false;
      }
      setBusy(false);
    }
  }
  if (local) {
    return (
      <div
        className="mt-1 max-h-[52dvh] space-y-3 overflow-auto rounded-2xl border bg-card p-3 shadow-sm"
        aria-busy={busy}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{gt("Continue on this PC")}</strong>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setLocal(null);
              setNotice("");
            }}
          >
            {gt("Back to Cloud")}
          </Button>
        </div>
        {local.error && (
          <p role="alert" className="wrap-anywhere text-destructive">
            {local.error}
          </p>
        )}
        {local.applied && (
          <p role="status" className="wrap-anywhere">
            {local.notice}
          </p>
        )}
        {local.reviewId && (
          <>
            <div className="space-y-1 wrap-anywhere">
              <p className="font-medium">
                {local.repository} · {local.directory}
              </p>
              <p className="font-mono text-muted-foreground">{local.revision}</p>
            </div>
            <pre
              className="max-h-[24dvh] overflow-auto rounded-lg bg-muted p-2 font-mono"
              dir="ltr"
            >
              {Array.from(
                (local.patch ?? "").matchAll(/[^\n]*\n|[^\n]+$/g),
                ({ 0: line, index: offset }) => (
                  <span
                    key={offset}
                    className={
                      line.startsWith("+")
                        ? "text-diff-addition-foreground"
                        : line.startsWith("-")
                          ? "text-destructive"
                          : undefined
                    }
                  >
                    {line}
                  </span>
                ),
              )}
            </pre>
            <p className="font-mono text-muted-foreground wrap-anywhere">
              {shaLabel} {local.sha}
            </p>
          </>
        )}
        {!local.applied && local.repository && (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void act("chooseLocal")}
            >
              {gt("Choose another folder")}
            </Button>
            {local.reviewId && (
              <Button size="xs" disabled={busy} onClick={() => void act("applyLocal")}>
                {gt("Apply locally")}
              </Button>
            )}
          </div>
        )}
        {(notice || busy) && <p role="status">{busy ? gt("Working…") : notice}</p>}
      </div>
    );
  }
  const approved = preview.decision === "approved";
  const body = (
    <div
      className="relative z-10 max-h-[48dvh] space-y-2 overflow-auto rounded-2xl p-3"
      aria-busy={busy}
    >
      {adding ? (
        <div className="space-y-2">
          {profile.id === "codex" ? (
            <>
              <Input
                aria-label={gt("Environment name")}
                placeholder={gt("Environment name")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <Button
                size="xs"
                variant="ghost"
                onClick={() =>
                  void window.desktopBridge?.openExternal(
                    "https://chatgpt.com/settings/codex-cloud",
                  )
                }
              >
                {gt("Open Codex Cloud settings")}
              </Button>
            </>
          ) : (
            <p>
              {"harnessy.abdom.me"} · {gt("Saved encrypted on this PC")}
            </p>
          )}
          <Input
            type={profile.id === "vps" ? "password" : "text"}
            autoComplete="off"
            aria-label={gt("Connection details")}
            placeholder={
              profile.id === "codex" ? gt("Codex environment ID") : gt("Invitation or device token")
            }
            value={credential}
            onChange={(e) => setCredential(e.target.value)}
          />
          <Button size="xs" disabled={busy || !credential.trim()} onClick={() => void act("save")}>
            {gt("Connect")}
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Menu>
              <MenuTrigger
                disabled={busy}
                render={<ComposerControl size="xs" className="max-w-[60%]" />}
              >
                <span className="truncate">{current?.title ?? gt("New task")}</span>
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup side="top" align="start" width="content">
                <MenuItem
                  onClick={() => {
                    setNotice("");
                    setTask("");
                    setPreview({});
                  }}
                >
                  {gt("New task")}
                </MenuItem>
                {data.tasks?.map((t) => (
                  <MenuItem
                    key={t.id}
                    onClick={() => {
                      setTask(t.id);
                      setPreview({});
                    }}
                  >
                    <span className="max-w-64 truncate">{t.title}</span> · {t.status}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
            <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act("sync")}>
              {gt("Refresh")}
            </Button>
            {profile.id !== "default" && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => (forget ? void act("forget") : setForget(true))}
              >
                {forget ? gt("Confirm removal from PC") : gt("Forget")}
              </Button>
            )}
          </div>
          {current && (
            <div className={vps ? "space-y-2" : "flex flex-wrap items-center gap-2"}>
              {current.answer && !inTimeline && (
                <div className="max-h-48 overflow-auto whitespace-pre-wrap text-sm wrap-anywhere">
                  {current.answer}
                </div>
              )}
              {vps && (
                <p className="wrap-anywhere">
                  {[
                    current.status,
                    current.account,
                    current.revision,
                    current.decision,
                    current.publication,
                    current.pr_number ? "#" + current.pr_number : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {current.patch_sha256 && current.status === "ready" && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act("preview")}
                >
                  {gt("View patch")}
                </Button>
              )}
              {preview.patch && preview.sha === current.patch_sha256 && (
                <>
                  <pre className="max-h-44 overflow-auto rounded-lg bg-muted p-2">
                    {preview.patch}
                  </pre>
                  <p className="font-mono wrap-anywhere">
                    {shaLabel} {preview.sha}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {!preview.decision && (
                      <>
                        <Button
                          size="xs"
                          disabled={busy}
                          onClick={() => void act("review", "approved")}
                        >
                          {gt("Approve patch")}
                        </Button>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void act("review", "rejected")}
                        >
                          {gt("Reject")}
                        </Button>
                      </>
                    )}
                    {approved && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void act("prepareLocal")}
                      >
                        {gt("Continue on this PC")}
                      </Button>
                    )}
                    {approved && data.canPublish && !current.publication && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void act("publish")}
                      >
                        {gt("Create draft PR")}
                      </Button>
                    )}
                  </div>
                </>
              )}
              {current.answer && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void act("prepareLocal")}
                >
                  {gt("Continue on this PC")}
                </Button>
              )}
              {(current.answer || preview.patch) && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    handoff(
                      [profile.name, current.revision, current.answer ?? preview.patch]
                        .filter(Boolean)
                        .join("\n\n"),
                    )
                  }
                >
                  {gt("Continue in local draft")}
                </Button>
              )}
            </div>
          )}
          {data.tasks && (!vps || !current) && (
            <>
              {vps ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void act("head")}
                    >
                      {gt("Get latest commit")}
                    </Button>
                    <code className="wrap-anywhere">{revision}</code>
                    {!!data.accounts?.length && (
                      <Menu>
                        <MenuTrigger disabled={busy} render={<ComposerControl size="xs" />}>
                          {account || gt("Automatic account")}
                          <ChevronDownIcon />
                        </MenuTrigger>
                        <MenuPopup>
                          <MenuItem onClick={() => setAccount("")}>
                            {gt("Automatic account")}
                          </MenuItem>
                          {data.accounts.map((a) => (
                            <MenuItem
                              key={a.name}
                              disabled={!a.available}
                              onClick={() => setAccount(a.name)}
                            >
                              {a.name}
                            </MenuItem>
                          ))}
                        </MenuPopup>
                      </Menu>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {data.files?.map((path) => (
                      <label className="flex items-center gap-1 wrap-anywhere" key={path}>
                        <input
                          type="checkbox"
                          checked={paths.includes(path)}
                          disabled={
                            busy || (!paths.includes(path) && paths.length >= (data.maxFiles ?? 1))
                          }
                          onChange={(e) =>
                            setPaths(
                              e.target.checked ? [...paths, path] : paths.filter((p) => p !== path),
                            )
                          }
                        />
                        {path}
                      </label>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <p
                    role={limits.error || limits.blocked ? "alert" : undefined}
                    className={
                      limits.error || limits.blocked
                        ? "text-destructive wrap-anywhere"
                        : "text-muted-foreground wrap-anywhere"
                    }
                  >
                    {checking
                      ? gt("Checking Codex usage…")
                      : (limits.error ??
                        limits.quota ??
                        gt("Uses your Windows Codex sign-in. Only the message below is sent."))}
                  </p>
                  {thread && (
                    <p className="text-muted-foreground">
                      {gt(
                        "Only this message goes to Codex. The exchange syncs to everyone with thread access.",
                      )}
                    </p>
                  )}
                </>
              )}
              <div className="text-sm">
                <Textarea
                  unstyled={!vps}
                  rows={2}
                  onKeyDown={(e) => {
                    if (!vps && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!e.repeat && !cannotSend) void act("send");
                    }
                  }}
                  disabled={busy}
                  aria-label={gt("Cloud message")}
                  value={text}
                  placeholder={current ? gt("Continue this Cloud chat…") : gt("Describe the task…")}
                  onChange={(e) => setText(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy || !!text}
                  onClick={() => setText(readDraft())}
                >
                  {gt("Copy local draft text")}
                </Button>
                <Button size="xs" disabled={cannotSend} onClick={() => void act("send")}>
                  {!vps && <ArrowUpIcon />}
                  {vps ? gt("Queue on VPS") : gt("Send to Codex Cloud")}
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {uncertain && (
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setUncertain(false);
            setNotice("");
          }}
        >
          {gt("I checked Cloud history")}
        </Button>
      )}
      {(busy || notice) && (
        <p role="status" className="wrap-anywhere">
          {busy ? gt("Working…") : notice}
        </p>
      )}
    </div>
  );
  return (
    <ComposerSurface.Shell>
      <ComposerSurface.Host>
        <ComposerSurface.Main>{body}</ComposerSurface.Main>
      </ComposerSurface.Host>
    </ComposerSurface.Shell>
  );
}
