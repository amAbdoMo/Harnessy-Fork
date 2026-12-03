import type {
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ServerConfig,
  ServerProvider,
} from "@t3tools/contracts";
import {
  codexQuotaFallbackOptionsForThread,
  needsCurrentCodexQuotaRefresh,
  pickCodexQuotaFallback,
  staleCodexQuotaFallbackAccounts,
} from "@t3tools/shared/codexAutoSwitch";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { QueuedThreadMessage } from "./thread-outbox-model";

const ACTIVE_THREAD_STATUSES = new Set<string>(["preparing", "starting", "running", "queued"]);

interface MobileCodexQuotaFallbackThread {
  readonly projectId: ProjectId;
  readonly runtime: {
    readonly status: string;
    readonly lastErrorClass?: string | null | undefined;
    readonly providerInstanceId?: ProviderInstanceId | undefined;
    readonly usageLimitResetAt?: string | null | undefined;
  } | null;
  readonly latestRun: {
    readonly status: string;
    readonly completedAt?: string | null | undefined;
  } | null;
}

interface MobileCodexQuotaFallbackInput {
  readonly autoSwitchEnabled: boolean;
  readonly queuedMessage: Pick<
    QueuedThreadMessage,
    "dispatchMode" | "compactBeforeSend" | "freshContext" | "text"
  >;
  readonly thread: MobileCodexQuotaFallbackThread;
  readonly modelSelection: ModelSelection;
  readonly serverConfig: Pick<ServerConfig, "providers" | "settings">;
}

function eligibleMobileCodexProviders(
  input: MobileCodexQuotaFallbackInput,
): ReadonlyArray<ServerProvider> | undefined {
  if (!input.autoSwitchEnabled) return undefined;
  const { queuedMessage, thread, modelSelection, serverConfig } = input;
  if (queuedMessage.dispatchMode !== undefined && queuedMessage.dispatchMode !== "auto") {
    return undefined;
  }
  if (
    queuedMessage.compactBeforeSend === true ||
    queuedMessage.freshContext === true ||
    queuedMessage.text.trimStart().startsWith("/")
  ) {
    return undefined;
  }
  if (
    (thread.runtime?.status !== undefined && ACTIVE_THREAD_STATUSES.has(thread.runtime.status)) ||
    (thread.latestRun?.status !== undefined && ACTIVE_THREAD_STATUSES.has(thread.latestRun.status))
  ) {
    return undefined;
  }
  const projectOverrides =
    serverConfig.settings.projectSettingsOverrides[thread.projectId]?.providerInstances;
  return serverConfig.providers.filter(
    (provider) =>
      provider.instanceId === modelSelection.instanceId ||
      projectOverrides?.[provider.instanceId]?.enabled !== false,
  );
}

export const resolveMobileCodexQuotaFallback = Effect.fn("mobile.codexAutoSwitch.resolve")(
  function* (
    input: MobileCodexQuotaFallbackInput & {
      readonly refresh: (
        instanceId: ProviderInstanceId,
      ) => Effect.Effect<ServerProvider | undefined>;
    },
  ) {
    let providers = eligibleMobileCodexProviders(input);
    if (!providers) return undefined;
    const initialCheckedAt = yield* Clock.currentTimeMillis;
    const options = codexQuotaFallbackOptionsForThread(
      input.thread,
      input.modelSelection.instanceId,
      initialCheckedAt,
    );
    if (needsCurrentCodexQuotaRefresh(input.modelSelection, providers, initialCheckedAt, options)) {
      const refreshedCurrent = yield* input.refresh(input.modelSelection.instanceId);
      if (refreshedCurrent !== undefined) {
        providers = providers.map((provider) =>
          provider.instanceId === refreshedCurrent.instanceId ? refreshedCurrent : provider,
        );
      }
    }
    const checkedAt = yield* Clock.currentTimeMillis;
    const fallback = pickCodexQuotaFallback(input.modelSelection, providers, checkedAt, options);
    if (fallback !== undefined) return fallback;

    const staleAccounts = staleCodexQuotaFallbackAccounts(
      input.modelSelection,
      providers,
      checkedAt,
      options,
    );
    if (staleAccounts.length === 0) return undefined;
    const refreshedPairs = yield* Effect.forEach(
      staleAccounts,
      (instanceId) =>
        input.refresh(instanceId).pipe(Effect.map((provider) => [instanceId, provider] as const)),
      { concurrency: "unbounded" },
    );
    const refreshed = new Map(refreshedPairs);
    const finalCheckedAt = yield* Clock.currentTimeMillis;
    return pickCodexQuotaFallback(
      input.modelSelection,
      providers.map((provider) => refreshed.get(provider.instanceId) ?? provider),
      finalCheckedAt,
      options,
    );
  },
);
