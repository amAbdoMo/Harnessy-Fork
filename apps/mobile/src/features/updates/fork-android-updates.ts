import {
  FORK_ANDROID_UPDATE_PATH,
  ForkAndroidUpdateAbi,
  ForkAndroidUpdateManifest,
} from "@t3tools/contracts";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import * as Schema from "effect/Schema";
import { Platform } from "react-native";

import type { SavedRemoteConnection } from "../../lib/connection";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import { pairedRequestHeaders } from "../connection/paired-http";

export type ForkUpdatePhase =
  | "idle"
  | "checking"
  | "current"
  | "downloading"
  | "preparing"
  | "ready"
  | "installing";

export interface ForkUpdateProgressEvent {
  readonly phase: "downloading" | "preparing" | "ready" | "installing";
  readonly receivedBytes: number;
  readonly totalBytes: number;
  readonly version: number;
}

export interface ForkUpdateNative {
  addListener(event: "forkUpdateInstalling", callback: () => void): { remove(): void };
  addListener(
    event: "forkUpdateProgress",
    callback: (event: ForkUpdateProgressEvent) => void,
  ): { remove(): void };
  getForkUpdateAbi(): string | null;
  canInstallForkUpdate(): boolean;
  getForkUpdateState?(): ForkUpdateProgressEvent | null;
  resumeForkUpdateInstall?(): Promise<boolean>;
  openForkUpdatePermission(): Promise<void>;
  checkForkUpdate(url: string, headers: Record<string, string>): Promise<string | null>;
  getForkUpdateBaseSha256(): Promise<string | null>;
  installForkUpdate(
    url: string,
    headers: Record<string, string>,
    version: number,
    bytes: number,
    sha256: string,
  ): Promise<"installed" | "cancelled">;
  installForkUpdateDelta(
    url: string,
    headers: Record<string, string>,
    version: number,
    apkBytes: number,
    apkSha256: string,
    patchBytes: number,
    patchSha256: string,
    baseSha256: string,
  ): Promise<"installed" | "cancelled">;
}

const nativeUpdate =
  Platform.OS === "android" && Constants.expoConfig?.extra?.appVariant === "preview"
    ? requireOptionalNativeModule<ForkUpdateNative>("T3NativeControls")
    : null;

const isForkAndroidUpdateAbi = Schema.is(ForkAndroidUpdateAbi);

export function getForkAndroidUpdater() {
  if (typeof nativeUpdate?.getForkUpdateAbi !== "function") return null;
  const abi = nativeUpdate.getForkUpdateAbi();
  const installed = Number(Application.nativeBuildVersion);
  if (!isForkAndroidUpdateAbi(abi) || !Number.isSafeInteger(installed) || installed < 1)
    return null;
  return { native: nativeUpdate, abi, installed };
}

export type ForkAndroidUpdater = NonNullable<ReturnType<typeof getForkAndroidUpdater>>;
export type UpdateSource = PreparedConnection & {
  readonly httpAuthorization: NonNullable<PreparedConnection["httpAuthorization"]>;
};

export interface ForkAndroidOffer {
  readonly manifest: ForkAndroidUpdateManifest;
  readonly environmentId: SavedRemoteConnection["environmentId"];
  readonly delta?: ForkAndroidUpdateManifest["delta"];
}

export interface ForkAndroidUpdateSnapshot {
  readonly offer: ForkAndroidOffer | null;
  readonly phase: ForkUpdatePhase;
  readonly receivedBytes: number;
  readonly totalBytes: number;
}

const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(ForkAndroidUpdateManifest));

const MAX_DOWNLOAD_ATTEMPTS = 4;
const DOWNLOAD_RETRY_DELAYS_MS = [1500, 3000, 6000] as const;
const SOURCE_RECOVERY_TIMEOUT_MS = 10_000;
const SOURCE_RECOVERY_POLL_MS = 500;

let snapshot: ForkAndroidUpdateSnapshot = {
  offer: null,
  phase: "idle",
  receivedBytes: 0,
  totalBytes: 0,
};
let activeOperation: Promise<unknown> | null = null;
const stateListeners = new Set<() => void>();

