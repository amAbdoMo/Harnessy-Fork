import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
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

describe("resolveMobileCodexQuotaFallback", () => {
  const source = codexAccount("codex", 96, 20);
  const alternate = codexAccount("codex_business", 10, 15);
  const idleThread = { projectId, runtime: { status: "idle" as const }, latestRun: null };
  const baseMessage = { text: "continue the work" };

  it("picks a compatible account for an idle turn when enabled", () => {
    expect(
      resolveMobileCodexQuotaFallback({
        autoSwitchEnabled: true,
        queuedMessage: baseMessage,
        thread: idleThread,
        modelSelection: selection,
        serverConfig: config([source, alternate]),
        now,
      }),
    ).toBe(alternate.instanceId);
  });

  it("stays on the selected account when disabled, busy, queued, steered, fresh, compacting, or slash", () => {
    const base = {
      autoSwitchEnabled: true,
      queuedMessage: baseMessage,
      thread: idleThread,
      modelSelection: selection,
      serverConfig: config([source, alternate]),
      now,
    };
    expect(resolveMobileCodexQuotaFallback({ ...base, autoSwitchEnabled: false })).toBeUndefined();
    expect(
      resolveMobileCodexQuotaFallback({
        ...base,
        queuedMessage: { ...baseMessage, dispatchMode: "queue" },
      }),
    ).toBeUndefined();
    expect(
      resolveMobileCodexQuotaFallback({
        ...base,
        queuedMessage: { ...baseMessage, dispatchMode: "steer" },
      }),
    ).toBeUndefined();
    expect(
      resolveMobileCodexQuotaFallback({
        ...base,
        queuedMessage: { ...baseMessage, compactBeforeSend: true },
      }),
    ).toBeUndefined();
    expect(
      resolveMobileCodexQuotaFallback({
        ...base,
        queuedMessage: { ...baseMessage, freshContext: true },
      }),
    ).toBeUndefined();
    expect(
      resolveMobileCodexQuotaFallback({
        ...base,
        queuedMessage: { text: "/compact" },
      }),
    ).toBeUndefined();
    expect(
      resolveMobileCodexQuotaFallback({
        ...base,
        thread: { ...idleThread, runtime: { status: "running" as const } },
      }),
    ).toBeUndefined();
  });

  it("skips candidate accounts disabled for the thread's project", () => {
    expect(
      resolveMobileCodexQuotaFallback({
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
        now,
      }),
    ).toBeUndefined();
  });
});
