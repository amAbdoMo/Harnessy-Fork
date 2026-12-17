import { msg } from "gt-react";
import { m } from "../i18n/messages";
import {
  type EnvironmentThreadShell,
  type PendingSubagentRequest,
  presentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { AnyRouter } from "@tanstack/react-router";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import {
  FORK_ANDROID_NOTIFICATIONS_PRESENCE_PATH,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import { monitorHoldsWakeCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import type { AtomRegistry } from "effect/reactivity";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { isWindowsPlatform } from "../lib/utils";
import { environmentSummaries } from "../state/presentation";
import { readPreparedConnection } from "../state/session";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import {
  DESKTOP_NOTIFICATION_AUTO_DISMISS_MS,
  hasDesktopNotifications,
  hasNotificationBadge,
  hasNotificationSound,
  playNotificationSound,
  setNotificationBadge,
  threadNotificationTag,
  unlockNotificationAudio,
} from "../threadNotifications";
import { resolveBackgroundThreadRequest } from "./backgroundThreadAnnouncement";
import { resolveSidebarThreadStatus, type SidebarThreadStatus } from "./Sidebar.logic";
import {
  createThreadNotificationGate,
  isSnoozedForNotification,
  type ThreadNotificationKind,
  type ThreadNotificationObservation,
} from "./ThreadNotificationCoordinator.logic";
import { toastManager } from "./ui/toast";

const DESKTOP_PRESENCE_HEARTBEAT_MS = 60_000;

interface NotificationState extends ThreadNotificationObservation {
  readonly raw: OrchestrationV2ThreadShell;
  readonly subagentRequest: PendingSubagentRequest | null;
  readonly thread: EnvironmentThreadShell;
  readonly status: SidebarThreadStatus;
}

type ToastId = ReturnType<typeof toastManager.add>;

interface WatchedEnvironment {
  unsubscribe: () => void;
  previous: Map<ThreadId, NotificationState>;
  reconnecting: boolean;
  readonly gate: ReturnType<typeof createThreadNotificationGate<ThreadId>>;
}

/**
 * Turns thread status transitions in every connected environment into sounds, in-app toasts,
 * and desktop notifications, and keeps the dock badge in step with the unread ones.
 */
export function startThreadNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  const openNotifications = new Map<
    string,
    {
      environmentId: EnvironmentId;
      threadId: ThreadId;
      notification: Notification;
      dismissTimer: ReturnType<typeof setTimeout>;
    }
  >();
  const unreadThreads = new Map<string, { environmentId: EnvironmentId; threadId: ThreadId }>();
  const watched = new Map<EnvironmentId, WatchedEnvironment>();
  let notificationSequence = 0;

  const syncBadge = () => {
    setNotificationBadge(unreadThreads.size);
  };

  const closeOpenNotification = (key: string) => {
    const entry = openNotifications.get(key);
    if (!entry) return;
    clearTimeout(entry.dismissTimer);
    openNotifications.delete(key);
    entry.notification.close();
  };

  const closeOpenNotifications = (shouldClose?: (key: string) => boolean) => {
    for (const key of openNotifications.keys()) {
      if (shouldClose && !shouldClose(key)) continue;
      closeOpenNotification(key);
    }
  };

  const markThreadUnread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    const key = threadKey({ environmentId, threadId });
    if (unreadThreads.has(key)) return;
    unreadThreads.set(key, { environmentId, threadId });
    syncBadge();
  };

  const markThreadRead = (key: string) => {
    if (!unreadThreads.delete(key)) return;
    syncBadge();
  };

  const clearUnread = () => {
    if (unreadThreads.size === 0) {
      setNotificationBadge(0);
      return;
    }
    unreadThreads.clear();
    syncBadge();
  };

  const trackNotification = (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    notification: Notification,
  ) => {
    const key = threadKey({ environmentId, threadId });
    closeOpenNotification(key);
    const dismissTimer = setTimeout(() => {
      if (openNotifications.get(key)?.notification !== notification) return;
      closeOpenNotification(key);
    }, DESKTOP_NOTIFICATION_AUTO_DISMISS_MS);
    openNotifications.set(key, { environmentId, threadId, notification, dismissTimer });
    notification.addEventListener("close", () => {
      const current = openNotifications.get(key);
      if (current?.notification !== notification) return;
      clearTimeout(current.dismissTimer);
      openNotifications.delete(key);
    });
  };
  // Toast ids by thread key, so hiding or opening a thread, or removing its environment, closes them.
  const openToasts = new Map<string, Array<ToastId>>();
  const forgetToast = (key: string, toastId: ToastId) => {
    const remaining = (openToasts.get(key) ?? []).filter((id) => id !== toastId);
    if (remaining.length === 0) openToasts.delete(key);
    else openToasts.set(key, remaining);
  };
  const closeToasts = (shouldClose: (key: string) => boolean) => {
    for (const [key, toastIds] of openToasts) {
      if (!shouldClose(key)) continue;
      for (const toastId of toastIds) toastManager.close(toastId);
      openToasts.delete(key);
    }
  };
  const activeThread = () =>
    (router.state.matches.at(-1)?.params ?? {}) as {
      environmentId?: EnvironmentId;
      threadId?: ThreadId;
    };
  const clearOpenedThread = () => {
    const { environmentId, threadId } = activeThread();
    if (environmentId === undefined || threadId === undefined) return;
    const opened = threadKey({ environmentId, threadId });
    closeToasts((key) => key === opened);
    closeOpenNotification(opened);
    markThreadRead(opened);
  };
  const handleWindowFocus = () => {
    closeOpenNotifications();
    clearOpenedThread();
  };
  // A notification shown before the tag filter turned on must not stay on screen. While hiding,
  // one whose thread left the live list (archived) cannot be judged, so it closes too.
  const closeHiddenPending = () => {
    const hidden = registry.get(environmentThreadShells.hiddenThreadKeysAtom);
    const live = registry.get(environmentThreadShells.anyEnvironmentHidingAtom)
      ? new Set(registry.get(environmentThreadShells.threadRefsAtom).map(threadKey))
      : null;
    const shouldClose = (key: string) => hidden.has(key) || (live !== null && !live.has(key));
    closeToasts(shouldClose);
    closeOpenNotifications(shouldClose);
    const count = unreadThreads.size;
    for (const key of unreadThreads.keys()) {
      if (shouldClose(key)) unreadThreads.delete(key);
    }
    if (count !== unreadThreads.size) syncBadge();
  };

  const projectTitleForThread = (
    environmentId: EnvironmentId,
    projectId: string,
  ): string | null => {
    const shell = registry.get(environmentShell.stateValueAtom(environmentId));
    if (shell?.status !== "live" || Option.isNone(shell.snapshot)) return null;
    const projects = shell.snapshot.value.projects;
    if (!Array.isArray(projects)) return null;
    const title = projects.find((project) => project.id === projectId)?.title?.trim();
    return title ? title : null;
  };

  const present = (
    environmentId: EnvironmentId,
    state: NotificationState,
    kind: ThreadNotificationKind,
  ) => {
    const { thread, status } = state;
    const key = threadKey({ environmentId, threadId: thread.id });
    if (registry.get(environmentThreadShells.hiddenThreadKeysAtom).has(key)) return;
    const {
      notificationMode: mode,
      inAppNotificationsEnabled,
      notificationOnlyWhenNeeded,
    } = getClientSettings();
    if (notificationOnlyWhenNeeded && kind === "completion") return;
    const active = activeThread();
    const isFocused = document.visibilityState === "visible" && document.hasFocus();
    const isViewingThread =
      isFocused && active.environmentId === environmentId && active.threadId === thread.id;
    const baseTitle =
      kind === "completion"
        ? m(msg("Thread completed"))
        : status === "approval"
          ? m(msg("Approval needed"))
          : status === "limited"
            ? m(msg("Usage limit reached"))
            : status === "failed"
              ? m(msg("Thread failed"))
              : status === "request"
                ? m(msg("Guest request"))
                : m(msg("Input needed"));
    const projectTitle = projectTitleForThread(environmentId, thread.projectId);
    const title = projectTitle ? `${baseTitle} · ${projectTitle}` : baseTitle;
    if (hasNotificationSound(mode)) {
      void playNotificationSound(kind, () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    if (hasNotificationBadge(mode) && !isViewingThread) {
      markThreadUnread(environmentId, thread.id);
    }
    if (inAppNotificationsEnabled && isFocused && !isViewingThread) {
      const toastId: ToastId = toastManager.add({
        onRemove: (): void => forgetToast(key, toastId),
        type: kind === "completion" ? "success" : status === "failed" ? "error" : "warning",
        title,
        description: thread.title,
        data: {
          hideCopyButton: true,
          leadingIcon:
            kind === "completion" ? (
              <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
            ) : status === "approval" ? (
              <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : status === "limited" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-warning-foreground" />
            ) : status === "failed" ? (
              <CircleAlertIcon aria-hidden className="size-4 text-destructive-foreground" />
            ) : (
              <MessageCircleQuestionIcon aria-hidden className="size-4 text-info-foreground" />
            ),
        },
        actionProps: {
          children: m(msg("Open thread")),
          onClick: () => {
            toastManager.close(toastId);
            markThreadRead(key);
            void router.navigate({
              to: "/$environmentId/$threadId",
              params: { environmentId, threadId: thread.id },
            });
          },
        },
      });
      openToasts.set(key, [...(openToasts.get(key) ?? []), toastId]);
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      isFocused ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    const windows = isWindowsPlatform(navigator.platform);
    const tag = threadNotificationTag(environmentId, thread.id);
    try {
      const notification = new Notification(title, {
        body: thread.title,
        // Windows closes a toast that reuses a tag as soon as it shows, so its click never fires;
        // trackNotification closes the thread's previous one instead.
        tag: windows ? `${tag}-${(notificationSequence += 1)}` : tag,
        silent: true,
      });
      trackNotification(environmentId, thread.id, notification);
      notification.addEventListener("click", () => {
        closeOpenNotification(key);
        markThreadRead(key);
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: thread.id },
        });
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  const observeThreads = (
    environmentId: EnvironmentId,
    entry: WatchedEnvironment,
    threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) => {
    const previous = entry.previous;
    const next = new Map<ThreadId, NotificationState>();
    // A parent here also hears of what its tasks on linked environments ask.
    const subagentRequests = registry.get(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
    );
    const delegatedUnderParent = registry.get(environmentThreadShells.delegatedUnderParentAtom);
    const changed: Array<[NotificationState | undefined, NotificationState]> = [];
    for (const rawThread of threads) {
      if (
        isShownUnderParent(
          { environmentId, threadId: rawThread.id },
          rawThread.lineage,
          delegatedUnderParent,
        )
      ) {
        continue;
      }
      const prior = previous.get(rawThread.id);
      const subagentRequest = subagentRequests.get(rawThread.id) ?? null;
      if (
        !entry.reconnecting &&
        prior?.raw === rawThread &&
        prior.subagentRequest === subagentRequest
      ) {
        next.set(rawThread.id, prior);
        continue;
      }
      const thread = presentThreadShell(environmentId, rawThread, subagentRequest);
      let status = resolveSidebarThreadStatus(thread);
      if (status === "ready" && thread.latestRun?.status === "failed") status = "failed";
      const needsAttention =
        status === "input" ||
        status === "request" ||
        status === "approval" ||
        status === "failed" ||
        status === "limited";
      const requestId = needsAttention ? resolveBackgroundThreadRequest(thread).requestId : null;
      // Queued messages become the latest run while a request stays pending, so a request
      // with an id is keyed by that id alone and announces once.
      const attention = !needsAttention
        ? null
        : requestId !== null
          ? `${status}:${requestId}`
          : `${thread.latestRun?.runId ?? ""}:${status}`;
      const completed = status === "ready" && thread.latestRun?.status === "completed";
      const settled = completed && !monitorHoldsWakeCompletion(rawThread);
      const parsedCompletedAt = Date.parse(thread.latestRun?.completedAt ?? "");
      const completedAt = Number.isFinite(parsedCompletedAt) ? parsedCompletedAt : null;
      const state = {
        raw: rawThread,
        subagentRequest,
        thread,
        status,
        attention,
        requestId,
        settled,
        completedAt: settled ? completedAt : null,
        backgroundWake: rawThread.latestRunBackgroundWake === true,
      };
      next.set(thread.id, state);
      changed.push([prior, state]);
      if (thread.archivedAt !== null || rawThread.settledOverride === "settled") {
        const key = threadKey({ environmentId, threadId: thread.id });
        closeOpenNotification(key);
        markThreadRead(key);
      }
    }
    entry.reconnecting = false;
    entry.previous = next;
    entry.gate.retain(new Set(next.keys()));
    const now = Date.now();
    for (const [prior, state] of changed) {
      entry.gate.observe(state.thread.id, prior, state, {
        archived: state.thread.archivedAt !== null,
        quiet: state.raw.latestRunStopRequested === true,
        snoozed: isSnoozedForNotification(state.thread, state.completedAt, now),
      });
    }
  };

  const watchEnvironment = (environmentId: EnvironmentId): WatchedEnvironment => {
    const entry: WatchedEnvironment = {
      previous: new Map(),
      reconnecting: false,
      unsubscribe: () => {},
      gate: createThreadNotificationGate<ThreadId>((threadId, kind) => {
        const state = entry.previous.get(threadId);
        if (state) present(environmentId, state, kind);
      }),
    };
    let threads: ReadonlyArray<OrchestrationV2ThreadShell> | null = null;
    const unsubscribeShell = registry.subscribe(
      environmentShell.stateValueAtom(environmentId),
      (shell) => {
        threads =
          shell.status === "live" && Option.isSome(shell.snapshot)
            ? shell.snapshot.value.threads
            : null;
        if (threads !== null) {
          observeThreads(environmentId, entry, threads);
          return;
        }
        entry.reconnecting = true;
        entry.gate.pause();
      },
      { immediate: true },
    );
    const reobserve = () => {
      if (threads !== null) observeThreads(environmentId, entry, threads);
    };
    const unsubscribeRequests = registry.subscribe(
      environmentThreadShells.pendingSubagentRequestsAtom(environmentId),
      reobserve,
    );
    const unsubscribeDelegated = registry.subscribe(
      environmentThreadShells.delegatedUnderParentAtom,
      reobserve,
    );
    entry.unsubscribe = () => {
      unsubscribeShell();
      unsubscribeRequests();
      unsubscribeDelegated();
      entry.gate.clear();
    };
    return entry;
  };

  const syncEnvironments = () => {
    const { notificationMode, inAppNotificationsEnabled } = getClientSettings();
    const enabled = notificationMode !== "off" || inAppNotificationsEnabled;
    if (!enabled) closeToasts(() => true);
    const environmentIds = enabled ? registry.get(environmentSummaries.environmentIdsAtom) : [];
    const activeIds = new Set(environmentIds);
    for (const [environmentId, entry] of watched) {
      if (activeIds.has(environmentId)) continue;
      entry.unsubscribe();
      watched.delete(environmentId);
    }
    for (const environmentId of environmentIds) {
      if (!watched.has(environmentId)) watched.set(environmentId, watchEnvironment(environmentId));
    }
  };

  const pruneRemovedEnvironments = () => {
    const activeIds = new Set(registry.get(environmentSummaries.environmentIdsAtom));
    const isRemoved = (key: string) => !activeIds.has(parseThreadKey(key).environmentId);
    closeToasts(isRemoved);
    closeOpenNotifications(isRemoved);
    const count = unreadThreads.size;
    for (const key of unreadThreads.keys()) {
      if (isRemoved(key)) unreadThreads.delete(key);
    }
    if (count !== unreadThreads.size) syncBadge();
  };

  let disposed = false;
  const reportDesktopPresence = (activeOverride?: boolean) => {
    if (disposed || typeof fetch !== "function") return;
    const active =
      activeOverride ?? (document.visibilityState === "visible" && document.hasFocus());
    const muteMobileWhenActive =
      getClientSettings().muteMobileNotificationsWhileDesktopActive !== false;
    const body = JSON.stringify({ active, muteMobileWhenActive });
    for (const environmentId of registry.get(environmentSummaries.environmentIdsAtom)) {
      const connection = readPreparedConnection(environmentId);
      if (!connection?.httpBaseUrl || connection.httpAuthorization?._tag === "Dpop") continue;
      let url: string;
      try {
        url = new URL(FORK_ANDROID_NOTIFICATIONS_PRESENCE_PATH, connection.httpBaseUrl).href;
      } catch {
        continue;
      }
      const bearer =
        connection.httpAuthorization?._tag === "Bearer" ? connection.httpAuthorization.token : null;
      void fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
        },
        ...(bearer ? {} : { credentials: "include" }),
        body,
        keepalive: true,
      }).catch(() => undefined);
    }
  };

  const onPresenceFocus = () => reportDesktopPresence(true);
  const onPresenceBlur = () => reportDesktopPresence(false);
  const onPresenceVisibility = () => reportDesktopPresence();
  const onPresenceUnload = () => reportDesktopPresence(false);
  const presenceHeartbeat = setInterval(() => {
    if (document.visibilityState === "visible" && document.hasFocus()) {
      reportDesktopPresence(true);
    }
  }, DESKTOP_PRESENCE_HEARTBEAT_MS);
  window.addEventListener("focus", onPresenceFocus);
  window.addEventListener("blur", onPresenceBlur);
  window.addEventListener("beforeunload", onPresenceUnload);
  document.addEventListener("visibilitychange", onPresenceVisibility);

  // Listeners that only exist for some notification modes, rebuilt when the mode changes.
  let appliedMode: ClientSettings["notificationMode"] | null = null;
  let stopModeListeners = () => {};
  const applyMode = () => {
    const nextMode = getClientSettings().notificationMode;
    if (nextMode === appliedMode) return;
    appliedMode = nextMode;
    stopModeListeners();
    if (!hasDesktopNotifications(nextMode)) closeOpenNotifications();
    if (!hasNotificationBadge(nextMode)) clearUnread();
    const stops: Array<() => void> = [];
    if (hasNotificationBadge(nextMode)) {
      const unsubscribeBadgeClear = window.desktopBridge?.onNotificationBadgeClear?.(clearUnread);
      window.addEventListener("focus", handleWindowFocus);
      stops.push(() => {
        unsubscribeBadgeClear?.();
        window.removeEventListener("focus", handleWindowFocus);
      });
    }
    if (hasNotificationSound(nextMode)) {
      // Electron's default autoplay policy needs no gesture, unlike browsers.
      if (window.desktopBridge) unlockNotificationAudio();
      document.addEventListener("pointerdown", unlockNotificationAudio);
      document.addEventListener("keydown", unlockNotificationAudio);
      stops.push(() => {
        document.removeEventListener("pointerdown", unlockNotificationAudio);
        document.removeEventListener("keydown", unlockNotificationAudio);
      });
    }
    stopModeListeners = () => {
      for (const stop of stops) stop();
    };
  };

  const onSettings = () => {
    applyMode();
    syncEnvironments();
    reportDesktopPresence();
  };
  const unsubscribeSettings = subscribeClientSettings(onSettings);
  const unsubscribeEnvironmentIds = registry.subscribe(
    environmentSummaries.environmentIdsAtom,
    () => {
      pruneRemovedEnvironments();
      syncEnvironments();
      reportDesktopPresence();
    },
  );
  const unsubscribeHidden = [
    registry.subscribe(environmentThreadShells.hiddenThreadKeysAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.anyEnvironmentHidingAtom, closeHiddenPending),
    registry.subscribe(environmentThreadShells.threadRefsAtom, closeHiddenPending),
  ];
  const unsubscribeRoute = router.subscribe("onResolved", clearOpenedThread);
  onSettings();

  return () => {
    reportDesktopPresence(false);
    disposed = true;
    clearInterval(presenceHeartbeat);
    window.removeEventListener("focus", onPresenceFocus);
    window.removeEventListener("blur", onPresenceBlur);
    window.removeEventListener("beforeunload", onPresenceUnload);
    document.removeEventListener("visibilitychange", onPresenceVisibility);
    unsubscribeSettings();
    unsubscribeEnvironmentIds();
    for (const unsubscribe of unsubscribeHidden) unsubscribe();
    unsubscribeRoute();
    for (const entry of watched.values()) entry.unsubscribe();
    watched.clear();
    stopModeListeners();
    closeOpenNotifications();
    clearUnread();
    closeToasts(() => true);
  };
}