function setSnapshot(next: ForkAndroidUpdateSnapshot) {
  snapshot = next;
  for (const listener of Array.from(stateListeners)) listener();
}

export function getForkAndroidUpdateSnapshot(): ForkAndroidUpdateSnapshot {
  if (snapshot.phase === "idle" && typeof nativeUpdate?.getForkUpdateState === "function") {
    const nativeState = nativeUpdate.getForkUpdateState();
    if (nativeState) {
      snapshot = {
        offer: snapshot.offer,
        phase: nativeState.phase,
        receivedBytes: nativeState.receivedBytes,
        totalBytes: nativeState.totalBytes,
      };
    }
  }
  return snapshot;
}

export function subscribeForkAndroidUpdateState(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function isForkAndroidUpdateBusy(): boolean {
  return activeOperation !== null;
}

export function setForkAndroidUpdateChecking(): void {
  setSnapshot({ ...snapshot, phase: "checking", receivedBytes: 0, totalBytes: 0 });
}

export function setForkAndroidUpdateOffer(offer: ForkAndroidOffer | null, checked: boolean): void {
  setSnapshot({
    offer,
    phase: offer ? "idle" : checked ? "current" : "idle",
    receivedBytes: 0,
    totalBytes: 0,
  });
}

export function trackForkAndroidOperation<T>(operation: Promise<T>): Promise<T> {
  activeOperation = operation;
  return operation.finally(() => {
    if (activeOperation === operation) {
      activeOperation = null;
    }
  });
}

export function pairedUpdateSource(
  environmentId: SavedRemoteConnection["environmentId"],
): UpdateSource | null {
  const prepared = appAtomRegistry.get(
    environmentSession.preparedConnectionValueAtom(environmentId),
  );
  if (prepared._tag === "None" || prepared.value.httpAuthorization === null) return null;
  return { ...prepared.value, httpAuthorization: prepared.value.httpAuthorization };
}

function updateUrl(source: UpdateSource, abi: ForkAndroidUpdateAbi, file: string) {
  return new URL(`${FORK_ANDROID_UPDATE_PATH}/${abi}/${file}`, source.httpBaseUrl).href;
}

/** Checks only paired hosts with a current HTTP credential. Offers never carry a URL from the server. */
export async function findForkAndroidUpdate(
  updater: ForkAndroidUpdater,
  connections: ReadonlyArray<UpdateSource>,
): Promise<ForkAndroidOffer | null> {
  const results = await Promise.allSettled(
    connections.map(async (source) => {
      const url = updateUrl(source, updater.abi, "latest.json");
      const text = await updater.native.checkForkUpdate(
        url,
        await pairedRequestHeaders(source.httpAuthorization, url, "GET"),
      );
      return text === null
        ? null
        : { manifest: decodeManifest(text), environmentId: source.environmentId };
    }),
  );
  let reachable = false;
  let latest: ForkAndroidOffer | null = null;
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    reachable = true;
    if (
      result.value &&
      result.value.manifest.versionCode > (latest?.manifest.versionCode ?? updater.installed)
    ) {
      latest = result.value;
    }
  }
  if (!reachable) throw new Error("No paired update source responded.");
  const delta = latest?.manifest.delta;
  if (latest && delta && delta.bytes < latest.manifest.bytes) {
    const installedSha256 = await updater.native.getForkUpdateBaseSha256().catch(() => null);
    if (installedSha256 === delta.baseSha256) return { ...latest, delta };
  }
  return latest;
}

