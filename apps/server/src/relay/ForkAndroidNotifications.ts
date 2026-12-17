import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  ForkAndroidPushToken,
} from "@t3tools/contracts";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

const FORK_ANDROID_FCM_ACCOUNT = "fork-android-fcm-account";
const REGISTRATIONS_SECRET = "fork-android-push-registrations";
const Account = Schema.fromJsonString(
  Schema.Struct({
    project_id: Schema.NonEmptyString,
    client_email: Schema.NonEmptyString,
    private_key: Schema.NonEmptyString,
  }),
);
const Registrations = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      sessionId: AuthSessionId,
      token: ForkAndroidPushToken,
      notifyOnCompletion: Schema.optional(Schema.Boolean),
    }),
  ),
);
const AccessToken = Schema.Struct({ access_token: Schema.NonEmptyString });
const FcmError = Schema.Struct({
  error: Schema.Struct({
    details: Schema.optional(
      Schema.Array(Schema.Struct({ errorCode: Schema.optional(Schema.String) })),
    ),
  }),
});
const encode = new TextEncoder();
const decode = new TextDecoder();
const decodeAccount = Schema.decodeOption(Account);
const decodeRegistrations = Schema.decodeOption(Registrations);
const encodeRegistrations = Schema.encodeSync(Registrations);
const claimsPart = (value: object) => base64Url(encode.encode(JSON.stringify(value)));

function base64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

const MAX_NOTIFICATION_TITLE_LENGTH = 120;
const MAX_NOTIFICATION_BODY_LENGTH = 200;
export const DESKTOP_PRESENCE_TTL_MS = 120_000;

export interface DesktopNotificationPresence {
  readonly active: boolean;
  readonly muteMobileWhenActive: boolean;
  readonly updatedAtMs: number;
}

