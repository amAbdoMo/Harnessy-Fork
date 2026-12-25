import {
  ProviderSetupError,
  type ProviderAuthMethod,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";
import type { ProviderAuthFlowContext } from "@t3tools/provider-core/server/providerAuthFlow";
import type * as CodexClient from "effect-codex-app-server/client";
import type * as CodexErrors from "effect-codex-app-server/errors";
import type * as CodexSchema from "effect-codex-app-server/schema";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";
import type * as Scope from "effect/Scope";

import { withCodexAppServerClient } from "./CodexProvider.ts";
import { resolveCodexLaunchArgs } from "./codexLaunchArgs.ts";
import { materializeCodexShadowHome, type CodexHomeLayout } from "./Drivers/CodexHomeLayout.ts";

export const CODEX_CLI_BROWSER_METHOD_ID = "chatgpt";
export const CODEX_CLI_DEVICE_CODE_METHOD_ID = "chatgptDeviceCode";

const CODEX_CLI_AUTH_METHODS: ReadonlyArray<ProviderAuthMethod> = [
  {
    id: CODEX_CLI_BROWSER_METHOD_ID,
    name: "Sign in with browser",
    description: "Open OpenAI sign-in in your browser.",
    type: "agent",
  },
  {
    id: CODEX_CLI_DEVICE_CODE_METHOD_ID,
    name: "Sign in with device code",
    description: "Use a one-time code to sign in from a phone or remote browser.",
    type: "agent",
  },
];

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);
const CALLBACK_FORWARD_TIMEOUT = "10 seconds";
const CANCEL_RPC_TIMEOUT = "2 seconds";

export interface CodexCliAuthOpenClientInput {
  readonly binaryPath: string;
  readonly homePath?: string | undefined;
  readonly launchArgs?: string | undefined;
  readonly cwd: string;
  readonly environment?: NodeJS.ProcessEnv | undefined;
}

export interface CodexCliAuthOptions {
  readonly instanceId: ProviderInstanceId;
  readonly homeLayout: CodexHomeLayout;
  readonly binaryPath: string;
  readonly launchArgs: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly onCredentialsChanged: Effect.Effect<void>;
  readonly openClient?: (
    input: CodexCliAuthOpenClientInput,
  ) => Effect.Effect<
    { readonly client: CodexClient.CodexAppServerClient["Service"] },
    CodexErrors.CodexAppServerError,
    Scope.Scope
  >;
}

interface ExpectedLoopbackCallback {
  readonly port: string;
  readonly pathname: string;
}

function parseExpectedLoopbackCallback(authUrl: string): ExpectedLoopbackCallback | null {
  try {
    const parsedAuth = new URL(authUrl);
    const redirectUri = parsedAuth.searchParams.get("redirect_uri");
    if (!redirectUri) return null;
    const parsedRedirect = new URL(redirectUri);
    if (
      parsedRedirect.protocol !== "http:" ||
      !LOOPBACK_HOSTS.has(parsedRedirect.hostname.toLowerCase()) ||
      parsedRedirect.port.length === 0
    ) {
      return null;
    }
    return {
      port: parsedRedirect.port,
      pathname: parsedRedirect.pathname,
    };
  } catch {
    return null;
  }
}

