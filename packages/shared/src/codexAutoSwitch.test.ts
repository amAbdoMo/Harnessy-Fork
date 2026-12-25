import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { findDuplicateCodexAccounts, isSameCodexAccount } from "./codexAutoSwitch.ts";

function codexAccount(
  id: string,
  overrides: {
    readonly enabled?: boolean;
    readonly auth?: ServerProvider["auth"];
    readonly fingerprint?: string;
  } = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    enabled: overrides.enabled ?? true,
    installed: true,
    status: "ready",
    checkedAt: "2026-12-25T18:00:00Z",
    version: "0.180.0",
    auth: overrides.auth ?? { status: "authenticated" },
    models: [],
    skills: [],
    slashCommands: [],
    ...(overrides.fingerprint
      ? {
          usageLimits: {
            checkedAt: "2026-12-25T18:00:00Z",
            windows: [],
            credentialFingerprint: overrides.fingerprint,
          },
        }
      : {}),
  };
}

describe("findDuplicateCodexAccounts", () => {
  it("flags enabled authenticated accounts with matching email and workspaceId or fingerprint", () => {
    const workA = codexAccount("codex", {
      auth: { status: "authenticated", email: "User@Example.com", workspaceId: "ws-1" },
    });
    const workB = codexAccount("codex_dup", {
      auth: { status: "authenticated", email: "user@example.com", workspaceId: "ws-1" },
    });
    const otherWorkspace = codexAccount("codex_ws2", {
      auth: { status: "authenticated", email: "user@example.com", workspaceId: "ws-2" },
    });
    const sameFingerprint = codexAccount("codex_fp", {
      auth: { status: "authenticated" },
      fingerprint: "fp-1",
    });
    const workWithFp = codexAccount("codex_fp_match", {
      auth: { status: "authenticated" },
      fingerprint: "fp-1",
    });
    const disabledDup = codexAccount("codex_disabled", {
      enabled: false,
      auth: { status: "authenticated", email: "user@example.com", workspaceId: "ws-1" },
    });

    const all = [workA, workB, otherWorkspace, sameFingerprint, workWithFp, disabledDup];
    expect(isSameCodexAccount(workA, otherWorkspace)).toBe(false);
    expect(findDuplicateCodexAccounts(workA, all).map((item) => item.instanceId)).toEqual([
      "codex_dup",
    ]);
    expect(findDuplicateCodexAccounts(sameFingerprint, all).map((item) => item.instanceId)).toEqual(
      ["codex_fp_match"],
    );
    expect(findDuplicateCodexAccounts(otherWorkspace, all)).toEqual([]);
  });
});
