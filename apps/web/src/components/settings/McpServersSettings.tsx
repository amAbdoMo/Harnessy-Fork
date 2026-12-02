import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  mcpServerTransportSummary,
  requiredScopesForServerSettingsPatch,
  type EnvironmentId,
  type McpServerCheck,
  type McpServerChecksResult,
  type McpServerConfig,
  type McpServerName,
  type McpServers,
  type ProjectId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import {
  formatMcpServersExportJson,
  mcpServerVariables,
  parseMcpServersImportJson,
  withMcpServerVariables,
} from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  LoaderCircleIcon,
  LockIcon,
  PlusIcon,
} from "lucide-react";
import { useState } from "react";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRelativeTimeState } from "../../hooks/useRelativeTimeState";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { McpServerEditor } from "./McpServerEditor";

const emptyChecks = Atom.make(AsyncResult.success<McpServerChecksResult>({ checks: [] }));
const statusTone = {
  ok: "success",
  error: "error",
  "needs-sign-in": "warning",
  "missing-variable": "error",
  testing: "info",
  unchecked: "secondary",
  disabled: "secondary",
} as const;
const statusDot = {
  ok: "bg-success",
  error: "bg-destructive",
  "needs-sign-in": "bg-warning",
  "missing-variable": "bg-destructive",
  testing: "bg-info",
  unchecked: "bg-muted-foreground",
  disabled: "bg-muted-foreground",
} as const;

