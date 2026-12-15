// @effect-diagnostics nodeBuiltinImport:off -- exercises real Win32 process and pipe lifetimes.
import * as NodeChildProcess from "node:child_process";
import * as NodeEvents from "node:events";
import * as NodeNet from "node:net";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { expect, it } from "vite-plus/test";

import { type WindowsKillJob, windowsKillJob } from "./windowsJob.ts";

it.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "ends an orphaned helper and leaves a sibling running",
  async () => {
    const helper = `
    let client;
    const server = require("node:net").createServer(socket => { client = socket; socket.write("alive"); });
    server.listen(0, "127.0.0.1", () => console.log(server.address().port));
    setTimeout(() => { client?.end("expired"); server.close(); }, 15000);
  `;
    const launcher = `
    require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}], {
      stdio: ["ignore", "inherit", "ignore"], detached: true, windowsHide: true,
    }).unref();
    process.stdin.resume();
    process.stdin.once("end", () => process.exit(0));
  `;
    const parent = NodeChildProcess.spawn(process.execPath, ["-e", launcher], {
      windowsHide: true,
    });
    const sibling = NodeChildProcess.spawn(process.execPath, ["-e", "process.stdin.resume()"], {
      windowsHide: true,
    });
    let job: WindowsKillJob | undefined;
    try {
      const [ready] = await NodeEvents.EventEmitter.once(parent.stdout, "data");
      const port = Number(String(ready).trim());
      job = windowsKillJob(parent.pid!);
      expect(job).toBeDefined();
      const exited = NodeEvents.EventEmitter.once(parent, "exit");
      parent.stdin.end();
      expect((await exited)[0]).toBe(0);
      expect(job!.pids().length).toBeGreaterThan(0);
      const client = NodeNet.connect(port, "127.0.0.1");
      const [reply] = await NodeEvents.EventEmitter.once(client, "data");
      expect(String(reply)).toBe("alive");
      const closed = new Promise<void>((resolve) => client.once("close", () => resolve()));
      client.on("error", () => client.destroy());
      const remaining: Buffer[] = [];
      client.on("data", (chunk: Buffer) => remaining.push(chunk));
      job!.stop();
      await closed;
      expect(remaining).toHaveLength(0);
      expect(job!.pids()).toEqual([]);
      expect(() => process.kill(sibling.pid!, 0)).not.toThrow();
    } finally {
      job?.stop();
      parent.kill();
      sibling.kill();
    }
  },
);
