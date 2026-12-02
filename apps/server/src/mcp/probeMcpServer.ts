import {
  type McpHttpTransport,
  type McpStdioTransport,
  type McpServerTool,
  mcpServerVariableRecord,
} from "@t3tools/contracts";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Schema from "effect/Schema";
import * as Fiber from "effect/Fiber";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import * as Effect from "effect/Effect";
import * as Pull from "effect/Pull";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const protocolVersion = "2025-03-26";
const maxTools = 2000;
const maxPages = 20;
const maxResponseLength = 8 * 1024 * 1024;

class ProbeFailure extends Schema.TaggedError<ProbeFailure, { readonly brand: unique symbol }>()(
  "McpServerProbeFailure",
  { message: Schema.String, needsSignIn: Schema.Boolean },
) {}

const isProbeFailure = Schema.is(ProbeFailure);
const probeError = (message: string, needsSignIn = false) =>
  new ProbeFailure({ message, needsSignIn });
const asProbeFailure = (error: unknown) =>
  isProbeFailure(error)
    ? error
    : probeError(error instanceof Error ? error.message : "Could not connect to the MCP server.");

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

type Request = {
  readonly jsonrpc: "2.0";
  readonly id?: number;
  readonly method: string;
  readonly params?: Record<string, unknown>;
};

function matchingReply(raw: string, id: number | undefined) {
  try {
    const message = record(JSON.parse(raw));
    return message?.jsonrpc === "2.0" && message.id === id ? message : undefined;
  } catch {
    return undefined;
  }
}

function replyResult(reply: Record<string, unknown> | undefined) {
  if (!reply) throw probeError("The MCP server closed without replying.");
  if (reply.error !== undefined) {
    const message = record(reply.error)?.message;
    throw probeError(typeof message === "string" ? message : "The MCP server returned an error.");
  }
  const result = record(reply.result);
  if (!result) throw probeError("The MCP server sent an invalid response.");
  return result;
}

function* describeServer<E, R>(
  send: (request: Request) => Effect.Effect<Record<string, unknown> | undefined, E, R>,
) {
  const initialize = yield* send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion, capabilities: {}, clientInfo: { name: "Harnessy", version: "1" } },
  });
  if (!initialize) return yield* probeError("The MCP server did not initialize.");
  yield* send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const info = record(initialize.serverInfo);
  const serverInfo =
    typeof info?.name === "string"
      ? { name: info.name, ...(typeof info.version === "string" ? { version: info.version } : {}) }
      : undefined;
  const tools: McpServerTool[] = [];
  if (record(initialize.capabilities)?.tools === undefined) return { serverInfo, tools };
  let cursor: string | undefined;
  for (let page = 0; page < maxPages && tools.length < maxTools; page++) {
    const listing = yield* send({
      jsonrpc: "2.0",
      id: page + 2,
      method: "tools/list",
      ...(cursor === undefined ? {} : { params: { cursor } }),
    });
    if (!Array.isArray(listing?.tools))
      return yield* probeError("The MCP server returned an invalid tool list.");
    for (const entry of listing.tools) {
      const tool = record(entry);
      const name = typeof tool?.name === "string" ? tool.name.trim() : "";
      if (!name) continue;
      const title = typeof tool?.title === "string" ? tool.title.trim() : "";
      tools.push({
        name,
        ...(title ? { title } : {}),
        ...(typeof tool?.description === "string" ? { description: tool.description } : {}),
      });
      if (tools.length >= maxTools) break;
    }
    const next = listing.nextCursor;
    if (typeof next !== "string" || !next || next === cursor) break;
    cursor = next;
  }
  return { serverInfo, tools };
}

export const probeStdio = Effect.fn("McpServerChecks.probeStdio")(function* (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  transport: McpStdioTransport,
  {
    cwd,
    stderrLimit = 8192,
  }: { readonly cwd?: string | undefined; readonly stderrLimit?: number } = {},
) {
  const env = mcpServerVariableRecord(transport.env);
  const launch = yield* resolveSpawnCommand(transport.command, transport.args, {
    env,
    extendEnv: true,
  });
  const child = yield* spawner.spawn(
    ChildProcess.make(launch.command, launch.args, {
      cwd,
      env,
      extendEnv: true,
      shell: launch.shell,
      forceKillAfter: "1 second",
    }),
  );
  const input = yield* Queue.unbounded<string>();
  yield* Stream.fromQueue(input).pipe(
    Stream.encodeText,
    Stream.run(child.stdin),
    Effect.forkScoped,
  );
  let stderr = "";
  const stderrFiber = yield* child.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) =>
      Effect.sync(() => {
        stderr = (stderr + chunk).slice(-stderrLimit);
      }),
    ),
    Effect.forkScoped,
  );
  let received = 0;
  const pull = yield* Stream.toPull(
    child.stdout.pipe(
      Stream.decodeText(),
      Stream.mapEffect((chunk) => {
        received += chunk.length;
        return received > maxResponseLength
          ? Effect.fail(probeError("The MCP response is too large."))
          : Effect.succeed(chunk);
      }),
      Stream.splitLines,
      Stream.rechunk(1),
    ),
  );
  const send = Effect.fnUntraced(function* (request: Request) {
    yield* Queue.offer(input, encodeRequest(request) + "\n");
    if (request.id === undefined) return undefined;
    while (true) {
      const lines = yield* pull.pipe(Pull.catchDone(() => Effect.succeed(null)));
      if (lines === null) {
        yield* Fiber.join(stderrFiber);
        return yield* probeError(stderr.trim() || "The MCP command exited without replying.");
      }
      const reply = matchingReply(lines[0]!, request.id);
      if (reply) return yield* Effect.try({ try: () => replyResult(reply), catch: asProbeFailure });
    }
  });
  return yield* describeServer(send);
}, Effect.scoped);

