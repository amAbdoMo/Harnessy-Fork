import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { codexQuotaFallbackOptionsForThread } from "@t3tools/shared/codexAutoSwitch";
import { expect, it } from "vite-plus/test";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { resolveCodexQuotaFallback } from "./codexAutoSwitch";

const now = Date.parse("2026-12-02T12:00:00Z");
const model = "gpt-5.4";
const selected = ProviderInstanceId.make("codex");
const selection = { instanceId: selected, model };

function account(id: string, fiveHours: number, week: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    checkedAt: new Date(now).toISOString(),
    version: null,
    auth: { status: "authenticated", email: `${id}@example.test` },
    continuation: { groupKey: "shared" },
    models: [{ slug: model, name: model, isCustom: false, capabilities: null }],
    skills: [],
    slashCommands: [],
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "5h",
          windowDurationMins: 300,
          usedPercent: fiveHours,
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "7d",
          windowDurationMins: 10_080,
          usedPercent: week,
        },
      ],
    },
  };
}

function choose(...providers: ServerProvider[]) {
  return resolveCodexQuotaFallback(
    selection,
    deriveProviderInstanceEntries(providers),
    () => now,
    async () => undefined,
  );
}

it("switches at 100% and chooses headroom across both windows", async () => {
  const alternate = account("alternate", 1, 60);
  const best = account("best", 25, 27);
  expect(await choose(account("codex", 95, 20), alternate, best)).toBeUndefined();
  expect(await choose(account("codex", 99, 99), alternate, best)).toBeUndefined();
  expect(await choose(account("codex", 20, 100), alternate, best)).toBe(best.instanceId);
  expect(await choose(account("codex", 100, 20), account("almost-full", 96, 20))).toBe(
    ProviderInstanceId.make("almost-full"),
  );
});

it("keeps the selected account when alternatives cannot use its native thread or model", async () => {
  const alternate = account("alternate", 20, 25);
  const source = account("codex", 100, 0);
  expect(
    await choose(source, { ...alternate, continuation: { groupKey: "isolated" } }),
  ).toBeUndefined();
  expect(await choose(source, { ...alternate, enabled: false })).toBeUndefined();
  expect(await choose(source, { ...alternate, models: [] })).toBeUndefined();
  expect(await choose(source, { ...alternate, auth: { ...source.auth } })).toBeUndefined();
  expect(
    await resolveCodexQuotaFallback(
      { ...selection, options: [{ id: "fastMode", value: true }] },
      deriveProviderInstanceEntries([source, alternate]),
      () => now,
      async () => undefined,
    ),
  ).toBeUndefined();
});

it("ignores unrefreshed, expired and exhausted alternative readings", async () => {
  const source = account("codex", 100, 0);
  const alternate = account("alternate", 0, 0);
  const limits = alternate.usageLimits!;
  expect(
    await choose(source, {
      ...alternate,
      usageLimits: { ...limits, checkedAt: "2026-12-02T11:40:00Z" },
    }),
  ).toBeUndefined();
  expect(
    await choose(source, {
      ...alternate,
      usageLimits: {
        ...limits,
        windows: limits.windows.map((window) => ({ ...window, resetsAt: "2026-12-02T11:59:00Z" })),
      },
    }),
  ).toBeUndefined();
  expect(await choose(source, account("alternate", 100, 0))).toBeUndefined();
});

it.each([
  [20, "alternate"],
  [96, "alternate"],
  [100, undefined],
] as const)(
  "uses refreshed standby quota of %s%% before routing",
  async (usedPercent, expected) => {
    const source = account("codex", 100, 15);
    const alternate = account("alternate", 12, 20);
    const stale = {
      ...alternate,
      usageLimits: { ...alternate.usageLimits!, checkedAt: "2026-12-02T11:28:00Z" },
    };
    expect(
      await resolveCodexQuotaFallback(
        selection,
        deriveProviderInstanceEntries([source, stale]),
        () => now,
        async (instanceId) =>
          instanceId === alternate.instanceId ? account("alternate", usedPercent, 20) : undefined,
      ),
    ).toBe(expected);
  },
);

