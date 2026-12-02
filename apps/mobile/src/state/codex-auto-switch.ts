import type {
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ServerConfig,
} from "@t3tools/contracts";
import { pickCodexQuotaFallback } from "@t3tools/shared/codexAutoSwitch";
import type { QueuedThreadMessage } from "./thread-outbox-model";

const ACTIVE_THREAD_STATUSES = new Set<string>(["preparing", "starting", "running", "queued"]);

export function resolveMobileCodexQuotaFallback(input: {
  readonly autoSwitchEnabled: boolean;
  readonly queuedMessage: Pick<
    QueuedThreadMessage,
    "dispatchMode" | "compactBeforeSend" | "freshContext" | "text"
  >;
  readonly thread: {
    readonly projectId: ProjectId;
    readonly runtime: { readonly status: string } | null;
    readonly latestRun: { readonly status: string } | null;
  };
  readonly modelSelection: ModelSelection;
  readonly serverConfig: Pick<ServerConfig, "providers" | "settings">;
  readonly now: number;
}): ProviderInstanceId | undefined {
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
  const eligibleProviders = serverConfig.providers.filter(
    (provider) =>
      provider.instanceId === modelSelection.instanceId ||
      projectOverrides?.[provider.instanceId]?.enabled !== false,
  );
  return pickCodexQuotaFallback(modelSelection, eligibleProviders, input.now);
}
