import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ProviderInstanceId,
  ProviderInstanceMutation,
  ServerProvider,
} from "@t3tools/contracts";
import { isProviderNearLimit } from "@t3tools/shared/codexAutoSwitch";
import type { MenuAction } from "@react-native-menu/menu";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Menu } from "../../components/ui/Menu";
import { m } from "../../i18n/messages";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  antigravityCliQuotaEnabled,
  codexHomePath,
  codexShadowHomePath,
  formatProviderUsageSummary,
  isAntigravityCliQuotaLocked,
  isProviderInstanceEnabledLocked,
  isProviderInstanceRemovable,
  planAntigravityCliQuotaToggle,
  planCodexCliAccountSave,
  planProviderInstanceEnabledToggle,
  supportsAntigravityCliQuota,
  type CodexCliAccountDraft,
} from "./codex-accounts";
import type { SettingsTarget } from "./settings-environment-filter";

export function useProviderInstanceMutation(environment: SettingsTarget) {
  const gt = useGT();
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
    reportDefect: false,
  });
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(providerInstanceMutation: ProviderInstanceMutation) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await mutate({
      environmentId: environment.environmentId,
      input: { patch: {}, providerInstanceMutation },
    });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (errorDisplayMessage(failure, m) ?? failure.message)
          : gt("Could not save the provider account."),
      );
    }
    return false;
  }
  return { run, pending, error, setError };
}

export function CodexQuotaPreferencesRows({
  showAutoSwitch,
}: {
  readonly showAutoSwitch: boolean;
}) {
  const gt = useGT();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: true });
  const preferences = AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value : {};
  const warnNearLimit = preferences.codexWarnNearLimit === true;
  const autoSwitchNearLimit = preferences.codexAutoSwitchNearLimit === true;

  return (
    <>
      <SettingsSwitchRow
        icon="exclamationmark.triangle"
        label={gt("Warn near limit")}
        subtitle={gt("Mark accounts at 95% usage.")}
        value={warnNearLimit}
        onValueChange={(value) => {
          void savePreferences({ codexWarnNearLimit: value });
        }}
      />
      {showAutoSwitch ? (
        <View className="border-t border-border-subtle">
          <SettingsSwitchRow
            icon="arrow.left.arrow.right"
            label={gt("Auto-switch Codex at limit")}
            subtitle={gt(
              "When a Codex account reaches 100% or hits a usage limit, switch to a compatible account with the same model and settings.",
            )}
            value={autoSwitchNearLimit}
            onValueChange={(value) => {
              void savePreferences({ codexAutoSwitchNearLimit: value });
            }}
          />
        </View>
      ) : null}
    </>
  );
}

export function ProviderUsageInlineSummary({
  provider,
  warnNearLimit,
}: {
  readonly provider: ServerProvider;
  readonly warnNearLimit: boolean;
}) {
  const messages = useMessages();
  const summary = formatProviderUsageSummary(provider, messages);
  const nearLimit = warnNearLimit && isProviderNearLimit(provider);
  if (!summary && !nearLimit) return null;
  return (
    <Text
      textRole="footnote"
      className={nearLimit ? "font-t3-medium text-warning-foreground" : "text-foreground-muted"}
      numberOfLines={2}
    >
      {nearLimit && summary ? (
        <>
          <T>Near limit</T> · {summary}
        </>
      ) : nearLimit ? (
        <T>Near limit</T>
      ) : (
        summary
      )}
    </Text>
  );
}

