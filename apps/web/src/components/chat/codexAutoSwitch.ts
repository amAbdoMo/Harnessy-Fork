import type { ModelSelection, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import {
  needsCurrentCodexQuotaRefresh,
  pickCodexQuotaFallback,
  staleCodexQuotaFallbackAccounts,
  USAGE_WARNING_PERCENT,
  type CodexQuotaFallbackOptions,
} from "@t3tools/shared/codexAutoSwitch";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const CODEX_AUTO_SWITCH_KEY = "harnessy.codex.autoSwitchNearLimit";
export { USAGE_WARNING_PERCENT };

export async function resolveCodexQuotaFallback(
  selection: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  now: () => number,
  refresh: (instanceId: ProviderInstanceId) => Promise<ServerProvider | undefined>,
  options?: CodexQuotaFallbackOptions,
) {
  let providers = entries
    .filter((entry) => entry.instanceId === selection.instanceId || entry.enabled)
    .map((entry) => entry.snapshot);
  const initialCheckedAt = now();
  if (needsCurrentCodexQuotaRefresh(selection, providers, initialCheckedAt, options)) {
    const refreshedCurrent = await refresh(selection.instanceId);
    if (refreshedCurrent !== undefined) {
      providers = providers.map((provider) =>
        provider.instanceId === refreshedCurrent.instanceId ? refreshedCurrent : provider,
      );
    }
  }
  const checkedAt = now();
  const fallback = pickCodexQuotaFallback(selection, providers, checkedAt, options);
  if (fallback !== undefined) return fallback;

  const staleAccounts = staleCodexQuotaFallbackAccounts(selection, providers, checkedAt, options);
  if (staleAccounts.length === 0) return undefined;
  const refreshed = new Map(
    await Promise.all(
      staleAccounts.map(async (instanceId) => [instanceId, await refresh(instanceId)] as const),
    ),
  );
  return pickCodexQuotaFallback(
    selection,
    providers.map((provider) => refreshed.get(provider.instanceId) ?? provider),
    now(),
    options,
  );
}
