import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type HarnessyCloudModel,
  type ModelCapabilities,
  type ProviderOptionSelection,
  type ServerConfig,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { msg } from "gt-react";

import type { MessageResolver } from "~/i18n/messages";
import type { AppModelOption } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const DEFAULT_CLOUD_MODELS: readonly HarnessyCloudModel[] = [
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

const VPS_DEFAULT_INSTANCE_ID = ProviderInstanceId.make("vps_codex_default");
const VPS_AUTO_INSTANCE_ID = ProviderInstanceId.make("vps_codex_auto");
const DIRECT_DEFAULT_INSTANCE_ID = ProviderInstanceId.make("codex_cloud_default");
const VPS_ACCOUNT_PREFIX = "vps_codex_acct_";
const VPS_UNAVAILABLE_PREFIX = "vps_codex_unavail_";
const OTHER_PROVIDER_PREFIX = "cloud_other_";
const SYNTHETIC_CHECKED_AT = IsoDateTime.make("2026-01-01T00:00:00.000Z");
const CODEX_DRIVER = ProviderDriverKind.make("codex");

const FALLBACK_OTHER_PROVIDERS: ReadonlyArray<{
  readonly id: string;
  readonly driver: ProviderDriverKind;
  readonly displayName: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}> = [
  {
    id: `${OTHER_PROVIDER_PREFIX}claudeAgent`,
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
    models: [
      { slug: "claude-opus-4-7", name: "Claude Opus 4.7" },
      { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
      { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
    ],
  },
  {
    id: `${OTHER_PROVIDER_PREFIX}antigravity`,
    driver: ProviderDriverKind.make("antigravity"),
    displayName: "Antigravity",
    models: [
      { slug: "gemini-3-1-pro-high", name: "Gemini 3.1 Pro (High)" },
      { slug: "gemini-3-1-pro-low", name: "Gemini 3.1 Pro (Low)" },
      { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
    ],
  },
];

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function formatCloudEffortLabel(effort: string, resolve: MessageResolver): string {
  switch (effort) {
    case "low":
      return resolve(msg("Low"));
    case "medium":
      return resolve(msg("Medium"));
    case "high":
      return resolve(msg("High"));
    case "xhigh":
      return resolve(msg("Extra High"));
    case "max":
      return resolve(msg("Max"));
    case "ultra":
      return resolve(msg("Ultra"));
    case "persistent":
      return resolve(msg("Persistent"));
    default:
      return effort;
  }
}

function buildCloudCapabilities(
  entry: HarnessyCloudModel,
  resolve: MessageResolver,
): ModelCapabilities | null {
  if (entry.efforts.length === 0) return null;
  const defaultId =
    entry.defaultEffort && entry.efforts.includes(entry.defaultEffort)
      ? entry.defaultEffort
      : entry.efforts[0]!;
  return createModelCapabilities({
    optionDescriptors: [
      {
        id: "reasoningEffort",
        label: resolve(msg("Reasoning")),
        type: "select",
        options: entry.efforts.map((effort) => ({
          id: effort,
          label: formatCloudEffortLabel(effort, resolve),
          isDefault: effort === defaultId,
        })),
        currentValue: defaultId,
      },
    ],
  });
}

function buildSyntheticSnapshot(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly iconUrl?: string | undefined;
  readonly models: ReadonlyArray<ServerProviderModel>;
}): ServerProvider {
  return {
    instanceId: input.instanceId,
    driver: input.driver,
    displayName: input.displayName,
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    ...(input.iconUrl ? { iconUrl: input.iconUrl } : {}),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: SYNTHETIC_CHECKED_AT,
    models: input.models,
    slashCommands: [],
    skills: [],
  };
}

function buildEntry(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly displayName: string;
  readonly accentColor?: string | undefined;
  readonly iconUrl?: string | undefined;
  readonly isDefault: boolean;
  readonly models: ReadonlyArray<ServerProviderModel>;
}): ProviderInstanceEntry {
  const snapshot = buildSyntheticSnapshot(input);
  return {
    instanceId: input.instanceId,
    driverKind: input.driver,
    displayName: input.displayName,
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    ...(input.driver === "acpRegistry" && input.iconUrl
      ? { acpRegistryIconUrl: input.iconUrl }
      : {}),
    enabled: true,
    installed: true,
    status: "ready",
    isDefault: input.isDefault,
    isAvailable: true,
    snapshot,
    models: input.models,
  };
}

function collectOtherServerProviders(
  serverConfigs: ReadonlyMap<string, ServerConfig>,
): ReadonlyArray<ServerProvider> {
  const seen = new Set<string>();
  const collected: ServerProvider[] = [];
  for (const config of serverConfigs.values()) {
    for (const provider of config.providers) {
      if (!provider.enabled || provider.status === "disabled") continue;
      if (provider.models.length === 0) continue;
      const label = resolveProviderInstanceDisplayName(provider);
      const dedupeKey = `${provider.driver}:${normalizeName(label)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      collected.push(provider);
    }
  }
  return collected;
}

export function resolveCloudEffortFromOptions(
  options: ReadonlyArray<ProviderOptionSelection> | null | undefined,
): string {
  const match = options?.find((item) => item.id === "reasoningEffort");
  return typeof match?.value === "string" ? match.value : "";
}

function buildCloudOptionSelections(
  effort: string,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  return effort ? [{ id: "reasoningEffort", value: effort }] : undefined;
}

export interface DesktopCloudModelCatalog {
  readonly instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  readonly modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModelSlug: string;
  readonly activeProviderModels: ReadonlyArray<ServerProviderModel>;
  readonly activeModelOptions: ReadonlyArray<ProviderOptionSelection> | undefined;
  readonly effectiveModelId: string;
  readonly effectiveEffort: string;
  readonly dimmedInstanceIds: ReadonlySet<ProviderInstanceId>;
  readonly getInstanceNotice: (entry: ProviderInstanceEntry) => string | null;
  readonly getDimmedInstanceTooltip: (entry: ProviderInstanceEntry) => string;
  readonly getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  readonly accountForInstanceId: (instanceId: ProviderInstanceId) => string;
}

export function buildDesktopCloudModelCatalog(input: {
  readonly vps: boolean;
  readonly canSelectModel: boolean;
  readonly models: readonly HarnessyCloudModel[];
  readonly accounts?: ReadonlyArray<{ readonly name: string; readonly available: boolean }>;
  readonly selectedAccount: string;
  readonly selectedModel: string;
  readonly selectedEffort: string;
  readonly serverConfigs: ReadonlyMap<string, ServerConfig>;
  readonly resolve: MessageResolver;
}): DesktopCloudModelCatalog {
  const {
    vps,
    canSelectModel,
    models,
    accounts = [],
    selectedAccount,
    selectedModel,
    selectedEffort,
    serverConfigs,
    resolve,
  } = input;

  const availableModels = models.length > 0 ? models : DEFAULT_CLOUD_MODELS;
  const activeAccounts = accounts.filter((entry) => entry.available);
  const unavailableVpsAccounts = accounts.filter((entry) => !entry.available);

  const signedInNotice = vps
    ? canSelectModel
      ? resolve(msg("Signed in on VPS (CLI)"))
      : resolve(msg("Signed in on VPS (CLI) · Uses default model"))
    : resolve(msg("Signed in via Windows Codex CLI"));
  const unavailableVpsNotice = resolve(
    msg("Not signed in or limit reached on VPS · Unavailable for Cloud"),
  );
  const otherNotSignedInNotice = vps
    ? resolve(msg("Not signed in on VPS · Unavailable for Cloud"))
    : resolve(msg("Not available for Codex Cloud"));

  const instanceEntries: ProviderInstanceEntry[] = [];
  const modelOptionsByInstance = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
  const dimmedInstanceIds = new Set<ProviderInstanceId>();
  const noticeByInstance = new Map<ProviderInstanceId, string>();
  const disabledReasonByInstance = new Map<ProviderInstanceId, string>();
  const accountByInstanceId = new Map<ProviderInstanceId, string>();
  const instanceIdByAccount = new Map<string, ProviderInstanceId>();

  const toCodexServerModels = (unavailable: boolean): ReadonlyArray<ServerProviderModel> =>
    availableModels.map((entry, index) => {
      const shortName = resolveModelShortName({ name: entry.name }, CODEX_DRIVER);
      return {
        slug: entry.id,
        name: entry.name,
        ...(shortName ? { shortName } : {}),
        isCustom: false,
        isDefault: index === 0,
        capabilities: unavailable ? null : buildCloudCapabilities(entry, resolve),
      };
    });

  const toCodexAppOptions = (unavailable: boolean): ReadonlyArray<AppModelOption> =>
    availableModels.map((entry, index) => {
      const shortName = resolveModelShortName({ name: entry.name }, CODEX_DRIVER);
      return {
        slug: entry.id,
        name: entry.name,
        ...(shortName ? { shortName } : {}),
        isCustom: false,
        isDefault: index === 0,
        ...(unavailable ? { isUnavailable: true } : {}),
      };
    });

  const registerCodexInstance = (params: {
    readonly instanceId: ProviderInstanceId;
    readonly displayName: string;
    readonly isDefault: boolean;
    readonly notice: string;
    readonly unavailableReason?: string;
  }) => {
    const unavailable = params.unavailableReason !== undefined;
    const serverModels = toCodexServerModels(unavailable);
    instanceEntries.push(
      buildEntry({
        instanceId: params.instanceId,
        driver: CODEX_DRIVER,
        displayName: params.displayName,
        isDefault: params.isDefault,
        models: serverModels,
      }),
    );
    modelOptionsByInstance.set(params.instanceId, toCodexAppOptions(unavailable));
    noticeByInstance.set(params.instanceId, params.notice);
    if (params.unavailableReason) {
      dimmedInstanceIds.add(params.instanceId);
      disabledReasonByInstance.set(params.instanceId, params.unavailableReason);
    }
  };

  const vpsAccountNames = new Set(accounts.map((entry) => normalizeName(entry.name)));

  if (!vps) {
    registerCodexInstance({
      instanceId: DIRECT_DEFAULT_INSTANCE_ID,
      displayName: "Codex",
      isDefault: true,
      notice: signedInNotice,
    });
  } else if (accounts.length === 0) {
    registerCodexInstance({
      instanceId: VPS_DEFAULT_INSTANCE_ID,
      displayName: "Codex",
      isDefault: true,
      notice: signedInNotice,
      ...(canSelectModel ? {} : { unavailableReason: signedInNotice }),
    });
  } else {
    if (activeAccounts.length > 1) {
      registerCodexInstance({
        instanceId: VPS_AUTO_INSTANCE_ID,
        displayName: resolve(msg("Codex (Automatic)")),
        isDefault: true,
        notice: resolve(msg("Signed in on VPS · Automatic account")),
        ...(canSelectModel ? {} : { unavailableReason: signedInNotice }),
      });
    }
    for (const [index, entry] of activeAccounts.entries()) {
      const instanceId = ProviderInstanceId.make(`${VPS_ACCOUNT_PREFIX}${index}`);
      accountByInstanceId.set(instanceId, entry.name);
      instanceIdByAccount.set(entry.name, instanceId);
      registerCodexInstance({
        instanceId,
        displayName: entry.name,
        isDefault: activeAccounts.length === 1 && index === 0,
        notice: signedInNotice,
        ...(canSelectModel ? {} : { unavailableReason: signedInNotice }),
      });
    }
    for (const [index, entry] of unavailableVpsAccounts.entries()) {
      registerCodexInstance({
        instanceId: ProviderInstanceId.make(`${VPS_UNAVAILABLE_PREFIX}${index}`),
        displayName: entry.name,
        isDefault: false,
        notice: unavailableVpsNotice,
        unavailableReason: unavailableVpsNotice,
      });
    }
  }

  // Include the user's other normal main-app accounts and providers, clearly marked unavailable for Cloud.
  const otherProviders = collectOtherServerProviders(serverConfigs);
  let addedOtherNonCodex = false;
  let otherIndex = 0;
  for (const provider of otherProviders) {
    const label = resolveProviderInstanceDisplayName(provider);
    if (provider.driver === "codex") {
      if (accounts.length === 0 && provider.instanceId === "codex") {
        continue;
      }
      if (vpsAccountNames.has(normalizeName(label))) {
        continue;
      }
    } else {
      addedOtherNonCodex = true;
    }
    const instanceId = ProviderInstanceId.make(`${OTHER_PROVIDER_PREFIX}${otherIndex++}`);
    const accentColor = normalizeProviderAccentColor(provider.accentColor);
    const modelsList: ReadonlyArray<ServerProviderModel> = provider.models.map((model) => ({
      ...model,
      capabilities: null,
    }));
    instanceEntries.push(
      buildEntry({
        instanceId,
        driver: provider.driver,
        displayName: label,
        accentColor,
        iconUrl: provider.iconUrl,
        isDefault: false,
        models: modelsList,
      }),
    );
    modelOptionsByInstance.set(
      instanceId,
      provider.models.map((model) => {
        const shortName = resolveModelShortName(model, provider.driver);
        return {
          slug: model.slug,
          name: model.name,
          ...(shortName ? { shortName } : {}),
          isCustom: model.isCustom,
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          ...(model.isDefault ? { isDefault: true } : {}),
          ...(model.isLegacy ? { isLegacy: true } : {}),
          isUnavailable: true,
        };
      }),
    );
    dimmedInstanceIds.add(instanceId);
    noticeByInstance.set(instanceId, otherNotSignedInNotice);
    disabledReasonByInstance.set(instanceId, otherNotSignedInNotice);
  }

  if (!addedOtherNonCodex) {
    for (const fallback of FALLBACK_OTHER_PROVIDERS) {
      const instanceId = ProviderInstanceId.make(fallback.id);
      const serverModels: ReadonlyArray<ServerProviderModel> = fallback.models.map(
        (model, index) => {
          const shortName = resolveModelShortName({ name: model.name }, fallback.driver);
          return {
            slug: model.slug,
            name: model.name,
            ...(shortName ? { shortName } : {}),
            isCustom: false,
            isDefault: index === 0,
            capabilities: null,
          };
        },
      );
      instanceEntries.push(
        buildEntry({
          instanceId,
          driver: fallback.driver,
          displayName: fallback.displayName,
          isDefault: false,
          models: serverModels,
        }),
      );
      modelOptionsByInstance.set(
        instanceId,
        fallback.models.map((model, index) => {
          const shortName = resolveModelShortName({ name: model.name }, fallback.driver);
          return {
            slug: model.slug,
            name: model.name,
            ...(shortName ? { shortName } : {}),
            isCustom: false,
            ...(index === 0 ? { isDefault: true } : {}),
            isUnavailable: true,
          };
        }),
      );
      dimmedInstanceIds.add(instanceId);
      noticeByInstance.set(instanceId, otherNotSignedInNotice);
      disabledReasonByInstance.set(instanceId, otherNotSignedInNotice);
    }
  }

  const activeInstanceId = (() => {
    if (!vps) return DIRECT_DEFAULT_INSTANCE_ID;
    if (accounts.length === 0) return VPS_DEFAULT_INSTANCE_ID;
    if (selectedAccount) {
      const matching = instanceIdByAccount.get(selectedAccount);
      if (matching) return matching;
    }
    if (activeAccounts.length > 1) return VPS_AUTO_INSTANCE_ID;
    if (activeAccounts.length === 1) {
      return instanceIdByAccount.get(activeAccounts[0]!.name) ?? VPS_DEFAULT_INSTANCE_ID;
    }
    return instanceEntries[0]?.instanceId ?? VPS_DEFAULT_INSTANCE_ID;
  })();

  const resolvedModelEntry =
    (selectedModel ? availableModels.find((entry) => entry.id === selectedModel) : undefined) ??
    availableModels[0];
  const effectiveModelId = resolvedModelEntry?.id ?? "";
  const supportedEfforts = resolvedModelEntry?.efforts ?? [];
  const effectiveEffort =
    selectedEffort && supportedEfforts.includes(selectedEffort) ? selectedEffort : "";
  const activeEntry =
    instanceEntries.find((entry) => entry.instanceId === activeInstanceId) ?? instanceEntries[0];

  return {
    instanceEntries,
    modelOptionsByInstance,
    activeInstanceId,
    activeModelSlug: effectiveModelId,
    activeProviderModels: activeEntry?.models ?? [],
    activeModelOptions: buildCloudOptionSelections(effectiveEffort),
    effectiveModelId,
    effectiveEffort,
    dimmedInstanceIds,
    getInstanceNotice: (entry) => noticeByInstance.get(entry.instanceId) ?? null,
    getDimmedInstanceTooltip: (entry) => {
      const reason = noticeByInstance.get(entry.instanceId);
      return reason ? `${entry.displayName} · ${reason}` : entry.displayName;
    },
    getModelDisabledReason: (instanceId) => disabledReasonByInstance.get(instanceId) ?? null,
    accountForInstanceId: (instanceId) => accountByInstanceId.get(instanceId) ?? "",
  };
}