export function resolveLoopbackCallbackForwardUrl(
  callbackUrl: string,
  expected: ExpectedLoopbackCallback,
): string | null {
  try {
    const parsed = new URL(callbackUrl.trim());
    if (
      parsed.protocol !== "http:" ||
      !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) ||
      parsed.port !== expected.port ||
      parsed.pathname !== expected.pathname
    ) {
      return null;
    }
    return `http://127.0.0.1:${parsed.port}${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function setupError(
  instanceId: ProviderInstanceId,
  operation: string,
  detail: string,
  cause?: unknown,
) {
  return new ProviderSetupError({
    instanceId,
    operation,
    detail,
    ...(cause === undefined ? {} : { cause }),
  });
}

export const makeCodexCliAuth = Effect.fn("makeCodexCliAuth")(function* (
  options: CodexCliAuthOptions,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;

  const authHomePath = options.homeLayout.effectiveHomePath ?? options.homeLayout.sharedHomePath;
  const credentialBinding = {
    owner: "provider" as const,
    key: `codex:auth:${authHomePath}`,
  };
  const openClient =
    options.openClient ??
    ((input: CodexCliAuthOpenClientInput) =>
      withCodexAppServerClient(input).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ));

  const prepareHome = Effect.gen(function* () {
    yield* materializeCodexShadowHome(options.homeLayout).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError((cause) => setupError(options.instanceId, "start", cause.message, cause)),
    );
    yield* fileSystem
      .makeDirectory(authHomePath, { recursive: true })
      .pipe(
        Effect.mapError((cause) =>
          setupError(
            options.instanceId,
            "start",
            "Could not prepare the Codex home folder.",
            cause,
          ),
        ),
      );
  });

  const launchInput = (): CodexCliAuthOpenClientInput => ({
    binaryPath: options.binaryPath,
    ...(options.homeLayout.effectiveHomePath !== undefined
      ? { homePath: options.homeLayout.effectiveHomePath }
      : {}),
    launchArgs: resolveCodexLaunchArgs(options.launchArgs, options.environment),
    cwd: process.cwd(),
    environment: options.environment,
  });

  const authenticate = Effect.fn("CodexCliAuth.authenticate")(function* (
    methodId: string,
    context: ProviderAuthFlowContext,
  ) {
    yield* prepareHome;
    const { client } = yield* openClient(launchInput()).pipe(
      Effect.mapError((cause) =>
        setupError(
          options.instanceId,
          "start",
          "Could not start Codex CLI sign-in. Make sure Codex CLI is installed and try again.",
          cause,
        ),
      ),
    );
    const completed = yield* Deferred.make<CodexSchema.V2AccountLoginCompletedNotification>();
    let expectedLoginId: string | null = null;
    let finished = false;

    yield* client.handleServerNotification("account/login/completed", (payload) =>
      Effect.suspend(() => {
        if (
          expectedLoginId !== null &&
          payload.loginId != null &&
          payload.loginId !== expectedLoginId
        ) {
          return Effect.void;
        }
        return Deferred.succeed(completed, payload).pipe(Effect.asVoid);
      }),
    );

    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        if (finished || expectedLoginId === null) return Effect.void;
        return client
          .request("account/login/cancel", { loginId: expectedLoginId })
          .pipe(Effect.timeoutOption(CANCEL_RPC_TIMEOUT), Effect.ignore);
      }),
    );

    const requestParams: CodexSchema.V2LoginAccountParams =
      methodId === CODEX_CLI_DEVICE_CODE_METHOD_ID
        ? { type: "chatgptDeviceCode" }
        : { type: "chatgpt" };
    const started = yield* client
      .request("account/login/start", requestParams)
      .pipe(
        Effect.mapError((cause) =>
          setupError(
            options.instanceId,
            "start",
            "Codex CLI could not start sign-in. Try again.",
            cause,
          ),
        ),
      );

    if (started.type === "chatgptDeviceCode") {
      expectedLoginId = started.loginId;
      yield* context.setInteraction({
        type: "deviceCode",
        id: started.loginId,
        url: started.verificationUrl,
        userCode: started.userCode,
      });
    } else if (started.type === "chatgpt") {
      expectedLoginId = started.loginId;
      const expectedCallback = parseExpectedLoopbackCallback(started.authUrl);
      const forwardCallback =
        expectedCallback === null
          ? undefined
          : (callbackUrl: string) =>
              Effect.gen(function* () {
                const forwardUrl = resolveLoopbackCallbackForwardUrl(callbackUrl, expectedCallback);
                if (forwardUrl === null) {
                  return yield* setupError(
                    options.instanceId,
                    "complete",
                    "Paste the full localhost callback URL from your browser address bar.",
                  );
                }
                yield* http.execute(HttpClientRequest.get(forwardUrl)).pipe(
                  Effect.timeout(CALLBACK_FORWARD_TIMEOUT),
                  Effect.mapError((cause) =>
                    setupError(
                      options.instanceId,
                      "complete",
                      "Could not deliver the sign-in callback to Codex CLI. Try device code sign-in instead.",
                      cause,
                    ),
                  ),
                  Effect.asVoid,
                );
              });
      yield* context.setInteraction(
        {
          type: "browser",
          id: started.loginId,
          url: started.authUrl,
          requiresConsent: false,
          ...(expectedCallback !== null ? { acceptsCallback: true } : {}),
        },
        undefined,
        forwardCallback,
      );
    } else {
      return yield* setupError(
        options.instanceId,
        "start",
        "Codex CLI returned an unexpected sign-in response.",
      );
    }

    const result = yield* Deferred.await(completed);
    finished = true;
    if (!result.success) {
      return yield* setupError(
        options.instanceId,
        "start",
        result.error?.trim() || "Codex sign-in did not complete. Try again.",
      );
    }
    yield* context.verifying;
    yield* options.onCredentialsChanged;
  });

  const logout = Effect.gen(function* () {
    const exists = yield* fileSystem.exists(authHomePath).pipe(Effect.orElseSucceed(() => false));
    if (!exists) {
      yield* options.onCredentialsChanged;
      return;
    }
    yield* Effect.scoped(
      Effect.gen(function* () {
        const { client } = yield* openClient(launchInput()).pipe(
          Effect.mapError((cause) =>
            setupError(
              options.instanceId,
              "logout",
              "Could not start Codex CLI to sign out. Try again.",
              cause,
            ),
          ),
        );
        yield* client
          .request("account/logout", undefined)
          .pipe(
            Effect.mapError((cause) =>
              setupError(options.instanceId, "logout", "Codex CLI sign-out failed.", cause),
            ),
          );
      }),
    );
    yield* options.onCredentialsChanged;
  });

  const controller = yield* ProviderAuthFlow.make({
    instanceId: options.instanceId,
    credentialBinding,
    methods: Effect.succeed(CODEX_CLI_AUTH_METHODS),
    defaultMethodId: CODEX_CLI_BROWSER_METHOD_ID,
    authenticate,
    logout,
  });

  return { controller };
});
