import {
  EnvironmentId,
  ProviderDriverKind,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import type { LimitAccount, LimitPoolWindow } from "@t3tools/shared/usageLimits";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./UsageLimitsSection", () => ({
  resetLabels: (window: ServerProviderUsageWindow, now: number) => {
    if (!window.resetsAt) return null;
    const ms = Date.parse(window.resetsAt) - now;
    if (ms <= 0) return { full: "resets now", compact: "resets now" };
    return { full: "resets in 2h", compact: "2h" };
  },
}));

import { m } from "../../i18n/messages";
import {
  expiredResetElapsedMs,
  isAccountOffline,
  latestLimitsCheckedAt,
  offlineLimitEnvironments,
  poolHasExpiredOfflineReset,
  windowResetLabels,
} from "./offlineLimits";

function makeAccount(
  id: string,
  environmentIds: readonly EnvironmentId[],
  checkedAt: string,
): LimitAccount {
  return {
    key: `codex:${id}`,
    driver: ProviderDriverKind.make("codex"),
    displayName: id,
    email: undefined,
    plan: undefined,
    accentColor: undefined,
    environments: environmentIds.map((environmentId) => ({ environmentId, label: "Desktop" })),
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt,
      windows: [],
    },
  };
}

describe("offlineLimits", () => {
  const env1 = EnvironmentId.make("env-1");
  const env2 = EnvironmentId.make("env-2");

  it("identifies offline environments and whether all selected environments are offline", () => {
    const allOff = offlineLimitEnvironments(
      new Map([
        [env1, { entry: { target: { label: "Desktop" } }, connection: { phase: "offline" } }],
      ]),
    );
    expect(allOff.allOffline).toBe(true);
    expect(allOff.offlineLabels).toEqual(["Desktop"]);
    expect(allOff.offlineIds.has(env1)).toBe(true);

    const partial = offlineLimitEnvironments(
      new Map([
        [env1, { entry: { target: { label: "Desktop" } }, connection: { phase: "reconnecting" } }],
        [env2, { entry: { target: { label: "VPS" } }, connection: { phase: "connected" } }],
      ]),
    );
    expect(partial.allOffline).toBe(false);
    expect(partial.offlineLabels).toEqual(["Desktop"]);
    expect(partial.offlineIds.has(env1)).toBe(true);
    expect(partial.offlineIds.has(env2)).toBe(false);
  });

  it("picks the most recent valid checkedAt timestamp across accounts", () => {
    const accounts = [
      makeAccount("a", [env1], "2026-12-06T08:00:00.000Z"),
      makeAccount("b", [env1], "2026-12-06T09:30:00.000Z"),
      makeAccount("c", [env1], "not-a-date"),
    ];
    expect(latestLimitsCheckedAt(accounts)).toBe("2026-12-06T09:30:00.000Z");
    expect(latestLimitsCheckedAt([])).toBeNull();
  });

  it("treats an account as offline only when all of its reporting environments are offline", () => {
    const offlineIds = new Set<EnvironmentId>([env1]);
    expect(isAccountOffline(makeAccount("a", [env1], "2026-12-06T09:00:00.000Z"), offlineIds)).toBe(
      true,
    );
    expect(
      isAccountOffline(makeAccount("b", [env1, env2], "2026-12-06T09:00:00.000Z"), offlineIds),
    ).toBe(false);
  });

  it("reports expired reset labels when offline and past the reset grace window", () => {
    const now = Date.parse("2026-12-06T12:00:00.000Z");
    const expiredWindow: ServerProviderUsageWindow = {
      id: "primary",
      kind: "session",
      label: "5h",
      usedPercent: 100,
      resetsAt: "2026-12-06T10:00:00.000Z",
    };

    expect(expiredResetElapsedMs(expiredWindow, now)).toBe(2 * 60 * 60_000);
    expect(windowResetLabels(expiredWindow, now, m, true)).toEqual({
      full: "Reset 2h 0m ago · reconnect to refresh",
      compact: "Reset 2h 0m ago",
      expired: true,
    });

    // While connected, keeps the live "resets now" label.
    expect(windowResetLabels(expiredWindow, now, m, false)).toEqual({
      full: "resets now",
      compact: "resets now",
      expired: false,
    });

    // Within the 60s grace window, still uses live countdown even when offline.
    const justPassed: ServerProviderUsageWindow = {
      ...expiredWindow,
      resetsAt: "2026-12-06T11:59:30.000Z",
    };
    expect(expiredResetElapsedMs(justPassed, now)).toBeNull();
    expect(windowResetLabels(justPassed, now, m, true)?.expired).toBe(false);
  });

  it("detects when a pool has an account whose reset passed while offline", () => {
    const now = Date.parse("2026-12-06T12:00:00.000Z");
    const account = makeAccount("a", [env1], "2026-12-06T09:00:00.000Z");
    const pool = {
      id: "primary",
      kind: "session",
      label: "5h",
      remainingPercent: 0,
      pace: null,
      paceRemainingPercent: null,
      resets: [],
      members: [],
      columns: [
        {
          account,
          refillPercent: 100,
          window: {
            id: "primary",
            kind: "session",
            label: "5h",
            usedPercent: 100,
            resetsAt: "2026-12-06T10:00:00.000Z",
          },
        },
      ],
    } as unknown as LimitPoolWindow;

    expect(poolHasExpiredOfflineReset(pool, now, new Set([env1]))).toBe(true);
    expect(poolHasExpiredOfflineReset(pool, now, new Set())).toBe(false);
  });
});
