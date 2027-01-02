import {
  IsoDateTime,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerConfig,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { m } from "../../i18n/messages";
import { buildCloudModelCatalog, resolveCloudEffortFromOptions } from "./cloudModelCatalog";
import type { CloudProject } from "./projectGateway";

const baseProject: CloudProject = {
  repository: "owner/pilot",
  files: ["add.js"],
  max_files: 8,
  models: [
    {
      id: "gpt-6.3-astra",
      name: "GPT-6.3-Astra",
      efforts: ["low", "medium", "high"],
      default_effort: "low",
    },
    {
      id: "gpt-6.2-sol",
      name: "GPT-6.2-Sol",
      efforts: ["medium", "high"],
      default_effort: "medium",
    },
  ],
  tasks: [],
};

function makeServerConfig(): ServerConfig {
  return {
    providers: [
      {
        instanceId: ProviderInstanceId.make("codex"),
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
        models: [
          {
            slug: "gpt-6.3-astra",
            name: "GPT-6.3-Astra",
            isCustom: false,
            isDefault: true,
            capabilities: null,
          },
        ],
        slashCommands: [],
        skills: [],
      },
      {
        instanceId: ProviderInstanceId.make("codex-workspace-2"),
        driver: ProviderDriverKind.make("codex"),
        displayName: "ChatGPT - Workspace 2",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
        models: [
          {
            slug: "gpt-6.3-astra",
            name: "GPT-6.3-Astra",
            isCustom: false,
            isDefault: true,
            capabilities: null,
          },
        ],
        slashCommands: [],
        skills: [],
      },
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
        models: [
          {
            slug: "claude-opus-4-7",
            name: "Claude Opus 4.7",
            isCustom: false,
            isDefault: true,
            capabilities: null,
          },
        ],
        slashCommands: [],
        skills: [],
      },
      {
        instanceId: ProviderInstanceId.make("antigravity"),
        driver: ProviderDriverKind.make("antigravity"),
        displayName: "Antigravity",
        enabled: true,
        installed: true,
        version: null,
        status: "ready",
        auth: { status: "authenticated" },
        checkedAt: IsoDateTime.make("2026-01-01T00:00:00.000Z"),
        models: [
          {
            slug: "gemini-3-1-pro-high",
            name: "Gemini 3.1 Pro (High)",
            isCustom: false,
            isDefault: true,
            capabilities: null,
          },
        ],
        slashCommands: [],
        skills: [],
      },
    ],
  } as unknown as ServerConfig;
}

describe("buildCloudModelCatalog", () => {
  it("marks signed-in VPS CLI accounts active and shows other configured accounts as unavailable for Cloud", () => {
    const serverConfigs = new Map([["env-1", makeServerConfig()]]);
    const catalog = buildCloudModelCatalog({
      project: {
        ...baseProject,
        accounts: [
          {
            name: "Work CLI",
            available: true,
            windows: [
              { used: 12, minutes: 300 },
              { used: 24, minutes: 10_080 },
            ],
          },
          {
            name: "Personal CLI",
            available: false,
          },
        ],
      },
      serverConfigs,
      selectedAccount: "",
      selectedModel: "",
      selectedEffort: "",
      resolve: m,
    });

    const work = catalog.providerGroups.find((g) => g.providerLabel === "Work CLI");
    expect(work).toBeDefined();
    expect(work?.providerDetail).toContain("Signed in on VPS (CLI)");
    expect(work?.providerDetail).toContain("5h 12%");
    expect(work?.providerDetail).toContain("7d 24%");
    expect(work?.models.every((m) => !m.isUnavailable)).toBe(true);
    expect(catalog.accountForInstanceId(work!.models[0]!.selection.instanceId)).toBe("Work CLI");

    const personal = catalog.providerGroups.find((g) => g.providerLabel === "Personal CLI");
    expect(personal).toBeDefined();
    expect(personal?.providerDetailWarn).toBe(true);
    expect(personal?.providerDetail).toContain("Unavailable for Cloud");
    expect(personal?.models.every((m) => m.isUnavailable === true)).toBe(true);

    const localCodex = catalog.providerGroups.find(
      (g) => g.providerLabel === "ChatGPT - Workspace 2",
    );
    expect(localCodex).toBeDefined();
    expect(localCodex?.providerDetail).toContain("Not signed in on VPS");
    expect(localCodex?.models.every((m) => m.isUnavailable === true)).toBe(true);

    const claude = catalog.providerGroups.find((g) => g.providerLabel === "Claude");
    expect(claude).toBeDefined();
    expect(claude?.providerDetail).toContain("Not signed in on VPS");
    expect(claude?.models[0]?.isUnavailable).toBe(true);

    const antigravity = catalog.providerGroups.find((g) => g.providerLabel === "Antigravity");
    expect(antigravity).toBeDefined();
    expect(antigravity?.providerDetail).toContain("Not signed in on VPS");
    expect(antigravity?.models[0]?.isUnavailable).toBe(true);

    expect(catalog.optionDescriptors[0]?.id).toBe("reasoningEffort");
    expect(resolveCloudEffortFromOptions([{ id: "reasoningEffort", value: "high" }])).toBe("high");
  });

  it("shows fallback Claude and Antigravity sections when no paired server config is cached", () => {
    const catalog = buildCloudModelCatalog({
      project: baseProject,
      serverConfigs: new Map(),
      selectedAccount: "",
      selectedModel: "",
      selectedEffort: "",
      resolve: m,
    });

    const codex = catalog.providerGroups.find((g) => g.providerLabel === "Codex");
    expect(codex?.models.every((m) => !m.isUnavailable)).toBe(true);
    expect(codex?.defaultCollapsed).toBe(false);

    const claude = catalog.providerGroups.find((g) => g.providerLabel === "Claude");
    const antigravity = catalog.providerGroups.find((g) => g.providerLabel === "Antigravity");
    expect(claude?.models.every((m) => m.isUnavailable === true)).toBe(true);
    expect(antigravity?.models.every((m) => m.isUnavailable === true)).toBe(true);
    expect(claude?.defaultCollapsed).toBe(true);
    expect(antigravity?.defaultCollapsed).toBe(true);
  });
});
