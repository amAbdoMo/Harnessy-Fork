import {
  FORK_ANDROID_UPDATE_PATH,
  ForkAndroidUpdateAbi,
  ForkAndroidUpdateManifest,
} from "@t3tools/contracts";
import { DpopProof } from "@t3tools/client-runtime/relay";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Platform } from "react-native";

import type { SavedRemoteConnection } from "../../lib/connection";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import { layer as mobileDpopLayer, loadOrCreateProofKey } from "../cloud/dpop";

interface ForkUpdateNative {
  addListener(event: "forkUpdateInstalling", callback: () => void): { remove(): void };
  getForkUpdateAbi(): string | null;
  canInstallForkUpdate(): boolean;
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
type UpdateSource = PreparedConnection & {
  readonly httpAuthorization: NonNullable<PreparedConnection["httpAuthorization"]>;
};

export interface ForkAndroidOffer {
  readonly manifest: ForkAndroidUpdateManifest;
  readonly environmentId: SavedRemoteConnection["environmentId"];
  readonly delta?: ForkAndroidUpdateManifest["delta"];
}

const decodeManifest = Schema.decodeUnknownSync(Schema.fromJsonString(ForkAndroidUpdateManifest));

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

async function requestHeaders(source: UpdateSource, url: string): Promise<Record<string, string>> {
  if (source.httpAuthorization._tag === "Bearer")
    return { Authorization: `Bearer ${source.httpAuthorization.token}` };
  const accessToken = source.httpAuthorization.accessToken;
  const proof = await Effect.runPromise(
    Effect.gen(function* () {
      const key = yield* loadOrCreateProofKey();
      return yield* DpopProof.createProof({ method: "GET", url, key, accessToken });
    }).pipe(Effect.provide(mobileDpopLayer)),
  );
  return { Authorization: `DPoP ${accessToken}`, DPoP: proof };
}

/** Checks only paired hosts with a current HTTP credential. Offers never carry a URL from the server. */
export async function findForkAndroidUpdate(
  updater: ForkAndroidUpdater,
  connections: ReadonlyArray<UpdateSource>,
): Promise<ForkAndroidOffer | null> {
  const results = await Promise.allSettled(
    connections.map(async (source) => {
      const url = updateUrl(source, updater.abi, "latest.json");
      const text = await updater.native.checkForkUpdate(url, await requestHeaders(source, url));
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

export async function installForkAndroidUpdate(
  updater: ForkAndroidUpdater,
  offer: ForkAndroidOffer,
  source: UpdateSource,
) {
  if (source.environmentId !== offer.environmentId) throw new Error("The update source changed.");
  const { versionCode, bytes, sha256 } = offer.manifest;
  if (offer.delta) {
    const delta = offer.delta;
    const url = updateUrl(source, updater.abi, `${delta.sha256}.hyd`);
    return updater.native.installForkUpdateDelta(
      url,
      await requestHeaders(source, url),
      versionCode,
      bytes,
      sha256,
      delta.bytes,
      delta.sha256,
      delta.baseSha256,
    );
  }
  const url = updateUrl(source, updater.abi, `${sha256}.apk`);
  return updater.native.installForkUpdate(
    url,
    await requestHeaders(source, url),
    versionCode,
    bytes,
    sha256,
  );
}
