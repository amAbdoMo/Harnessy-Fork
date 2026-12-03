import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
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

it("switches at 95% and chooses headroom across both windows", async () => {
  const alternate = account("alternate", 1, 60);
  const best = account("best", 25, 27);
  expect(await choose(account("codex", 94.9, 20), alternate, best)).toBeUndefined();
  expect(await choose(account("codex", 20, 95), alternate, best)).toBe(best.instanceId);
});

it("keeps the selected account when alternatives cannot use its native thread or model", async () => {
  const alternate = account("alternate", 20, 25);
  const source = account("codex", 99, 0);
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
  const source = account("codex", 99, 0);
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
  expect(await choose(source, account("alternate", 95, 0))).toBeUndefined();
});

it.each([
  [20, "alternate"],
  [95, undefined],
] as const)(
  "uses refreshed standby quota of %s%% before routing",
  async (usedPercent, expected) => {
    const source = account("codex", 97, 15);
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
