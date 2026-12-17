import { describe, expect, it } from "@effect/vitest";

import {
  reachesConnectionSupervisor,
  resetsRetryBackoff,
  shouldRelistAccountAfterWakeup,
  shouldResubscribeAfterWakeup,
} from "./wakeups.ts";

describe("connection wakeups", () => {
  it("skips forced stream resubscription and account relisting on brief mobile probes", () => {
    expect(shouldResubscribeAfterWakeup("application-active-probe")).toBe(false);
    expect(shouldRelistAccountAfterWakeup("application-active-probe")).toBe(false);
    expect(resetsRetryBackoff("application-active-probe")).toBe(true);
    expect(reachesConnectionSupervisor("application-active-probe")).toBe(true);
  });

  it("resubscribes on desktop activation and long mobile background resumes", () => {
    expect(shouldResubscribeAfterWakeup("application-active")).toBe(true);
    expect(shouldResubscribeAfterWakeup("application-active-long")).toBe(true);
    expect(shouldResubscribeAfterWakeup("application-focused")).toBe(false);
    expect(shouldResubscribeAfterWakeup("network-changed")).toBe(false);
    expect(shouldResubscribeAfterWakeup("credentials-changed")).toBe(false);
  });
});
