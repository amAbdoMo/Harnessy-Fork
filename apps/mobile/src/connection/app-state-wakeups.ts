import type { Wakeups } from "@t3tools/client-runtime/connection";

// Keep normal app switches on the gentle probe path; the server sends heartbeats every 20 s
// and reverse proxies hold idle sockets open for ~60 s.
const MOBILE_LONG_BACKGROUND_AFTER_MS = 60_000;

export type MobileApplicationActiveWakeup = Extract<
  Wakeups.ConnectionWakeup,
  "application-active-probe" | "application-active-long"
>;

export function mobileApplicationActiveWakeup(
  backgroundedAtMs: number | null,
  activeAtMs: number,
): MobileApplicationActiveWakeup | null {
  // iOS goes inactive without suspending for Control Center, alerts, and the app switcher.
  if (backgroundedAtMs === null) return null;
  return activeAtMs - backgroundedAtMs >= MOBILE_LONG_BACKGROUND_AFTER_MS
    ? "application-active-long"
    : "application-active-probe";
}
