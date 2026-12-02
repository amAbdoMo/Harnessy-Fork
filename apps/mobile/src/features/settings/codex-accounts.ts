import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@t3tools/client-runtime/provider-instance-ids";
import {
  defaultInstanceIdForDriver,
  isManagedSettingPath,
  ProviderDriverKind,
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ProviderInstanceConfig,
  type ProviderInstanceMutation,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { readableProviderUsageLimits } from "@t3tools/shared/codexAutoSwitch";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export const CODEX_DRIVER = ProviderDriverKind.make("codex");
export const DEFAULT_CODEX_INSTANCE_ID = defaultInstanceIdForDriver(CODEX_DRIVER);
export const ANTIGRAVITY_DRIVER = ProviderDriverKind.make("antigravity");
export const DEFAULT_ANTIGRAVITY_INSTANCE_ID = defaultInstanceIdForDriver(ANTIGRAVITY_DRIVER);

export interface CodexCliAccountDraft {
  readonly name: string;
  readonly homePath: string;
  readonly shadowHomePath: string;
}

function configRecord(instance: ProviderInstanceConfig | undefined): Record<string, unknown> {
  const config = instance?.config;
  return config !== null && typeof config === "object" ? (config as Record<string, unknown>) : {};
}

export function codexHomePath(instance: ProviderInstanceConfig | undefined): string {
  const homePath = configRecord(instance).homePath;
  return typeof homePath === "string" ? homePath : "";
}

export function codexShadowHomePath(instance: ProviderInstanceConfig | undefined): string {
  const shadowHomePath = configRecord(instance).shadowHomePath;
  return typeof shadowHomePath === "string" ? shadowHomePath : "";
}

export function antigravityCliQuotaEnabled(instance: ProviderInstanceConfig | undefined): boolean {
  return configRecord(instance).cliQuota === true;
}

export function supportsAntigravityCliQuota(provider: ServerProvider): boolean {
  return (
    provider.driver === ANTIGRAVITY_DRIVER &&
    provider.instanceId === DEFAULT_ANTIGRAVITY_INSTANCE_ID
  );
}

export function isProviderInstanceRemovable(
  provider: ServerProvider,
  policy: ManagedPolicySummary | undefined,
): boolean {
  return (
    provider.instanceId !== defaultInstanceIdForDriver(provider.driver) &&
    !isManagedSettingPath(policy, `providerInstances.${provider.instanceId}`)
  );
}

export function isProviderInstanceEnabledLocked(
  instanceId: ProviderInstanceId,
  policy: ManagedPolicySummary | undefined,
): boolean {
  return (
    isManagedSettingPath(policy, `providerInstances.${instanceId}`) ||
    isManagedSettingPath(policy, `providerInstances.${instanceId}.enabled`)
  );
}

export function isAntigravityCliQuotaLocked(
  instanceId: ProviderInstanceId,
  policy: ManagedPolicySummary | undefined,
): boolean {
  return (
    isManagedSettingPath(policy, `providerInstances.${instanceId}`) ||
    isManagedSettingPath(policy, `providerInstances.${instanceId}.config.cliQuota`)
  );
}

function normalizePathCompare(value: string): string {
  return value.trim().replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

/** Adds a Codex CLI login (`instanceId` null) or edits one without dropping untouched config fields. */
export function planCodexCliAccountSave(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly policy: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId | null;
  readonly draft: CodexCliAccountDraft;
}): { readonly mutation: ProviderInstanceMutation } | { readonly error: string } {
  const name = input.draft.name.trim();
  const homePath = input.draft.homePath.trim();
  const shadowHomePath = input.draft.shadowHomePath.trim();
  const adding = input.instanceId === null;
  if (adding && name.length === 0) {
    return { error: m(msg("Enter a name for this account.")) };
  }
  if (adding && homePath.length === 0 && shadowHomePath.length === 0) {
    return {
      error: m(msg("Enter a Codex home path or shadow home path for this login.")),
    };
  }
  const effectiveShared = normalizePathCompare(homePath || "~/.codex");
  if (shadowHomePath.length > 0 && normalizePathCompare(shadowHomePath) === effectiveShared) {
    return {
      error: m(msg("Shadow home path must be different from the shared Codex home path.")),
    };
  }
  const instanceId =
    input.instanceId ??
    ProviderInstanceId.make(
      deriveAvailableInstanceId(
        (label) => deriveInstanceId(CODEX_DRIVER, label) || CODEX_DRIVER,
        name,
        new Set([DEFAULT_CODEX_INSTANCE_ID, ...Object.keys(input.providerInstances)]),
      ),
    );
  if (input.policy && isManagedSettingPath(input.policy, `providerInstances.${instanceId}`)) {
    return {
      error: m(msg("Managed by {organization}.", { organization: input.policy.organization })),
    };
  }
  const current: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, instanceId)
    ? input.providerInstances[instanceId]!
    : { driver: CODEX_DRIVER };
  const { displayName: _displayName, config: _config, ...rest } = current;
  const {
    homePath: _homePath,
    shadowHomePath: _shadowHomePath,
    ...existingConfig
  } = configRecord(current);
  const nextConfig: Record<string, unknown> = {
    ...existingConfig,
    setupMode: "existing",
    ...(homePath ? { homePath } : {}),
    ...(shadowHomePath ? { shadowHomePath } : {}),
  };
  const instance: ProviderInstanceConfig = {
    ...rest,
    ...(adding ? { enabled: true } : {}),
    ...(name ? { displayName: name } : {}),
    config: nextConfig,
  };
  return {
    mutation: { operation: adding ? "create" : "upsert", instanceId, instance },
  };
}

