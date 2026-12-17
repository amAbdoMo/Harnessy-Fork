import {
  FORK_ANDROID_UPDATE_PATH,
  ForkAndroidUpdateAbi,
  ForkAndroidUpdateManifest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpServerResponse } from "effect/http";

import * as ServerConfig from "./config.ts";

const headers = { "cache-control": "private, no-store", "x-content-type-options": "nosniff" };
const manifestDecoder = Schema.decodeUnknownOption(
  Schema.fromJsonString(ForkAndroidUpdateManifest),
);
const isForkAndroidUpdateAbi = Schema.is(ForkAndroidUpdateAbi);

const parseByteRange = (
  rangeHeader: string | undefined,
  totalBytes: number,
):
  | { readonly _tag: "full" }
  | { readonly _tag: "unsatisfiable" }
  | { readonly _tag: "partial"; readonly start: number; readonly end: number } => {
  if (!rangeHeader) return { _tag: "full" };
  const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) return { _tag: "full" };
  const start = Number(match[1]);
  const rawEnd = match[2] ? Number(match[2]) : totalBytes - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(rawEnd) ||
    start < 0 ||
    start >= totalBytes ||
    rawEnd < start
  ) {
    return { _tag: "unsatisfiable" };
  }
  return { _tag: "partial", start, end: Math.min(rawEnd, totalBytes - 1) };
};

/** A paired client may read only the latest registered artifact for its Android architecture. */
export const serveForkAndroidUpdate = Effect.fnUntraced(function* (
  suffix: string,
  rangeHeader?: string,
) {
  const [abi, name, extra] = suffix.slice(FORK_ANDROID_UPDATE_PATH.length + 1).split("/");
  const notFound = HttpServerResponse.empty({ status: 404, headers });
  if (
    extra !== undefined ||
    !isForkAndroidUpdateAbi(abi) ||
    name === undefined ||
    (name !== "latest.json" && !/^[a-f0-9]{64}\.(?:apk|hyd)$/.test(name))
  )
    return notFound;

  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const releaseDirectory = path.join(config.stateDir, "android-fork-updates", abi);
  const manifestPath = path.join(releaseDirectory, "latest.json");
  const manifestSize = yield* fs.stat(manifestPath).pipe(
    Effect.map((info) => info.size),
    Effect.orElseSucceed(() => 0n),
  );
  if (manifestSize === 0n) {
    return name === "latest.json" ? HttpServerResponse.empty({ status: 204, headers }) : notFound;
  }
  if (manifestSize > 4096n) return HttpServerResponse.empty({ status: 503, headers });

  const manifest = yield* fs.readFileString(manifestPath).pipe(
    Effect.map((contents) => Option.getOrNull(manifestDecoder(contents))),
    Effect.orElseSucceed(() => null),
  );
  if (manifest === null) return HttpServerResponse.empty({ status: 503, headers });

  const apkFilename = `${manifest.sha256}.apk`;
  const delta =
    manifest.delta && manifest.delta.bytes < manifest.bytes ? manifest.delta : undefined;
  const deltaFilename = delta && `${delta.sha256}.hyd`;
  const existsWithSize = (filename: string, bytes: number) =>
    fs.stat(path.join(releaseDirectory, filename)).pipe(
      Effect.map((info) => info.type === "File" && info.size === BigInt(bytes)),
      Effect.orElseSucceed(() => false),
    );
  if (name === "latest.json") {
    if (!(yield* existsWithSize(apkFilename, manifest.bytes))) {
      return HttpServerResponse.empty({ status: 503, headers });
    }
    const { delta: _storedDelta, ...full } = manifest;
    if (delta && deltaFilename && (yield* existsWithSize(deltaFilename, delta.bytes))) {
      return HttpServerResponse.jsonUnsafe({ ...full, delta }, { headers });
    }
    return HttpServerResponse.jsonUnsafe(full, { headers });
  }
  const isDelta = delta !== undefined && name === deltaFilename;
  if (!isDelta && name !== apkFilename) return notFound;
  const artifactBytes = isDelta ? delta.bytes : manifest.bytes;
  if (!(yield* existsWithSize(name, artifactBytes))) return notFound;
  const artifact = path.join(releaseDirectory, name);
  const artifactHeaders = {
    ...headers,
    "accept-ranges": "bytes",
    "content-type": isDelta
      ? "application/octet-stream"
      : "application/vnd.android.package-archive",
    "content-disposition": isDelta
      ? 'attachment; filename="Harnessy.hyd"'
      : 'attachment; filename="Harnessy.apk"',
  };
  const range = parseByteRange(rangeHeader, artifactBytes);
  if (range._tag === "unsatisfiable") {
    return HttpServerResponse.empty({
      status: 416,
      headers: {
        ...headers,
        "accept-ranges": "bytes",
        "content-range": `bytes */${artifactBytes}`,
      },
    });
  }
  if (range._tag === "partial") {
    return yield* HttpServerResponse.file(artifact, {
      status: 206,
      offset: range.start,
      bytesToRead: range.end - range.start + 1,
      headers: {
        ...artifactHeaders,
        "content-range": `bytes ${range.start}-${range.end}/${artifactBytes}`,
      },
    }).pipe(Effect.orElseSucceed(() => notFound));
  }
  return yield* HttpServerResponse.file(artifact, {
    headers: artifactHeaders,
  }).pipe(Effect.orElseSucceed(() => notFound));
});
