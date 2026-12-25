import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { CodexSettings, ProviderInstanceId } from "@t3tools/contracts";
import type * as CodexClient from "effect-codex-app-server/client";
import type * as CodexSchema from "effect-codex-app-server/schema";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import {
  CODEX_CLI_BROWSER_METHOD_ID,
  CODEX_CLI_DEVICE_CODE_METHOD_ID,
  makeCodexCliAuth,
  resolveLoopbackCallbackForwardUrl,
} from "./CodexCliAuth.ts";
import { resolveCodexHomeLayout } from "./Drivers/CodexHomeLayout.ts";

const decodeCodexSettings = Schema.decodeSync(CodexSettings);

const testLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

function makeFakeCodexClient(handlers: {
  readonly onStart: (
    params: CodexSchema.V2LoginAccountParams,
    emitCompleted: (
      payload: CodexSchema.V2AccountLoginCompletedNotification,
    ) => Effect.Effect<void>,
  ) => Effect.Effect<CodexSchema.V2LoginAccountResponse>;
  readonly onCancel?: (params: CodexSchema.V2CancelLoginAccountParams) => Effect.Effect<void>;
  readonly onLogout?: () => Effect.Effect<void>;
}) {
  let completedHandler:
    | ((payload: CodexSchema.V2AccountLoginCompletedNotification) => Effect.Effect<void>)
    | undefined;
  const emitCompleted = (payload: CodexSchema.V2AccountLoginCompletedNotification) =>
    Effect.suspend(() => (completedHandler ? completedHandler(payload) : Effect.void));
  const client = {
    handleServerNotification: (
      method: string,
      handler: (payload: CodexSchema.V2AccountLoginCompletedNotification) => Effect.Effect<void>,
    ) =>
      Effect.sync(() => {
        if (method === "account/login/completed") {
          completedHandler = handler;
        }
      }),
    request: (method: string, params: unknown) => {
      if (method === "account/login/start") {
        return handlers.onStart(params as CodexSchema.V2LoginAccountParams, emitCompleted);
      }
      if (method === "account/login/cancel") {
        return (
          handlers.onCancel?.(params as CodexSchema.V2CancelLoginAccountParams) ?? Effect.void
        ).pipe(Effect.as({ status: "canceled" }));
      }
      if (method === "account/logout") {
        return (handlers.onLogout?.() ?? Effect.void).pipe(Effect.as({}));
      }
      return Effect.die(`Unexpected request: ${method}`);
    },
  } as unknown as CodexClient.CodexAppServerClient["Service"];
  return { client, emitCompleted };
}