it("refreshes a stale current account and an expired standby window before routing", async () => {
  const staleSource = {
    ...account("codex", 40, 20),
    usageLimits: {
      ...account("codex", 40, 20).usageLimits!,
      checkedAt: "2026-12-02T11:24:00Z",
    },
  };
  const expiredStandby = {
    ...account("alternate", 100, 15),
    usageLimits: {
      ...account("alternate", 100, 15).usageLimits!,
      windows: account("alternate", 100, 15).usageLimits!.windows.map((window) => ({
        ...window,
        resetsAt: "2026-12-02T11:59:00Z",
      })),
    },
  };
  const refreshedIds: Array<ProviderInstanceId> = [];
  const picked = await resolveCodexQuotaFallback(
    selection,
    deriveProviderInstanceEntries([staleSource, expiredStandby]),
    () => now,
    async (instanceId) => {
      refreshedIds.push(instanceId);
      if (instanceId === selected) return account("codex", 100, 40);
      if (instanceId === expiredStandby.instanceId) return account("alternate", 5, 15);
      return undefined;
    },
  );
  expect(picked).toBe(expiredStandby.instanceId);
  expect(refreshedIds).toEqual([selected, expiredStandby.instanceId]);
});

it("refreshes the current account after a turn completes or when near limit and older than 60s", async () => {
  const alternate = account("alternate", 10, 15);
  const preTurnSource = {
    ...account("codex", 60, 20),
    usageLimits: {
      ...account("codex", 60, 20).usageLimits!,
      checkedAt: "2026-12-02T11:56:00Z",
    },
  };
  const refreshedAfterTurn: Array<ProviderInstanceId> = [];
  expect(
    await resolveCodexQuotaFallback(
      selection,
      deriveProviderInstanceEntries([preTurnSource, alternate]),
      () => now,
      async (instanceId) => {
        refreshedAfterTurn.push(instanceId);
        return instanceId === selected ? account("codex", 100, 25) : undefined;
      },
      codexQuotaFallbackOptionsForThread(
        { latestRun: { completedAt: "2026-12-02T11:58:00Z" } },
        selected,
        now,
      ),
    ),
  ).toBe(alternate.instanceId);
  expect(refreshedAfterTurn).toEqual([selected]);

  const nearLimitSource = {
    ...account("codex", 84, 20),
    usageLimits: {
      ...account("codex", 84, 20).usageLimits!,
      checkedAt: "2026-12-02T11:58:30Z",
    },
  };
  const refreshedNearLimit: Array<ProviderInstanceId> = [];
  expect(
    await resolveCodexQuotaFallback(
      selection,
      deriveProviderInstanceEntries([nearLimitSource, alternate]),
      () => now,
      async (instanceId) => {
        refreshedNearLimit.push(instanceId);
        return instanceId === selected ? account("codex", 100, 25) : undefined;
      },
    ),
  ).toBe(alternate.instanceId);
  expect(refreshedNearLimit).toEqual([selected]);
});

it("routes away from a usage-limited thread unless its reset time has already passed", async () => {
  const source = account("codex", 60, 20);
  const alternate = account("alternate", 10, 15);
  const refreshed: Array<ProviderInstanceId> = [];

  expect(
    await resolveCodexQuotaFallback(
      selection,
      deriveProviderInstanceEntries([source, alternate]),
      () => now,
      async (instanceId) => {
        refreshed.push(instanceId);
        return undefined;
      },
      codexQuotaFallbackOptionsForThread(
        {
          runtime: {
            status: "failed",
            lastErrorClass: "usage_limit",
            providerInstanceId: selected,
            usageLimitResetAt: null,
          },
        },
        selected,
        now,
      ),
    ),
  ).toBe(alternate.instanceId);
  expect(refreshed).toEqual([]);

  expect(
    await resolveCodexQuotaFallback(
      selection,
      deriveProviderInstanceEntries([source, alternate]),
      () => now,
      async () => undefined,
      codexQuotaFallbackOptionsForThread(
        {
          runtime: {
            status: "failed",
            lastErrorClass: "usage_limit",
            providerInstanceId: selected,
            usageLimitResetAt: "2026-12-02T11:59:00Z",
          },
        },
        selected,
        now,
      ),
    ),
  ).toBeUndefined();
});