export function McpServersSettings({
  environmentId,
  projectId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly label: string | undefined;
}) {
  const gt = useGT();
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const projectInput = projectId === undefined ? {} : { projectId };
  const supportsChecks = config?.environment.capabilities.mcpServerChecks === true;
  const canTest = supportsChecks && canOperate;
  const canEdit = canManage && (projectId === undefined || supportsChecks);
  const query =
    supportsChecks && canRead
      ? serverEnvironment.mcpServersChecks({ environmentId, input: projectInput })
      : emptyChecks;
  const result = useAtomValue(query);
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const check = useAtomCommand(serverEnvironment.mcpServersCheck);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [dialog, setDialog] = useState<
    { kind: "edit" | "remove"; name: string } | { kind: "add" | "import" | "copy" } | null
  >(null);
  const [saving, setSaving] = useState(false);
  const [writeError, setWriteError] = useState(false);

  if (!settings) return <p role="status">{gt("Loading MCP servers…")}</p>;
  const servers = resolveProjectSettings(settings, projectId ?? null).settings.mcpServers;
  const projectEntries =
    projectId === undefined ? undefined : settings.projectSettingsOverrides[projectId]?.mcpServers;
  const cached = result._tag === "Success" && !result.waiting ? result.value.checks : [];
  const checked = new Map(cached.map((entry) => [entry.name, entry]));
  const connected = cached.filter(
    (entry) => entry.state === "ok" && servers[entry.name]?.enabled,
  ).length;
  const edited = dialog?.kind === "edit" ? servers[dialog.name] : undefined;
  const test = async (name: McpServerName) => {
    if (
      !supportsChecks ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      pending.has(name)
    )
      return;
    setPending((current) => new Set([...current, name]));
    await check({ environmentId, input: { ...projectInput, name } }).finally(() => {
      setPending((current) => new Set([...current].filter((key) => key !== name)));
    });
  };
  const save = async (
    entries: Readonly<Record<string, McpServerConfig | { enabled: boolean } | "inherit" | null>>,
    mergeOnly = false,
  ) => {
    const patch: ServerSettingsPatch = {
      ...(projectId === undefined
        ? { mcpServers: entries as Readonly<Record<string, McpServerConfig | null>> }
        : { projectMcpServers: { [projectId]: entries } }),
      ...(mergeOnly ? { mcpServersMergeOnly: true } : {}),
    };
    if (
      saving ||
      !requiredScopesForServerSettingsPatch(patch).every((scope) =>
        readEnvironmentScope(environmentId, scope),
      )
    )
      return false;
    setSaving(true);
    setWriteError(false);
    return update({ environmentId, input: { patch } })
      .then((saved) => {
        setWriteError(saved._tag !== "Success");
        return saved._tag === "Success";
      })
      .finally(() => setSaving(false));
  };
  return (
    <section className="grid gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold tracking-tight">{gt("MCP Servers")}</h1>
          {label && <p className="text-sm font-medium">{label}</p>}
          <p className="text-sm text-muted-foreground">
            {gt("Connect external tools once and make them available in new sessions.")}
          </p>
          {supportsChecks && canRead && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {gt("{connected} connected · {checked} checked", {
                connected,
                checked: cached.length,
              })}
            </p>
          )}
        </div>
        {canEdit && (
          <Button onClick={() => setDialog({ kind: "add" })}>
            <PlusIcon />
            {projectId === undefined ? gt("Add server") : gt("Add project server")}
          </Button>
        )}
      </header>
      {writeError && (
        <p role="alert" className="text-sm text-destructive-foreground">
          {gt("Could not save the MCP server settings.")}
        </p>
      )}
      {Object.keys(servers).length === 0 && (
        <p className="rounded-lg border p-5 text-sm text-muted-foreground">
          {gt("No MCP servers are configured.")}
        </p>
      )}
      {Object.entries(servers).map(([name, server]) => {
        const owns = projectId === undefined || projectEntries?.[name]?.transport !== undefined;
        return (
          <McpServerCard
            key={name}
            name={name}
            server={server}
            check={checked.get(name)}
            testing={pending.has(name)}
            environmentId={environmentId}
            projectId={projectId}
            canTest={canTest}
            canEdit={canEdit && owns}
            canToggle={!saving && (owns ? canEdit : canWrite && supportsChecks)}
            onToggle={(enabled) =>
              void save({ [name]: owns ? { ...server, enabled } : { enabled } })
            }
            {...(!owns && projectEntries?.[name] && canWrite && supportsChecks
              ? { onInherit: () => void save({ [name]: "inherit" }) }
              : {})}
            onTest={() => void test(name)}
            onEdit={() => setDialog({ kind: "edit", name })}
            onRemove={() => setDialog({ kind: "remove", name })}
          />
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <h2 className="text-sm font-medium">{gt("MCP configuration")}</h2>
        <div className="flex flex-wrap gap-2">
          {canEdit && (
            <Button variant="outline" onClick={() => setDialog({ kind: "import" })}>
              {gt("Import JSON")}
            </Button>
          )}
          <Button variant="outline" onClick={() => setDialog({ kind: "copy" })}>
            {gt("Copy JSON")}
          </Button>
        </div>
      </div>
      {(dialog?.kind === "add" || dialog?.kind === "edit") && (
        <McpServerEditor
          name={dialog.kind === "edit" ? dialog.name : undefined}
          server={edited}
          existingNames={new Set(Object.keys(servers))}
          canTest={canTest}
          saving={saving}
          close={() => setDialog(null)}
          save={async (name, server, probe) => {
            const remove =
              dialog.kind === "edit" && dialog.name !== name ? { [dialog.name]: null } : {};
            if (await save({ ...remove, [name]: server })) {
              setDialog(null);
              if (probe) await test(name);
            }
          }}
        />
      )}
      {dialog?.kind === "remove" && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !saving) setDialog(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>
                {gt("Remove {server}?", { server: servers[dialog.name]?.label ?? dialog.name })}
              </DialogTitle>
              <DialogDescription>
                {gt("This removes the configuration and its saved authentication.")}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDialog(null)} disabled={saving}>
                {gt("Cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={saving}
                onClick={async () => {
                  if (await save({ [dialog.name]: null })) setDialog(null);
                }}
              >
                {gt("Remove")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
      {(dialog?.kind === "import" || dialog?.kind === "copy") && (
        <McpJsonDialog
          mode={dialog.kind}
          servers={servers}
          saving={saving}
          close={() => setDialog(null)}
          onImport={async (entries) => {
            if (await save(entries, true)) setDialog(null);
          }}
        />
      )}
    </section>
  );
}

function McpServerCard(props: {
  readonly name: McpServerName;
  readonly server: McpServerConfig;
  readonly check: McpServerCheck | undefined;
  readonly testing: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly canTest: boolean;
  readonly canEdit: boolean;
  readonly canToggle: boolean;
  readonly onToggle: (enabled: boolean) => void;
  readonly onTest: () => void;
  readonly onInherit?: () => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { name, server, check, testing } = props;
  const relative = useRelativeTimeState(check?.checkedAt ?? null);
  const state = testing ? "testing" : !server.enabled ? "disabled" : (check?.state ?? "unchecked");
  const status = {
    ok: gt("Connected"),
    error: gt("Error"),
    "needs-sign-in": gt("Needs sign-in"),
    "missing-variable": gt("Missing variable"),
    testing: gt("Testing"),
    unchecked: gt("Not checked"),
    disabled: gt("Disabled"),
  }[state];
  const title = server.label ?? name;
  return (
    <article
      className={`min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground ${
        state === "ok"
          ? "border-success/40"
          : state === "error" || state === "missing-variable"
            ? "border-destructive/40"
            : ""
      }`}
    >
      <div className="grid gap-3 p-4">
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 break-all text-sm font-semibold">
              {testing ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 motion-safe:animate-spin"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={`size-2 shrink-0 rounded-full ${statusDot[state]}`}
                />
              )}
              {title}
            </h2>
            <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
              {mcpServerTransportSummary(server.transport)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <span>{server.enabled ? gt("Enabled") : gt("Disabled")}</span>
            <Switch
              checked={server.enabled}
              disabled={!props.canToggle}
              aria-label={gt("Enable {server}", { server: title })}
              onCheckedChange={props.onToggle}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5" aria-live="polite">
          <Badge variant={statusTone[state]}>{status}</Badge>
          <Badge variant="outline">{name}</Badge>
          <Badge variant="secondary">
            {server.transport.type === "stdio" ? gt("Local command") : gt("Remote URL")}
          </Badge>
          {mcpServerVariables(server.transport).some(
            (value) => value.valueRedacted || (value.sensitive && value.value),
          ) && (
            <Badge variant="secondary">
              <LockIcon />
              {gt("Authentication saved")}
            </Badge>
          )}
        </div>
        {!testing && check?.message && (
          <p
            role="status"
            className={`break-words rounded-md border px-3 py-2 text-xs ${
              state === "needs-sign-in"
                ? "border-warning/30 bg-warning/10 text-warning-foreground"
                : "border-destructive/30 bg-destructive/10 text-destructive-foreground"
            }`}
          >
            {check.message}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {relative.status === "relative" && (
            <>
              {gt("Checked {time}", { time: relative.label })}
              {" · "}
            </>
          )}
          {gt("Applies to new sessions")}
        </p>
      </div>
      {check?.toolCount !== undefined && (
        <div className="border-t px-4 py-2">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
            {gt("{count, plural, one {{count} tool} other {{count} tools}}", {
              count: check.toolCount,
            })}
          </Button>
          {expanded && (
            <McpToolList
              environmentId={props.environmentId}
              projectId={props.projectId}
              name={name}
            />
          )}
        </div>
      )}
      {(props.canTest || props.canEdit || props.onInherit) && (
        <div className="flex flex-wrap gap-2 border-t px-4 py-3">
          {props.canTest && (
            <Button variant="outline" size="sm" disabled={testing} onClick={props.onTest}>
              {gt("Test connection")}
            </Button>
          )}
          {props.canEdit && (
            <Button variant="outline" size="sm" onClick={props.onEdit}>
              {gt("Edit")}
            </Button>
          )}
          {props.onInherit && (
            <Button variant="ghost" size="sm" disabled={!props.canToggle} onClick={props.onInherit}>
              {gt("Use environment setting")}
            </Button>
          )}
          {props.canEdit && (
            <Button variant="ghost" size="sm" onClick={props.onRemove}>
              {gt("Remove")}
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

function McpToolList({
  environmentId,
  projectId,
  name,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | undefined;
  readonly name: string;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const result = useAtomValue(
    serverEnvironment.mcpServersChecks({
      environmentId,
      input: { ...(projectId === undefined ? {} : { projectId }), toolsFor: name },
    }),
  );
  const needle = filter.trim().toLowerCase();
  const tools = result._tag === "Success" ? (result.value.tools ?? []) : [];
  const matches = tools.filter(({ name, title, description }) =>
    [name, title, description].some((field) => field?.toLowerCase().includes(needle)),
  );
  return (
    <div className="grid gap-2 pb-2">
      <Input
        aria-label={gt("Search tools")}
        placeholder={gt("Search tools")}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      {result._tag === "Failure" ? (
        <p role="alert">{gt("Could not load tools.")}</p>
      ) : result.waiting || result._tag === "Initial" ? (
        <p role="status">{gt("Loading tools…")}</p>
      ) : matches.length === 0 ? (
        <p className="text-xs text-muted-foreground">{gt("No tools found.")}</p>
      ) : (
        <div className="h-56">
          <LegendList
            data={matches}
            estimatedItemSize={54}
            style={{ height: "100%" }}
            renderItem={({ item }) => (
              <div className="border-b px-2 py-2 text-xs">
                <p className="break-all font-mono font-medium">{item.name}</p>
                {item.title && item.title !== item.name && <p>{item.title}</p>}
                {item.description && (
                  <p className="break-words text-muted-foreground">{item.description}</p>
                )}
              </div>
            )}
          />
        </div>
      )}
    </div>
  );
}

function McpJsonDialog({
  mode,
  servers,
  saving,
  close,
  onImport,
}: {
  readonly mode: "import" | "copy";
  readonly servers: McpServers;
  readonly saving: boolean;
  readonly close: () => void;
  readonly onImport: (servers: McpServers) => Promise<void>;
}) {
  const gt = useGT();
  const [raw, setRaw] = useState("");
  const [preview, setPreview] = useState<ReturnType<typeof parseMcpServersImportJson>>([]);
  const [status, setStatus] = useState<"copied" | "invalid" | "copy-error" | null>(null);
  const exported = formatMcpServersExportJson(servers);
  const importing = mode === "import";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{importing ? gt("Import JSON") : gt("Copy JSON")}</DialogTitle>
          <DialogDescription>
            {importing
              ? gt("Add servers from MCP configuration JSON. Existing servers are skipped.")
              : gt("Saved secrets are replaced with environment variable placeholders.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3">
            <Textarea
              aria-label={gt("MCP configuration JSON")}
              rows={8}
              value={importing ? raw : exported}
              readOnly={!importing}
              onChange={(event) => {
                setRaw(event.target.value);
                setPreview([]);
                setStatus(null);
              }}
            />
            {status === "invalid" && (
              <p role="alert">
                {gt("Enter valid MCP configuration JSON with a command or URL for each server.")}
              </p>
            )}
            {status === "copy-error" && (
              <p role="alert">{gt("Could not copy the configuration.")}</p>
            )}
            {status === "copied" && <p role="status">{gt("Configuration copied.")}</p>}
            {preview.map(({ original, name, server, clash }, index) => (
              <div key={original} className="grid gap-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{server.label ?? name}</span>
                  <Badge variant="outline">{name}</Badge>
                  {clash && <Badge variant="warning">{gt("Already exists")}</Badge>}
                </div>
                {!clash &&
                  mcpServerVariables(server.transport).map((variable, variableIndex) => (
                    <label
                      key={variable.name}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span>
                        {variable.name} · {gt("Secret")}
                      </span>
                      <Switch
                        checked={variable.sensitive}
                        onCheckedChange={(sensitive) =>
                          setPreview(
                            preview.map((entry, entryIndex) =>
                              entryIndex !== index
                                ? entry
                                : {
                                    ...entry,
                                    server: {
                                      ...server,
                                      transport: withMcpServerVariables(
                                        server.transport,
                                        mcpServerVariables(server.transport).map((value, i) =>
                                          i === variableIndex ? { ...value, sensitive } : value,
                                        ),
                                      ),
                                    },
                                  },
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
              </div>
            ))}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={saving}>
            {gt("Close")}
          </Button>
          {importing ? (
            preview.length ? (
              <Button
                disabled={
                  saving ||
                  preview.every((entry) => entry.clash || Object.hasOwn(servers, entry.name))
                }
                onClick={() =>
                  void onImport(
                    Object.fromEntries(
                      preview
                        .filter(({ name, clash }) => !clash && !Object.hasOwn(servers, name))
                        .map(({ name, server }) => [name, server]),
                    ),
                  )
                }
              >
                {gt("Import servers")}
              </Button>
            ) : (
              <Button
                disabled={!raw.trim()}
                onClick={() => {
                  try {
                    setPreview(parseMcpServersImportJson(raw, new Set(Object.keys(servers))));
                    setStatus(null);
                  } catch {
                    setStatus("invalid");
                  }
                }}
              >
                {gt("Preview import")}
              </Button>
            )
          ) : (
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(exported);
                  setStatus("copied");
                } catch {
                  setStatus("copy-error");
                }
              }}
            >
              {gt("Copy JSON")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
