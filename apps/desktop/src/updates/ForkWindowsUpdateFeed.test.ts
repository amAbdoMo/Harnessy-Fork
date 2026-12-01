import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { expect } from "vitest";
import { serveForkWindowsUpdates } from "./ForkWindowsUpdateFeed.ts";

it.effect("serves private installer ranges and keeps other profile files inaccessible", () =>
  Effect.gen(function* () {
    const installer = "Harnessy-1.2.3-x64.exe";
    const contents = {
      "latest.yml": "version: 1.2.3",
      [installer]: "0123456789",
      "settings.json": "{}",
    };
    const directory = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "harnessy-win-update-"))),
      (path) =>
        Effect.promise(async () => {
          await Promise.all(
            Object.keys(contents).map((name) =>
              NodeFSP.rm(NodePath.join(path, name), { force: true }),
            ),
          );
          await NodeFSP.rmdir(path);
        }),
    );
    yield* Effect.promise(() =>
      Promise.all(
        Object.entries(contents).map(([name, data]) =>
          NodeFSP.writeFile(NodePath.join(directory, name), data),
        ),
      ),
    );
    const url = yield* serveForkWindowsUpdates(directory);

    yield* Effect.promise(async () => {
      expect(new URL(url).hostname).toBe("127.0.0.1");
      const manifest = await fetch(url + "latest.yml?noCache=123");
      expect(await manifest.text()).toBe(contents["latest.yml"]);

      const blocks = await fetch(url + installer, { headers: { Range: "bytes=2-4" } });
      expect(blocks.status).toBe(206);
      expect(blocks.headers.get("content-range")).toBe("bytes 2-4/10");
      expect(await blocks.text()).toBe("234");

      const invalidRange = await fetch(url + installer, { headers: { Range: "bytes=11-12" } });
      expect(invalidRange.status).toBe(416);
      const missing = await fetch(url + installer + ".blockmap");
      expect(missing.status).toBe(404);

      const privateFiles = await Promise.all([
        fetch(new URL(url).origin + "/" + installer),
        fetch(url + "settings.json"),
        fetch(url + "%2e%2e%2fsettings.json"),
      ]);
      expect(privateFiles.map(({ status }) => status)).toEqual([404, 404, 404]);
    });
  }),
);
