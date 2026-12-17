import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-application", () => ({ nativeBuildVersion: "33" }));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { appVariant: "preview" } } },
}));
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: vi.fn() } }));
vi.mock("../../state/session", () => ({
  environmentSession: { preparedConnectionValueAtom: vi.fn() },
}));
vi.mock("../connection/paired-http", () => ({ pairedRequestHeaders: vi.fn() }));

import {
  getForkAndroidUpdateSnapshot,
  installForkAndroidUpdate,
  resumePendingForkAndroidInstall,
  subscribeForkAndroidUpdateState,
  type ForkAndroidOffer,
  type ForkAndroidUpdater,
  type ForkUpdateNative,
  type ForkUpdateProgressEvent,
  type UpdateSource,
} from "./fork-android-updates";

const SHA = "a".repeat(64);
const DELTA_SHA = "b".repeat(64);
const BASE_SHA = "c".repeat(64);
const ENV_ID = EnvironmentId.make("env-test-1");

function makeSource(httpBaseUrl: string, token = "tok-1"): UpdateSource {
  return {
    environmentId: ENV_ID,
    httpBaseUrl,
    httpAuthorization: { _tag: "Bearer", token },
  } as unknown as UpdateSource;
}

function makeUpdater(overrides: Partial<ForkUpdateNative> = {}) {
  let progressCb: ((event: ForkUpdateProgressEvent) => void) | undefined;
  const native: ForkUpdateNative = {
    addListener: vi.fn((event: string, cb: unknown) => {
      if (event === "forkUpdateProgress") {
        progressCb = cb as (e: ForkUpdateProgressEvent) => void;
      }
      return { remove: vi.fn() };
    }) as ForkUpdateNative["addListener"],
    getForkUpdateAbi: () => "arm64-v8a",
    canInstallForkUpdate: () => true,
    getForkUpdateState: () => null,
    resumeForkUpdateInstall: vi.fn(async () => true),
    openForkUpdatePermission: vi.fn(async () => undefined),
    checkForkUpdate: vi.fn(async () => null),
    getForkUpdateBaseSha256: vi.fn(async () => BASE_SHA),
    installForkUpdate: vi.fn(async () => "installed" as const),
    installForkUpdateDelta: vi.fn(async () => "installed" as const),
    ...overrides,
  };
  return {
    updater: { native, abi: "arm64-v8a", installed: 33 } as ForkAndroidUpdater,
    emitProgress: (event: ForkUpdateProgressEvent) => progressCb?.(event),
  };
}

const OFFER: ForkAndroidOffer = {
  environmentId: ENV_ID,
  manifest: {
    versionCode: 34,
    bytes: 50_000_000,
    sha256: SHA,
    delta: {
      baseSha256: BASE_SHA,
      bytes: 5_000_000,
      sha256: DELTA_SHA,
    },
  },
  delta: {
    baseSha256: BASE_SHA,
    bytes: 5_000_000,
    sha256: DELTA_SHA,
  },
};

describe("installForkAndroidUpdate", () => {
  it("retries interrupted downloads with fresh headers and recovered connection", async () => {
    const observedHeaders: Array<Record<string, string>> = [];
    const observedUrls: Array<string> = [];
    let attempt = 0;

    const { updater, emitProgress } = makeUpdater({
      installForkUpdateDelta: vi.fn(async (url: string, headers: Record<string, string>) => {
        attempt += 1;
        observedUrls.push(url);
        observedHeaders.push(headers);
        if (attempt === 1) {
          emitProgress({
            phase: "downloading",
            receivedBytes: 2_000_000,
            totalBytes: 5_000_000,
            version: 34,
          });
          const error = Object.assign(new Error("The update download was interrupted."), {
            code: "FORK_UPDATE_DOWNLOAD_INTERRUPTED",
          });
          throw error;
        }
        emitProgress({
          phase: "ready",
          receivedBytes: 5_000_000,
          totalBytes: 5_000_000,
          version: 34,
        });
        return "installed" as const;
      }),
    });

    // First attempt uses LAN, then temporarily disconnects on retry before public HTTPS recovers.
    let sourceCalls = 0;
    const resolveSource = () => {
      sourceCalls += 1;
      if (sourceCalls === 1) return makeSource("http://192.168.1.5:3773");
      if (sourceCalls === 2) return null;
      return makeSource("https://relay.example.com");
    };

    const phases: Array<string> = [];
    const unsubscribe = subscribeForkAndroidUpdateState(() => {
      phases.push(getForkAndroidUpdateSnapshot().phase);
    });

    let headerCounter = 0;
    const outcome = await installForkAndroidUpdate(updater, OFFER, resolveSource, {
      buildHeaders: async (_auth, url) => ({
        Authorization: "DPoP access",
        DPoP: `proof-${++headerCounter}-${url}`,
      }),
      sleep: async () => undefined,
      retryDelaysMs: [10],
      sourceRecoveryTimeoutMs: 1000,
    });

    unsubscribe();

    expect(outcome).toBe("installed");
    expect(attempt).toBe(2);
    expect(observedUrls).toEqual([
      `http://192.168.1.5:3773/api/harnessy/android-updates/arm64-v8a/${DELTA_SHA}.hyd`,
      `https://relay.example.com/api/harnessy/android-updates/arm64-v8a/${DELTA_SHA}.hyd`,
    ]);
    expect(observedHeaders[0]?.DPoP).not.toBe(observedHeaders[1]?.DPoP);
    expect(phases).toContain("downloading");
    expect(phases).toContain("ready");
    expect(getForkAndroidUpdateSnapshot().phase).toBe("idle");
  });

  it("does not retry non-interrupted verification errors", async () => {
    const installForkUpdate = vi.fn(async () => {
      throw new Error("The downloaded update failed verification.");
    });
    const { updater } = makeUpdater({ installForkUpdate });

    await expect(
      installForkAndroidUpdate(
        updater,
        { environmentId: ENV_ID, manifest: OFFER.manifest },
        makeSource("https://relay.example.com"),
        {
          buildHeaders: async () => ({ Authorization: "Bearer ok" }),
          sleep: async () => undefined,
        },
      ),
    ).rejects.toThrow("The downloaded update failed verification.");
    expect(installForkUpdate).toHaveBeenCalledTimes(1);
  });

  it("forwards resumePendingForkAndroidInstall to native module", async () => {
    const { updater } = makeUpdater();
    expect(await resumePendingForkAndroidInstall(updater)).toBe(true);
    expect(updater.native.resumeForkUpdateInstall).toHaveBeenCalledTimes(1);
  });
});
