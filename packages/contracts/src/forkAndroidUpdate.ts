import * as Schema from "effect/Schema";

export const FORK_ANDROID_UPDATE_PATH = "/api/harnessy/android-updates";
const FORK_ANDROID_UPDATE_MAX_BYTES = 300 * 1024 * 1024;
const ApkBytes = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: FORK_ANDROID_UPDATE_MAX_BYTES }),
);
const Sha256 = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

export const ForkAndroidUpdateAbi = Schema.Literals(["arm64-v8a", "x86_64"]);
export type ForkAndroidUpdateAbi = typeof ForkAndroidUpdateAbi.Type;

export const ForkAndroidUpdateManifest = Schema.Struct({
  versionCode: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2_100_000_000 })),
  bytes: ApkBytes,
  sha256: Sha256,
  delta: Schema.optionalKey(Schema.Struct({ baseSha256: Sha256, sha256: Sha256, bytes: ApkBytes })),
});
export type ForkAndroidUpdateManifest = typeof ForkAndroidUpdateManifest.Type;
