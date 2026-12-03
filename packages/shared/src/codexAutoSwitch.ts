import {
  isProviderAvailable,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { exhaustedUsageWindow } from "./usageLimits.ts";

export const USAGE_WARNING_PERCENT = 95;
const MAX_QUOTA_AGE_MS = 10 * 60_000;

export function readableProviderUsageLimits(provider: ServerProvider | undefined) {
  if (
    !provider?.enabled ||
    provider.auth.status === "unauthenticated" ||
    !isProviderAvailable(provider)
  ) {
    return undefined;
  }
  return provider.usageLimits;
}

export function isProviderNearLimit(
  provider: ServerProvider | undefined,
  threshold = USAGE_WARNING_PERCENT,
): boolean {
  return (
    readableProviderUsageLimits(provider)?.windows.some(
      (window) => window.usedPercent >= threshold,
    ) ?? false
  );
}

function codexQuotaLimits(provider: ServerProvider) {
  const limits = provider.usageLimits;
  if (
    provider.driver !== "codex" ||
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    provider.status !== "ready" ||
    provider.auth.status !== "authenticated" ||
    !limits ||
    limits.unavailable ||
    limits.needsUsageAccess ||
    limits.externalUsage
  ) {
    return undefined;
  }
  return limits;
}

function isRecentQuota(limits: ServerProviderUsageLimits, now: number): boolean {
  return Date.parse(limits.checkedAt) > now - MAX_QUOTA_AGE_MS;
}

function readCodexQuota(limits: ServerProviderUsageLimits, model: string, now: number) {
  let fiveHours: number | undefined;
  let week: number | undefined;
  for (const window of limits.windows) {
    if (window.modelIds && !window.modelIds.includes(model)) continue;
    if (window.providerIds && !window.providerIds.includes(model.split("/")[0] ?? "")) continue;
    if (window.resetsAt && !(Date.parse(window.resetsAt) > now)) continue;
    if (window.windowDurationMins === 300) fiveHours = Math.max(fiveHours ?? 0, window.usedPercent);
    if (window.windowDurationMins === 10_080) week = Math.max(week ?? 0, window.usedPercent);
  }
  return { fiveHours, week };
}

function supportsSelection(provider: ServerProvider, selection: ModelSelection) {
  const model = provider.models.find(
    (option) => option.slug === selection.model && !option.isLegacy,
  );
  if (model === undefined) return false;
  return (selection.options ?? []).every(({ id, value }) => {
    const option = model.capabilities?.optionDescriptors?.find(
      (descriptor) => descriptor.id === id,
    );
    return option?.type === "boolean"
      ? typeof value === "boolean"
      : option?.options.some((choice) => choice.id === value) === true;
  });
}

function codexQuotaFallbackCandidates(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
) {
  const current = providers.find((provider) => provider.instanceId === selection.instanceId);
  const continuationGroupKey = current?.continuation?.groupKey;
  if (!current || !continuationGroupKey) return [];
  const limits = codexQuotaLimits(current);
  if (!limits || !isRecentQuota(limits, now)) return [];
  const quota = readCodexQuota(limits, selection.model, now);
  if (Math.max(quota.fiveHours ?? 0, quota.week ?? 0) < USAGE_WARNING_PERCENT) {
    return [];
  }
  return providers.flatMap((provider) => {
    if (provider === current || provider.continuation?.groupKey !== continuationGroupKey) return [];
    const candidateLimits = codexQuotaLimits(provider);
    if (!candidateLimits) return [];
    const sameEmail =
      current.auth.email && current.auth.email.toLowerCase() === provider.auth.email?.toLowerCase();
    const fingerprint = limits.credentialFingerprint;
    if (
      (sameEmail && current.auth.workspaceId === provider.auth.workspaceId) ||
      (fingerprint && fingerprint === candidateLimits.credentialFingerprint) ||
      !supportsSelection(provider, selection)
    ) {
      return [];
    }
    return [{ provider, limits: candidateLimits }];
  });
}

/** Finds a lower-usage Codex login that can continue the same native thread and model options. */
export function pickCodexQuotaFallback(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ProviderInstanceId | undefined {
  let best: ServerProvider | undefined;
  let bestUsage = USAGE_WARNING_PERCENT;
  for (const { provider, limits } of codexQuotaFallbackCandidates(selection, providers, now)) {
    if (!isRecentQuota(limits, now)) continue;
    const { fiveHours, week } = readCodexQuota(limits, selection.model, now);
    if (fiveHours === undefined || week === undefined) continue;
    const used = Math.max(fiveHours, week);
    if (used >= bestUsage || exhaustedUsageWindow(provider, now, selection.model)) continue;
    best = provider;
    bestUsage = used;
  }
  return best?.instanceId;
}

export function staleCodexQuotaFallbackAccounts(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ReadonlyArray<ProviderInstanceId> {
  return codexQuotaFallbackCandidates(selection, providers, now).flatMap(({ provider, limits }) =>
    isRecentQuota(limits, now) ? [] : [provider.instanceId],
  );
}
