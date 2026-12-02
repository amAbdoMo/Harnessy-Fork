// @effect-diagnostics nodeBuiltinImport:off - Real loopback fixtures exercise socket and process cleanup.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { probeStdio } from "./probeMcpServer.ts";
import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, type McpServerConfig } from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Project from "../project/ProjectService.ts";
import * as Settings from "../serverSettings.ts";
import * as McpServerChecks from "./McpServerChecks.ts";

function withChecks<A, E>(
  getServer: () => McpServerConfig,
  effect: Effect.Effect<A, E, McpServerChecks.McpServerChecks>,
) {
  const dependencies = Layer.mergeAll(
    NodeServices.layer,
    FetchHttpClient.layer,
    Layer.mock(Project.ProjectService)({}),
    Layer.mock(Settings.ServerSettingsService)({
      getSettings: Effect.sync(() => ({
        ...DEFAULT_SERVER_SETTINGS,
        mcpServers: { fixture: getServer() },
      })),
    }),
  );
  return effect.pipe(Effect.provide(McpServerChecks.layer.pipe(Layer.provide(dependencies))));
}

const input = { name: "fixture" };
const listen = (server: NodeNet.Server) =>
  Effect.promise(() => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)));

describe("MCP connection checks", () => {
  it.live("reads stdio banners and paginated tool replies with large JSON lines", () =>
    Effect.gen(function* () {
      const script = `
      const { createInterface } = require("node:readline");
      console.log("npm: starting test server");
      createInterface({ input: process.stdin }).on("line", (line) => {
        const request = JSON.parse(line);
        if (request.id === undefined) return;
        const result = request.method === "initialize"
          ? { capabilities: { tools: {} }, serverInfo: { name: "Fixture" } }
          : request.params?.cursor
            ? { tools: [{ name: "last", title: "Last tool" }] }
            : { tools: Array.from({ length: 207 }, (_, i) => ({ name: "tool_" + i, description: "d".repeat(400), inputSchema: { type: "object" } })), nextCursor: "page2" };
        console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
      });`;
      const outcome = yield* withChecks(
        () => ({
          label: "Fixture",
          enabled: true,
          transport: { type: "stdio", command: process.execPath, args: ["-e", script], env: [] },
        }),
        Effect.gen(function* () {
          const checks = yield* McpServerChecks.McpServerChecks;
          expect(yield* checks.checks({})).toEqual({ checks: [] });
          return yield* checks.check(input);
        }),
      );
      expect(outcome.check).toMatchObject({
        state: "ok",
        serverInfo: { name: "Fixture" },
        toolCount: 208,
      });
      expect(outcome.tools[0]).toEqual({ name: "tool_0", description: "d".repeat(300) });
      expect(outcome.tools.at(-1)).toEqual({ name: "last", title: "Last tool" });
    }),
  );

  it.live("closes the spawned process tree when a stdio probe times out", () =>
    Effect.gen(function* () {
      const listener = NodeNet.createServer();
      const sockets = new Set<NodeNet.Socket>();
      listener.on("connection", (socket) => sockets.add(socket));
      yield* listen(listener);
      try {
        const address = listener.address();
        if (address === null || typeof address === "string")
          throw new Error("Expected a TCP listener.");
        let socketError: NodeJS.ErrnoException | undefined;
        const closed = new Promise<void>((resolve) => {
          listener.once("connection", (socket) => {
            socket.once("error", (error) => {
              socketError = error;
            });
            socket.once("close", () => resolve());
          });
        });
        const child = `const socket = require("node:net").connect(${address.port}, "127.0.0.1"); socket.on("close", () => process.exit());`;
        const parent = `const { spawn } = require("node:child_process"); spawn(process.execPath, ["-e", ${JSON.stringify(child)}]); process.stdin.resume();`;
        const timedOut = yield* Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          return yield* probeStdio(spawner, {
            type: "stdio",
            command: process.execPath,
            args: ["-e", parent],
            env: [],
          }).pipe(Effect.timeoutOption("2 seconds"));
        }).pipe(Effect.provide(NodeServices.layer));
        expect(timedOut._tag).toBe("None");
        yield* Effect.promise(() => closed);
        expect([undefined, "ECONNRESET"]).toContain(socketError?.code);
        expect(sockets.size).toBe(1);
      } finally {
        for (const socket of sockets) socket.destroy();
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve, reject) =>
              listener.close((error) => (error ? reject(error) : resolve())),
            ),
        );
      }
    }),
  );

  it.live("masks materialized credentials from a failed command", () =>
    Effect.gen(function* () {
      const secret = "fixture-private-token";
      const outcome = yield* withChecks(
        () => ({
          enabled: true,
          transport: {
            type: "stdio",
            command: process.execPath,
            args: [
              "-e",
              "console.error('Could not use ' + process.env.TEST_TOKEN); process.exitCode = 1",
            ],
            env: [{ name: "TEST_TOKEN", value: secret, sensitive: true }],
          },
        }),
        Effect.flatMap(McpServerChecks.McpServerChecks, (checks) => checks.check(input)),
      );
      expect(outcome.check.state).toBe("error");
      expect(outcome.check.message).toContain("Could not use [redacted]");
      expect(outcome.check.message).not.toContain(secret);
    }),
  );

  it.live("reports missing variables and drops a cached result when the transport changes", () =>
    Effect.gen(function* () {
      let url = "https://unused.invalid/${T3_CHECK_MISSING_TEST_VAR_113}";
      yield* withChecks(
        () => ({ enabled: true, transport: { type: "http", url, headers: [] } }),
        Effect.gen(function* () {
          const checks = yield* McpServerChecks.McpServerChecks;
          const { check } = yield* checks.check(input);
          expect(check.state).toBe("missing-variable");
          expect(check.message).toContain("T3_CHECK_MISSING_TEST_VAR_113");
          expect(yield* checks.checks({})).toEqual({ checks: [check] });
          url = "https://unused.invalid/mcp";
          expect(yield* checks.checks({ toolsFor: "fixture" })).toEqual({ checks: [], tools: [] });
        }),
      );
    }),
  );

  it.live(
    "matches SSE reply IDs, sends session headers, lists pages, and terminates the HTTP session",
    () =>
      Effect.gen(function* () {
        const requests: Array<{ method: string; cursor?: string; session?: string }> = [];
        const fixture = NodeHttp.createServer(async (req, res) => {
          const session = req.headers["mcp-session-id"] as string | undefined;
          if (req.method === "DELETE") {
            requests.push({ method: "DELETE", ...(session ? { session } : {}) });
            res.writeHead(204).end();
            return;
          }
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          const { id, method, params } = JSON.parse(Buffer.concat(chunks).toString()) as {
            id?: number;
            method: string;
            params?: { cursor?: string };
          };
          requests.push({
            method,
            ...(session ? { session } : {}),
            ...(params?.cursor ? { cursor: params.cursor } : {}),
          });
          if (id === undefined) {
            res.writeHead(202).end();
            return;
          }
          const result =
            method === "initialize"
              ? { protocolVersion: "2025-03-26", capabilities: { tools: {} } }
              : params?.cursor
                ? { tools: [{ name: "write" }] }
                : { tools: [{ name: "read" }], nextCursor: "next" };
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            ...(method === "initialize" ? { "Mcp-Session-Id": "sample-session" } : {}),
          });
          res.write(
            "data: " + JSON.stringify({ jsonrpc: "2.0", method: "notifications/message" }) + "\n\n",
          );
          res.end("data: " + JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n\n");
        });
        yield* listen(fixture);
        try {
          const address = fixture.address();
          if (address === null || typeof address === "string")
            throw new Error("Expected a TCP listener.");
          const outcome = yield* withChecks(
            () => ({
              enabled: true,
              transport: { type: "http", url: `http://127.0.0.1:${address.port}/mcp`, headers: [] },
            }),
            Effect.flatMap(McpServerChecks.McpServerChecks, (checks) =>
              Effect.all([checks.check(input), checks.check(input)], { concurrency: 2 }),
            ),
          );
          expect(outcome[0]).toEqual(outcome[1]);
          expect(outcome[0].tools).toEqual([{ name: "read" }, { name: "write" }]);
          expect(requests).toEqual([
            { method: "initialize" },
            { method: "notifications/initialized", session: "sample-session" },
            { method: "tools/list", session: "sample-session" },
            { method: "tools/list", cursor: "next", session: "sample-session" },
            { method: "DELETE", session: "sample-session" },
          ]);
        } finally {
          yield* Effect.promise(
            () =>
              new Promise<void>((resolve, reject) =>
                fixture.close((error) => (error ? reject(error) : resolve())),
              ),
          );
        }
      }),
  );

  it.live("reports a remote authentication challenge", () =>
    Effect.gen(function* () {
      const fixture = NodeHttp.createServer((_req, res) =>
        res.writeHead(401, { "WWW-Authenticate": "Bearer" }).end(),
      );
      yield* listen(fixture);
      try {
        const address = fixture.address();
        if (address === null || typeof address === "string")
          throw new Error("Expected a TCP listener.");
        const { check } = yield* withChecks(
          () => ({
            enabled: true,
            transport: { type: "http", url: `http://127.0.0.1:${address.port}/mcp`, headers: [] },
          }),
          Effect.flatMap(McpServerChecks.McpServerChecks, (checks) => checks.check(input)),
        );
        expect(check.state).toBe("needs-sign-in");
      } finally {
        yield* Effect.promise(
          () =>
            new Promise<void>((resolve, reject) =>
              fixture.close((error) => (error ? reject(error) : resolve())),
            ),
        );
      }
    }),
  );
});
