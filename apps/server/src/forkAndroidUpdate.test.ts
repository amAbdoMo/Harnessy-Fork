import { expect, it } from "@effect/vitest";
import { describe } from "vite-plus/test";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpServerResponse } from "effect/http";
import { FORK_ANDROID_UPDATE_PATH } from "@t3tools/contracts";

import * as ServerConfig from "./config.ts";
import { serveForkAndroidUpdate } from "./forkAndroidUpdate.ts";

const SHA256 = "a".repeat(64);
const PAYLOAD = new TextEncoder().encode("0123456789abcdefghij");

const readResponseText = (response: HttpServerResponse.HttpServerResponse) =>
  Effect.promise(() => HttpServerResponse.toWeb(response).text());

const withReleaseFixture = <A, E, R>(run: (artifactPath: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const releaseDir = path.join(config.stateDir, "android-fork-updates", "arm64-v8a");
    yield* fs.makeDirectory(releaseDir, { recursive: true });
    yield* fs.writeFile(path.join(releaseDir, `${SHA256}.apk`), PAYLOAD);
    yield* fs.writeFileString(
      path.join(releaseDir, "latest.json"),
      JSON.stringify({
        versionCode: 34,
        versionName: "2.5.11",
        bytes: PAYLOAD.byteLength,
        sha256: SHA256,
      }),
    );
    return yield* run(`${FORK_ANDROID_UPDATE_PATH}/arm64-v8a/${SHA256}.apk`);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        NodeHttpPlatform.layer,
        Layer.provideMerge(
          ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-fork-android-" }),
          NodeServices.layer,
        ),
      ),
    ),
  );

describe("serveForkAndroidUpdate", () => {
  it.effect("serves full artifact with accept-ranges when no Range header is sent", () =>
    withReleaseFixture((suffix) =>
      Effect.gen(function* () {
        const response = yield* serveForkAndroidUpdate(suffix);
        expect(response.status).toBe(200);
        expect(response.headers["accept-ranges"]).toBe("bytes");
        expect(yield* readResponseText(response)).toBe("0123456789abcdefghij");
      }),
    ),
  );

  it.effect("serves 206 Partial Content for open-ended and bounded byte ranges", () =>
    withReleaseFixture((suffix) =>
      Effect.gen(function* () {
        const tail = yield* serveForkAndroidUpdate(suffix, "bytes=10-");
        expect(tail.status).toBe(206);
        expect(tail.headers["accept-ranges"]).toBe("bytes");
        expect(tail.headers["content-range"]).toBe("bytes 10-19/20");
        expect(yield* readResponseText(tail)).toBe("abcdefghij");

        const slice = yield* serveForkAndroidUpdate(suffix, "bytes=4-7");
        expect(slice.status).toBe(206);
        expect(slice.headers["content-range"]).toBe("bytes 4-7/20");
        expect(yield* readResponseText(slice)).toBe("4567");
      }),
    ),
  );

  it.effect(
    "returns 416 for unsatisfiable ranges and falls back to 200 for unsupported syntax",
    () =>
      withReleaseFixture((suffix) =>
        Effect.gen(function* () {
          const outOfBounds = yield* serveForkAndroidUpdate(suffix, "bytes=20-");
          expect(outOfBounds.status).toBe(416);
          expect(outOfBounds.headers["content-range"]).toBe("bytes */20");

          const inverted = yield* serveForkAndroidUpdate(suffix, "bytes=9-5");
          expect(inverted.status).toBe(416);

          const multi = yield* serveForkAndroidUpdate(suffix, "bytes=0-1, 4-5");
          expect(multi.status).toBe(200);
          expect(yield* readResponseText(multi)).toBe("0123456789abcdefghij");
        }),
      ),
  );
});
