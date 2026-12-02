import type { ModelSelection } from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const CODEX_AUTO_SWITCH_KEY = "harnessy.codex.autoSwitchNearLimit";
export const USAGE_WARNING_PERCENT = 95;
const MAX_QUOTA_AGE_MS = 10 * 60_000;

function readCodexQuota(entry: ProviderInstanceEntry, model: string, now: number) {
  const { snapshot } = entry;
  const limits = snapshot.usageLimits;
  if (
    entry.driverKind !== "codex" ||
    !entry.enabled ||
    !entry.installed ||
    !entry.isAvailable ||
    entry.status !== "ready" ||
    snapshot.auth.status !== "authenticated" ||
    !limits ||
    limits.unavailable ||
    limits.needsUsageAccess ||
    limits.externalUsage ||
    !(Date.parse(limits.checkedAt) > now - MAX_QUOTA_AGE_MS)
  )
    return undefined;

  let fiveHours: number | undefined;
  let week: number | undefined;
  for (const window of limits.windows) {
    if (window.modelIds && !window.modelIds.includes(model)) continue;
    if (window.providerIds && !window.providerIds.includes(model.split("/")[0] ?? "")) continue;
    if (window.resetsAt && !(Date.parse(window.resetsAt) > now)) continue;
    if (window.windowDurationMins === 300) fiveHours = Math.max(fiveHours ?? 0, window.usedPercent);
    if (window.windowDurationMins === 10_080) week = Math.max(week ?? 0, window.usedPercent);
  }
  return { fiveHours, week, limits };
}

/** Finds a lower-usage Codex login that can continue the same native thread and model options. */
export function pickCodexQuotaFallback(
  selection: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  now: number,
) {
  const current = entries.find((entry) => entry.instanceId === selection.instanceId);
  if (!current?.continuationGroupKey) return undefined;
  const quota = readCodexQuota(current, selection.model, now);
  if (!quota || Math.max(quota.fiveHours ?? 0, quota.week ?? 0) < USAGE_WARNING_PERCENT) {
    return undefined;
  }

  let best: ProviderInstanceEntry | undefined;
  let bestUsage = USAGE_WARNING_PERCENT;
  for (const entry of entries) {
    if (entry === current || entry.continuationGroupKey !== current.continuationGroupKey) continue;
    const candidate = readCodexQuota(entry, selection.model, now);
    if (!candidate || candidate.fiveHours === undefined || candidate.week === undefined) continue;
    const used = Math.max(candidate.fiveHours, candidate.week);
    if (used >= bestUsage || exhaustedUsageWindow(entry.snapshot, now, selection.model)) continue;
    const sameEmail =
      current.snapshot.auth.email &&
      current.snapshot.auth.email.toLowerCase() === entry.snapshot.auth.email?.toLowerCase();
    const fingerprint = quota.limits.credentialFingerprint;
    if (
      (sameEmail && current.snapshot.auth.workspaceId === entry.snapshot.auth.workspaceId) ||
      (fingerprint && fingerprint === candidate.limits.credentialFingerprint)
    )
      continue;

    const model = entry.models.find(
      (option) => option.slug === selection.model && !option.isLegacy,
    );
    if (
      !model ||
      selection.options?.some(({ id, value }) => {
        const option = model.capabilities?.optionDescriptors?.find(
          (descriptor) => descriptor.id === id,
        );
        return option?.type === "boolean"
          ? typeof value !== "boolean"
          : !option?.options.some((choice) => choice.id === value);
      })
    )
      continue;
    best = entry;
    bestUsage = used;
  }
  return best?.instanceId;
}
