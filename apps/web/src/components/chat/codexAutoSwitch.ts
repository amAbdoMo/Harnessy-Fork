import type { ModelSelection } from "@t3tools/contracts";
import {
  pickCodexQuotaFallback as pickCodexQuotaFallbackFromProviders,
  USAGE_WARNING_PERCENT,
} from "@t3tools/shared/codexAutoSwitch";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const CODEX_AUTO_SWITCH_KEY = "harnessy.codex.autoSwitchNearLimit";
export { USAGE_WARNING_PERCENT };

/** Finds a lower-usage Codex login that can continue the same native thread and model options. */
export function pickCodexQuotaFallback(
  selection: ModelSelection,
  entries: ReadonlyArray<ProviderInstanceEntry>,
  now: number,
) {
  return pickCodexQuotaFallbackFromProviders(
    selection,
    entries.map((entry) => entry.snapshot),
    now,
  );
}
