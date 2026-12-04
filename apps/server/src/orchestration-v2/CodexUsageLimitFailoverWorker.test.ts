import {
  DEFAULT_SERVER_SETTINGS,
  MessageId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "@effect/vitest";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  codexFailoverExcludedInstances,
  handleFailedCodexUsageLimitRun,
} from "./CodexUsageLimitFailoverWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const NOW_ISO = "2026-12-04T15:48:57.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const NOW_UTC = DateTime.makeUnsafe(NOW_MS);
const THREAD_ID = ThreadId.make("thread:codex-failover");
const PROJECT_ID = ProjectId.make("project:codex-failover");
const CODEX_PRIMARY = ProviderInstanceId.make("codex");
const CODEX_BACKUP = ProviderInstanceId.make("codex_2");
const MODEL = "gpt-6.2-sol";

function codexProvider(
  instanceId: ProviderInstanceId,
  fiveHours: number,
  week: number,
  checkedAt = NOW_ISO,
): ServerProvider {
  return {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    checkedAt,
    version: null,
    auth: { status: "authenticated", email: `${instanceId}@example.test` },
    continuation: { groupKey: "codex:home:/shared" },
    models: [{ slug: MODEL, name: MODEL, isCustom: false, capabilities: null }],
    skills: [],
    slashCommands: [],
    usageLimits: {
      checkedAt,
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

function makeRun(input: {
  readonly id: RunId;
  readonly ordinal: number;
  readonly status: OrchestrationV2Run["status"];
  readonly providerInstanceId: ProviderInstanceId;
  readonly manualContinuationOfRunId?: RunId;
}): OrchestrationV2Run {
  return {
    id: input.id,
    threadId: THREAD_ID,
    ordinal: input.ordinal,
    userMessageId: MessageId.make(`msg:${input.ordinal}`),
    assistantMessageId: null,
    providerInstanceId: input.providerInstanceId,
    modelSelection: { instanceId: input.providerInstanceId, model: MODEL },
    status: input.status,
    dispatchMode: { type: "start_immediately" },
    activeAttemptId: null,
    rootNodeId: NodeId.make(`node:${input.ordinal}`),
    requestedAt: NOW_UTC,
    startedAt: input.status === "queued" ? null : NOW_UTC,
    completedAt: input.status === "failed" || input.status === "completed" ? NOW_UTC : null,
    updatedAt: NOW_UTC,
    ...(input.manualContinuationOfRunId === undefined
      ? {}
      : { manualContinuationOfRunId: input.manualContinuationOfRunId }),
  } as unknown as OrchestrationV2Run;
}

function makeUsageLimitErrorItem(run: OrchestrationV2Run): OrchestrationV2TurnItem {
  return {
    id: TurnItemId.make(`err:${run.id}`),
    threadId: THREAD_ID,
    runId: run.id,
    nodeId: run.rootNodeId!,
    providerThreadId: ProviderThreadId.make("provider-thread:1"),
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: run.ordinal * 100 + 2,
    status: "failed",
    title: "Usage limit reached",
    startedAt: NOW_UTC,
    completedAt: NOW_UTC,
    updatedAt: NOW_UTC,
    type: "error",
    failure: {
      class: "usage_limit",
      message: "Your workspace is out of credits. Add credits to continue.",
      code: "usage_limit",
      retryable: null,
    },
  };
}

function makeProjection(input: {
  readonly activeInstanceId: ProviderInstanceId;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
}): OrchestrationV2ThreadProjection {
  return {
    thread: {
      id: THREAD_ID,
      projectId: PROJECT_ID,
      title: "Codex Failover",
      createdBy: "user",
      creationSource: "web",
      providerInstanceId: input.activeInstanceId,
      modelSelection: { instanceId: input.activeInstanceId, model: MODEL },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: THREAD_ID },
      forkedFrom: null,
      activeProviderThreadId: ProviderThreadId.make("provider-thread:1"),
      createdAt: NOW_UTC,
      updatedAt: NOW_UTC,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    messages: [],
    providerSessions: [
      {
        id: ProviderSessionId.make("session:1"),
        driver: ProviderDriverKind.make("codex"),
        providerInstanceId: input.activeInstanceId,
        status: "ready",
        lastError: null,
        createdAt: NOW_UTC,
        updatedAt: NOW_UTC,
      } as OrchestrationV2ThreadProjection["providerSessions"][number],
    ],
    providerThreads: [],
    runs: input.runs,
    attempts: [],
    nodes: [],
    providerTurns: [],
    turnItems: input.turnItems,
    visibleTurnItems: [],
    runtimeRequests: [],
    plans: [],
    checkpoints: [],
    subagents: [],
    handoffs: [],
    sequence: 1,
    updatedAt: NOW_UTC,
  } as unknown as OrchestrationV2ThreadProjection;
}

describe("CodexUsageLimitFailoverWorker", () => {
  it.effect(
    "refreshes stale standby limits and dispatches a failover continuation even with a held queued run",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW_MS);
        const failedRun = makeRun({
          id: RunId.make("run:8"),
          ordinal: 8,
          status: "failed",
          providerInstanceId: CODEX_PRIMARY,
        });
        const queuedRun = makeRun({
          id: RunId.make("run:9"),
          ordinal: 9,
          status: "queued",
          providerInstanceId: CODEX_PRIMARY,
        });
        const projection = makeProjection({
          activeInstanceId: CODEX_PRIMARY,
          runs: [failedRun, queuedRun],
          turnItems: [makeUsageLimitErrorItem(failedRun)],
        });

        let providers: ReadonlyArray<ServerProvider> = [
          codexProvider(CODEX_PRIMARY, 100, 52),
          codexProvider(CODEX_BACKUP, 0, 31, "2026-12-04T15:00:00.000Z"),
        ];
        const refreshed: Array<ProviderInstanceId> = [];
        const dispatched: Array<OrchestrationV2ServerCommand> = [];

        const acted = yield* handleFailedCodexUsageLimitRun(THREAD_ID, failedRun.id).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.mock(ServerSettings.ServerSettingsService)({
                getSettings: Effect.succeed({
                  ...DEFAULT_SERVER_SETTINGS,
                  codexAutoSwitchNearLimit: true,
                }),
              }),
              Layer.mock(Orchestrator.OrchestratorV2)({
                getThreadProjection: () => Effect.succeed(projection),
              }),
              Layer.mock(ProviderRegistry.ProviderRegistry)({
                getProviders: Effect.sync(() => providers),
                refreshUsageLimits: (instanceId) =>
                  Effect.sync(() => {
                    if (instanceId !== undefined) {
                      refreshed.push(instanceId);
                      providers = providers.map((provider) =>
                        provider.instanceId === instanceId
                          ? codexProvider(instanceId, 0, 31, NOW_ISO)
                          : provider,
                      );
                    }
                    return providers;
                  }),
              }),
              Layer.mock(ThreadManagement.ThreadManagementService)({
                dispatch: (command) =>
                  Effect.sync(() => {
                    dispatched.push(command);
                    return { sequence: 2, events: [] } as never;
                  }),
              }),
            ),
          ),
        );

        expect(acted).toBe(true);
        expect(refreshed).toEqual([CODEX_BACKUP]);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "message.dispatch",
          threadId: THREAD_ID,
          manualContinuationOfRunId: failedRun.id,
          codexQuotaFallback: CODEX_BACKUP,
          creationSource: "server",
          dispatchMode: { type: "start_immediately" },
        });
      }),
  );

  it.effect("does nothing when codexAutoSwitchNearLimit is disabled", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      const acted = yield* handleFailedCodexUsageLimitRun(THREAD_ID, RunId.make("run:8")).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ServerSettings.ServerSettingsService)({
              getSettings: Effect.succeed({
                ...DEFAULT_SERVER_SETTINGS,
                codexAutoSwitchNearLimit: false,
              }),
            }),
            Layer.mock(Orchestrator.OrchestratorV2)({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({}),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              dispatch: (command) =>
                Effect.sync(() => {
                  dispatched.push(command);
                  return { sequence: 2, events: [] } as never;
                }),
            }),
          ),
        ),
      );
      expect(acted).toBe(false);
      expect(dispatched).toEqual([]);
    }),
  );

  it.effect("does not ping-pong back to an account that already failed in the same chain", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW_MS);
      const firstFailed = makeRun({
        id: RunId.make("run:8"),
        ordinal: 8,
        status: "failed",
        providerInstanceId: CODEX_PRIMARY,
      });
      const secondFailed = makeRun({
        id: RunId.make("run:9"),
        ordinal: 9,
        status: "failed",
        providerInstanceId: CODEX_BACKUP,
        manualContinuationOfRunId: firstFailed.id,
      });
      const turnItems = [
        makeUsageLimitErrorItem(firstFailed),
        makeUsageLimitErrorItem(secondFailed),
      ];
      expect([
        ...codexFailoverExcludedInstances([firstFailed, secondFailed], turnItems, secondFailed),
      ]).toEqual([CODEX_BACKUP, CODEX_PRIMARY]);

      const projection = makeProjection({
        activeInstanceId: CODEX_BACKUP,
        runs: [firstFailed, secondFailed],
        turnItems,
      });
      const dispatched: Array<OrchestrationV2ServerCommand> = [];
      const acted = yield* handleFailedCodexUsageLimitRun(THREAD_ID, secondFailed.id).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(ServerSettings.ServerSettingsService)({
              getSettings: Effect.succeed({
                ...DEFAULT_SERVER_SETTINGS,
                codexAutoSwitchNearLimit: true,
              }),
            }),
            Layer.mock(Orchestrator.OrchestratorV2)({
              getThreadProjection: () => Effect.succeed(projection),
            }),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed([
                codexProvider(CODEX_PRIMARY, 10, 20),
                codexProvider(CODEX_BACKUP, 100, 31),
              ]),
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              dispatch: (command) =>
                Effect.sync(() => {
                  dispatched.push(command);
                  return { sequence: 2, events: [] } as never;
                }),
            }),
          ),
        ),
      );
      expect(acted).toBe(false);
      expect(dispatched).toEqual([]);
    }),
  );
});
