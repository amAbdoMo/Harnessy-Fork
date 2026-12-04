import type { ModelSelection, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import {
  needsCurrentCodexQuotaRefresh,
  pickCodexQuotaFallback,
  staleCodexQuotaFallbackAccounts,
  USAGE_WARNING_PERCENT,
  type CodexQuotaFallbackOptions,
} from "@t3tools/shared/codexAutoSwitch";
import * as Schema from "effect/Schema";
import { readLocalStorageValue } from "../../hooks/useLocalStorage";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const CODEX_AUTO_SWITCH_KEY = "harnessy.codex.autoSwitchNearLimit";
export const CODEX_AUTO_SWITCH_SYNCED_KEY = "harnessy.codex.autoSwitchNearLimit.synced";
export { USAGE_WARNING_PERCENT };

export function isCodexAutoSwitchEnabled(serverSetting: boolean | undefined): boolean {
  if (serverSetting === true) return true;
  if (
    serverSetting === false &&
    readLocalStorageValue(CODEX_AUTO_SWITCH_SYNCED_KEY, false, Schema.Boolean)
  ) {
    return false;
  }
  return readLocalStorageValue(CODEX_AUTO_SWITCH_KEY, false, Schema.Boolean);
}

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