function truncateNotificationText(text: string, maxLength: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

export function isDesktopMutingMobileAlerts(
  presence: DesktopNotificationPresence | null,
  nowMs: number,
): boolean {
  if (presence === null || !presence.active || !presence.muteMobileWhenActive) return false;
  return nowMs >= presence.updatedAtMs && nowMs - presence.updatedAtMs < DESKTOP_PRESENCE_TTL_MS;
}

export function forkAndroidAlert(
  state: RelayAgentActivityState | null,
  options?: { readonly notifyOnCompletion?: boolean | undefined },
) {
  switch (state?.phase) {
    case "waiting_for_approval":
    case "waiting_for_input":
    case "failed":
    case "completed": {
      if (state.phase === "completed" && options?.notifyOnCompletion === false) return null;
      const projectTitle = state.projectTitle.trim();
      const title = truncateNotificationText(
        projectTitle ? `${state.headline} · ${projectTitle}` : state.headline,
        MAX_NOTIFICATION_TITLE_LENGTH,
      );
      const body = truncateNotificationText(
        state.threadTitle.trim() || state.headline,
        MAX_NOTIFICATION_BODY_LENGTH,
      );
      return {
        title,
        body,
        deepLink: state.deepLink,
        threadId: state.threadId,
      };
    }
    default:
      return null;
  }
}

export class ForkAndroidNotificationError extends Schema.TaggedError<
  ForkAndroidNotificationError,
  { readonly brand: unique symbol }
>()("ForkAndroidNotificationError", {
  operation: Schema.String,
  status: Schema.optionalKey(Schema.Number),
}) {}

export class ForkAndroidNotifications extends Context.Service<
  ForkAndroidNotifications,
  {
    readonly active: Effect.Effect<boolean>;
    readonly status: (sessionId: AuthSessionId) => {
      readonly available: boolean;
      readonly enabled: boolean;
      readonly notifyOnCompletion?: boolean | undefined;
    };
    readonly set: (
      sessionId: AuthSessionId,
      update: {
        readonly token?: string | null | undefined;
        readonly notifyOnCompletion?: boolean | undefined;
      },
    ) => Effect.Effect<void, ForkAndroidNotificationError>;
    readonly setDesktopPresence: (update: {
      readonly active: boolean;
      readonly muteMobileWhenActive: boolean;
    }) => Effect.Effect<void>;
    readonly deliver: (state: RelayAgentActivityState | null) => Effect.Effect<void>;
  }
>()("t3/relay/ForkAndroidNotifications") {}

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore;
  const auth = yield* EnvironmentAuth;
  const http = yield* HttpClient.HttpClient;
  const credential = yield* secrets
    .get(FORK_ANDROID_FCM_ACCOUNT)
    .pipe(Effect.orElseSucceed(Option.none));
  const account = Option.flatMap(credential, (bytes) => decodeAccount(decode.decode(bytes)));
  const stored = yield* secrets.get(REGISTRATIONS_SECRET).pipe(Effect.orElseSucceed(Option.none));
  let registrations = Option.flatMap(stored, (bytes) =>
    decodeRegistrations(decode.decode(bytes)),
  ).pipe(Option.getOrElse(() => []));
  let desktopPresence: DesktopNotificationPresence | null = null;
  const lock = yield* Semaphore.make(1);
  const allowedSessions = (current: AuthSessionId) =>
    auth
      .listClientSessions(current)
      .pipe(
        Effect.map(
          (sessions) =>
            new Set(
              sessions
                .filter(
                  (session) =>
                    session.method !== "browser-session-cookie" &&
                    session.scopes.includes(AuthOrchestrationReadScope) &&
                    session.scopes.includes(AuthAccessWriteScope),
                )
                .map((session) => session.sessionId),
            ),
        ),
      );
  const active = Effect.sync(() => Option.isSome(account) && registrations.length > 0);

  const save = (next: typeof registrations) =>
    secrets.set(REGISTRATIONS_SECRET, encode.encode(encodeRegistrations(next))).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          registrations = next;
        }),
      ),
      Effect.mapError(() => new ForkAndroidNotificationError({ operation: "save" })),
    );

  const set = Effect.fn("ForkAndroidNotifications.set")(function* (
    sessionId: AuthSessionId,
    update: {
      readonly token?: string | null | undefined;
      readonly notifyOnCompletion?: boolean | undefined;
    },
  ) {
    if (Option.isNone(account) && typeof update.token === "string") {
      return yield* new ForkAndroidNotificationError({ operation: "configuration" });
    }
    const allowed = yield* allowedSessions(sessionId).pipe(
      Effect.mapError(() => new ForkAndroidNotificationError({ operation: "sessions" })),
    );
    if (!allowed.has(sessionId))
      return yield* new ForkAndroidNotificationError({ operation: "session" });
    yield* lock.withPermit(
      Effect.suspend(() => {
        const existing = registrations.find((row) => row.sessionId === sessionId);
        const next = registrations.filter(
          (row) => allowed.has(row.sessionId) && row.sessionId !== sessionId,
        );
        const token = update.token === undefined ? (existing?.token ?? null) : update.token;
        if (token !== null) {
          const notifyOnCompletion =
            update.notifyOnCompletion ?? existing?.notifyOnCompletion ?? true;
          next.push({ sessionId, token, notifyOnCompletion });
        }
        return save(next);
      }),
    );
  });

  const authorize = Effect.gen(function* () {
    if (Option.isNone(account))
      return yield* new ForkAndroidNotificationError({ operation: "configuration" });
    const { private_key: privateKey, client_email: email } = account.value;
    const now = Math.floor((yield* DateTime.now).epochMilliseconds / 1000);
    const assertion = yield* Effect.tryPromise({
      try: async () => {
        const key = await crypto.subtle.importKey(
          "pkcs8",
          Uint8Array.from(atob(privateKey.replace(/-----[^-]+-----|\s/g, "")), (c) =>
            c.charCodeAt(0),
          ),
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const unsigned = `${claimsPart({ alg: "RS256", typ: "JWT" })}.${claimsPart({
          iss: email,
          scope: "https://www.googleapis.com/auth/firebase.messaging",
          aud: "https://oauth2.googleapis.com/token",
          iat: now,
          exp: now + 3600,
        })}`;
        return `${unsigned}.${base64Url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encode.encode(unsigned))))}`;
      },
      catch: () => new ForkAndroidNotificationError({ operation: "sign" }),
    });
    const response = yield* http
      .execute(
        HttpClientRequest.post("https://oauth2.googleapis.com/token").pipe(
          HttpClientRequest.bodyUrlParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion,
          }),
        ),
      )
      .pipe(
        Effect.timeout("10 seconds"),
        Effect.mapError(() => new ForkAndroidNotificationError({ operation: "authorize" })),
      );
    if (response.status !== 200) {
      return yield* new ForkAndroidNotificationError({
        operation: "authorize",
        status: response.status,
      });
    }
    return yield* HttpClientResponse.schemaBodyJson(AccessToken)(response).pipe(
      Effect.map((body) => body.access_token),
      Effect.mapError(() => new ForkAndroidNotificationError({ operation: "authorize" })),
    );
  });
  const [accessToken, invalidate] = yield* Effect.cachedInvalidateWithTTL(authorize, "50 minutes");

  const setDesktopPresence = Effect.fn("ForkAndroidNotifications.setDesktopPresence")(
    function* (update: { readonly active: boolean; readonly muteMobileWhenActive: boolean }) {
      const nowMs = (yield* DateTime.now).epochMilliseconds;
      desktopPresence = {
        active: update.active,
        muteMobileWhenActive: update.muteMobileWhenActive,
        updatedAtMs: nowMs,
      };
    },
  );

  const deliver = Effect.fn("ForkAndroidNotifications.deliver")(
    function* (state: RelayAgentActivityState | null) {
      const alert = forkAndroidAlert(state);
      const first = registrations[0];
      if (!alert || Option.isNone(account) || !first) return;
      const nowMs = (yield* DateTime.now).epochMilliseconds;
      if (isDesktopMutingMobileAlerts(desktopPresence, nowMs)) return;
      const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.value.project_id)}/messages:send`;
      const allowed = yield* allowedSessions(first.sessionId);
      const tokens = new Set(
        registrations
          .filter(
            (row) =>
              allowed.has(row.sessionId) &&
              forkAndroidAlert(state, { notifyOnCompletion: row.notifyOnCompletion }) !== null,
          )
          .map((row) => row.token),
      );
      if (tokens.size === 0) return;
      const bearer = yield* accessToken.pipe(Effect.tapError(() => invalidate));
      yield* Effect.forEach(
        tokens,
        (token) =>
          Effect.gen(function* () {
            const response = yield* HttpClientRequest.post(url).pipe(
              HttpClientRequest.bearerToken(bearer),
              HttpClientRequest.bodyJson({
                message: {
                  token,
                  notification: { title: alert.title, body: alert.body },
                  data: { deepLink: alert.deepLink },
                  android: {
                    priority: "HIGH",
                    ttl: "300s",
                    restricted_package_name: "io.github.t3workbench.preview",
                    notification: {
                      channel_id: "agent-alerts",
                      tag: alert.threadId,
                      visibility: "PRIVATE",
                    },
                  },
                },
              }),
              Effect.flatMap(http.execute),
              Effect.timeout("10 seconds"),
              Effect.mapError(() => new ForkAndroidNotificationError({ operation: "send" })),
            );
            if (response.status >= 200 && response.status < 300) return;
            if (response.status === 401) yield* invalidate;
            const error = yield* HttpClientResponse.schemaBodyJson(FcmError)(response).pipe(
              Effect.option,
            );
            if (
              Option.isSome(error) &&
              error.value.error.details?.some((detail) => detail.errorCode === "UNREGISTERED")
            ) {
              yield* lock.withPermit(
                Effect.suspend(() => save(registrations.filter((row) => row.token !== token))),
              );
              return;
            }
            yield* Effect.logWarning("Harnessy Android alert was rejected", {
              status: response.status,
            });
          }),
        { discard: true, concurrency: 4 },
      );
    },
    Effect.catch(() => Effect.logWarning("Harnessy Android alerts could not be delivered.")),
  );

  return ForkAndroidNotifications.of({
    active,
    status: (sessionId) => {
      const existing = registrations.find((row) => row.sessionId === sessionId);
      return {
        available: Option.isSome(account),
        enabled: Option.isSome(account) && existing !== undefined,
        notifyOnCompletion: existing?.notifyOnCompletion ?? true,
      };
    },
    set,
    setDesktopPresence,
    deliver,
  });
});

export const layer = Layer.effect(ForkAndroidNotifications, make).pipe(
  Layer.provide(FetchHttpClient.layer),
);
