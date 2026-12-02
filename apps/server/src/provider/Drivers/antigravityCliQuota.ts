import { type ServerProviderUsageLimits } from "@t3tools/contracts";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import { makeUnavailableUsageLimits } from "@t3tools/provider-core/server/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const QuotaBucket = Schema.Struct({
  id: Schema.Trimmed.check(Schema.isNonEmpty()),
  window: Schema.Literals(["5h", "weekly"]),
  remaining_fraction: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  reset_time: Schema.optional(Schema.NullOr(Schema.String)),
});

const decodeQuotaReport = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      status: Schema.Literal("SUCCESS"),
      command: Schema.Struct({
        name: Schema.Literal("usage"),
        data: Schema.Struct({
          groups: Schema.Array(
            Schema.Struct({
              name: Schema.Trimmed.check(Schema.isNonEmpty()),
              buckets: Schema.Array(Schema.Unknown),
            }),
          ),
        }),
      }),
    }),
  ),
);
const decodeBucket = Schema.decodeUnknownOption(QuotaBucket);

/** Reads the two supported subscription windows from Google's CLI quota report. */
export function parseAntigravityCliQuota(stdout: string, checkedAt: string) {
  const report = decodeQuotaReport(stdout);
  if (Option.isNone(report)) return undefined;
  const windows = new Map<string, ServerProviderUsageLimits["windows"][number]>();
  for (const group of report.value.command.data.groups) {
    for (const raw of group.buckets) {
      const parsed = decodeBucket(raw);
      if (Option.isNone(parsed)) continue;
      const bucket = parsed.value;
      const weekly = bucket.window === "weekly";
      const reset = bucket.reset_time ? DateTime.make(bucket.reset_time) : Option.none();
      windows.set(bucket.id, {
        id: bucket.id,
        kind: weekly ? "weekly" : "session",
        label: `${group.name} · ${weekly ? "7d" : "5h"}`,
        usedPercent: (1 - bucket.remaining_fraction) * 100,
        windowDurationMins: weekly ? 10_080 : 300,
        ...(Option.isSome(reset) && DateTime.toEpochMillis(reset.value) > 0
          ? { resetsAt: DateTime.formatIso(reset.value) }
          : {}),
      });
    }
  }
  return windows.size ? { checkedAt, windows: [...windows.values()] } : undefined;
}

const excludedKeys = new Set([
  "GEMINI_HOME",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
  "AGY_ADC_AUTH",
  "SSH_CONNECTION",
  "BROWSER",
]);

/** Queries the host's standalone CLI login without exposing credential data to Harnessy. */
export const readAntigravityCliQuota = Effect.fn("readAntigravityCliQuota")(function* (
  executablePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const read = Effect.gen(function* () {
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "harnessy-agy-usage-" });
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => {
        const name = key.toUpperCase();
        return !excludedKeys.has(name) && !name.startsWith("AGY_");
      }),
    );
    const child = yield* spawner.spawn(
      ChildProcess.make(executablePath, ["usage", "--json"], {
        cwd,
        env: { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: "true", BROWSER: "false" },
        extendEnv: false,
        shell: false,
        stdin: "ignore",
      }),
    );
    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        collectUint8StreamText({ stream: child.stdout, maxBytes: 64_000 }),
        collectUint8StreamText({ stream: child.stderr, maxBytes: 4_096 }),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    if (Number(exitCode) !== 0 || stdout.truncated || stdout.invalidUtf8) {
      return {
        signedOut: /not authenticated|authentication required|sign in|log in/i.test(
          `${stdout.text}\n${stderr.text}`,
        ),
      } as const;
    }
    return { stdout: stdout.text } as const;
  }).pipe(Effect.scoped, Effect.timeoutOption("25 seconds"), Effect.orElseSucceed(Option.none));
  const result = yield* read;
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  if (Option.isSome(result) && "stdout" in result.value) {
    const limits = parseAntigravityCliQuota(result.value.stdout, checkedAt);
    if (limits) return limits;
  }
  // The CLI does not identify the account in quota reports. Drop old bars on a failed read.
  return makeUnavailableUsageLimits({
    checkedAt,
    reason: "unsupported",
    message:
      Option.isSome(result) && "signedOut" in result.value && result.value.signedOut
        ? "Sign in to the Antigravity CLI, then refresh usage."
        : "Could not read quota from the Antigravity CLI.",
  });
});
