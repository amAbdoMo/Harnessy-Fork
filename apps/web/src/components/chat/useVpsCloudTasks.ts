import type { HarnessyResult } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";

export type VpsCloudTask = NonNullable<HarnessyResult["tasks"]>[number];

export interface VpsCloudSidebarItem {
  readonly profileId: string;
  readonly profileName: string;
  readonly repository: string;
  readonly task: VpsCloudTask;
}

export interface PendingVpsSelection {
  readonly profile: { readonly id: string; readonly name: string };
  readonly taskId: string;
  readonly nonce: number;
}

const RUNNING_STATUSES = new Set(["queued", "fetching", "requesting", "verifying"]);
const EMPTY_VPS_ITEMS: readonly VpsCloudSidebarItem[] = [];
const invalidationListeners = new Set<() => void>();
const selectionListeners = new Set<() => void>();
let pendingSelection: PendingVpsSelection | null = null;
let selectionNonce = 0;

export function isVpsTaskRunning(status: string): boolean {
  return RUNNING_STATUSES.has(status);
}

export function invalidateVpsCloudTasks(): void {
  for (const listener of invalidationListeners) listener();
}

export function openVpsCloudTask(
  profile: { readonly id: string; readonly name: string },
  taskId: string,
): void {
  selectionNonce += 1;
  pendingSelection = { profile, taskId, nonce: selectionNonce };
  for (const listener of selectionListeners) listener();
}

export function clearPendingVpsSelection(nonce: number): void {
  if (pendingSelection?.nonce === nonce) {
    pendingSelection = null;
    for (const listener of selectionListeners) listener();
  }
}

export function usePendingVpsSelection(): PendingVpsSelection | null {
  const [selection, setSelection] = useState<PendingVpsSelection | null>(() => pendingSelection);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the cross-pane sidebar selection bus
  useEffect(() => {
    const sync = () => setSelection(pendingSelection);
    sync();
    selectionListeners.add(sync);
    return () => {
      selectionListeners.delete(sync);
    };
  }, []);
  return selection;
}

export function useVpsCloudTasks(enabled: boolean): readonly VpsCloudSidebarItem[] {
  const [items, setItems] = useState<readonly VpsCloudSidebarItem[]>([]);
  const lastGoodRef = useRef<readonly VpsCloudSidebarItem[]>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs connected VPS Harnessy Cloud tasks for the desktop sidebar
  useEffect(() => {
    const bridge = enabled ? window.desktopBridge?.harnessyEnvironment : undefined;
    if (!bridge) {
      lastGoodRef.current = [];
      return;
    }

    let active = true;
    let timer: number | undefined;
    let loading = false;
    let pendingRefresh = false;

    const scheduleIfRunning = (current: readonly VpsCloudSidebarItem[]) => {
      if (
        active &&
        document.visibilityState === "visible" &&
        current.some((item) => isVpsTaskRunning(item.task.status))
      ) {
        timer = window.setTimeout(() => {
          void refresh();
        }, 10000);
      }
    };

    async function runRefresh() {
      if (!bridge) return;
      try {
        const listed = await bridge({ action: "list", profile: "" });
        if (!active) return;
        const vpsProfiles = (listed.profiles ?? []).filter(
          (profile) => profile.kind === "vps" || profile.name.startsWith("VPS · "),
        );
        if (vpsProfiles.length === 0) {
          lastGoodRef.current = [];
          setItems([]);
          return;
        }

        const results = await Promise.all(
          vpsProfiles.map(async (profile) => {
            try {
              const snapshot = await bridge({ action: "sync", profile: profile.id });
              return { profile, snapshot, failed: Boolean(snapshot.error) };
            } catch {
              return { profile, snapshot: null, failed: true };
            }
          }),
        );
        if (!active) return;

        const next: VpsCloudSidebarItem[] = [];
        let anySucceeded = false;
        let allRevoked = true;
        for (const { profile, snapshot, failed } of results) {
          if (!failed && snapshot) {
            anySucceeded = true;
            allRevoked = false;
            const repository = snapshot.repository ?? profile.name.replace(/^VPS · /, "");
            for (const task of snapshot.tasks ?? []) {
              next.push({
                profileId: profile.id,
                profileName: profile.name,
                repository,
                task,
              });
            }
          } else if (
            !snapshot?.error ||
            !/expired|revoked|Choose a saved environment/i.test(snapshot.error)
          ) {
            allRevoked = false;
          }
        }

        if (anySucceeded) {
          next.sort((a, b) => (b.task.created ?? 0) - (a.task.created ?? 0));
          lastGoodRef.current = next;
          setItems(next);
          scheduleIfRunning(next);
        } else if (allRevoked) {
          lastGoodRef.current = [];
          setItems([]);
        } else {
          scheduleIfRunning(lastGoodRef.current);
        }
      } catch {
        scheduleIfRunning(lastGoodRef.current);
      }
    }

    async function refresh() {
      if (!active || document.visibilityState !== "visible") return;
      if (loading) {
        pendingRefresh = true;
        return;
      }
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      loading = true;
      await runRefresh().finally(() => {
        loading = false;
        if (active && pendingRefresh) {
          pendingRefresh = false;
          void refresh();
        }
      });
    }

    void refresh();
    const onInvalidate = () => void refresh();
    const onFocus = () => void refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    invalidationListeners.add(onInvalidate);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      invalidationListeners.delete(onInvalidate);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);

  return enabled && window.desktopBridge?.harnessyEnvironment ? items : EMPTY_VPS_ITEMS;
}
