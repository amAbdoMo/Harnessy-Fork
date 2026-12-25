import {
  isProviderAvailable,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import { exhaustedUsageWindow } from "./usageLimits.ts";

export const USAGE_WARNING_PERCENT = 95;
const CODEX_AUTO_SWITCH_PERCENT = 100;
const MAX_QUOTA_AGE_MS = 10 * 60_000;
const NEAR_LIMIT_REFRESH_PERCENT = 80;
const NEAR_LIMIT_MAX_AGE_MS = 60_000;

export interface CodexQuotaFallbackOptions {
  readonly lastRunCompletedAtMs?: number | undefined;
  readonly forceCurrentNearLimit?: boolean | undefined;
}

export function codexQuotaFallbackOptionsForThread(
  thread:
    | {
        readonly latestRun?:
          | { readonly completedAt?: string | null | undefined }
          | null
          | undefined;
        readonly runtime?:
          | {
              readonly status?: string | undefined;
              readonly lastErrorClass?: string | null | undefined;
              readonly providerInstanceId?: ProviderInstanceId | undefined;
              readonly usageLimitResetAt?: string | null | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined,
  selectionInstanceId: ProviderInstanceId,
  now: number,
): CodexQuotaFallbackOptions {
  const completedAt = thread?.latestRun?.completedAt;
  const parsedCompletedAt = completedAt ? Date.parse(completedAt) : Number.NaN;
  const lastRunCompletedAtMs = Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : undefined;
  const runtime = thread?.runtime;
  const resetAt = runtime?.usageLimitResetAt;
  const resetPassed = resetAt ? Date.parse(resetAt) <= now : false;
  const forceCurrentNearLimit =
    runtime?.status === "failed" &&
    runtime.lastErrorClass === "usage_limit" &&
    runtime.providerInstanceId === selectionInstanceId &&
    !resetPassed;
  return {
    ...(lastRunCompletedAtMs !== undefined ? { lastRunCompletedAtMs } : {}),
    ...(forceCurrentNearLimit ? { forceCurrentNearLimit: true } : {}),
  };
}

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

function isEligibleCodexAccount(provider: ServerProvider): boolean {
  return (
    provider.driver === "codex" &&
    provider.enabled &&
    provider.installed &&
    isProviderAvailable(provider) &&
    provider.status === "ready" &&
    provider.auth.status === "authenticated"
  );
}

function codexQuotaLimits(provider: ServerProvider) {
  const limits = provider.usageLimits;
  if (
    !isEligibleCodexAccount(provider) ||
    !limits ||
    limits.unavailable ||
    limits.needsUsageAccess ||
    limits.externalUsage
  ) {
    return undefined;
  }
  return limits;
}

function canProbeCodexQuota(provider: ServerProvider): boolean {
  if (!isEligibleCodexAccount(provider)) return false;
  const limits = provider.usageLimits;
  if (!limits) return true;
  return !limits.unavailable && !limits.needsUsageAccess && !limits.externalUsage;
}

function isRecentQuota(limits: ServerProviderUsageLimits, now: number): boolean {
  return Date.parse(limits.checkedAt) > now - MAX_QUOTA_AGE_MS;
}

function readCodexQuota(limits: ServerProviderUsageLimits, model: string, now: number) {
  let fiveHours: number | undefined;
  let week: number | undefined;
  let maxAny: number | undefined;
  let hasExpiredWindow = false;
  for (const window of limits.windows) {
    if (window.modelIds && !window.modelIds.includes(model)) continue;
    if (window.providerIds && !window.providerIds.includes(model.split("/")[0] ?? "")) continue;
    if (window.resetsAt && !(Date.parse(window.resetsAt) > now)) {
      hasExpiredWindow = true;
      continue;
    }
    maxAny = Math.max(maxAny ?? 0, window.usedPercent);
    if (window.windowDurationMins === 300) fiveHours = Math.max(fiveHours ?? 0, window.usedPercent);
    if (window.windowDurationMins === 10_080) week = Math.max(week ?? 0, window.usedPercent);
  }
  return { fiveHours, week, maxAny, hasExpiredWindow };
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

export function isSameCodexAccount(left: ServerProvider, right: ServerProvider): boolean {
  if (left.driver !== "codex" || right.driver !== "codex") return false;
  const sameEmail =
    Boolean(left.auth.email?.trim()) &&
    left.auth.email!.trim().toLowerCase() === right.auth.email?.trim().toLowerCase();
  const leftFingerprint = left.usageLimits?.credentialFingerprint;
  const rightFingerprint = right.usageLimits?.credentialFingerprint;
  return Boolean(
    (sameEmail && left.auth.workspaceId === right.auth.workspaceId) ||
    (leftFingerprint && leftFingerprint === rightFingerprint),
  );
}

/** Other enabled, authenticated Codex instances pointing to the same underlying account/workspace. */
export function findDuplicateCodexAccounts(
  provider: ServerProvider | undefined,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ServerProvider> {
  if (
    !provider ||
    provider.driver !== "codex" ||
    !provider.enabled ||
    provider.auth.status !== "authenticated"
  ) {
    return [];
  }
  return providers.filter(
    (candidate) =>
      candidate.instanceId !== provider.instanceId &&
      candidate.driver === "codex" &&
      candidate.enabled &&
      candidate.auth.status === "authenticated" &&
      isSameCodexAccount(provider, candidate),
  );
}

function compatibleCodexStandbys(
  current: ServerProvider,
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
) {
  const continuationGroupKey = current.continuation?.groupKey;
  if (!isEligibleCodexAccount(current) || !continuationGroupKey) return [];
  return providers.filter((provider) => {
    if (
      provider === current ||
      !canProbeCodexQuota(provider) ||
      provider.continuation?.groupKey !== continuationGroupKey
    ) {
      return false;
    }
    return !(isSameCodexAccount(current, provider) || !supportsSelection(provider, selection));
  });
}

function currentNeedsCodexFallback(
  current: ServerProvider,
  selection: ModelSelection,
  now: number,
  options?: CodexQuotaFallbackOptions,
): boolean {
  if (options?.forceCurrentNearLimit === true) return true;
  const limits = codexQuotaLimits(current);
  if (!limits || !isRecentQuota(limits, now)) return false;
  if (exhaustedUsageWindow(current, now, selection.model) !== undefined) return true;
  const quota = readCodexQuota(limits, selection.model, now);
  return (
    Math.max(quota.fiveHours ?? 0, quota.week ?? 0, quota.maxAny ?? 0) >= CODEX_AUTO_SWITCH_PERCENT
  );
}

export function needsCurrentCodexQuotaRefresh(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  options?: CodexQuotaFallbackOptions,
): boolean {
  if (options?.forceCurrentNearLimit === true) return false;
  const current = providers.find((provider) => provider.instanceId === selection.instanceId);
  if (!current || !canProbeCodexQuota(current)) return false;
  if (compatibleCodexStandbys(current, selection, providers).length === 0) return false;
  const limits = codexQuotaLimits(current);
  if (!limits || !isRecentQuota(limits, now)) return true;
  const checkedAtMs = Date.parse(limits.checkedAt);
  if (
    options?.lastRunCompletedAtMs !== undefined &&
    Number.isFinite(options.lastRunCompletedAtMs) &&
    !(checkedAtMs >= options.lastRunCompletedAtMs)
  ) {
    return true;
  }
  const quota = readCodexQuota(limits, selection.model, now);
  if (quota.hasExpiredWindow) return true;
  const maxUsed = Math.max(quota.fiveHours ?? 0, quota.week ?? 0, quota.maxAny ?? 0);
  return maxUsed >= NEAR_LIMIT_REFRESH_PERCENT && checkedAtMs <= now - NEAR_LIMIT_MAX_AGE_MS;
}

/** Finds a lower-usage Codex login that can continue the same native thread and model options. */
export function pickCodexQuotaFallback(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  options?: CodexQuotaFallbackOptions,
): ProviderInstanceId | undefined {
  const current = providers.find((provider) => provider.instanceId === selection.instanceId);
  if (!current || !currentNeedsCodexFallback(current, selection, now, options)) return undefined;
  let best: ServerProvider | undefined;
  let bestUsage = CODEX_AUTO_SWITCH_PERCENT;
  for (const provider of compatibleCodexStandbys(current, selection, providers)) {
    const limits = codexQuotaLimits(provider);
    if (!limits || !isRecentQuota(limits, now)) continue;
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
  options?: CodexQuotaFallbackOptions,
): ReadonlyArray<ProviderInstanceId> {
  const current = providers.find((provider) => provider.instanceId === selection.instanceId);
  if (!current || !currentNeedsCodexFallback(current, selection, now, options)) return [];
  return compatibleCodexStandbys(current, selection, providers).flatMap((provider) => {
    const limits = codexQuotaLimits(provider);
    if (!limits || !isRecentQuota(limits, now)) return [provider.instanceId];
    const quota = readCodexQuota(limits, selection.model, now);
    return quota.fiveHours === undefined || quota.week === undefined || quota.hasExpiredWindow
      ? [provider.instanceId]
      : [];
  });
}
