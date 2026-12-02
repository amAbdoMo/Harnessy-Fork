import {
  McpServerConfig,
  type McpServerVariable,
  type McpServerTransport,
  McpServerName,
  type McpServers,
  type ServerSettings,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { mergeProjectDisabledSkills } from "./projectSettings.ts";

type EffectiveTools = Pick<ServerSettings, "disabledSkills" | "mcpServers">;
type OverrideKind = keyof ThreadToolOverrides;

export function slugifyMcpServerName(raw: string): string {
  const normalized = raw
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_-]/g, "");
  const slug = /^[a-z]/.test(normalized) ? normalized : normalized ? `mcp_${normalized}` : "mcp";
  return slug === "t3-code" || slug === "t3-code-direct" ? `mcp_${slug}` : slug.slice(0, 48);
}

export function isLikelySensitiveMcpVariable(name: string): boolean {
  return /KEY|TOKEN|SECRET|PASS|AUTH|BEARER|COOKIE/i.test(name);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readMcpServerSnippet(entry: unknown, inferSecrets = false): unknown {
  if (!isRecord(entry) || "transport" in entry) return entry;
  const variables = (values: unknown) =>
    isRecord(values)
      ? Object.entries(values).map(([name, value]) => ({
          name,
          value,
          ...(inferSecrets &&
          isLikelySensitiveMcpVariable(name) &&
          !(typeof value === "string" && /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value))
            ? { sensitive: true }
            : {}),
        }))
      : values;
  const { enabled, label, command, args, env, url, headers } = entry;
  const fields = {
    ...(enabled === undefined ? {} : { enabled }),
    ...(label === undefined ? {} : { label }),
  };
  if (typeof command === "string") {
    return {
      ...fields,
      transport: {
        type: "stdio",
        command,
        ...(args === undefined ? {} : { args }),
        ...(env === undefined ? {} : { env: variables(env) }),
      },
    };
  }
  if (typeof url === "string") {
    return {
      ...fields,
      transport: {
        type: "http",
        url,
        ...(headers === undefined ? {} : { headers: variables(headers) }),
      },
    };
  }
  return entry;
}

const decodeMcpServer = Schema.decodeUnknownOption(McpServerConfig);

export function parseMcpServersImportJson(raw: string, existingNames: ReadonlySet<string>) {
  const parsed: unknown = JSON.parse(raw);
  const servers =
    isRecord(parsed) && Object.hasOwn(parsed, "mcpServers") ? parsed.mcpServers : parsed;
  if (!isRecord(servers) || Object.keys(servers).length === 0) {
    throw new Error("Enter a JSON object containing MCP servers.");
  }
  const names = new Set(existingNames);
  return Object.entries(servers).map(([original, entry]) => {
    const name = slugifyMcpServerName(original);
    if (!isRecord(entry) || ("command" in entry && "url" in entry) || "transport" in entry) {
      throw new Error(`Enter one command or URL for "${original}".`);
    }
    const label = entry.label ?? (name === original ? undefined : original.trim().slice(0, 64));
    const decoded = decodeMcpServer(
      readMcpServerSnippet({ ...entry, ...(label ? { label } : {}) }, true),
    );
    if (decoded._tag === "None") throw new Error(`Invalid configuration for "${original}".`);
    const clash = names.has(name);
    names.add(name);
    const variables = mcpServerVariables(decoded.value.transport);
    const keys = variables.map(({ name }) =>
      decoded.value.transport.type === "http" ? name.toLowerCase() : name,
    );
    if (new Set(keys).size !== keys.length)
      throw new Error(`Duplicate variables for "${original}".`);
    return { original, name, server: decoded.value, clash };
  });
}

function exportMcpVariables(variables: readonly McpServerVariable[]) {
  return Object.fromEntries(
    variables.map(({ name, value, sensitive, valueRedacted }) => {
      const variable = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
        ? name
        : name
            .replace(/[^A-Za-z0-9_]/g, "_")
            .replace(/^[0-9]/, "_$&")
            .toUpperCase();
      return [name, sensitive || valueRedacted ? "${" + variable + "}" : value];
    }),
  );
}

export function formatMcpServersExportJson(servers: McpServers): string {
  const mcpServers = Object.fromEntries(
    Object.entries(servers).map(([name, { label, enabled, transport }]) => [
      name,
      {
        ...(label === undefined ? {} : { label }),
        ...(enabled ? {} : { enabled }),
        ...(transport.type === "stdio"
          ? {
              command: transport.command,
              args: transport.args,
              env: exportMcpVariables(transport.env),
            }
          : { url: transport.url, headers: exportMcpVariables(transport.headers) }),
      },
    ]),
  );
  return JSON.stringify({ mcpServers }, null, 2);
}

export function mcpServerVariables(transport: McpServerTransport): readonly McpServerVariable[] {
  return transport.type === "stdio" ? transport.env : transport.headers;
}

export function withMcpServerVariables(
  transport: McpServerTransport,
  variables: readonly McpServerVariable[],
): McpServerTransport {
  return transport.type === "stdio"
    ? { ...transport, env: variables }
    : { ...transport, headers: variables };
}

