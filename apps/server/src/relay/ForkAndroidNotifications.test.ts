import { ThreadId } from "@t3tools/contracts";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import { describe, expect, it } from "vite-plus/test";

import { forkAndroidAlert } from "./ForkAndroidNotifications.ts";

function makeState(phase: RelayAgentActivityState["phase"]): RelayAgentActivityState {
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
  };
}

describe("forkAndroidAlert", () => {
  it("alerts on approvals, questions, failures, and completed turns by default", () => {
    expect(forkAndroidAlert(makeState("waiting_for_approval"))).not.toBeNull();
    expect(forkAndroidAlert(makeState("waiting_for_input"))).not.toBeNull();
    expect(forkAndroidAlert(makeState("failed"))).not.toBeNull();
    expect(forkAndroidAlert(makeState("completed"))).not.toBeNull();
    expect(forkAndroidAlert(makeState("running"))).toBeNull();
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
