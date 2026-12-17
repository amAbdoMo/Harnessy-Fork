import { ThreadId } from "@t3tools/contracts";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import { describe, expect, it } from "vite-plus/test";

import {
  DESKTOP_PRESENCE_TTL_MS,
  forkAndroidAlert,
  isDesktopMutingMobileAlerts,
} from "./ForkAndroidNotifications.ts";

function makeState(
  phase: RelayAgentActivityState["phase"],
  overrides: Partial<RelayAgentActivityState> = {},
): RelayAgentActivityState {
  return {
    environmentId: "env-1" as RelayAgentActivityState["environmentId"],
    threadId: ThreadId.make("thread-1"),
    threadTitle: "Test thread",
    projectTitle: "Test project",
    modelTitle: "Test model",
    phase,
    headline: `Thread ${phase}`,
    detail: "Details",
    deepLink: "t3code://thread/env-1/thread-1",
    updatedAt: "2026-12-15T12:00:00.000Z",
    ...overrides,
  };
}

describe("forkAndroidAlert", () => {
  it("alerts on approvals, questions, failures, and completed turns by default", () => {
    expect(forkAndroidAlert(makeState("waiting_for_approval"))).toEqual({
      title: "Thread waiting_for_approval · Test project",
      body: "Test thread",
      deepLink: "t3code://thread/env-1/thread-1",
      threadId: ThreadId.make("thread-1"),
    });
    expect(forkAndroidAlert(makeState("waiting_for_input"))).not.toBeNull();
    expect(forkAndroidAlert(makeState("failed"))).not.toBeNull();
    expect(forkAndroidAlert(makeState("completed"))).toEqual({
      title: "Thread completed · Test project",
      body: "Test thread",
      deepLink: "t3code://thread/env-1/thread-1",
      threadId: ThreadId.make("thread-1"),
    });
    expect(forkAndroidAlert(makeState("running"))).toBeNull();
  });

  it("truncates very long project and thread names cleanly", () => {
    const alert = forkAndroidAlert(
      makeState("completed", {
        projectTitle: "P".repeat(150),
        threadTitle: "T".repeat(250),
      }),
    );
    expect(alert).not.toBeNull();
    expect(alert!.title.length).toBeLessThanOrEqual(120);
    expect(alert!.title.endsWith("…")).toBe(true);
    expect(alert!.body.length).toBeLessThanOrEqual(200);
    expect(alert!.body.endsWith("…")).toBe(true);
  });

  it("skips completed turns when notifyOnCompletion is false while still alerting when needed", () => {
    expect(forkAndroidAlert(makeState("completed"), { notifyOnCompletion: false })).toBeNull();
    expect(
      forkAndroidAlert(makeState("waiting_for_approval"), { notifyOnCompletion: false }),
    ).not.toBeNull();
    expect(
      forkAndroidAlert(makeState("waiting_for_input"), { notifyOnCompletion: false }),
    ).not.toBeNull();
    expect(forkAndroidAlert(makeState("failed"), { notifyOnCompletion: false })).not.toBeNull();
  });
});

describe("isDesktopMutingMobileAlerts", () => {
  it("mutes only while desktop is active, mute is enabled, and the heartbeat is fresh", () => {
    const base = 1_000_000;
    expect(isDesktopMutingMobileAlerts(null, base)).toBe(false);
    expect(
      isDesktopMutingMobileAlerts(
        { active: true, muteMobileWhenActive: true, updatedAtMs: base },
        base + 10_000,
      ),
    ).toBe(true);
    expect(
      isDesktopMutingMobileAlerts(
        { active: false, muteMobileWhenActive: true, updatedAtMs: base },
        base + 1_000,
      ),
    ).toBe(false);
    expect(
      isDesktopMutingMobileAlerts(
        { active: true, muteMobileWhenActive: false, updatedAtMs: base },
        base + 1_000,
      ),
    ).toBe(false);
    expect(
      isDesktopMutingMobileAlerts(
        { active: true, muteMobileWhenActive: true, updatedAtMs: base },
        base + DESKTOP_PRESENCE_TTL_MS,
      ),
    ).toBe(false);
  });
});
