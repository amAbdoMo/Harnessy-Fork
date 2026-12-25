import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ANTIGRAVITY_DRIVER,
  CODEX_DRIVER,
  DEFAULT_ANTIGRAVITY_INSTANCE_ID,
  formatProviderUsageSummary,
  planAntigravityCliQuotaToggle,
  planCodexCliAccountSave,
  planProviderInstanceEnabledToggle,
} from "./codex-accounts";

const business = ProviderInstanceId.make("codex_business");

describe("planCodexCliAccountSave", () => {
  it("creates a Codex CLI shadow login with setupMode existing and a free instance id", () => {
    const providerInstances: ServerSettings["providerInstances"] = {
      [business]: {
        driver: CODEX_DRIVER,
        config: { setupMode: "existing", homePath: "~/.codex", shadowHomePath: "~/.codex-biz" },
      },
    };
    expect(
      planCodexCliAccountSave({
        providerInstances,
        policy: undefined,
        instanceId: null,
        draft: {
          name: " Business ",
          homePath: " ~/.codex ",
          shadowHomePath: " ~/.codex-business-shadow ",
        },
      }),
    ).toEqual({
      mutation: {
        operation: "create",
        instanceId: "codex_business_2",
        instance: {
          driver: "codex",
          enabled: true,
          displayName: "Business",
          config: {
            setupMode: "existing",
            homePath: "~/.codex",
            shadowHomePath: "~/.codex-business-shadow",
          },
        },
      },
    });
  });

  it("allows adding a Codex CLI account with only a name for automatic shadow-home isolation", () => {
    expect(
      planCodexCliAccountSave({
        providerInstances: {},
        policy: undefined,
        instanceId: null,
        draft: { name: " Workspace 2 ", homePath: " ", shadowHomePath: " " },
      }),
    ).toEqual({
      mutation: {
        operation: "create",
        instanceId: "codex_workspace_2",
        instance: {
          driver: "codex",
          enabled: true,
          displayName: "Workspace 2",
          config: { setupMode: "existing" },
        },
      },
    });
  });

  it("rejects empty name or matching shared and shadow paths", () => {
    const base = { providerInstances: {}, policy: undefined, instanceId: null };
    expect(
      planCodexCliAccountSave({
        ...base,
        draft: { name: "", homePath: "~/.codex", shadowHomePath: "~/.codex-shadow" },
      }),
    ).toHaveProperty("error");
    expect(
      planCodexCliAccountSave({
        ...base,
        draft: { name: "Work", homePath: "~/.codex", shadowHomePath: "~/.codex/" },
      }),
    ).toHaveProperty("error");
    expect(
      planCodexCliAccountSave({
        ...base,
        draft: { name: "Work", homePath: "", shadowHomePath: "~/.codex" },
      }),
    ).toHaveProperty("error");
  });

  it("edits a Codex CLI login while preserving unrelated config fields", () => {
    const providerInstances: ServerSettings["providerInstances"] = {
      [business]: {
        driver: CODEX_DRIVER,
        displayName: "Business",
        accentColor: "#10b981",
        enabled: true,
        config: {
          setupMode: "existing",
          homePath: "~/.codex",
          shadowHomePath: "~/.codex-business-shadow",
          binaryPath: "codex",
          launchArgs: "-c foo=bar",
        },
      },
    };
    expect(
      planCodexCliAccountSave({
        providerInstances,
        policy: undefined,
        instanceId: business,
        draft: { name: "Work CLI", homePath: "~/.codex-work", shadowHomePath: "" },
      }),
    ).toEqual({
      mutation: {
        operation: "upsert",
        instanceId: business,
        instance: {
          driver: "codex",
          displayName: "Work CLI",
          accentColor: "#10b981",
          enabled: true,
          config: {
            setupMode: "existing",
            binaryPath: "codex",
            launchArgs: "-c foo=bar",
            homePath: "~/.codex-work",
          },
        },
      },
    });
  });
});

describe("planProviderInstanceEnabledToggle", () => {
  it("toggles enabled while keeping existing instance fields and honoring managed policy", () => {
    const providerInstances: ServerSettings["providerInstances"] = {
      [business]: {
        driver: CODEX_DRIVER,
        displayName: "Business",
        enabled: true,
        config: { setupMode: "existing", homePath: "~/.codex" },
      },
    };
    expect(
      planProviderInstanceEnabledToggle({
        providerInstances,
        policy: undefined,
        instanceId: business,
        driver: CODEX_DRIVER,
        enabled: false,
      }),
    ).toEqual({
      mutation: {
        operation: "upsert",
        instanceId: business,
        instance: {
          ...providerInstances[business],
          enabled: false,
        },
      },
    });

    const policy: ManagedPolicySummary = {
      organization: "Example Corp",
      lockedSettings: [`providerInstances.${business}.enabled`],
    };
    expect(
      planProviderInstanceEnabledToggle({
        providerInstances,
        policy,
        instanceId: business,
        driver: CODEX_DRIVER,
        enabled: false,
      }),
    ).toEqual({ error: "Managed by Example Corp." });
  });
});

describe("planAntigravityCliQuotaToggle", () => {
  it("sets and clears cliQuota on the default Antigravity instance", () => {
    const providerInstances: ServerSettings["providerInstances"] = {
      [DEFAULT_ANTIGRAVITY_INSTANCE_ID]: {
        driver: ANTIGRAVITY_DRIVER,
        enabled: true,
        config: { authMethod: "oauth-personal" },
      },
    };
    expect(
      planAntigravityCliQuotaToggle({
        providerInstances,
        policy: undefined,
        instanceId: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
        enabled: true,
      }),
    ).toEqual({
      mutation: {
        operation: "upsert",
        instanceId: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
        instance: {
          driver: "antigravity",
          enabled: true,
          config: { authMethod: "oauth-personal", cliQuota: true },
        },
      },
    });
    expect(
      planAntigravityCliQuotaToggle({
        providerInstances: {
          [DEFAULT_ANTIGRAVITY_INSTANCE_ID]: {
            driver: ANTIGRAVITY_DRIVER,
            enabled: true,
            config: { authMethod: "oauth-personal", cliQuota: true },
          },
        },
        policy: undefined,
        instanceId: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
        enabled: false,
      }),
    ).toEqual({
      mutation: {
        operation: "upsert",
        instanceId: DEFAULT_ANTIGRAVITY_INSTANCE_ID,
        instance: {
          driver: "antigravity",
          enabled: true,
          config: { authMethod: "oauth-personal" },
        },
      },
    });
  });
});

describe("formatProviderUsageSummary", () => {
  it("formats 5h, 7d, and banked resets for enabled Codex accounts", () => {
    const provider: ServerProvider = {
      instanceId: business,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      status: "ready",
      checkedAt: "2026-12-02T12:00:00Z",
      version: null,
      auth: { status: "authenticated", email: "biz@example.test" },
      models: [],
      skills: [],
      slashCommands: [],
      usageLimits: {
        checkedAt: "2026-12-02T12:00:00Z",
        windows: [
          { id: "primary", kind: "session", label: "5h", windowDurationMins: 300, usedPercent: 42 },
          {
            id: "secondary",
            kind: "weekly",
            label: "7d",
            windowDurationMins: 10_080,
            usedPercent: 18,
          },
        ],
        resetCredits: { availableCount: 2 },
      },
    };
    expect(formatProviderUsageSummary(provider)).toBe("5h 42% · 7d 18% · 2 banked resets");
  });
});
