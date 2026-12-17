import { announcedRun } from "@t3tools/client-runtime/state/thread-activity-announcement";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationV2Run,
  RunId,
  ScopedThreadRef,
  ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useQuietThreadStructure } from "../../state/use-thread-detail";

// Dismissed suggestions, keyed by environment and run, shared across mounted composers and
// preserved across screen switches. Run ids derive from thread ids, which can repeat across hosts.
let dismissedKeys: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribeDismissed = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const readDismissed = () => dismissedKeys;
const dismissKey = (environmentId: EnvironmentId, runId: RunId) => `${environmentId}\u0000${runId}`;

/**
 * The suggestion while the run that produced it is the thread's latest completed run. A message
 * promoted to Steer leaves its queued run cancelled before it started, still the latest run, so
 * the comparison skips to the last run that ran. Detail can lag the shell, so it skips only once
 * the runs include that cancelled run.
 */
export function offeredPromptSuggestion<Suggestion extends { readonly runId: RunId }>(
  suggestion: Suggestion | null | undefined,
  latestRun: EnvironmentThreadShell["latestRun"] | undefined,
  runs: ReadonlyArray<OrchestrationV2Run>,
): Suggestion | null {
  const run = announcedRun(latestRun ?? null, runs);
  const skippedUnseenRun =
    latestRun != null &&
    run?.runId !== latestRun.runId &&
    !runs.some(
      (candidate) =>
        candidate.id === latestRun.runId &&
        candidate.status === "cancelled" &&
        candidate.startedAt === null,
    );
  return suggestion &&
    !skippedUnseenRun &&
    run?.runId === suggestion.runId &&
    run.status === "completed"
    ? suggestion
    : null;
}

/** Avoids prepending a late tap onto a draft that already has text. */
export function promptSuggestionToAccept(suggestion: string | null, draft: string): string | null {
  return draft.length === 0 ? suggestion : null;
}

/**
 * Subscribes to the provider's predicted next prompt for the open thread while the connected
 * server has prompt suggestions enabled and the thread has at least one run.
 */
export function usePromptSuggestion(input: {
  readonly environmentId: EnvironmentId;
  readonly thread: EnvironmentThreadShell;
  readonly detailRef: ScopedThreadRef | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly active: boolean;
}): { readonly suggestion: string | null; readonly dismiss: () => void } {
  // Older servers decode the missing setting as false, so true also proves the RPC method exists.
  const enabled =
    input.active &&
    input.serverConfig?.settings.promptSuggestionsEnabled === true &&
    input.thread.latestRun !== null;
  const structure = useQuietThreadStructure(enabled ? input.detailRef : null);
  const { data } = useEnvironmentQuery(
    enabled
      ? orchestrationEnvironment.v2.promptSuggestion({
          environmentId: input.environmentId,
          input: { threadId: input.thread.id },
        })
      : null,
  );
  const dismissed = useSyncExternalStore(subscribeDismissed, readDismissed);
  const offered = offeredPromptSuggestion(
    data,
    input.thread.latestRun,
    structure?.projection.runs ?? [],
  );
  return {
    suggestion:
      offered && !dismissed.has(dismissKey(input.environmentId, offered.runId))
        ? offered.text
        : null,
    dismiss: () => {
      if (offered === null) return;
      dismissedKeys = new Set(dismissedKeys).add(dismissKey(input.environmentId, offered.runId));
      for (const listener of listeners) listener();
    },
  };
}
