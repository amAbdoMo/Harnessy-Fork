import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelCapabilities,
  type ModelSelection,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import type { CloudModel, CloudProject } from "./projectGateway";

const DEFAULT_CLOUD_MODELS: readonly CloudModel[] = [
  {
    id: "gpt-6.3-astra",
    name: "GPT-6.3-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
    default_effort: "low",
  },
  {
    id: "gpt-6.2-astra",
    name: "GPT-6.2-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "low",
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "medium",
  },
  {
    id: "gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "low",
  },
  {
    id: "gpt-6.1-sol",
    name: "GPT-6.1-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "medium",
  },
  {
    id: "gpt-6-astra",
    name: "GPT-6-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "low",
  },
  {
    id: "gpt-6-sol",
    name: "GPT-6-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "medium",
  },
  {
    id: "gpt-6-luna",
    name: "GPT-6-Luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    default_effort: "medium",
  },
  {
    id: "gpt-5.6-luna",
    name: "GPT-5.6-Luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    default_effort: "medium",
  },
];

const VPS_DEFAULT_INSTANCE_ID = "vps_codex_default";
const VPS_AUTO_INSTANCE_ID = "vps_codex_auto";
const VPS_ACCOUNT_PREFIX = "vps_codex_acct_";
const VPS_UNAVAILABLE_PREFIX = "vps_codex_unavail_";
const OTHER_PROVIDER_PREFIX = "vps_other_";
const CODEX_DRIVER = ProviderDriverKind.make("codex");