export interface McpServerDraft {
  readonly name: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly type: McpServerTransport["type"];
  readonly endpoint: string;
  readonly argsJson: string;
  readonly rows: readonly (McpServerVariable & {
    readonly id: number;
    readonly secretEdited?: boolean;
    readonly replacingSecret?: boolean;
  })[];
  readonly nextId: number;
}

export function makeMcpServerDraft(name?: string, server?: McpServerConfig): McpServerDraft {
  const transport = server?.transport;
  const rows = transport
    ? mcpServerVariables(transport).map((variable, id) => ({
        ...variable,
        id,
        secretEdited: true,
        ...(variable.valueRedacted && name !== undefined
          ? { storedAs: { server: name, variable: variable.name } }
          : {}),
      }))
    : [];
  return {
    name: name ?? "",
    label: server?.label ?? "",
    enabled: server?.enabled ?? true,
    type: transport?.type ?? "stdio",
    endpoint: !transport ? "" : transport.type === "stdio" ? transport.command : transport.url,
    argsJson: JSON.stringify(transport?.type === "stdio" ? transport.args : [], null, 2),
    rows,
    nextId: rows.length,
  };
}

const decodeMcpName = Schema.decodeUnknownOption(McpServerName);

export function decodeMcpServerDraft(draft: McpServerDraft) {
  const name = decodeMcpName(draft.name.trim());
  if (name._tag === "None") return null;
  const label = draft.label.trim();
  const variables = draft.rows.map(
    ({
      id: _id,
      secretEdited: _secretEdited,
      replacingSecret: _replacingSecret,
      storedAs,
      valueRedacted,
      ...row
    }) => ({
      ...row,
      name: row.name.trim(),
      ...(valueRedacted && storedAs ? { storedAs, valueRedacted } : {}),
    }),
  );
  const keys = variables.map(({ name }) => (draft.type === "http" ? name.toLowerCase() : name));
  if (new Set(keys).size !== keys.length) return null;
  const endpoint = draft.endpoint.trim();
  let transport: unknown;
  try {
    transport =
      draft.type === "stdio"
        ? {
            type: "stdio",
            command: endpoint,
            args: JSON.parse(draft.argsJson || "[]"),
            env: variables,
          }
        : { type: "http", url: endpoint, headers: variables };
  } catch {
    return null;
  }
  const server = decodeMcpServer({
    ...(label ? { label } : {}),
    enabled: draft.enabled,
    transport,
  });
  return server._tag === "Some" ? { name: name.value, server: server.value } : null;
}

export function isSkillDisabled(disabledSkills: ReadonlyArray<string>, name: string): boolean {
  const lowered = name.toLowerCase();
  return disabledSkills.some((entry) => entry.toLowerCase() === lowered);
}

function switchesEqual(
  left: Readonly<Record<string, boolean>> | undefined,
  right: Readonly<Record<string, boolean>> | undefined,
): boolean {
  const entries = Object.entries(left ?? {});
  const other = right ?? {};
  return (
    entries.length === Object.keys(other).length &&
    entries.every(([name, on]) => Object.hasOwn(other, name) && other[name] === on)
  );
}

/** Equal overrides whatever their key order; absent and empty read alike. */
export function threadToolOverridesEqual(
  left: ThreadToolOverrides | undefined,
  right: ThreadToolOverrides | undefined,
): boolean {
  return (
    switchesEqual(left?.mcpServers, right?.mcpServers) && switchesEqual(left?.skills, right?.skills)
  );
}

/**
 * Settings' tools with a thread's overrides applied: the thread wins. A server
 * the settings don't define is skipped; skill names match ignoring case.
 */
export function applyThreadToolOverrides<Tools extends EffectiveTools>(
  effective: Tools,
  overrides: ThreadToolOverrides | undefined,
): Tools {
  const servers = overrides?.mcpServers ?? {};
  const skills = overrides?.skills ?? {};
  if (Object.keys(servers).length === 0 && Object.keys(skills).length === 0) return effective;
  const mcpServers = Object.fromEntries(
    Object.entries(effective.mcpServers).map(([name, server]) => [
      name,
      Object.hasOwn(servers, name) ? { ...server, enabled: servers[name]! } : server,
    ]),
  ) as Tools["mcpServers"];
  const disabledSkills = mergeProjectDisabledSkills(
    effective.disabledSkills,
    Object.fromEntries(Object.entries(skills).map(([name, on]) => [name, !on])),
  );
  return { ...effective, mcpServers, disabledSkills };
}

/**
 * A thread's overrides with one switch set. A switch that matches what
 * settings give is dropped, so the thread follows settings again.
 */
export function withThreadToolOverride(
  overrides: ThreadToolOverrides | undefined,
  kind: OverrideKind,
  name: string,
  on: boolean,
  settingsEnabled: boolean,
): ThreadToolOverrides {
  // Skill names match ignoring case, so a reset clears every spelling of one.
  const same = (key: string) =>
    kind === "skills" ? key.toLowerCase() === name.toLowerCase() : key === name;
  const rest = Object.fromEntries(
    Object.entries(overrides?.[kind] ?? {}).filter(([key]) => !same(key)),
  );
  const switches = on === settingsEnabled ? rest : { ...rest, [name]: on };
  const { [kind]: _kind, ...others } = overrides ?? {};
  return Object.keys(switches).length === 0 ? others : { ...others, [kind]: switches };
}
