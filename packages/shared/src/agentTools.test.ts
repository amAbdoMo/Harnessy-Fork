import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  requiredScopesForServerSettingsPatch,
  ServerSettings,
  type McpServerConfig,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  applyThreadToolOverrides,
  decodeMcpServerDraft,
  formatMcpServersExportJson,
  makeMcpServerDraft,
  parseMcpServersImportJson,
  slugifyMcpServerName,
  withThreadToolOverride,
} from "./agentTools.ts";
import { resolveProjectSettings } from "./projectSettings.ts";
import { applyServerSettingsPatch } from "./serverSettings.ts";

const projectId = ProjectId.make("project-a");

const linear: McpServerConfig = {
  enabled: true,
  transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: [] },
};
const supabase: McpServerConfig = {
  enabled: true,
  transport: {
    type: "stdio",
    command: "npx",
    args: ["-y", "@supabase/mcp-server-supabase"],
    env: [{ name: "SUPABASE_ACCESS_TOKEN", value: "env-token", sensitive: true }],
  },
};

describe("MCP configuration exchange", () => {
  it("normalizes names while retaining labels and identifying import collisions", () => {
    const entries = parseMcpServersImportJson(
      JSON.stringify({
        mcpServers: {
          "Jamil Productions": { command: "npx", env: { API_TOKEN: "private", PORT: "8080" } },
          Jamil_Productions: { url: "https://example.test/mcp" },
          KabobG: { label: "Kabob Group", url: "https://example.test/kabob" },
        },
      }),
      new Set(["kabobg"]),
    );
    expect(entries).toMatchObject([
      {
        name: "jamil_productions",
        clash: false,
        server: {
          label: "Jamil Productions",
          transport: {
            env: [
              { name: "API_TOKEN", sensitive: true },
              { name: "PORT", sensitive: false },
            ],
          },
        },
      },
      { name: "jamil_productions", clash: true, server: { label: "Jamil_Productions" } },
      { name: "kabobg", clash: true, server: { label: "Kabob Group" } },
    ]);
    expect(slugifyMcpServerName("T3-CODE-DIRECT")).toBe("mcp_t3-code-direct");
    expect(slugifyMcpServerName("400 Dates")).toBe("mcp_400_dates");
    expect(slugifyMcpServerName("a".repeat(60))).toHaveLength(48);
  });

  it("exports placeholders for written and redacted secrets", () => {
    const exported = formatMcpServersExportJson({
      supabase: { ...supabase, label: "Database" },
      linear: {
        enabled: true,
        transport: {
          type: "http",
          url: "https://example.test/mcp",
          headers: [{ name: "X-API-Key", value: "", sensitive: true, valueRedacted: true }],
        },
      },
    });
    expect(exported).not.toContain("env-token");
    expect(JSON.parse(exported)).toMatchObject({
      mcpServers: {
        supabase: { label: "Database", env: { SUPABASE_ACCESS_TOKEN: "${SUPABASE_ACCESS_TOKEN}" } },
        linear: { headers: { "X-API-Key": "${X_API_KEY}" } },
      },
    });
  });

  it("keeps the stored name of a redacted variable through a server and variable rename", () => {
    const draft = makeMcpServerDraft("old", {
      enabled: true,
      transport: {
        type: "http",
        url: "https://example.test",
        headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }],
      },
    });
    expect(
      decodeMcpServerDraft({ ...draft, name: "new", rows: [{ ...draft.rows[0]!, name: "X-Key" }] }),
    ).toMatchObject({
      name: "new",
      server: {
        transport: {
          headers: [
            {
              name: "X-Key",
              valueRedacted: true,
              storedAs: { server: "old", variable: "Authorization" },
            },
          ],
        },
      },
    });
  });
});

describe("MCP settings patches", () => {
  it("merges an import without replacing servers added since the preview", () => {
    const current = { ...DEFAULT_SERVER_SETTINGS, mcpServers: { linear } };
    expect(
      applyServerSettingsPatch(current, {
        mcpServers: { linear: supabase, supabase },
        mcpServersMergeOnly: true,
      }).mcpServers,
    ).toEqual({ linear, supabase });
  });

  it("clears only an inherited switch when a project resumes using the environment setting", () => {
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpServers: { linear, sentry: linear },
      projectSettingsOverrides: {
        [projectId]: { mcpServers: { linear: { enabled: false }, sentry: supabase } },
      },
    };
    const patch = {
      projectMcpServers: { [projectId]: { linear: "inherit", sentry: "inherit" } },
    } as const;
    expect(requiredScopesForServerSettingsPatch(patch)).toEqual([AuthSettingsWriteScope]);
    expect(
      applyServerSettingsPatch(current, patch).projectSettingsOverrides[projectId]?.mcpServers,
    ).toEqual({ sentry: supabase });
  });
});