export function AntigravityCliQuotaToggle({
  environment,
  provider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const { run, pending, error, setError } = useProviderInstanceMutation(environment);
  if (!supportsAntigravityCliQuota(provider)) return null;
  const instance = environment.serverConfig.settings.providerInstances[provider.instanceId];
  const enabled = antigravityCliQuotaEnabled(instance);
  const locked = isAntigravityCliQuotaLocked(
    provider.instanceId,
    environment.serverConfig.managedPolicy,
  );
  function toggle(next: boolean) {
    const plan = planAntigravityCliQuotaToggle({
      providerInstances: environment.serverConfig.settings.providerInstances,
      policy: environment.serverConfig.managedPolicy,
      instanceId: provider.instanceId,
      enabled: next,
    });
    if ("error" in plan) {
      setError(plan.error);
      return;
    }
    void run(plan.mutation);
  }
  return (
    <View className="border-t border-border-subtle">
      <SettingsSwitchRow
        icon="chart.bar.xaxis"
        label={gt("Antigravity CLI quota")}
        subtitle={gt(
          "Shows the model limits for the Google account saved in the standalone Antigravity CLI on this computer.",
        )}
        value={enabled}
        disabled={pending || locked}
        onValueChange={toggle}
      />
      {error ? (
        <Text accessibilityRole="alert" className="px-4 pb-3 text-danger-foreground">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function CodexCliAccount({
  environment,
  provider,
  divider,
  warnNearLimit,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
  readonly divider: boolean;
  readonly warnNearLimit: boolean;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const { run, pending, error, setError } = useProviderInstanceMutation(environment);
  const instance = environment.serverConfig.settings.providerInstances[provider.instanceId];
  const homePath = codexHomePath(instance);
  const shadowHomePath = codexShadowHomePath(instance);
  const name = resolveProviderInstanceDisplayName(provider);
  const email =
    provider.auth.status === "authenticated" && provider.enabled
      ? provider.auth.email?.trim()
      : undefined;
  const status = !provider.enabled
    ? gt("Turned off")
    : provider.auth.status === "authenticated"
      ? (provider.auth.label ?? gt("Signed in"))
      : provider.auth.status === "unauthenticated"
        ? gt("Not signed in")
        : !provider.installed
          ? gt("Not installed")
          : gt("Checking…");
  const pathSummary = shadowHomePath
    ? gt("Shared: {home} · Shadow: {shadow}", {
        home: homePath || "~/.codex",
        shadow: shadowHomePath,
      })
    : homePath || gt("Default Codex folder");
  const enabledLocked = isProviderInstanceEnabledLocked(
    provider.instanceId,
    environment.serverConfig.managedPolicy,
  );
  const removable = isProviderInstanceRemovable(provider, environment.serverConfig.managedPolicy);
  const actions: MenuAction[] = [
    { id: "edit", title: gt("Edit"), image: "pencil" },
    ...(!enabledLocked
      ? [
          {
            id: "toggle",
            title: provider.enabled ? gt("Turn off") : gt("Turn on"),
            image: provider.enabled ? "pause" : "play",
          } satisfies MenuAction,
        ]
      : []),
    ...(removable
      ? [
          {
            id: "remove",
            title: gt("Remove"),
            image: "trash",
            attributes: { destructive: true },
          } satisfies MenuAction,
        ]
      : []),
  ];

  function toggleEnabled() {
    const plan = planProviderInstanceEnabledToggle({
      providerInstances: environment.serverConfig.settings.providerInstances,
      policy: environment.serverConfig.managedPolicy,
      instanceId: provider.instanceId,
      driver: provider.driver,
      enabled: !provider.enabled,
    });
    if ("error" in plan) {
      setError(plan.error);
      return;
    }
    void run(plan.mutation);
  }

  function remove() {
    Dialog.alert(
      gt("Remove {account}?", { account: name }),
      gt(
        "It leaves the model picker on {environment}. The Codex folders and saved sign-in stay on the server.",
        { environment: environment.label },
      ),
      [
        { text: gt("Cancel"), style: "cancel" },
        {
          text: gt("Remove"),
          style: "destructive",
          onPress: () => {
            void run({ operation: "remove", instanceId: provider.instanceId });
          },
        },
      ],
    );
  }

  const headerText = (
    <>
      <Text textRole="body" className="text-foreground" numberOfLines={1}>
        {name}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted" numberOfLines={2}>
        {email ? `${status} · ${revealed ? email : "••••••@••••••"}` : status}
      </Text>
      <Text textRole="footnote" className="text-foreground-tertiary" numberOfLines={2}>
        {pathSummary}
      </Text>
      <ProviderUsageInlineSummary provider={provider} warnNearLimit={warnNearLimit} />
    </>
  );

  return (
    <View className={divider ? "border-t border-border-subtle" : undefined}>
      <View className="min-h-16 flex-row items-center gap-3 px-4 py-3">
        <ProviderIcon provider={provider.driver} size={20} />
        {email ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[name, status, revealed ? email : null].filter(Boolean).join(", ")}
            accessibilityHint={
              revealed ? gt("Hides the account email") : gt("Reveals the account email")
            }
            onPress={() => setRevealed((value) => !value)}
            className="min-w-0 shrink grow gap-0.5"
          >
            {headerText}
          </Pressable>
        ) : (
          <View className="min-w-0 shrink grow gap-0.5">{headerText}</View>
        )}
        {editing ? null : (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt("{account} options", { account: name })}
            title={name}
            actions={actions}
            onPressAction={({ nativeEvent }) => {
              if (pending) return;
              if (nativeEvent.event === "edit") setEditing(true);
              else if (nativeEvent.event === "toggle") toggleEnabled();
              else if (nativeEvent.event === "remove") remove();
            }}
          >
            <ControlPill
              icon="ellipsis"
              accessibilityLabel={gt("{account} options", { account: name })}
              disabled={pending}
            />
          </Menu>
        )}
      </View>
      {editing ? (
        <CodexCliAccountForm
          environment={environment}
          instanceId={provider.instanceId}
          initial={{ name: instance?.displayName ?? "", homePath, shadowHomePath }}
          onDone={() => setEditing(false)}
        />
      ) : error ? (
        <Text accessibilityRole="alert" className="px-4 pb-3 text-danger-foreground">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function AddCodexCliAccount({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  return (
    <View className="border-t border-border-subtle">
      {adding ? (
        <CodexCliAccountForm
          environment={environment}
          instanceId={null}
          initial={{ name: "", homePath: "", shadowHomePath: "" }}
          onDone={() => setAdding(false)}
        />
      ) : (
        <ListActionRow
          icon="plus"
          label={gt("Add {provider} CLI account", { provider: "Codex" })}
          description={gt(
            "Create an isolated {provider} CLI account on this server with in-app browser or device-code sign-in.",
            { provider: "Codex" },
          )}
          onPress={() => setAdding(true)}
        />
      )}
    </View>
  );
}

export function CodexCliAccountForm({
  environment,
  instanceId,
  initial,
  onDone,
}: {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId | null;
  readonly initial: CodexCliAccountDraft;
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(initial);
  const [showCustomPaths, setShowCustomPaths] = useState(
    () =>
      instanceId !== null ||
      initial.homePath.trim().length > 0 ||
      initial.shadowHomePath.trim().length > 0,
  );
  const { run, pending, error, setError } = useProviderInstanceMutation(environment);

  function save() {
    const plan = planCodexCliAccountSave({
      providerInstances: environment.serverConfig.settings.providerInstances,
      policy: environment.serverConfig.managedPolicy,
      instanceId,
      draft,
    });
    if ("error" in plan) {
      setError(plan.error);
      return;
    }
    void run(plan.mutation).then((saved) => {
      if (saved) onDone();
    });
  }

  function field(key: keyof CodexCliAccountDraft, label: string, placeholder: string) {
    return (
      <TextInput
        accessibilityLabel={label}
        className="rounded-lg border border-border-subtle px-3 py-2 text-base text-foreground"
        placeholderTextColorClassName="accent-foreground-muted"
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!pending}
        value={draft[key]}
        onChangeText={(value) => setDraft((current) => ({ ...current, [key]: value }))}
      />
    );
  }

  return (
    <View className="gap-2 px-4 py-3">
      <Text textRole="footnote" className="text-foreground-muted">
        {instanceId === null
          ? gt(
              "Creates an isolated Codex CLI sign-in on {environment} that shares your existing chats. Sign in with browser or device code after adding.",
              { environment: environment.label },
            )
          : gt(
              "Leave folders blank to use an automatic isolated shadow folder sharing ~/.codex on {environment}.",
              { environment: environment.label },
            )}
      </Text>
      {field("name", gt("Account name"), gt("Name, e.g. Workspace 2"))}
      {showCustomPaths ? (
        <>
          {field(
            "homePath",
            gt("CODEX_HOME path"),
            gt("Optional shared CODEX_HOME, e.g. {path}", { path: "~/.codex" }),
          )}
          {field(
            "shadowHomePath",
            gt("Shadow home path"),
            gt("Optional shadow folder, e.g. {path}", { path: "~/.codex-work" }),
          )}
        </>
      ) : (
        <View className="flex-row justify-start">
          <ControlPill
            variant="pill"
            label={gt("Custom folders")}
            disabled={pending}
            onPress={() => setShowCustomPaths(true)}
          />
        </View>
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <View className="flex-row justify-end gap-2">
        <ControlPill variant="pill" label={gt("Cancel")} disabled={pending} onPress={onDone} />
        <ControlPill
          variant="primary"
          label={instanceId === null ? gt("Add") : gt("Save")}
          disabled={pending}
          onPress={save}
        />
      </View>
    </View>
  );
}