/** Toggles `enabled` on any provider instance while keeping all other settings intact. */
export function planProviderInstanceEnabledToggle(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly policy: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly enabled: boolean;
}): { readonly mutation: ProviderInstanceMutation } | { readonly error: string } {
  if (input.policy && isProviderInstanceEnabledLocked(input.instanceId, input.policy)) {
    return {
      error: m(msg("Managed by {organization}.", { organization: input.policy.organization })),
    };
  }
  const current: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, input.instanceId)
    ? input.providerInstances[input.instanceId]!
    : { driver: input.driver };
  return {
    mutation: {
      operation: "upsert",
      instanceId: input.instanceId,
      instance: { ...current, enabled: input.enabled },
    },
  };
}

/** Toggles `config.cliQuota` on the default Antigravity instance without dropping other config fields. */
export function planAntigravityCliQuotaToggle(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly policy: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId;
  readonly enabled: boolean;
}): { readonly mutation: ProviderInstanceMutation } | { readonly error: string } {
  if (input.policy && isAntigravityCliQuotaLocked(input.instanceId, input.policy)) {
    return {
      error: m(msg("Managed by {organization}.", { organization: input.policy.organization })),
    };
  }
  const current: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, input.instanceId)
    ? input.providerInstances[input.instanceId]!
    : { driver: ANTIGRAVITY_DRIVER };
  const existingConfig = configRecord(current);
  const { cliQuota: _previous, ...restConfig } = existingConfig;
  const nextConfig = input.enabled ? { ...restConfig, cliQuota: true } : restConfig;
  const { config: _oldConfig, ...restInstance } = current;
  const instance: ProviderInstanceConfig = {
    ...restInstance,
    ...(Object.keys(nextConfig).length > 0 ? { config: nextConfig } : {}),
  };
  return {
    mutation: {
      operation: "upsert",
      instanceId: input.instanceId,
      instance,
    },
  };
}

/** Compact one-line quota summary for provider rows and model picker headers. */
export function formatProviderUsageSummary(
  provider: ServerProvider | undefined,
  resolve: MessageResolver = m,
): string | null {
  const limits = readableProviderUsageLimits(provider);
  if (!limits) return null;
  const parts: string[] = [];
  if (provider?.driver === CODEX_DRIVER) {
    const fiveHour = limits.windows.find((window) => window.windowDurationMins === 300);
    const weekly = limits.windows.find((window) => window.windowDurationMins === 10_080);
    if (fiveHour) {
      parts.push(resolve(msg("5h {used}%", { used: Math.round(fiveHour.usedPercent) })));
    }
    if (weekly) {
      parts.push(resolve(msg("7d {used}%", { used: Math.round(weekly.usedPercent) })));
    }
  } else {
    for (const window of limits.windows.slice(0, 2)) {
      const label =
        window.windowDurationMins === 300
          ? resolve(msg("5h", { $context: "five-hour usage window" }))
          : window.windowDurationMins === 10_080
            ? resolve(msg("7d", { $context: "seven-day usage window" }))
            : window.label;
      parts.push(`${label} ${Math.round(window.usedPercent)}%`);
    }
  }
  const credits = limits.resetCredits?.availableCount ?? 0;
  if (credits > 0) {
    parts.push(
      resolve(
        msg("{count, plural, one {{count} banked reset} other {{count} banked resets}}", {
          count: credits,
        }),
      ),
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}
