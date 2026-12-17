import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const FORK_ANDROID_NOTIFICATIONS_PATH = "/api/harnessy/android-notifications";
export const FORK_ANDROID_NOTIFICATIONS_PRESENCE_PATH =
  "/api/harnessy/android-notifications/desktop-presence";

export const ForkAndroidPushToken = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));
export const ForkAndroidNotificationUpdate = Schema.Struct({
  token: Schema.optional(Schema.NullOr(ForkAndroidPushToken)),
  notifyOnCompletion: Schema.optional(Schema.Boolean),
});
export const ForkAndroidNotificationStatus = Schema.Struct({
  available: Schema.Boolean,
  enabled: Schema.Boolean,
  notifyOnCompletion: Schema.optional(Schema.Boolean),
});
export const ForkAndroidDesktopPresenceUpdate = Schema.Struct({
  active: Schema.Boolean,
  muteMobileWhenActive: Schema.Boolean,
});
