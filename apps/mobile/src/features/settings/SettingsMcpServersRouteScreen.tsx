import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  mcpServerTransportSummary,
  requiredScopesForServerSettingsPatch,
  type McpServerCheck,
  type McpServerChecksResult,
  type McpServerConfig,
  type ProjectId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import {
  decodeMcpServerDraft,
  isLikelySensitiveMcpVariable,
  makeMcpServerDraft,
  mcpServerVariables,
  slugifyMcpServerName,
} from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  resolveMobileSettingsTargets,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

const noChecks = Atom.make(AsyncResult.success<McpServerChecksResult>({ checks: [] }));
const inputStyle =
  "min-h-11 rounded-lg border border-border-subtle bg-subtle px-3 py-2 text-foreground";

export function SettingsMcpServersRouteScreen() {
  const gt = useGT();
  const menu = useSettingsEnvironmentMenu();
  const { selectedTargets, selectedProjectKey, projectGroups } = useSettingsEnvironmentFilter();
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const targets = resolveMobileSettingsTargets(
    selectedTargets,
    selectedProjectKey === null
      ? null
      : (selectedProject?.members.map(({ project }) => project) ?? []),
  );
  return (
    <SettingsScreen title={gt("MCP Servers")} menus={[menu]}>
      <ScreenScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-5 px-5 py-4"
      >
        {targets.length === 0 ? (
          <Text>{gt("Select a connected environment.")}</Text>
        ) : (
          targets.map((target) => (
            <EnvironmentMcpServers
              key={JSON.stringify([target.environment.environmentId, target.projectId])}
              target={target}
              showEnvironment={targets.length > 1}
            />
          ))
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function EnvironmentMcpServers({
  target,
  showEnvironment,
}: {
  readonly target: ScopedMobileSettingsTarget;
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const { environment, projectId } = target;
  const { environmentId } = environment;
  const settings = environment.serverConfig.settings;
  const servers = resolveProjectSettings(settings, projectId).settings.mcpServers;
  const overrides =
    projectId === null ? undefined : settings.projectSettingsOverrides[projectId]?.mcpServers;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const supportsChecks = environment.serverConfig.environment.capabilities.mcpServerChecks === true;
  const canEdit = canManage && (projectId === null || supportsChecks);
  const canTest = canOperate && supportsChecks;
  const probe = useAtomCommand(serverEnvironment.mcpServersCheck);
  const writeSettings = useSettingsWriter();
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const project = projectId === null ? {} : { projectId };
  const cached = useAtomValue(
    supportsChecks && canRead
      ? serverEnvironment.mcpServersChecks({ environmentId, input: project })
      : noChecks,
  );
  const checks = new Map(
    cached._tag === "Success" && !cached.waiting
      ? cached.value.checks.map((check) => [check.name, check])
      : [],
  );
  const test = async (name: string) => {
    if (
      pending.has(name) ||
      !canTest ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    )
      return;
    setPending((current) => new Set([...current, name]));
    await probe({ environmentId, input: { ...project, name } })
      .then((result) => {
        if (result._tag === "Failure") Dialog.alert(gt("Could not test the MCP server."));
      })
      .finally(() => {
        setPending((current) => new Set([...current].filter((entry) => entry !== name)));
      });
  };
  const save = async (
    entries: Readonly<Record<string, McpServerConfig | { enabled: boolean } | "inherit" | null>>,
  ) => {
    const patch: ServerSettingsPatch =
      projectId === null
        ? { mcpServers: entries as Readonly<Record<string, McpServerConfig | null>> }
        : { projectMcpServers: { [projectId]: entries } };
    if (
      saving ||
      !requiredScopesForServerSettingsPatch(patch).every((scope) =>
        readEnvironmentScope(environmentId, scope),
      )
    )
      return false;
    setSaving(true);
    return writeSettings([target], [{ environmentId, patch }]).finally(() => setSaving(false));
  };
  if (editing !== null) {
    const original = editing || undefined;
    return (
      <MobileMcpEditor
        key={editing}
        name={original}
        server={original === undefined ? undefined : servers[original]}
        existingNames={new Set(Object.keys(servers))}
        canTest={canTest}
        saving={saving}
        cancel={() => setEditing(null)}
        save={async (name, config, shouldTest) => {
          const removed = original !== undefined && original !== name ? { [original]: null } : {};
          if (await save({ ...removed, [name]: config })) {
            setEditing(null);
            if (shouldTest) await test(name);
          }
        }}
      />
    );
  }
  const connectedCount = [...checks.values()].filter(
    (check) => check.state === "ok" && servers[check.name]?.enabled,
  ).length;
  return (
    <View className="gap-4">
      <View className="gap-3">
        {showEnvironment && (
          <Text className="font-t3-semibold text-foreground">{environment.label}</Text>
        )}
        <Text className="text-sm text-foreground-muted">
          {gt("Connect external tools once and make them available in new sessions.")}
        </Text>
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          {supportsChecks && canRead ? (
            <Text className="text-xs font-t3-medium text-foreground-muted">
              {gt("{connected} connected · {checked} checked", {
                connected: connectedCount,
                checked: checks.size,
              })}
            </Text>
          ) : (
            <View />
          )}
          {canEdit && (
            <ControlPill
              variant="primary"
              icon="plus"
              label={projectId === null ? gt("Add server") : gt("Add project server")}
              onPress={() => setEditing("")}
            />
          )}
        </View>
      </View>
      {Object.keys(servers).length === 0 && (
        <View className="rounded-2xl border border-border-subtle bg-grouped-card px-4 py-5">
          <Text className="text-sm text-foreground-muted">
            {gt("No MCP servers are configured.")}
          </Text>
        </View>
      )}
      <View className="gap-3">
        {Object.entries(servers).map(([name, server]) => {
          const owns = projectId === null || overrides?.[name]?.transport !== undefined;
          return (
            <MobileMcpCard
              key={name}
              target={target}
              name={name}
              server={server}
              result={checks.get(name)}
              testing={pending.has(name)}
              canTest={canTest}
              canEdit={canEdit && owns}
              canToggle={!saving && (owns ? canEdit : canWrite && supportsChecks)}
              onEdit={() => setEditing(name)}
              onToggle={(enabled) =>
                void save({ [name]: owns ? { ...server, enabled } : { enabled } })
              }
              {...(!owns && overrides?.[name] && canWrite && supportsChecks
                ? { onInherit: () => void save({ [name]: "inherit" }) }
                : {})}
              onTest={() => void test(name)}
              onRemove={() =>
                Dialog.confirm({
                  title: gt("Remove {server}?", { server: server.label ?? name }),
                  message: gt("This removes the configuration and its saved authentication."),
                  confirmText: gt("Remove"),
                  destructive: true,
                  onConfirm: () => void save({ [name]: null }),
                })
              }
            />
          );
        })}
      </View>
    </View>
  );
}

const MCP_STATUS_STYLE = {
  ok: {
    dot: "bg-adaptive-emerald-600-400",
    pill: "bg-adaptive-emerald-500-a12-a16",
    text: "text-adaptive-emerald-700-300",
    border: "border-border-subtle",
  },
  "needs-sign-in": {
    dot: "bg-warning-foreground",
    pill: "bg-warning",
    text: "text-warning-foreground",
    border: "border-warning-border",
  },
  error: {
    dot: "bg-adaptive-rose-600-400",
    pill: "bg-danger",
    text: "text-danger-foreground",
    border: "border-danger-border",
  },
  "missing-variable": {
    dot: "bg-adaptive-rose-600-400",
    pill: "bg-danger",
    text: "text-danger-foreground",
    border: "border-danger-border",
  },
  testing: {
    dot: "bg-adaptive-sky-600-400",
    pill: "bg-update",
    text: "text-update-foreground",
    border: "border-border-subtle",
  },
  unchecked: {
    dot: "bg-foreground-muted",
    pill: "bg-subtle",
    text: "text-foreground-muted",
    border: "border-border-subtle",
  },
  disabled: {
    dot: "bg-foreground-muted",
    pill: "bg-subtle",
    text: "text-foreground-muted",
    border: "border-border-subtle",
  },
} as const;

export function MobileMcpCard({
  target,
  name,
  server,
  result,
  testing,
  canTest,
  canEdit,
  canToggle,
  onEdit,
  onToggle,
  onTest,
  onRemove,
  onInherit,
}: {
  readonly target: ScopedMobileSettingsTarget;
  readonly name: string;
  readonly server: McpServerConfig;
  readonly result: McpServerCheck | undefined;
  readonly testing: boolean;
  readonly canTest: boolean;
  readonly canEdit: boolean;
  readonly canToggle: boolean;
  readonly onEdit: () => void;
  readonly onToggle: (enabled: boolean) => void;
  readonly onTest: () => void;
  readonly onInherit?: () => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const state = testing ? "testing" : !server.enabled ? "disabled" : (result?.state ?? "unchecked");
  const status = {
    ok: gt("Connected"),
    error: gt("Error"),
    "needs-sign-in": gt("Needs sign-in"),
    "missing-variable": gt("Missing variable"),
    testing: gt("Testing"),
    unchecked: gt("Not checked"),
    disabled: gt("Disabled"),
  }[state];
  const style = MCP_STATUS_STYLE[state];
  const title = server.label?.trim() ? server.label : name;
  const showServerIdBadge = title !== name;
  const transportLabel = server.transport.type === "stdio" ? gt("Local command") : gt("Remote URL");
  const toolCountLabel =
    result?.toolCount !== undefined
      ? gt("{count, plural, one {{count} tool} other {{count} tools}}", {
          count: result.toolCount,
        })
      : null;
  const saved = mcpServerVariables(server.transport).some(
    (entry) => entry.valueRedacted || (entry.sensitive && entry.value),
  );
  const hasActions = canTest || canEdit || onInherit !== undefined;
  const statusBannerContainer =
    state === "needs-sign-in"
      ? "border-warning-border bg-warning"
      : "border-danger-border bg-danger";
  const statusBannerText =
    state === "needs-sign-in" ? "text-warning-foreground" : "text-danger-foreground";

  return (
    <View className={cn("overflow-hidden rounded-[22px] border bg-grouped-card", style.border)}>
      <View className="flex-row items-center gap-3 px-4 py-3.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((current) => !current)}
          className="min-w-0 flex-1 gap-1 active:opacity-75"
        >
          <View className="flex-row items-center gap-2">
            {testing ? (
              <AppActivityIndicator size="small" />
            ) : (
              <View className={cn("h-2 w-2 shrink-0 rounded-full", style.dot)} />
            )}
            <Text className="min-w-0 shrink font-t3-semibold text-foreground" numberOfLines={1}>
              {title}
            </Text>
            <SymbolView
              name={expanded ? "chevron.down" : "chevron.right"}
              size={13}
              tintColorClassName="accent-icon-muted"
            />
          </View>
          <View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-0.5 pl-4">
            <Text className={cn("text-xs font-t3-medium", style.text)}>{status}</Text>
            {toolCountLabel && (
              <>
                <Text className="text-xs text-foreground-muted">·</Text>
                <Text className="text-xs text-foreground-muted">{toolCountLabel}</Text>
              </>
            )}
            <Text className="text-xs text-foreground-muted">·</Text>
            <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
              {transportLabel}
            </Text>
          </View>
        </Pressable>
        <ThemedSwitch
          accessibilityLabel={gt("Enable {server}", { server: title })}
          value={server.enabled}
          disabled={!canToggle}
          onValueChange={onToggle}
        />
      </View>

      {!expanded && !testing && result?.message && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={() => setExpanded(true)}
          className={cn("border-t px-4 py-2 active:opacity-80", statusBannerContainer)}
        >
          <Text className={cn("text-xs", statusBannerText)} numberOfLines={1}>
            {result.message}
          </Text>
        </Pressable>
      )}

      {expanded && (
        <>
          <View className="gap-3 border-t border-border-subtle px-4 py-3.5">
            <View className="flex-row items-start gap-2 rounded-xl border border-border-subtle bg-screen px-3 py-2.5">
              <View className="pt-0.5">
                <SymbolView
                  name={server.transport.type === "stdio" ? "terminal" : "globe"}
                  size={14}
                  tintColorClassName="accent-icon-muted"
                />
              </View>
              <Text
                selectable
                className="min-w-0 flex-1 font-mono text-xs text-foreground-secondary"
              >
                {mcpServerTransportSummary(server.transport)}
              </Text>
            </View>

            <View className="flex-row flex-wrap items-center gap-1.5">
              <View className={cn("flex-row items-center gap-1 rounded-md px-2 py-1", style.pill)}>
                <Text className={cn("text-xs font-t3-medium", style.text)}>{status}</Text>
              </View>
              {showServerIdBadge && <McpBadge label={name} />}
              <McpBadge label={transportLabel} />
              {saved && (
                <McpBadge
                  icon={{ ios: "lock", android: "lock" }}
                  label={gt("Authentication saved")}
                />
              )}
            </View>

            {!testing && result?.message && (
              <View className={cn("rounded-xl border px-3 py-2", statusBannerContainer)}>
                <Text accessibilityLiveRegion="polite" className={cn("text-xs", statusBannerText)}>
                  {result.message}
                </Text>
              </View>
            )}

            <Text className="text-xs text-foreground-muted">
              {result &&
                `${gt("Checked {time}", { time: relativeTime(result.checkedAt, undefined, messages) })} · `}
              {gt("Applies to new sessions")}
            </Text>
          </View>

          {toolCountLabel && (
            <View className="border-t border-border-subtle">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={toolCountLabel}
                accessibilityState={{ expanded: showTools }}
                onPress={() => setShowTools((current) => !current)}
                className="flex-row items-center justify-between gap-2 px-4 py-3 active:bg-row-hover"
              >
                <View className="flex-row items-center gap-2">
                  <SymbolView
                    name="wrench.and.screwdriver"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                  />
                  <Text className="text-sm font-t3-medium text-foreground">{toolCountLabel}</Text>
                </View>
                <SymbolView
                  name={showTools ? "chevron.down" : "chevron.right"}
                  size={14}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
              {showTools && (
                <View className="px-4 pb-3.5">
                  <MobileMcpTools target={target} name={name} projectId={target.projectId} />
                </View>
              )}
            </View>
          )}

          {hasActions && (
            <View className="flex-row flex-wrap items-center gap-2 border-t border-border-subtle px-4 py-3">
              {canTest && (
                <McpActionButton
                  icon="arrow.clockwise"
                  label={gt("Test connection")}
                  loading={testing}
                  disabled={testing}
                  onPress={onTest}
                />
              )}
              {canEdit && <McpActionButton icon="pencil" label={gt("Edit")} onPress={onEdit} />}
              {onInherit && (
                <McpActionButton
                  label={gt("Use environment setting")}
                  disabled={!canToggle}
                  onPress={onInherit}
                />
              )}
              {canEdit && (
                <McpActionButton icon="trash" label={gt("Remove")} destructive onPress={onRemove} />
              )}
            </View>
          )}
        </>
      )}
    </View>
  );
}

function McpActionButton({
  icon,
  label,
  loading,
  disabled,
  destructive,
  onPress,
}: {
  readonly icon?: AppSymbolName;
  readonly label: string;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly destructive?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      disabled={disabled || loading}
      onPress={onPress}
      className={cn(
        "min-h-9 flex-row items-center justify-center gap-1.5 rounded-full border px-3.5 py-1.5",
        disabled || loading ? "opacity-50" : "active:opacity-75",
        destructive ? "border-danger-border bg-danger" : "border-border-subtle bg-screen",
      )}
    >
      {loading ? (
        <AppActivityIndicator size="small" />
      ) : icon ? (
        <SymbolView
          name={icon}
          size={14}
          tintColorClassName={destructive ? "accent-danger-foreground" : "accent-icon"}
        />
      ) : null}
      <Text
        className={cn(
          "text-xs font-t3-medium",
          destructive ? "text-danger-foreground" : "text-foreground",
        )}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function McpBadge({ icon, label }: { readonly icon?: AppSymbolName; readonly label: string }) {
  return (
    <View className="flex-row items-center gap-1 rounded-md border border-border-subtle bg-screen px-2 py-1">
      {icon && <SymbolView name={icon} size={11} tintColorClassName="accent-icon-muted" />}
      <Text className="text-xs text-foreground-muted">{label}</Text>
    </View>
  );
}

function MobileMcpTools({
  target,
  name,
  projectId,
}: {
  readonly target: ScopedMobileSettingsTarget;
  readonly name: string;
  readonly projectId: ProjectId | null;
}) {
  const gt = useGT();
  const [filter, setFilter] = useState("");
  const result = useAtomValue(
    serverEnvironment.mcpServersChecks({
      environmentId: target.environment.environmentId,
      input: { ...(projectId === null ? {} : { projectId }), toolsFor: name },
    }),
  );
  const needle = filter.trim().toLowerCase();
  const tools = (result._tag === "Success" ? (result.value.tools ?? []) : []).filter(
    ({ name, title, description }) =>
      [name, title, description].some((value) => value?.toLowerCase().includes(needle)),
  );
  return (
    <View className="gap-2">
      <TextInput
        className={inputStyle}
        accessibilityLabel={gt("Search tools")}
        placeholder={gt("Search tools")}
        value={filter}
        onChangeText={setFilter}
      />
      {result._tag === "Failure" ? (
        <Text>{gt("Could not load tools.")}</Text>
      ) : result.waiting || result._tag === "Initial" ? (
        <AppActivityIndicator />
      ) : tools.length === 0 ? (
        <Text className="text-foreground-muted">{gt("No tools found.")}</Text>
      ) : (
        <View className="h-52">
          {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- Nested inside the settings screen scroll surface. */}
          <LegendList
            data={tools}
            estimatedItemSize={58}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <View className="gap-0.5 border-b border-border-subtle px-1 py-2">
                <Text className="text-sm font-t3-medium text-foreground">
                  {item.title ?? item.name}
                </Text>
                {item.title && item.title !== item.name && (
                  <Text className="text-xs text-foreground-muted">{item.name}</Text>
                )}
                {item.description && (
                  <Text className="text-xs text-foreground-muted">{item.description}</Text>
                )}
              </View>
            )}
          />
        </View>
      )}
    </View>
  );
}

function MobileMcpEditor({
  name,
  server,
  existingNames,
  canTest,
  saving,
  cancel,
  save,
}: {
  readonly name: string | undefined;
  readonly server: McpServerConfig | undefined;
  readonly existingNames: ReadonlySet<string>;
  readonly canTest: boolean;
  readonly saving: boolean;
  readonly cancel: () => void;
  readonly save: (name: string, server: McpServerConfig, probe: boolean) => Promise<void>;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(() => makeMcpServerDraft(name, server));
  const [manualId, setManualId] = useState(name !== undefined);
  const [attempted, setAttempted] = useState(false);
  const decoded = decodeMcpServerDraft(draft);
  const duplicate = draft.name !== name && existingNames.has(draft.name);
  const local = draft.type === "stdio";
  const persist = (test: boolean) => {
    setAttempted(true);
    if (decoded && !duplicate) void save(decoded.name, decoded.server, test);
  };
  const changeRow = (id: number, patch: Partial<(typeof draft.rows)[number]>) =>
    setDraft((current) => ({
      ...current,
      rows: current.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  return (
    <View className="gap-3">
      <Text className="text-lg font-t3-semibold text-foreground">
        {server ? gt("Edit MCP server") : gt("Add MCP server")}
      </Text>
      <McpField
        label={gt("Display name")}
        value={draft.label}
        maxLength={64}
        onChangeText={(label) =>
          setDraft({
            ...draft,
            label,
            ...(!manualId ? { name: label.trim() ? slugifyMcpServerName(label) : "" } : {}),
          })
        }
      />
      <McpField
        label={gt("Server ID")}
        value={draft.name}
        maxLength={48}
        onChangeText={(value) => {
          setManualId(true);
          setDraft({ ...draft, name: value });
        }}
      />
      <View className="flex-row flex-wrap gap-2">
        <ControlPill
          variant={local ? "primary" : "pill"}
          label={gt("Local command")}
          onPress={() => {
            if (!local) setDraft({ ...draft, type: "stdio", endpoint: "", rows: [] });
          }}
        />
        <ControlPill
          variant={!local ? "primary" : "pill"}
          label={gt("Remote URL")}
          onPress={() => {
            if (local) setDraft({ ...draft, type: "http", endpoint: "", rows: [] });
          }}
        />
      </View>
      {server && server.transport.type !== draft.type && (
        <Text className="text-foreground-muted">
          {gt("Re-enter any saved secrets when changing the transport.")}
        </Text>
      )}
      <View className="flex-row items-center justify-between">
        <Text>{gt("Enabled")}</Text>
        <ThemedSwitch
          accessibilityLabel={gt("Enabled")}
          value={draft.enabled}
          onValueChange={(enabled) => setDraft({ ...draft, enabled })}
        />
      </View>
      <McpField
        label={local ? gt("Command") : gt("URL")}
        value={draft.endpoint}
        onChangeText={(endpoint) => setDraft({ ...draft, endpoint })}
      />
      {local && (
        <McpField
          label={gt("Arguments (JSON array)")}
          value={draft.argsJson}
          multiline
          onChangeText={(argsJson) => setDraft({ ...draft, argsJson })}
        />
      )}
      <Text className="text-sm font-t3-medium">
        {local ? gt("Environment variables") : gt("HTTP headers")}
      </Text>
      {draft.rows.map((row) => (
        <View key={row.id} className="gap-2 rounded-lg border border-border-subtle p-3">
          <McpField
            label={gt("Variable name")}
            value={row.name}
            onChangeText={(value) =>
              changeRow(row.id, {
                name: value,
                ...(!row.secretEdited ? { sensitive: isLikelySensitiveMcpVariable(value) } : {}),
              })
            }
          />
          {row.valueRedacted && !row.replacingSecret ? (
            <View className="flex-row flex-wrap items-center gap-2">
              <Text className="text-foreground-muted">{gt("Saved")}</Text>
              <ControlPill
                variant="pill"
                label={gt("Replace")}
                onPress={() => changeRow(row.id, { replacingSecret: true })}
              />
              <ControlPill
                variant="pill"
                label={gt("Clear")}
                onPress={() => changeRow(row.id, { valueRedacted: false, value: "" })}
              />
            </View>
          ) : (
            <McpField
              label={gt("Variable value")}
              value={row.value}
              secureTextEntry={row.sensitive}
              onChangeText={(value) =>
                changeRow(row.id, {
                  value,
                  valueRedacted: row.replacingSecret === true && value === "",
                })
              }
            />
          )}
          <View className="flex-row items-center justify-between">
            <Text>{gt("Secret")}</Text>
            <ThemedSwitch
              accessibilityLabel={gt("Secret")}
              value={row.sensitive}
              disabled={row.valueRedacted === true}
              onValueChange={(sensitive) => changeRow(row.id, { sensitive, secretEdited: true })}
            />
          </View>
          <View className="items-start">
            <ControlPill
              variant="pill"
              label={gt("Remove variable")}
              onPress={() =>
                setDraft({ ...draft, rows: draft.rows.filter(({ id }) => id !== row.id) })
              }
            />
          </View>
        </View>
      ))}
      <View className="items-start">
        <ControlPill
          variant="pill"
          icon="plus"
          label={gt("Add variable")}
          onPress={() =>
            setDraft({
              ...draft,
              nextId: draft.nextId + 1,
              rows: [...draft.rows, { id: draft.nextId, name: "", value: "", sensitive: false }],
            })
          }
        />
      </View>
      {attempted && (duplicate || !decoded) && (
        <Text accessibilityLiveRegion="polite" className="text-danger">
          {duplicate
            ? gt("A server already uses this ID.")
            : gt("Check the server ID, connection details, and variable names.")}
        </Text>
      )}
      <View className="flex-row flex-wrap gap-2">
        <ControlPill variant="pill" label={gt("Cancel")} disabled={saving} onPress={cancel} />
        <ControlPill
          variant={canTest ? "pill" : "primary"}
          label={gt("Save")}
          disabled={saving}
          onPress={() => persist(false)}
        />
        {canTest && (
          <ControlPill
            variant="primary"
            label={gt("Save & test")}
            disabled={saving}
            onPress={() => persist(true)}
          />
        )}
      </View>
    </View>
  );
}

function McpField({ label, ...props }: React.ComponentProps<typeof TextInput> & { label: string }) {
  return (
    <View className="gap-1">
      <Text className="text-sm text-foreground-muted">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        className={inputStyle}
        autoCapitalize="none"
        autoCorrect={false}
        {...props}
      />
    </View>
  );
}
