import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const FORK_ANDROID_NOTIFICATIONS_PATH = "/api/harnessy/android-notifications";

export const ForkAndroidPushToken = TrimmedNonEmptyString.check(Schema.isMaxLength(4096));
export const ForkAndroidNotificationUpdate = Schema.Struct({
  token: Schema.NullOr(ForkAndroidPushToken),
});
export const ForkAndroidNotificationStatus = Schema.Struct({
  available: Schema.Boolean,
  enabled: Schema.Boolean,
});
