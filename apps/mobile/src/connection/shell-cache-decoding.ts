import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  StoredOrchestrationShellSnapshot,
} from "@t3tools/client-runtime/platform";
import { deferPullRequests, detachPullRequests } from "@t3tools/client-runtime/state/shell";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeStoredShell = Schema.decodeUnknownEffect(StoredOrchestrationShellSnapshot);

const THREAD_REQUIRED_DATE_KEYS = ["createdAt", "updatedAt"] as const;
const THREAD_OPTIONAL_DATE_KEYS = [
  "latestRunRequestedAt",
  "latestRunStartedAt",
  "latestRunCompletedAt",
  "activityRunStartedAt",
  "latestUserMessageAt",
  "latestUserAuthoredMessageAt",
  "archivedAt",
  "settledAt",
  "unsettledAt",
  "snoozedUntil",
  "snoozedAt",
  "pinnedAt",
  "autoSettleDisabledAt",
  "lastVisitedAt",
  "deletedAt",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function reviveUtc(value: unknown): DateTime.Utc | null {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : DateTime.makeUnsafe(ms);
}

function isValidProjectRow(row: unknown): boolean {
  return (
    isRecord(row) &&
    typeof row.id === "string" &&
    row.id.trim().length > 0 &&
    typeof row.title === "string" &&
    row.title.trim().length > 0 &&
    typeof row.workspaceRoot === "string" &&
    row.workspaceRoot.trim().length > 0 &&
    Array.isArray(row.scripts)
  );
}

function reviveThreadRow(row: unknown): boolean {
  if (!isRecord(row) || typeof row.id !== "string" || typeof row.projectId !== "string") {
    return false;
  }
  for (const key of THREAD_REQUIRED_DATE_KEYS) {
    const dt = reviveUtc(row[key]);
    if (dt === null) return false;
    row[key] = dt;
  }
  for (const key of THREAD_OPTIONAL_DATE_KEYS) {
    const value = row[key];
    if (value === undefined || value === null) continue;
    const dt = reviveUtc(value);
    if (dt === null) return false;
    row[key] = dt;
  }
  if (isRecord(row.pendingRuntimeRequest)) {
    const dt = reviveUtc(row.pendingRuntimeRequest.createdAt);
    if (dt === null) return false;
    row.pendingRuntimeRequest.createdAt = dt;
  } else if (row.pendingRuntimeRequest !== null) {
    return false;
  }
  if (isRecord(row.latestVisibleMessage)) {
    const dt = reviveUtc(row.latestVisibleMessage.updatedAt);
    if (dt === null) return false;
    row.latestVisibleMessage.updatedAt = dt;
  } else if (row.latestVisibleMessage !== null) {
    return false;
  }
  if (isRecord(row.titleRegeneration)) {
    const dt = reviveUtc(row.titleRegeneration.startedAt);
    if (dt === null) return false;
    row.titleRegeneration.startedAt = dt;
  } else if (row.titleRegeneration !== undefined && row.titleRegeneration !== null) {
    return false;
  }
  if (isRecord(row.lastTitleRegeneration)) {
    const dt = reviveUtc(row.lastTitleRegeneration.completedAt);
    if (dt === null) return false;
    row.lastTitleRegeneration.completedAt = dt;
  } else if (row.lastTitleRegeneration !== undefined && row.lastTitleRegeneration !== null) {
    return false;
  }
  if (row.pendingBackgroundTasks === undefined) row.pendingBackgroundTasks = [];
  if (row.providerInstanceHistory === undefined) row.providerInstanceHistory = [];
  return true;
}

/**
 * Fast-path decoder for locally written shell snapshots: revives ISO timestamps directly into
 * `DateTime.Utc` without walking every field through Effect Schema AST on cold launch. Returns
 * `null` on any unexpected shape so callers fall back to full Schema decoding or cache discard.
 */
function tryFastDecodeStoredShellSnapshot(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.schemaVersion !== ORCHESTRATION_CACHE_SCHEMA_VERSION) {
      return null;
    }
    if (typeof parsed.environmentId !== "string" || parsed.environmentId.trim().length === 0) {
      return null;
    }
    const snapshot = parsed.snapshot;
    if (
      !isRecord(snapshot) ||
      typeof snapshot.schemaVersion !== "number" ||
      typeof snapshot.snapshotSequence !== "number" ||
      !Array.isArray(snapshot.projects) ||
      !Array.isArray(snapshot.threads) ||
      !Array.isArray(snapshot.archivedThreads)
    ) {
      return null;
    }
    const origin = parsed.origin;
    if (origin !== undefined) {
      if (
        !isRecord(origin) ||
        typeof origin.serverVersion !== "string" ||
        (origin.databaseMigration !== null && typeof origin.databaseMigration !== "number") ||
        typeof origin.omitIdleSubagents !== "boolean" ||
        typeof origin.omitOlderSettled !== "boolean" ||
        typeof origin.snapshotAt !== "number"
      ) {
        return null;
      }
    }
    for (const project of snapshot.projects) {
      if (!isValidProjectRow(project)) return null;
    }
    const rawLinks = detachPullRequests(snapshot);
    for (const row of snapshot.threads) {
      if (!reviveThreadRow(row)) return null;
    }
    for (const row of snapshot.archivedThreads) {
      if (!reviveThreadRow(row)) return null;
    }
    const stored = parsed as unknown as typeof StoredOrchestrationShellSnapshot.Type;
    return { ...stored, snapshot: deferPullRequests(stored.snapshot, rawLinks) };
  } catch {
    return null;
  }
}

/** Defer pull request decoding until after the thread list can paint. */
export const decodeStoredShellSnapshot = Effect.fnUntraced(function* (raw: string) {
  const fast = tryFastDecodeStoredShellSnapshot(raw);
  if (fast !== null) return fast;
  const parsed = yield* decodeJson(raw);
  const rawLinks = Predicate.isObject(parsed) ? detachPullRequests(parsed.snapshot) : [];
  const stored = yield* decodeStoredShell(parsed);
  return { ...stored, snapshot: deferPullRequests(stored.snapshot, rawLinks) };
});
