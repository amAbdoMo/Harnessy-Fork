import type { EnvironmentId, ServerProviderUsageWindow } from "@t3tools/contracts";
import type { LimitAccount, LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { resetLabels } from "./UsageLimitsSection";

const EXPIRED_RESET_GRACE_MS = 60_000;

export interface OfflineLimitsSummary {
  readonly offlineLabels: readonly string[];
  readonly offlineIds: ReadonlySet<EnvironmentId>;
  readonly allOffline: boolean;
}

export function offlineLimitEnvironments(
  presentations: ReadonlyMap<
    EnvironmentId,
    {
      readonly entry: { readonly target: { readonly label: string } };
      readonly connection: { readonly phase: string };
    }
  >,
): OfflineLimitsSummary {
  const offlineLabels: string[] = [];
  const offlineIds = new Set<EnvironmentId>();
  for (const [environmentId, presentation] of presentations) {
    if (presentation.connection.phase !== "connected") {
      offlineIds.add(environmentId);
      offlineLabels.push(presentation.entry.target.label);
    }
  }
  return {
    offlineLabels,
    offlineIds,
    allOffline: presentations.size > 0 && offlineIds.size === presentations.size,
  };
}

export function latestLimitsCheckedAt(accounts: readonly LimitAccount[]): string | null {
  let latestMs = -Infinity;
  let latestIso: string | null = null;
  for (const account of accounts) {
    const parsed = Date.parse(account.limits.checkedAt);
    if (Number.isFinite(parsed) && parsed > latestMs) {
      latestMs = parsed;
      latestIso = account.limits.checkedAt;
    }
  }
  return latestIso;
}

export function isAccountOffline(
  account: LimitAccount,
  offlineIds: ReadonlySet<EnvironmentId>,
): boolean {
  return (
    account.environments.length > 0 &&
    account.environments.every((environment) => offlineIds.has(environment.environmentId))
  );
}

export function expiredResetElapsedMs(
  window: ServerProviderUsageWindow,
  now: number,
): number | null {
  if (!window.resetsAt) return null;
  const resetsAt = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsAt)) return null;
  const elapsed = now - resetsAt;
  return elapsed >= EXPIRED_RESET_GRACE_MS ? elapsed : null;
}

export function windowResetLabels(
  window: ServerProviderUsageWindow,
  now: number,
  resolve: MessageResolver,
  offline: boolean,
): { readonly full: string; readonly compact: string; readonly expired: boolean } | null {
  if (offline) {
    const elapsed = expiredResetElapsedMs(window, now);
    if (elapsed !== null) {
      const duration = formatDuration(elapsed, resolve);
      return {
        full: resolve(msg("Reset {duration} ago · reconnect to refresh", { duration })),
        compact: resolve(msg("Reset {duration} ago", { duration })),
        expired: true,
      };
    }
  }
  const live = resetLabels(window, now, resolve);
  return live ? { ...live, expired: false } : null;
}

export function poolHasExpiredOfflineReset(
  pool: LimitPoolWindow,
  now: number,
  offlineIds: ReadonlySet<EnvironmentId>,
): boolean {
  return pool.columns.some(
    (member) =>
      member.window !== null &&
      isAccountOffline(member.account, offlineIds) &&
      expiredResetElapsedMs(member.window, now) !== null,
  );
}
