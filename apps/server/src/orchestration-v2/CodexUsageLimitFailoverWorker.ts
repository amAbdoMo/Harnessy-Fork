import {
  CommandId,
  MessageId,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ProviderInstanceId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  pickCodexQuotaFallback,
  staleCodexQuotaFallbackAccounts,
} from "@t3tools/shared/codexAutoSwitch";
import {
  latestExecutedRun,
  latestRootProviderFailure,
} from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const ACTIVE_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);
const STANDBY_REFRESH_TIMEOUT = "10 seconds";
const FAILOVER_CONTINUATION_TEXT = "Continue where you left off.";

/** Accounts that already hit `usage_limit` along this unbroken continuation chain. */
export function codexFailoverExcludedInstances(
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  failedRun: OrchestrationV2Run,
): ReadonlySet<ProviderInstanceId> {
  const excluded = new Set<ProviderInstanceId>([failedRun.providerInstanceId]);
  const visited = new Set<RunId>([failedRun.id]);
  let cursor = failedRun;
  while (cursor.manualContinuationOfRunId !== undefined) {
    const previousId = cursor.manualContinuationOfRunId;
    if (visited.has(previousId)) break;
    visited.add(previousId);
    const previous = runs.find((candidate) => candidate.id === previousId);
    if (
      previous === undefined ||
      previous.status !== "failed" ||
      latestRootProviderFailure(previous, turnItems)?.class !== "usage_limit"
    ) {
      break;
    }
    excluded.add(previous.providerInstanceId);
    cursor = previous;
  }
  return excluded;
}

export const handleFailedCodexUsageLimitRun = Effect.fn(
  "CodexUsageLimitFailoverWorker.handleFailedRun",
)(function* (threadId: ThreadId, failedRunId: RunId) {
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const settings = yield* serverSettings.getSettings;
  if (settings.codexAutoSwitchNearLimit !== true) return false;

  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projection = yield* orchestrator.getThreadProjection(threadId);
  if (
    projection.thread.archivedAt !== null ||
    projection.thread.deletedAt !== null ||
    projection.thread.settledOverride === "settled" ||
    projection.runs.some((run) => ACTIVE_RUN_STATUSES.has(run.status)) ||
    projection.runtimeRequests.some((request) => request.status === "pending")
  ) {
    return false;
  }

  const latestRun = latestExecutedRun(projection.runs);
  if (
    latestRun === null ||
    latestRun.id !== failedRunId ||
    latestRun.status !== "failed" ||
    latestRun.providerInstanceId !== projection.thread.modelSelection.instanceId ||
    latestRootProviderFailure(latestRun, projection.turnItems)?.class !== "usage_limit"
  ) {
    return false;
  }

  const selection = projection.thread.modelSelection;
  const excluded = codexFailoverExcludedInstances(projection.runs, projection.turnItems, latestRun);
  const projectOverrides =
    settings.projectSettingsOverrides[projection.thread.projectId]?.providerInstances;

  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const eligibleFrom = (providers: Effect.Success<typeof providerRegistry.getProviders>) =>
    providers.filter(
      (provider) =>
        provider.instanceId === selection.instanceId ||
        (!excluded.has(provider.instanceId) &&
          projectOverrides?.[provider.instanceId]?.enabled !== false),
    );

  const initialProviders = eligibleFrom(yield* providerRegistry.getProviders);
  const initialNowMs = DateTime.toEpochMillis(yield* DateTime.now);
  let standby = pickCodexQuotaFallback(selection, initialProviders, initialNowMs, {
    forceCurrentNearLimit: true,
  });

  if (standby === undefined) {
    const staleAccounts = staleCodexQuotaFallbackAccounts(
      selection,
      initialProviders,
      initialNowMs,
      { forceCurrentNearLimit: true },
    );
    if (staleAccounts.length > 0) {
      yield* Effect.forEach(
        staleAccounts,
        (instanceId) =>
          providerRegistry
            .refreshUsageLimits(instanceId)
            .pipe(Effect.timeoutOption(STANDBY_REFRESH_TIMEOUT), Effect.ignore),
        { concurrency: "unbounded", discard: true },
      );
      const refreshedProviders = eligibleFrom(yield* providerRegistry.getProviders);
      const refreshedNowMs = DateTime.toEpochMillis(yield* DateTime.now);
      standby = pickCodexQuotaFallback(selection, refreshedProviders, refreshedNowMs, {
        forceCurrentNearLimit: true,
      });
    }
  }

  if (standby === undefined) return false;

  const threads = yield* ThreadManagement.ThreadManagementService;
  const identity = `codex-quota-failover:${latestRun.id}`;
  yield* threads.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(identity),
    messageId: MessageId.make(identity),
    threadId,
    manualContinuationOfRunId: latestRun.id,
    text: FAILOVER_CONTINUATION_TEXT,
    attachments: [],
    modelSelection: selection,
    codexQuotaFallback: standby,
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  });
  yield* Effect.logInfo("orchestration-v2.codex-quota-failover.dispatched", {
    threadId,
    failedRunId: latestRun.id,
    from: selection.instanceId,
    to: standby,
  });
  return true;
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const fibers = yield* FiberSet.make();
    const runFailover = (threadId: ThreadId, failedRunId: RunId) =>
      handleFailedCodexUsageLimitRun(threadId, failedRunId).pipe(
        Effect.provideService(Orchestrator.OrchestratorV2, orchestrator),
        Effect.provideService(ThreadManagement.ThreadManagementService, threads),
        Effect.provideService(ServerSettings.ServerSettingsService, serverSettings),
        Effect.provideService(ProviderRegistry.ProviderRegistry, providerRegistry),
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.codex-quota-failover.failed", {
            threadId,
            failedRunId,
            cause,
          }),
        ),
        Effect.asVoid,
      );
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "failed"
          ? FiberSet.run(fibers, runFailover(event.threadId, event.payload.id)).pipe(Effect.asVoid)
          : Effect.void,
      ),
    );
  }),
);
