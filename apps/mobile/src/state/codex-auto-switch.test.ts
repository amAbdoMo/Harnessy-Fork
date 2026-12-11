import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "@effect/vitest";
import { resolveMobileCodexQuotaFallback } from "./codex-auto-switch";

const now = Date.parse("2026-12-02T12:00:00Z");
const model = "gpt-5.4";
const projectId = ProjectId.make("project-1");
const selected = ProviderInstanceId.make("codex");
const selection = { instanceId: selected, model };

function codexAccount(id: string, fiveHours: number, week: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    checkedAt: new Date(now).toISOString(),
    version: null,
    auth: { status: "authenticated", email: `${id}@example.test` },
    continuation: { groupKey: "codex:home:/shared" },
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

function config(
  providers: ReadonlyArray<ServerProvider>,
  overrides?: ServerConfig["settings"]["projectSettingsOverrides"],
): Pick<ServerConfig, "providers" | "settings"> {
  return {
    providers,
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      ...(overrides ? { projectSettingsOverrides: overrides } : {}),
    },
  };
}

const noRefresh = () => Effect.undefined;

describe("resolveMobileCodexQuotaFallback", () => {
  const source = codexAccount("codex", 100, 20);
  const alternate = codexAccount("codex_business", 10, 15);
  const idleThread = { projectId, runtime: { status: "idle" as const }, latestRun: null };
  const baseMessage = { text: "continue the work" };

  it.effect("stays on the selected account at 95%-99% and switches at 100%", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      expect(
        yield* resolveMobileCodexQuotaFallback({
          autoSwitchEnabled: true,
          queuedMessage: baseMessage,
          thread: idleThread,
          modelSelection: selection,
          serverConfig: config([codexAccount("codex", 96, 20), alternate]),
          refresh: noRefresh,
        }),
      ).toBeUndefined();
      const picked = yield* resolveMobileCodexQuotaFallback({
        autoSwitchEnabled: true,
        queuedMessage: baseMessage,
        thread: idleThread,
        modelSelection: selection,
        serverConfig: config([source, alternate]),
        refresh: noRefresh,
      });
      expect(picked).toBe(alternate.instanceId);
    }),
  );

  it.effect(
    "stays on the selected account when disabled, busy, queued, steered, fresh, compacting, or slash",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now);
        const base = {
          autoSwitchEnabled: true,
          queuedMessage: baseMessage,
          thread: idleThread,
          modelSelection: selection,
          serverConfig: config([source, alternate]),
          refresh: noRefresh,
        };
        expect(
          yield* resolveMobileCodexQuotaFallback({ ...base, autoSwitchEnabled: false }),
        ).toBeUndefined();
        expect(
          yield* resolveMobileCodexQuotaFallback({
            ...base,
            queuedMessage: { ...baseMessage, dispatchMode: "queue" },
          }),
        ).toBeUndefined();
        expect(
          yield* resolveMobileCodexQuotaFallback({
            ...base,
            queuedMessage: { ...baseMessage, dispatchMode: "steer" },
          }),
        ).toBeUndefined();
        expect(
          yield* resolveMobileCodexQuotaFallback({
            ...base,
            queuedMessage: { ...baseMessage, compactBeforeSend: true },
          }),
        ).toBeUndefined();
        expect(
          yield* resolveMobileCodexQuotaFallback({
            ...base,
            queuedMessage: { ...baseMessage, freshContext: true },
          }),
        ).toBeUndefined();
        expect(
          yield* resolveMobileCodexQuotaFallback({
            ...base,
            queuedMessage: { text: "/compact" },
          }),
        ).toBeUndefined();
        expect(
          yield* resolveMobileCodexQuotaFallback({
            ...base,
            thread: { ...idleThread, runtime: { status: "running" as const } },
          }),
        ).toBeUndefined();
      }),
  );

  it.effect("skips candidate accounts disabled for the thread's project", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      expect(
        yield* resolveMobileCodexQuotaFallback({
          autoSwitchEnabled: true,
          queuedMessage: baseMessage,
          thread: idleThread,
          modelSelection: selection,
          serverConfig: config([source, alternate], {
            [projectId]: {
              providerInstances: {
                [alternate.instanceId]: { enabled: false },
              },
            },
          }),
          refresh: noRefresh,
        }),
      ).toBeUndefined();
    }),
  );

  it.effect("refreshes stale current and standby quotas before selecting a fallback", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const staleCurrent = {
        ...codexAccount("codex", 40, 20),
        usageLimits: {
          ...codexAccount("codex", 40, 20).usageLimits!,
          checkedAt: "2026-12-02T11:30:00Z",
        },
      };
      const staleAlternate = {
        ...codexAccount("codex_business", 99, 15),
        usageLimits: {
          ...codexAccount("codex_business", 99, 15).usageLimits!,
          checkedAt: "2026-12-02T11:30:00Z",
        },
      };
      const refreshed: Array<ProviderInstanceId> = [];
      const picked = yield* resolveMobileCodexQuotaFallback({
        autoSwitchEnabled: true,
        queuedMessage: baseMessage,
        thread: idleThread,
        modelSelection: selection,
        serverConfig: config([staleCurrent, staleAlternate]),
        refresh: (instanceId) =>
          Effect.sync(() => {
            refreshed.push(instanceId);
            if (instanceId === selected) return codexAccount("codex", 100, 30);
            if (instanceId === alternate.instanceId) return codexAccount("codex_business", 12, 15);
            return undefined;
          }),
      });
      expect(picked).toBe(alternate.instanceId);
      expect(refreshed).toEqual([selected, alternate.instanceId]);
    }),
  );

  it.effect("routes away immediately after a usage_limit failure on the selected account", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const picked = yield* resolveMobileCodexQuotaFallback({
        autoSwitchEnabled: true,
        queuedMessage: baseMessage,
        thread: {
          projectId,
          runtime: {
            status: "failed",
            lastErrorClass: "usage_limit",
            providerInstanceId: selected,
            usageLimitResetAt: null,
          },
          latestRun: { status: "failed", completedAt: "2026-12-02T11:59:00Z" },
        },
        modelSelection: selection,
        serverConfig: config([codexAccount("codex", 40, 20), alternate]),
        refresh: noRefresh,
      });
      expect(picked).toBe(alternate.instanceId);
    }),
  );
});