describe("project tools overrides", () => {
  it("merges servers per name so environment servers still reach the project", () => {
    const projectSupabase: McpServerConfig = {
      enabled: true,
      transport: { ...supabase.transport, args: ["--project-ref", "project-db"] } as never,
    };
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      mcpServers: { linear, supabase, sentry: linear },
      projectSettingsOverrides: {
        [projectId]: {
          mcpServers: {
            // Replaces the environment's server of the same name.
            supabase: projectSupabase,
            // Switches an inherited server off without restating it.
            sentry: { enabled: false },
            // A switch for a server the environment no longer has is ignored,
            // including names an object inherits.
            removed: { enabled: true },
            constructor: { enabled: true },
            playwright: {
              enabled: true,
              transport: { type: "stdio", command: "npx", args: ["@playwright/mcp"], env: [] },
            },
          },
        },
      },
    } satisfies ServerSettings;

    const resolved = resolveProjectSettings(settings, projectId);

    expect(resolved.sources.mcpServers).toBe("project");
    expect(resolved.settings.mcpServers).toEqual({
      linear,
      supabase: projectSupabase,
      sentry: { ...linear, enabled: false },
      playwright: {
        enabled: true,
        transport: { type: "stdio", command: "npx", args: ["@playwright/mcp"], env: [] },
      },
    });
  });

  it("turns skills off and back on per project over the environment list", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      disabledSkills: ["grill-me", "prepare-pr"],
      projectSettingsOverrides: {
        [projectId]: { disabledSkills: { "prepare-pr": false, "expo-deployment": true } },
      },
    } satisfies ServerSettings;

    expect(resolveProjectSettings(settings, projectId).settings.disabledSkills).toEqual([
      "expo-deployment",
      "grill-me",
    ]);
    expect(resolveProjectSettings(settings, null).settings.disabledSkills).toEqual([
      "grill-me",
      "prepare-pr",
    ]);
  });
});

describe("thread tool overrides", () => {
  const effective = {
    disabledSkills: ["Playwright"],
    mcpServers: { linear: { ...linear, enabled: false }, supabase },
  };

  it("lets a thread switch servers and skills either way, skipping servers settings lack", () => {
    expect(
      applyThreadToolOverrides(effective, {
        mcpServers: { linear: true, supabase: false, missing: true },
        skills: { playwright: true, "grill-me": false },
      }),
    ).toEqual({
      disabledSkills: ["grill-me"],
      mcpServers: { linear, supabase: { ...supabase, enabled: false } },
    });
  });

  it("drops a switch that matches settings, so the thread follows settings again", () => {
    expect(
      withThreadToolOverride(
        { skills: { "grill-me": false } },
        "mcpServers",
        "linear",
        true,
        false,
      ),
    ).toEqual({ skills: { "grill-me": false }, mcpServers: { linear: true } });
    expect(
      withThreadToolOverride(
        { mcpServers: { linear: true } },
        "mcpServers",
        "linear",
        false,
        false,
      ),
    ).toEqual({});
    // Skill names ignore case, as the sessions read them.
    expect(
      withThreadToolOverride({ skills: { Playwright: false } }, "skills", "playwright", true, true),
    ).toEqual({});
  });
});

describe("mcpServers patches", () => {
  it("replaces one server at a time and removes it with null", () => {
    const current = { ...DEFAULT_SERVER_SETTINGS, mcpServers: { linear, supabase } };
    const switched: McpServerConfig = {
      enabled: true,
      transport: { type: "http", url: "https://example.com/mcp", headers: [] },
    };

    const next = applyServerSettingsPatch(current, {
      mcpServers: { supabase: switched, linear: null },
    });

    // A stdio server edited into an http one keeps no stdio fields.
    expect(next.mcpServers).toEqual({ supabase: switched });
  });

  it("needs provider management to define a server, not to switch one for a project", () => {
    expect(requiredScopesForServerSettingsPatch({ mcpServers: { linear } })).toEqual([
      AuthProvidersManageScope,
    ]);
    expect(
      requiredScopesForServerSettingsPatch({
        projectSettingsOverrides: { [projectId]: { mcpServers: { linear } } },
      }),
    ).toEqual([AuthSettingsWriteScope, AuthProvidersManageScope]);
    expect(
      requiredScopesForServerSettingsPatch({
        projectSettingsOverrides: { [projectId]: { mcpServers: { linear: { enabled: false } } } },
      }),
    ).toEqual([AuthSettingsWriteScope]);
    expect(requiredScopesForServerSettingsPatch({ disabledSkills: ["grill-me"] })).toEqual([
      AuthSettingsWriteScope,
    ]);
  });

  it("rejects T3's own server name", () => {
    const decode = Schema.decodeUnknownExit(ServerSettings);
    expect(decode({ mcpServers: { "t3-code": linear } })._tag).toBe("Failure");
    expect(decode({ mcpServers: { linear } })._tag).toBe("Success");
  });
});
