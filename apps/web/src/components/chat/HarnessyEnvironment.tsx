import type { HarnessyRequest, HarnessyResult, ThreadToolOverrides } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, CloudIcon, GlobeIcon, MonitorIcon, ServerIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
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
  bridge,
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
  return (
    <div className="relative z-10 mx-auto w-full max-w-(--chat-content-max-width) pb-1 text-xs">
      <div className="flex min-w-0 items-center gap-2">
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
          <MenuTrigger
            disabled={disabled || pending}
            render={<ComposerControl size="xs" className="max-w-[68%]" />}
          >
            <Icon />
            <span className="sr-only">{gt("Environment")}</span>
            <span className="truncate">{remote?.name ?? label}</span>
            <ChevronDownIcon />
          </MenuTrigger>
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
        {!remote && site && (
          <span
            className={site === live ? "font-medium text-destructive" : "text-muted-foreground"}
          >
            {site === live ? gt("abdom.me · Live changes possible") : "dev.abdom.me"} · {"MCP"}
          </span>
        )}
        {!remote && sites && !site && (
          <span className="text-muted-foreground">
            {switches?.[dev] === false && switches[live] === false
              ? gt("WordPress off")
              : gt("Project tools")}
          </span>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {remote && bridge && (
        <CloudComposer
          key={remote.id}
          profile={remote}
          bridge={bridge}
          select={pick}
          localRoots={localRoots}
          readDraft={readDraft}
          handoff={handoff}
        />
      )}
    </div>
  );
}

function CloudComposer({
  profile,
  bridge,
  select,
  readDraft,
  localRoots,
  handoff,
}: Pick<Props, "select" | "readDraft" | "handoff" | "localRoots"> & {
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
  const [task, setTask] = useState("");
  const [revision, setRevision] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [account, setAccount] = useState("");
  const [local, setLocal] = useState<HarnessyResult | null>(null);
  const [preview, setPreview] = useState<HarnessyResult>({});
  const lastRequest = useRef({ payload: "", request: "" });
  const current = data.tasks?.find((row) => row.id === task);
  const vps = data.files !== undefined;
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

  async function act(action: HarnessyRequest["action"], decision?: string) {
    if (busy) return;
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
        setNotice(result.error);
        return;
      }
      if (action === "save") {
        select(result.profiles?.[0] ?? null);
        return;
      }
      if (action === "forget") {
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
      if (action === "send") {
        setText("");
        lastRequest.current = { payload: "", request: "" };
        setTask(vps ? "" : (result.notice ?? ""));
      }
      if (action !== "send" || vps) setNotice(result.notice ?? "");

      const next =
        action === "sync" ? result : await bridge({ action: "sync", profile: profile.id });
      setPreview({});
      if (next.error) setNotice(next.error);
      else setData(next);
    } catch {
      setNotice(gt("Check Cloud history before trying again."));
    } finally {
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
  return (
    <div
      className="mt-1 max-h-[48dvh] space-y-2 overflow-auto rounded-2xl border bg-card p-3 shadow-sm"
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
            <div className="space-y-2">
              {current.answer && (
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
                <Button size="xs" disabled={busy} onClick={() => void act("prepareLocal")}>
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
                <p className="text-muted-foreground">
                  {gt("Uses your Windows Codex sign-in. Only the message below is sent.")}
                </p>
              )}
              <Textarea
                rows={3}
                disabled={busy}
                aria-label={gt("Cloud message")}
                value={text}
                placeholder={current ? gt("Continue this Cloud chat…") : gt("Describe the task…")}
                onChange={(e) => setText(e.target.value)}
              />
              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy || !!text}
                  onClick={() => setText(readDraft())}
                >
                  {gt("Copy local draft text")}
                </Button>
                <Button
                  size="xs"
                  disabled={busy || !text.trim() || (vps && (!revision || !paths.length))}
                  onClick={() => void act("send")}
                >
                  {vps ? gt("Queue on VPS") : gt("Send to Codex Cloud")}
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {(busy || notice) && (
        <p role="status" className="wrap-anywhere">
          {busy ? gt("Working…") : notice}
        </p>
      )}
    </div>
  );
}