export function isInterruptedForkDownloadError(error: unknown): boolean {
  if (typeof error === "object" && error !== null) {
    const code = "code" in error ? error.code : undefined;
    if (code === "FORK_UPDATE_DOWNLOAD_INTERRUPTED") return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("FORK_UPDATE_DOWNLOAD_INTERRUPTED");
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveUpdateSourceWithWait(
  resolveSource: () => UpdateSource | null,
  sleep: (ms: number) => Promise<void>,
  timeoutMs: number,
): Promise<UpdateSource | null> {
  const immediate = resolveSource();
  if (immediate) return immediate;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(Math.min(SOURCE_RECOVERY_POLL_MS, Math.max(1, deadline - Date.now())));
    const recovered = resolveSource();
    if (recovered) return recovered;
  }
  return null;
}

export interface InstallForkAndroidUpdateOptions {
  readonly buildHeaders?: (
    authorization: UpdateSource["httpAuthorization"],
    url: string,
  ) => Promise<Record<string, string>>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly retryDelaysMs?: ReadonlyArray<number>;
  readonly sourceRecoveryTimeoutMs?: number;
}

/**
 * Installs a verified update, automatically retrying interrupted downloads with
 * fresh DPoP proofs so Kotlin can resume from its partial `.part` cache.
 */
export async function installForkAndroidUpdate(
  updater: ForkAndroidUpdater,
  offer: ForkAndroidOffer,
  source: UpdateSource | (() => UpdateSource | null),
  options: InstallForkAndroidUpdateOptions = {},
): Promise<"installed" | "cancelled"> {
  const resolveSource = typeof source === "function" ? source : () => source;
  const buildHeaders =
    options.buildHeaders ??
    ((authorization, url) => pairedRequestHeaders(authorization, url, "GET"));
  const sleep = options.sleep ?? defaultSleep;
  const retryDelays = options.retryDelaysMs ?? DOWNLOAD_RETRY_DELAYS_MS;
  const sourceRecoveryTimeoutMs = options.sourceRecoveryTimeoutMs ?? SOURCE_RECOVERY_TIMEOUT_MS;
  const totalBytes = offer.delta?.bytes ?? offer.manifest.bytes;
  const { versionCode, bytes, sha256 } = offer.manifest;

  const progressListener = updater.native.addListener("forkUpdateProgress", (event) => {
    setSnapshot({
      offer: snapshot.offer ?? offer,
      phase: event.phase,
      receivedBytes: event.receivedBytes,
      totalBytes: event.totalBytes > 0 ? event.totalBytes : totalBytes,
    });
  });
  const installingListener = updater.native.addListener("forkUpdateInstalling", () => {
    setSnapshot({
      offer: snapshot.offer ?? offer,
      phase: "installing",
      receivedBytes: totalBytes,
      totalBytes,
    });
  });

  setSnapshot({
    offer: snapshot.offer ?? offer,
    phase: "downloading",
    receivedBytes: 0,
    totalBytes,
  });

  try {
    for (let attempt = 0; attempt < MAX_DOWNLOAD_ATTEMPTS; attempt++) {
      const currentSource =
        attempt === 0
          ? resolveSource()
          : await resolveUpdateSourceWithWait(resolveSource, sleep, sourceRecoveryTimeoutMs);
      if (!currentSource) throw new Error("The update source is disconnected.");
      if (currentSource.environmentId !== offer.environmentId) {
        throw new Error("The update source changed.");
      }

      try {
        if (offer.delta) {
          const delta = offer.delta;
          const url = updateUrl(currentSource, updater.abi, `${delta.sha256}.hyd`);
          return await updater.native.installForkUpdateDelta(
            url,
            await buildHeaders(currentSource.httpAuthorization, url),
            versionCode,
            bytes,
            sha256,
            delta.bytes,
            delta.sha256,
            delta.baseSha256,
          );
        }
        const url = updateUrl(currentSource, updater.abi, `${sha256}.apk`);
        return await updater.native.installForkUpdate(
          url,
          await buildHeaders(currentSource.httpAuthorization, url),
          versionCode,
          bytes,
          sha256,
        );
      } catch (error) {
        if (!isInterruptedForkDownloadError(error) || attempt >= MAX_DOWNLOAD_ATTEMPTS - 1) {
          throw error;
        }
        const delayMs = retryDelays[Math.min(attempt, retryDelays.length - 1)] ?? 1500;
        await sleep(delayMs);
      }
    }
    throw new Error("The update download did not complete.");
  } finally {
    progressListener.remove();
    installingListener.remove();
    setSnapshot({
      offer: snapshot.offer ?? offer,
      phase: "idle",
      receivedBytes: 0,
      totalBytes: 0,
    });
  }
}

export async function resumePendingForkAndroidInstall(
  updater: ForkAndroidUpdater,
): Promise<boolean> {
  if (typeof updater.native.resumeForkUpdateInstall !== "function") return false;
  return updater.native.resumeForkUpdateInstall();
}