const encodeRequest = (request: Request) => JSON.stringify(request);

const readHttpReply = Effect.fn("McpServerChecks.readHttpReply")(function* (
  response: HttpClientResponse.HttpClientResponse,
  id: number,
) {
  const isSse = response.headers["content-type"]?.includes("text/event-stream") === true;
  const pull = yield* Stream.toPull(response.stream.pipe(Stream.decodeText()));
  let text = "";
  while (true) {
    const chunk = yield* pull.pipe(Pull.catchDone(() => Effect.succeed(null)));
    if (chunk === null) break;
    text += chunk.join("");
    if (text.length > maxResponseLength) return yield* probeError("The MCP response is too large.");
    if (!isSse) continue;
    let separator = /\r?\n\r?\n/.exec(text);
    while (separator) {
      const data = text
        .slice(0, separator.index)
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      text = text.slice(separator.index + separator[0].length);
      const reply = matchingReply(data, id);
      if (reply) return yield* Effect.try({ try: () => replyResult(reply), catch: asProbeFailure });
      separator = /\r?\n\r?\n/.exec(text);
    }
  }
  if (isSse && text.trim()) {
    const data = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).replace(/^ /, ""))
      .join("\n");
    const reply = matchingReply(data, id);
    if (reply) return yield* Effect.try({ try: () => replyResult(reply), catch: asProbeFailure });
  }
  return yield* Effect.try({
    try: () => replyResult(isSse ? undefined : matchingReply(text, id)),
    catch: asProbeFailure,
  });
});

export const probeHttp = Effect.fn("McpServerChecks.probeHttp")(function* (
  http: HttpClient.HttpClient,
  transport: McpHttpTransport,
) {
  const headers = yield* Effect.try({
    try: () => new Headers(mcpServerVariableRecord(transport.headers)),
    catch: asProbeFailure,
  });
  headers.set("Accept", "application/json, text/event-stream");
  const execute = (request: HttpClientRequest.HttpClientRequest) =>
    HttpClient.withScope(http)
      .execute(request.pipe(HttpClientRequest.setHeaders(headers)))
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        Effect.withTracerEnabled(false),
      );
  let session: string | undefined;
  yield* Effect.addFinalizer(() =>
    session === undefined
      ? Effect.void
      : execute(HttpClientRequest.delete(transport.url)).pipe(
          Effect.scoped,
          Effect.interruptible,
          Effect.timeoutOption("1500 millis"),
          Effect.ignore,
        ),
  );
  const send = Effect.fnUntraced(function* (request: Request) {
    const response = yield* execute(
      HttpClientRequest.post(transport.url).pipe(
        HttpClientRequest.bodyText(encodeRequest(request), "application/json"),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      const signIn = response.status === 401 && response.headers["www-authenticate"] !== undefined;
      return yield* probeError(
        signIn
          ? "Authentication required. Check the server’s saved headers."
          : `The MCP server returned HTTP ${response.status}.`,
        signIn,
      );
    }
    if (request.method === "initialize") {
      session = response.headers["mcp-session-id"];
      if (session) headers.set("Mcp-Session-Id", session);
    }
    if (request.id === undefined) return undefined;
    const result = yield* readHttpReply(response, request.id);
    if (request.method === "initialize" && typeof result.protocolVersion === "string") {
      yield* Effect.try({
        try: () => headers.set("MCP-Protocol-Version", result.protocolVersion as string),
        catch: asProbeFailure,
      });
    }
    return result;
  }, Effect.scoped);
  return yield* describeServer(send);
}, Effect.scoped);

export function probeErrorDetails(error: unknown) {
  return {
    state:
      isProbeFailure(error) && error.needsSignIn ? ("needs-sign-in" as const) : ("error" as const),
    message: error instanceof Error ? error.message : "Could not connect to the MCP server.",
  };
}
