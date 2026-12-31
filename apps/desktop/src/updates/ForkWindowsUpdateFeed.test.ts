import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect } from "vite-plus/test";
import { serveForkWindowsUpdates } from "./ForkWindowsUpdateFeed.ts";

const installer = "Harnessy-1.2.3-x64.exe";
const contents = {
  "latest.yml": "version: 1.2.3",
  [installer]: "0123456789",
  "settings.json": "{}",
};

it.effect("serves private installer ranges and keeps other profile files inaccessible", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped();
    for (const [name, data] of Object.entries(contents)) {
      yield* fs.writeFileString(path.join(directory, name), data);
    }
    const url = yield* serveForkWindowsUpdates(directory);
    expect(new URL(url).hostname).toBe("127.0.0.1");
    const manifest = yield* HttpClient.get(url + "latest.yml?noCache=123");
    expect(yield* manifest.text).toBe(contents["latest.yml"]);

    const blocks = yield* HttpClient.get(url + installer, { headers: { Range: "bytes=2-4" } });
    expect(blocks.status).toBe(206);
    expect(blocks.headers["content-range"]).toBe("bytes 2-4/10");
    expect(yield* blocks.text).toBe("234");

    const invalidRange = yield* HttpClient.get(url + installer, {
      headers: { Range: "bytes=11-12" },
    });
    expect(invalidRange.status).toBe(416);
    const missing = yield* HttpClient.get(url + installer + ".blockmap");
    expect(missing.status).toBe(404);

    const privateFiles = yield* Effect.all([
      HttpClient.get(new URL(url).origin + "/" + installer),
      HttpClient.get(url + "settings.json"),
      HttpClient.get(url + "%2e%2e%2fsettings.json"),
    ]);
    expect(privateFiles.map(({ status }) => status)).toEqual([404, 404, 404]);
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer))),
);
