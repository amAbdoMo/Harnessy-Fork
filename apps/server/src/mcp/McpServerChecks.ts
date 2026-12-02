// @effect-diagnostics nodeBuiltinImport:off - Hash materialized settings without retaining their credentials.
import * as NodeCrypto from "node:crypto";
import {
  McpServerCheckError,
  type McpServerCheckInput,
  type McpServerCheckResult,
  type McpServerChecksInput,
  type McpServerChecksResult,
  type McpServerConfig,
  type ServerSettingsError,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as Project from "../project/ProjectService.ts";
import * as Settings from "../serverSettings.ts";
import { expandMcpServers } from "./mcpEnvironmentReferences.ts";
import { probeErrorDetails, probeHttp, probeStdio } from "./probeMcpServer.ts";

export class McpServerChecks extends Context.Service<
  McpServerChecks,
  {
    readonly check: (
      input: McpServerCheckInput,
    ) => Effect.Effect<McpServerCheckResult, McpServerCheckError | ServerSettingsError>;
    readonly checks: (
      input: McpServerChecksInput,
    ) => Effect.Effect<McpServerChecksResult, ServerSettingsError>;
  }
>()("t3/mcp/McpServerChecks") {}

const keyOf = ({ projectId, name }: McpServerCheckInput) =>
  JSON.stringify([projectId ?? null, name]);
const fingerprint = (key: string, { transport }: McpServerConfig) =>
  NodeCrypto.createHash("sha256").update(key).update(JSON.stringify(transport)).digest("hex");

const variablesOf = ({ transport }: Pick<McpServerConfig, "transport">) =>
  transport.type === "stdio" ? transport.env : transport.headers;

const make = Effect.gen(function* () {
  const settings = yield* Settings.ServerSettingsService;
  const projects = yield* Project.ProjectService;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const http = yield* HttpClient.HttpClient;
  const lock = yield* KeyedLock.make<string>();
  const cache = new Map<string, { fingerprint: string; result: McpServerCheckResult }>();

  const check = Effect.fn("McpServerChecks.check")(function* (input: McpServerCheckInput) {
    const key = keyOf(input);
    const previous = cache.get(key);
    return yield* lock.withLock(
      key,
      Effect.gen(function* () {
        const { mcpServers } = resolveProjectSettings(
          yield* settings.getSettings,
          input.projectId ?? null,
        ).settings;
        const server = Object.hasOwn(mcpServers, input.name) ? mcpServers[input.name] : undefined;
        if (!server)
          return yield* new McpServerCheckError({ message: "The MCP server is not saved." });
        const hash = fingerprint(key, server);
        const latest = cache.get(key);
        if (latest && latest !== previous && latest.fingerprint === hash) return latest.result;

        const project =
          input.projectId === undefined
            ? Option.none()
            : yield* projects
                .getById(input.projectId)
                .pipe(
                  Effect.mapError(
                    () => new McpServerCheckError({ message: "Could not read the project." }),
                  ),
                );
        if (input.projectId !== undefined && Option.isNone(project)) {
          return yield* new McpServerCheckError({ message: "The project was not found." });
        }
        const probe = Effect.gen(function* () {
          const expanded = yield* expandMcpServers(
            [{ name: input.name, transport: server.transport }],
            spawner,
          );
          const resolved = expanded.servers[0];
          const missing = [
            ...expanded.missing.map((entry) => entry.slice(input.name.length + 1)),
            ...variablesOf(server)
              .filter((v) => v.valueRedacted && !v.value)
              .map((v) => v.name),
          ];
          if (!resolved || missing.length)
            return {
              state: "missing-variable" as const,
              message: `Set the missing variables: ${[...new Set(missing)].join(", ")}.`,
              tools: [],
            };
          const sensitive = [
            ...expanded.referencedValues,
            ...variablesOf(server)
              .filter((entry) => entry.sensitive)
              .map((entry) => entry.value),
            ...variablesOf(resolved)
              .filter((entry) => entry.sensitive)
              .map((entry) => entry.value),
          ]
            .filter(Boolean)
            .sort((left, right) => right.length - left.length);
          const stderrLimit = 8192 + (sensitive[0]?.length ?? 0);
          const mask = (text: string) =>
            sensitive.reduce((result, value) => result.split(value).join("[redacted]"), text);
          const connection = Effect.gen(function* () {
            if (resolved.transport.type === "http")
              return yield* probeHttp(http, resolved.transport);
            return yield* probeStdio(spawner, resolved.transport, {
              cwd: Option.getOrUndefined(Option.map(project, (p) => p.workspaceRoot)),
              stderrLimit,
            });
          });
          return yield* connection.pipe(
            Effect.map(({ tools, serverInfo }) => ({
              state: "ok" as const,
              serverInfo: serverInfo && {
                name: mask(serverInfo.name).slice(0, 256),
                ...(serverInfo.version === undefined
                  ? {}
                  : { version: mask(serverInfo.version).slice(0, 128) }),
              },
              tools: tools.map(({ name, title, description }) => ({
                name: mask(name).slice(0, 256),
                ...(title === undefined ? {} : { title: mask(title).slice(0, 256) }),
                ...(description === undefined
                  ? {}
                  : { description: mask(description).slice(0, 300) }),
              })),
            })),
            Effect.catch((error) => {
              const details = probeErrorDetails(error);
              return Effect.succeed({
                ...details,
                message: mask(details.message).slice(-8192),
                tools: [],
              });
            }),
          );
        }).pipe(
          Effect.timeoutOrElse({
            duration: "30 seconds",
            orElse: () =>
              Effect.succeed({
                state: "error" as const,
                message: "The connection timed out after 30 seconds.",
                tools: [],
              }),
          }),
        );
        const { tools, ...details } = yield* probe;
        const checkedAt = DateTime.formatIso(yield* DateTime.now);
        const result: McpServerCheckResult = {
          tools,
          check: {
            ...input,
            checkedAt,
            state: details.state,
            ...("message" in details ? { message: details.message } : {}),
            ...("serverInfo" in details && details.serverInfo
              ? { serverInfo: details.serverInfo }
              : {}),
            ...(details.state === "ok" ? { toolCount: tools.length } : {}),
          },
        };
        if (cache.size >= 128 && !cache.has(key)) cache.delete(cache.keys().next().value!);
        cache.set(key, { fingerprint: hash, result });
        return result;
      }),
    );
  });
  const checks = Effect.fn("McpServerChecks.checks")(function* ({
    projectId,
    toolsFor,
  }: McpServerChecksInput) {
    const { mcpServers } = resolveProjectSettings(
      yield* settings.getSettings,
      projectId ?? null,
    ).settings;
    const hits: McpServerCheckResult[] = [];
    for (const [key, cached] of cache) {
      const { name, projectId: checkedProjectId } = cached.result.check;
      if (checkedProjectId !== projectId) continue;
      const server = Object.hasOwn(mcpServers, name) ? mcpServers[name] : undefined;
      if (server && cached.fingerprint === fingerprint(key, server)) hits.push(cached.result);
      else cache.delete(key);
    }
    return {
      checks: hits.map(({ check }) => check),
      ...(toolsFor === undefined
        ? {}
        : { tools: hits.find(({ check }) => check.name === toolsFor)?.tools ?? [] }),
    };
  });
  return McpServerChecks.of({ check, checks });
});

export const layer = Layer.effect(McpServerChecks, make);