const FALLBACK_OTHER_PROVIDERS: ReadonlyArray<{
  readonly key: string;
  readonly driver: ProviderDriverKind;
  readonly label: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}> = [
  {
    key: `${OTHER_PROVIDER_PREFIX}claudeAgent`,
    driver: ProviderDriverKind.make("claudeAgent"),
    label: "Claude",
    models: [
      { slug: "claude-opus-4-7", name: "Claude Opus 4.7" },
      { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
      { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
    ],
  },
  {
    key: `${OTHER_PROVIDER_PREFIX}antigravity`,
    driver: ProviderDriverKind.make("antigravity"),
    label: "Antigravity",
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

function buildCloudModelCapabilities(
  entry: CloudModel,
  resolve: MessageResolver,
): ModelCapabilities | null {
  if (entry.efforts.length === 0) return null;
  const defaultId =
    entry.default_effort && entry.efforts.includes(entry.default_effort)
      ? entry.default_effort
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

function formatVpsAccountWindows(
  windows:
    | ReadonlyArray<{
        readonly used: number;
        readonly minutes?: number | null;
      }>
    | undefined,
  resolve: MessageResolver,
): string | null {
  if (!windows?.length) return null;
  const parts: string[] = [];
  for (const window of windows.slice(0, 2)) {
    const mins = window.minutes;
    const label =
      mins === 300
        ? resolve(msg("5h", { $context: "five-hour usage window" }))
        : mins === 10_080
          ? resolve(msg("7d", { $context: "seven-day usage window" }))
          : mins && mins % 60 === 0
            ? `${mins / 60}h`
            : mins
              ? `${mins}m`
              : resolve(msg("Usage"));
    parts.push(`${label} ${Math.round(window.used)}%`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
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

export interface CloudModelCatalog {
  readonly supportsOptions: boolean;
  readonly availableModels: ReadonlyArray<CloudModel>;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly selectedModelOption: ModelOption | null;
  readonly selectedModelSelection: ModelSelection | null;
  readonly optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly effectiveModelId: string;
  readonly effectiveEffort: string;
  readonly accountForInstanceId: (instanceId: string) => string;
}

export function buildCloudModelCatalog(input: {
  readonly project: CloudProject;
  readonly serverConfigs: ReadonlyMap<string, ServerConfig>;
  readonly selectedAccount: string;
  readonly selectedModel: string;
  readonly selectedEffort: string;
  readonly resolve: MessageResolver;
}): CloudModelCatalog {
  const { project, serverConfigs, selectedAccount, selectedModel, selectedEffort, resolve } = input;
  const supportsOptions = Boolean(project.models?.length);
  const availableModels = supportsOptions ? project.models! : DEFAULT_CLOUD_MODELS;
  const vpsAccounts = project.accounts ?? [];
  const activeAccounts = vpsAccounts.filter((entry) => entry.available !== false);
  const unavailableVpsAccounts = vpsAccounts.filter((entry) => entry.available === false);

  const signedInDetail = supportsOptions
    ? resolve(msg("Signed in on VPS (CLI)"))
    : resolve(msg("Signed in on VPS (CLI) · Default model"));
  const unavailableVpsDetail = resolve(
    msg("Not signed in or limit reached on VPS · Unavailable for Cloud"),
  );
  const notSignedInDetail = resolve(msg("Not signed in on VPS · Unavailable for Cloud"));

  const makeCodexModels = (params: {
    readonly providerKey: string;
    readonly providerLabel: string;
    readonly showBadge: boolean;
    readonly unavailable: boolean;
    readonly subtitle?: string;
  }): ReadonlyArray<ModelOption> => {
    const instanceId = ProviderInstanceId.make(params.providerKey);
    return availableModels.map((entry, index) => {
      const shortName = resolveModelShortName({ name: entry.name }, CODEX_DRIVER);
      return {
        key: `${params.providerKey}:${entry.id}`,
        label: entry.name,
        ...(shortName ? { shortName } : {}),
        subtitle: params.subtitle ?? "",
        providerKey: params.providerKey,
        providerLabel: params.providerLabel,
        providerDriver: "codex",
        providerBadge: {
          displayName: params.providerLabel,
          showBadge: params.showBadge,
        },
        isDefault: index === 0,
        isLegacy: false,
        isUnavailable: params.unavailable,
        capabilities: params.unavailable ? null : buildCloudModelCapabilities(entry, resolve),
        selection: {
          instanceId,
          model: entry.id,
        },
      };
    });
  };

  const groups: ProviderGroup[] = [];
  const accountByInstanceId = new Map<string, string>();
  const instanceIdByAccount = new Map<string, string>();
  const vpsAccountNames = new Set(vpsAccounts.map((entry) => normalizeName(entry.name)));
  const showCodexBadges = vpsAccounts.length > 1;

  if (vpsAccounts.length === 0) {
    groups.push({
      providerKey: VPS_DEFAULT_INSTANCE_ID,
      providerLabel: "Codex",
      providerDetail: signedInDetail,
      defaultCollapsed: false,
      models: makeCodexModels({
        providerKey: VPS_DEFAULT_INSTANCE_ID,
        providerLabel: "Codex",
        showBadge: false,
        unavailable: !supportsOptions,
      }),
    });
  } else {
    if (activeAccounts.length > 1) {
      const autoLabel = resolve(msg("Codex (Automatic)"));
      groups.push({
        providerKey: VPS_AUTO_INSTANCE_ID,
        providerLabel: autoLabel,
        providerDetail: resolve(msg("Signed in on VPS · Automatic account")),
        defaultCollapsed: selectedAccount !== "",
        models: makeCodexModels({
          providerKey: VPS_AUTO_INSTANCE_ID,
          providerLabel: autoLabel,
          showBadge: true,
          unavailable: !supportsOptions,
        }),
      });
    }
    for (const [index, entry] of activeAccounts.entries()) {
      const providerKey = `${VPS_ACCOUNT_PREFIX}${index}`;
      accountByInstanceId.set(providerKey, entry.name);
      instanceIdByAccount.set(entry.name, providerKey);
      const windowsSummary = formatVpsAccountWindows(entry.windows, resolve);
      groups.push({
        providerKey,
        providerLabel: entry.name,
        providerDetail: windowsSummary
          ? `${resolve(msg("Signed in on VPS (CLI)"))} · ${windowsSummary}`
          : signedInDetail,
        defaultCollapsed: activeAccounts.length > 1 && selectedAccount !== entry.name,
        models: makeCodexModels({
          providerKey,
          providerLabel: entry.name,
          showBadge: showCodexBadges,
          unavailable: !supportsOptions,
        }),
      });
    }
    for (const [index, entry] of unavailableVpsAccounts.entries()) {
      const providerKey = `${VPS_UNAVAILABLE_PREFIX}${index}`;
      groups.push({
        providerKey,
        providerLabel: entry.name,
        providerDetail: unavailableVpsDetail,
        providerDetailWarn: true,
        defaultCollapsed: true,
        models: makeCodexModels({
          providerKey,
          providerLabel: entry.name,
          showBadge: showCodexBadges,
          unavailable: true,
        }),
      });
    }
  }

  // Show the rest of the user's normal main-app accounts/providers so the picker matches Local,
  // while clearly marking them as not signed in on the VPS and unavailable for cloud work.
  const otherProviders = collectOtherServerProviders(serverConfigs);
  let addedOtherNonCodex = false;
  let otherIndex = 0;
  for (const provider of otherProviders) {
    const label = resolveProviderInstanceDisplayName(provider);
    if (provider.driver === "codex") {
      if (vpsAccounts.length === 0 && provider.instanceId === "codex") {
        continue;
      }
      if (vpsAccountNames.has(normalizeName(label))) {
        continue;
      }
    } else {
      addedOtherNonCodex = true;
    }
    const providerKey = `${OTHER_PROVIDER_PREFIX}${otherIndex++}`;
    const instanceId = ProviderInstanceId.make(providerKey);
    const accentColor = normalizeProviderAccentColor(provider.accentColor);
    groups.push({
      providerKey,
      providerLabel: label,
      providerDetail: notSignedInDetail,
      providerDetailWarn: true,
      defaultCollapsed: true,
      models: provider.models.map((model) => {
        const shortName = resolveModelShortName(model, provider.driver);
        return {
          key: `${providerKey}:${model.slug}`,
          label: model.name,
          ...(shortName ? { shortName } : {}),
          subtitle: "",
          providerKey,
          providerLabel: label,
          providerDriver: provider.driver,
          providerIconUrl: provider.driver === "acpRegistry" ? provider.iconUrl : undefined,
          providerBadge: {
            displayName: label,
            ...(accentColor ? { accentColor } : {}),
            showBadge: provider.driver === "codex",
          },
          isDefault: Boolean(model.isDefault),
          isLegacy: Boolean(model.isLegacy),
          isUnavailable: true,
          capabilities: null,
          selection: {
            instanceId,
            model: model.slug,
          },
        };
      }),
    });
  }

  if (!addedOtherNonCodex) {
    for (const fallback of FALLBACK_OTHER_PROVIDERS) {
      const instanceId = ProviderInstanceId.make(fallback.key);
      groups.push({
        providerKey: fallback.key,
        providerLabel: fallback.label,
        providerDetail: notSignedInDetail,
        providerDetailWarn: true,
        defaultCollapsed: true,
        models: fallback.models.map((model, index) => {
          const shortName = resolveModelShortName({ name: model.name }, fallback.driver);
          return {
            key: `${fallback.key}:${model.slug}`,
            label: model.name,
            ...(shortName ? { shortName } : {}),
            subtitle: "",
            providerKey: fallback.key,
            providerLabel: fallback.label,
            providerDriver: fallback.driver,
            isDefault: index === 0,
            isLegacy: false,
            isUnavailable: true,
            capabilities: null,
            selection: {
              instanceId,
              model: model.slug,
            },
          };
        }),
      });
    }
  }

  const activeGroupKey = (() => {
    if (vpsAccounts.length === 0) return VPS_DEFAULT_INSTANCE_ID;
    if (selectedAccount) {
      const matchingKey = instanceIdByAccount.get(selectedAccount);
      if (matchingKey) return matchingKey;
    }
    if (activeAccounts.length > 1) return VPS_AUTO_INSTANCE_ID;
    if (activeAccounts.length === 1) {
      return instanceIdByAccount.get(activeAccounts[0]!.name) ?? VPS_DEFAULT_INSTANCE_ID;
    }
    return groups[0]?.providerKey ?? VPS_DEFAULT_INSTANCE_ID;
  })();

  const activeGroup =
    groups.find((group) => group.providerKey === activeGroupKey) ?? groups[0] ?? null;
  const resolvedModelEntry =
    (selectedModel ? availableModels.find((entry) => entry.id === selectedModel) : undefined) ??
    availableModels[0];
  const effectiveModelId = resolvedModelEntry?.id ?? "";
  const supportedEfforts = resolvedModelEntry?.efforts ?? [];
  const effectiveEffort =
    selectedEffort && supportedEfforts.includes(selectedEffort) ? selectedEffort : "";

  const selectedModelOption =
    activeGroup?.models.find((option) => option.selection.model === effectiveModelId) ??
    activeGroup?.models[0] ??
    null;

  const optionSelections = buildCloudOptionSelections(effectiveEffort);
  const selectedModelSelection: ModelSelection | null = selectedModelOption
    ? {
        ...selectedModelOption.selection,
        ...(optionSelections ? { options: optionSelections } : {}),
      }
    : null;

  const optionDescriptors =
    supportsOptions && selectedModelOption?.capabilities
      ? resolveProviderOptionDescriptors({
          capabilities: selectedModelOption.capabilities,
          selections: selectedModelSelection?.options,
        })
      : [];

  return {
    supportsOptions,
    availableModels,
    providerGroups: groups,
    selectedModelOption,
    selectedModelSelection,
    optionDescriptors,
    effectiveModelId,
    effectiveEffort,
    accountForInstanceId: (instanceId) => accountByInstanceId.get(instanceId) ?? "",
  };
}