it.layer(testLayer)("CodexCliAuth", (it) => {
  describe("resolveLoopbackCallbackForwardUrl", () => {
    it("accepts only loopback callbacks matching the expected port and path", () => {
      const expected = { port: "1455", pathname: "/auth/callback" };
      expect(
        resolveLoopbackCallbackForwardUrl(
          "http://localhost:1455/auth/callback?code=abc&state=xyz",
          expected,
        ),
      ).toBe("http://127.0.0.1:1455/auth/callback?code=abc&state=xyz");
      expect(
        resolveLoopbackCallbackForwardUrl("https://evil.example/auth/callback?code=abc", expected),
      ).toBeNull();
      expect(
        resolveLoopbackCallbackForwardUrl("http://127.0.0.1:9999/auth/callback?code=abc", expected),
      ).toBeNull();
      expect(
        resolveLoopbackCallbackForwardUrl("http://127.0.0.1:1455/other?code=abc", expected),
      ).toBeNull();
    });
  });

  it.effect(
    "completes browser sign-in, forwards a validated loopback callback, and refreshes state",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sharedHome = yield* fs.makeTempDirectoryScoped({ prefix: "codex-cli-auth-shared-" });
        const shadowRoot = yield* fs.makeTempDirectoryScoped({ prefix: "codex-cli-auth-shadow-" });
        const shadowHome = path.join(shadowRoot, "shadow");
        const homeLayout = yield* resolveCodexHomeLayout(
          decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
        );

        let refreshed = 0;
        const forwardedUrls: Array<string> = [];
        let emitDone!: (
          payload: CodexSchema.V2AccountLoginCompletedNotification,
        ) => Effect.Effect<void>;

        const auth = yield* makeCodexCliAuth({
          instanceId: ProviderInstanceId.make("codex_workspace_2"),
          homeLayout,
          binaryPath: "codex",
          launchArgs: "",
          environment: {},
          onCredentialsChanged: Effect.sync(() => {
            refreshed++;
          }),
          openClient: () =>
            Effect.sync(() => {
              const fake = makeFakeCodexClient({
                onStart: (params, emitCompleted) => {
                  expect(params).toEqual({ type: "chatgpt" });
                  emitDone = emitCompleted;
                  return Effect.succeed({
                    type: "chatgpt",
                    loginId: "login-browser-1",
                    authUrl:
                      "https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
                  });
                },
              });
              return { client: fake.client };
            }),
        }).pipe(
          Effect.provideService(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.gen(function* () {
                forwardedUrls.push(request.url);
                yield* emitDone({ loginId: "login-browser-1", success: true });
                return HttpClientResponse.fromWeb(request, new Response("ok", { status: 200 }));
              }),
            ),
          ),
        );

        const started = yield* auth.controller.start(
          "owner-1",
          Effect.void,
          CODEX_CLI_BROWSER_METHOD_ID,
        );
        expect(started.flowId).not.toBeNull();

        const waiting = yield* auth.controller.subscribe("owner-1").pipe(
          Stream.filter((state) => state.phase === "waiting"),
          Stream.take(1),
          Stream.runHead,
        );
        expect(waiting._tag).toBe("Some");
        if (waiting._tag === "Some") {
          expect(waiting.value.interaction).toEqual({
            type: "browser",
            id: "login-browser-1",
            url: "https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback",
            requiresConsent: false,
            acceptsCallback: true,
          });
        }

        const rejected = yield* auth.controller
          .complete("owner-1", {
            flowId: started.flowId!,
            callbackUrl: "https://evil.example/auth/callback?code=bad",
          })
          .pipe(Effect.flip);
        expect(rejected._tag).toBe("ProviderSetupError");
        expect(forwardedUrls).toEqual([]);

        yield* auth.controller.complete("owner-1", {
          flowId: started.flowId!,
          callbackUrl: "http://localhost:1455/auth/callback?code=good&state=s1",
        });

        const succeeded = yield* auth.controller.subscribe("owner-1").pipe(
          Stream.filter((state) => state.phase === "succeeded"),
          Stream.take(1),
          Stream.runHead,
        );
        expect(succeeded._tag).toBe("Some");
        expect(forwardedUrls).toEqual(["http://127.0.0.1:1455/auth/callback?code=good&state=s1"]);
        expect(refreshed).toBe(1);
      }),
  );

  it.effect("supports device code sign-in, cancellation, and logout", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const sharedHome = yield* fs.makeTempDirectoryScoped({ prefix: "codex-cli-device-shared-" });
      const shadowRoot = yield* fs.makeTempDirectoryScoped({ prefix: "codex-cli-device-shadow-" });
      const shadowHome = path.join(shadowRoot, "shadow");
      const homeLayout = yield* resolveCodexHomeLayout(
        decodeCodexSettings({ homePath: sharedHome, shadowHomePath: shadowHome }),
      );

      const canceledIds: Array<string> = [];
      let logouts = 0;
      let refreshed = 0;
      const canceled = yield* Deferred.make<void>();

      const auth = yield* makeCodexCliAuth({
        instanceId: ProviderInstanceId.make("codex_mobile"),
        homeLayout,
        binaryPath: "codex",
        launchArgs: "",
        environment: {},
        onCredentialsChanged: Effect.sync(() => {
          refreshed++;
        }),
        openClient: () =>
          Effect.sync(() => {
            const fake = makeFakeCodexClient({
              onStart: (params) => {
                expect(params).toEqual({ type: "chatgptDeviceCode" });
                return Effect.succeed({
                  type: "chatgptDeviceCode",
                  loginId: "login-device-1",
                  userCode: "ABCD-1234",
                  verificationUrl: "https://auth.openai.com/codex/device",
                });
              },
              onCancel: (params) =>
                Effect.sync(() => {
                  canceledIds.push(params.loginId);
                }).pipe(Effect.andThen(Deferred.succeed(canceled, undefined)), Effect.asVoid),
              onLogout: () =>
                Effect.sync(() => {
                  logouts++;
                }),
            });
            return { client: fake.client };
          }),
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null))),
          ),
        ),
      );

      const started = yield* auth.controller.start(
        "owner-mobile",
        Effect.void,
        CODEX_CLI_DEVICE_CODE_METHOD_ID,
      );
      const waiting = yield* auth.controller.subscribe("owner-mobile").pipe(
        Stream.filter((state) => state.phase === "waiting"),
        Stream.take(1),
        Stream.runHead,
      );
      expect(waiting._tag).toBe("Some");
      if (waiting._tag === "Some") {
        expect(waiting.value.interaction).toEqual({
          type: "deviceCode",
          id: "login-device-1",
          url: "https://auth.openai.com/codex/device",
          userCode: "ABCD-1234",
        });
      }

      yield* auth.controller.cancel("owner-mobile", started.flowId!);
      yield* Deferred.await(canceled);
      expect(canceledIds).toEqual(["login-device-1"]);

      yield* auth.controller.logout(Effect.void);
      expect(logouts).toBe(1);
      expect(refreshed).toBe(1);
    }),
  );
});
