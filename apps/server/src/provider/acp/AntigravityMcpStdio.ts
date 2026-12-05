import { selfInvocationArgs, type SelfInvocation } from "@t3tools/shared/nodeRuntime";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { McpServer } from "effect-acp/compat";

const MCP_CHILD_ENV = "T3_ANTIGRAVITY_MCP_CHILD";
const MCP_STDIO_COMMAND = "__antigravity-mcp-stdio";
const decodeChild = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      command: Schema.String,
      args: Schema.Array(Schema.String),
      env: Schema.Record(Schema.String, Schema.String),
    }),
  ),
);
const decodeMessage = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

export function antigravityMcpServer(self: SelfInvocation, server: McpServer): McpServer {
  if ("type" in server) return server;
  const child = {
    command: server.command,
    args: server.args ?? [],
    env: Object.fromEntries((server.env ?? []).map(({ name, value }) => [name, value])),
  };
  return {
    ...server,
    command: self.command,
    args: selfInvocationArgs(self, [MCP_STDIO_COMMAND]),
    env: [
      { name: "ELECTRON_RUN_AS_NODE", value: "1" },
      { name: MCP_CHILD_ENV, value: JSON.stringify(child) },
    ],
  };
}

const schemaMaps = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
  "dependentSchemas",
]);
const schemaLists = new Set(["anyOf", "oneOf", "allOf", "prefixItems"]);
const schemaChildren = new Set([
  "additionalProperties",
  "contains",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
]);

function compatibleKeyword(keyword: string, schema: unknown): unknown {
  if (schemaMaps.has(keyword) && Predicate.isObject(schema)) {
    return Object.fromEntries(
      Object.entries(schema).map(([name, property]) => [name, compatibleInputSchema(property)]),
    );
  }
  if (schemaLists.has(keyword) && Array.isArray(schema)) return schema.map(compatibleInputSchema);
  return schemaChildren.has(keyword) ? compatibleInputSchema(schema) : schema;
}

// Gemini's function declarations reject empty enum strings and items on non-array schemas.
function compatibleInputSchema(schema: unknown): unknown {
  if (!Predicate.isObject(schema)) return schema;
  const { enum: values, items, ...keywords } = schema;
  const shaped = Object.fromEntries(
    Object.entries(keywords).map(([keyword, schema]) => [
      keyword,
      compatibleKeyword(keyword, schema),
    ]),
  );
  if (Array.isArray(values)) {
    const supported = values.filter((entry) => typeof entry === "string" && entry !== "");
    if (supported.length > 0) shaped.enum = supported;
  }
  if (items === undefined) return shaped;
  if (shaped.type === "array") return { ...shaped, items: compatibleInputSchema(items) };
  const { type, ...rest } = shaped;
  if (Array.isArray(type) && type.includes("array") && shaped.anyOf === undefined) {
    return {
      ...rest,
      anyOf: type.map((branch) =>
        branch === "array"
          ? { type: branch, items: compatibleInputSchema(items) }
          : { type: branch },
      ),
    };
  }
  if (type === undefined && Array.isArray(shaped.anyOf)) {
    return {
      ...shaped,
      anyOf: shaped.anyOf.map((branch) =>
        Predicate.isObject(branch) && branch.type === "array" && branch.items === undefined
          ? { ...branch, items: compatibleInputSchema(items) }
          : branch,
      ),
    };
  }
  return shaped;
}

const isRpcId = (id: unknown): id is string | number =>
  typeof id === "string" || typeof id === "number";

function compatibleToolList(reply: unknown, pendingLists: Set<string | number>): unknown {
  if (
    !Predicate.isObject(reply) ||
    typeof reply.method === "string" ||
    !isRpcId(reply.id) ||
    !pendingLists.delete(reply.id)
  )
    return reply;
  const { result } = reply;
  if (!Predicate.isObject(result) || !Array.isArray(result.tools)) return reply;
  return {
    ...reply,
    result: {
      ...result,
      tools: result.tools.map((tool) =>
        Predicate.isObject(tool) && "inputSchema" in tool
          ? { ...tool, inputSchema: compatibleInputSchema(tool.inputSchema) }
          : tool,
      ),
    },
  };
}

const streamError = (method: string, cause: unknown) =>
  PlatformError.systemError({ _tag: "Unknown", module: "AntigravityMcpStdio", method, cause });

export async function runAntigravityMcpStdio(): Promise<void> {
  const child = decodeChild(process.env[MCP_CHILD_ENV]);
  if (Option.isNone(child)) {
    process.stderr.write("Invalid Antigravity MCP command configuration.\n");
    process.exitCode = 2;
    return;
  }

  const [NodeServices, NodeStream, NodeSink] = await Promise.all([
    import("@effect/platform-node/NodeServices"),
    import("@effect/platform-node/NodeStream"),
    import("@effect/platform-node/NodeSink"),
  ]);
  const { command, args, env: configuredEnv } = child.value;
  const {
    [MCP_CHILD_ENV]: _config,
    ELECTRON_RUN_AS_NODE: _electron,
    ...inheritedEnv
  } = process.env;
  const env = { ...inheritedEnv, ...configuredEnv };
  const pendingLists = new Set<string | number>();
  const requests = NodeStream.fromReadable({
    evaluate: () => process.stdin,
    onError: (cause) => streamError("read", cause),
  }).pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.tap((line) =>
      Effect.sync(() => {
        const parsed = decodeMessage(line);
        if (Result.isFailure(parsed)) return;
        for (const message of Array.isArray(parsed.success) ? parsed.success : [parsed.success]) {
          if (
            Predicate.isObject(message) &&
            message.method === "tools/list" &&
            isRpcId(message.id)
          ) {
            pendingLists.add(message.id);
          }
        }
      }),
    ),
    Stream.map((line) => `${line}\n`),
    Stream.encodeText,
  );
  const run = Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const launch = yield* resolveSpawnCommand(command, args, { env });
    const upstream = yield* spawner.spawn(
      ChildProcess.make(launch.command, launch.args, {
        env,
        extendEnv: false,
        shell: launch.shell,
        stdin: requests,
        stderr: "inherit",
        forceKillAfter: "1 second",
      }),
    );
    yield* upstream.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.filterMap((line) =>
        Result.map(decodeMessage(line), (message) => {
          const adapted = Array.isArray(message)
            ? message.map((reply) => compatibleToolList(reply, pendingLists))
            : compatibleToolList(message, pendingLists);
          return `${adapted === message ? line : JSON.stringify(adapted)}\n`;
        }),
      ),
      Stream.run(
        NodeSink.fromWritable({
          evaluate: () => process.stdout,
          onError: (cause) => streamError("write", cause),
          endOnDone: false,
        }),
      ),
    );
    return yield* upstream.exitCode;
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

  try {
    process.exitCode = await Effect.runPromise(run);
  } catch {
    process.stderr.write("The configured Antigravity MCP command could not be relayed.\n");
    process.exitCode = 1;
  }
}
