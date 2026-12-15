import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { CODEX_AUTO_SWITCH_KEY } from "../chat/codexAutoSwitch";

const state = vi.hoisted(() => ({
  consume: vi.fn(),
  refresh: vi.fn(),
  canManage: true,
  providers: null as unknown as Atom.Writable<ReadonlyArray<ServerProvider>>,
}));

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const providers = Atom.make<ReadonlyArray<ServerProvider>>([]).pipe(Atom.keepAlive);
  state.providers = providers;
  return {
    ...actual,
    providersIgnoringCheckedAtAtom: (() => providers) as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      consumeResetCredit: { ...actual.serverEnvironment.consumeResetCredit, label: "consume" },
      refreshProviders: { ...actual.serverEnvironment.refreshProviders, label: "refresh" },
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { label?: string }) =>
    command.label === "consume" ? state.consume : state.refresh) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.canManage,
  readEnvironmentScope: () => state.canManage,
}));
vi.mock(import("../../state/managedPolicy"), async (original) => ({
  ...(await original()),
  useManagedPolicy: () => undefined,
}));

import { SidebarProviderUsage } from "./SidebarProviderUsage";

const environmentId = EnvironmentId.make("local");
const workId = ProviderInstanceId.make("codex");
const personalId = ProviderInstanceId.make("codex_personal");
const warningKey = "harnessy.codex.warnNearLimit";

function account(
  instanceId: ProviderInstanceId,
  displayName: string,
  fiveHour: number,
  weekly: number,
  credits: number,
): ServerProvider {
  const reset = "2099-01-01T00:00:00.000Z";
  return {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.173.0",
    status: "ready",
    checkedAt: "2026-12-02T00:00:00.000Z",
    auth: { status: "authenticated" },
    models: [],
    skills: [],
    slashCommands: [],
    usageLimits: {
      checkedAt: "2026-12-02T00:00:00.000Z",
      windows: [
        {
          id: "primary",
          label: "Session",
          kind: "session",
          usedPercent: fiveHour,
          windowDurationMins: 300,
        },
        {
          id: "secondary",
          label: "Weekly",
          kind: "weekly",
          usedPercent: weekly,
          windowDurationMins: 10_080,
        },
      ],
      resetCredits: {
        availableCount: credits,
        nextExpiresAt: reset,
        ...(instanceId === personalId
          ? {
              individualCredits: [
                { creditId: "later", expiresAt: "2099-12-12T00:00:00.000Z" },
                { creditId: "sooner", expiresAt: reset },
                { creditId: "expired", expiresAt: "2000-01-01T00:00:00.000Z" },
              ],
            }
          : {}),
      },
    },
  };
}

async function setup(options?: {
  readonly accounts: ReadonlyArray<ServerProvider>;
  readonly currentInstanceId: ProviderInstanceId;
  readonly currentModel?: string;
}) {
  state.consume.mockReset().mockResolvedValue({ _tag: "Success", value: { outcome: "reset" } });
  state.refresh.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
  await act(() =>
    appAtomRegistry.set(
      state.providers,
      options?.accounts ?? [
        account(workId, "Work", 12, 95, 3),
        account(personalId, "Personal", 37, 42, 2),
      ],
    ),
  );
  return render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <SidebarProviderUsage
        environmentId={environmentId}
        currentInstanceId={options?.currentInstanceId ?? workId}
        currentModel={options?.currentModel ?? null}
      />
    </RegistryContext.Provider>,
  );
}

function isolateWarningPreference() {
  window.localStorage.removeItem(warningKey);
  window.localStorage.removeItem(CODEX_AUTO_SWITCH_KEY);
  return {
    [Symbol.dispose]() {
      window.localStorage.removeItem(warningKey);
      window.localStorage.removeItem(CODEX_AUTO_SWITCH_KEY);
      state.canManage = true;
    },
  };
}

it("shows the current chat's rings and saves an opt-in warning", async () => {
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  const trigger = screen.getByRole("button", { name: "Provider usage" });
  await expect.element(trigger.getByRole("img", { name: /5h: 12% used/ })).toBeVisible();
  await expect.element(trigger.getByRole("img", { name: /7d: 95% used/ })).toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Provider usage" });
  const work = dialog.getByRole("article", { name: "Work" });
  const personal = dialog.getByRole("article", { name: "Personal" });
  await expect.element(work.getByText("Current chat")).toBeVisible();
  await expect
    .element(personal.getByRole("meter", { name: "5h" }))
    .toHaveAttribute("aria-valuenow", "37");
  await expect.element(work.getByText("3 banked · credit details unavailable")).toBeVisible();
  expect(work.getByRole("button", { name: /Use reset/ }).query()).toBeNull();
  const warning = dialog.getByRole("switch", { name: "Warn near limit" });
  await expect.element(warning).not.toBeChecked();
  await warning.click();
  await expect.element(warning).toBeChecked();
  await expect.element(work.getByText("Near limit")).toBeVisible();
  expect(personal.getByText("Near limit").query()).toBeNull();
  expect(JSON.parse(window.localStorage.getItem(warningKey) ?? "null")).toBe(true);
  expect(state.consume).not.toHaveBeenCalled();
});

it("saves the Codex auto-switch preference without changing the current account", async () => {
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  await screen.getByRole("button", { name: "Provider usage" }).click();
  const dialog = page.getByRole("dialog", { name: "Provider usage" });
  const toggle = dialog.getByRole("switch", { name: "Auto-switch Codex at limit" });
  await expect.element(toggle).not.toBeChecked();
  await toggle.click();
  await expect.element(toggle).toBeChecked();
  await expect
    .element(dialog.getByRole("article", { name: "Work" }).getByText("Current chat"))
    .toBeVisible();
  expect(JSON.parse(window.localStorage.getItem(CODEX_AUTO_SWITCH_KEY) ?? "null")).toBe(true);
});

it("shows the earliest reset first and redeems only the selected credit after confirmation", async () => {
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  await screen.getByRole("button", { name: "Provider usage" }).click();
  const accountCard = page.getByRole("article", { name: "Personal" });
  const creditButtons = accountCard.getByRole("button", { name: /^Use · Expires/ });
  await expect.element(creditButtons.first()).toBeVisible();
  expect(creditButtons.all()).toHaveLength(2);
  const sooner = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date("2099-01-01T00:00:00.000Z"));
  const earlier = creditButtons.first();
  await expect.element(earlier).toHaveAccessibleName(expect.stringContaining(sooner));
  await earlier.click();
  const confirm = page.getByRole("alertdialog", { name: "Use a reset credit?" });
  const creditDescription = confirm.getByText(/Account Personal/);
  await expect.element(creditDescription).toBeVisible();
  expect(creditDescription.element().textContent).toContain(sooner);
  expect(state.consume).not.toHaveBeenCalled();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect.element(confirm).not.toBeInTheDocument();
  expect(state.consume).not.toHaveBeenCalled();
  await earlier.click();
  await confirm.getByRole("button", { name: "Use credit" }).click();
  expect(state.consume).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { instanceId: personalId, creditId: "sooner" },
  });
  await expect
    .element(accountCard.getByRole("status"))
    .toHaveTextContent("Reset applied. Your windows have cleared.");
});

it("keeps reset and account setup controls unavailable without permission", async () => {
  state.canManage = false;
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  await userEvent.click(screen.getByRole("button", { name: "Provider usage" }));
  const accountCard = page.getByRole("article", { name: "Personal" });
  await expect
    .element(accountCard.getByRole("button", { name: /^Use · Expires/ }).first())
    .toBeDisabled();
  expect(page.getByRole("button", { name: "Add account" }).query()).toBeNull();
});

it("shows each provider's own windows and explains when usage is unavailable", async () => {
  using _preference = isolateWarningPreference();
  const claudeId = ProviderInstanceId.make("claudeAgent");
  const cursorId = ProviderInstanceId.make("cursor");
  const grokId = ProviderInstanceId.make("grok");
  const antigravityId = ProviderInstanceId.make("antigravity");
  const checkedAt = "2026-12-02T00:00:00.000Z";
  const claude: ServerProvider = {
    ...account(claudeId, "Claude Work", 20, 40, 1),
    driver: ProviderDriverKind.make("claudeAgent"),
    auth: { status: "unknown" },
    usageLimits: {
      ...account(claudeId, "Claude Work", 20, 40, 1).usageLimits!,
      resetCredits: {
        availableCount: 1,
        options: [
          {
            creditId: "weekly",
            label: "Weekly credit",
            description: "Clears the weekly window.",
            availableCount: 1,
          },
        ],
      },
    },
  };
  const cursor: ServerProvider = {
    ...account(cursorId, "Cursor Work", 0, 0, 0),
    driver: ProviderDriverKind.make("cursor"),
    usageLimits: {
      checkedAt,
      windows: [{ id: "overall", label: "Overall", kind: "monthly", usedPercent: 68 }],
    },
  };
  const grok: ServerProvider = {
    ...account(grokId, "Grok Work", 0, 0, 0),
    driver: ProviderDriverKind.make("grok"),
    usageLimits: { checkedAt, windows: [], needsUsageAccess: true },
  };
  const antigravity: ServerProvider = {
    ...account(antigravityId, "Antigravity Work", 0, 0, 0),
    driver: ProviderDriverKind.make("antigravity"),
    auth: { status: "authenticated", type: "oauth-personal" },
  };
  const { usageLimits: _limits, ...antigravityWithoutLimits } = antigravity;
  await using screen = await setup({
    accounts: [
      account(workId, "Codex Work", 12, 95, 3),
      claude,
      cursor,
      grok,
      antigravityWithoutLimits,
    ],
    currentInstanceId: cursorId,
  });
  const trigger = screen.getByRole("button", { name: "Provider usage" });
  await expect.element(trigger.getByRole("img", { name: "Overall: 68% used" })).toBeVisible();
  expect(trigger.getByRole("img", { name: /5h/ }).query()).toBeNull();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Provider usage" });
  const filters = dialog.getByRole("group", { name: "Filter providers" });
  await expect
    .element(filters.getByRole("button", { name: "Cursor" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(dialog.getByRole("meter", { name: "Overall" }))
    .toHaveAttribute("aria-valuenow", "68");
  await filters.getByRole("button", { name: "Claude" }).click();
  await expect
    .element(
      dialog.getByRole("article", { name: "Claude Work" }).getByRole("meter", { name: "5h" }),
    )
    .toHaveAttribute("aria-valuenow", "20");
  expect(dialog.getByRole("article", { name: "Cursor Work" }).query()).toBeNull();
  await filters.getByRole("button", { name: "Grok" }).click();
  await expect
    .element(dialog.getByText("Allow usage access to show this agent's limits."))
    .toBeVisible();
  await filters.getByRole("button", { name: "Antigravity" }).click();
  await expect
    .element(dialog.getByText("In Google Antigravity, open Settings → Models to see your quota."))
    .toBeVisible();
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  try {
    await dialog.getByRole("button", { name: "Google quota guide" }).click();
    expect(open).toHaveBeenCalledExactlyOnceWith(
      "https://antigravity.google/docs/cli/commands/usage/",
      "_blank",
      "noopener,noreferrer",
    );
  } finally {
    open.mockRestore();
  }
  expect(dialog.getByRole("meter").query()).toBeNull();
  await filters.getByRole("button", { name: "All" }).click();
  await expect.element(dialog.getByRole("article", { name: "Codex Work" })).toBeVisible();
  expect(state.consume).not.toHaveBeenCalled();
  await filters.getByRole("button", { name: "Claude" }).click();
  await dialog
    .getByRole("article", { name: "Claude Work" })
    .getByRole("button", { name: "Use", exact: true })
    .click();
  const confirmation = page.getByRole("alertdialog", { name: "Use a reset credit?" });
  await expect
    .element(confirmation.getByText(/Claude Work.*Clears the weekly window/))
    .toBeVisible();
  await confirmation.getByRole("button", { name: "Use credit" }).click();
  expect(state.consume).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { instanceId: claudeId, creditId: "weekly" },
  });
});

it("switches Antigravity sidebar rings with the selected model and keeps both groups in the popup", async () => {
  const antigravityId = ProviderInstanceId.make("antigravity");
  const cliAccount: ServerProvider = {
    ...account(antigravityId, "Antigravity", 0, 0, 0),
    driver: ProviderDriverKind.make("antigravity"),
    usageLimits: {
      checkedAt: "2026-12-02T00:00:00.000Z",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Gemini Models · 5h",
          usedPercent: 31,
          windowDurationMins: 300,
          resetsAt: "2099-01-01T00:00:00.000Z",
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Gemini Models · 7d",
          usedPercent: 52,
          windowDurationMins: 10_080,
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT models · 5h",
          usedPercent: 14,
          windowDurationMins: 300,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT models · 7d",
          usedPercent: 23,
          windowDurationMins: 10_080,
        },
      ],
    },
  };
  await using screen = await setup({
    accounts: [cliAccount],
    currentInstanceId: antigravityId,
    currentModel: "claude-opus-4-6-thinking",
  });
  const trigger = screen.getByRole("button", { name: "Provider usage" });
  await expect
    .element(trigger.getByRole("img", { name: "Claude and GPT models · 5h: 14% used" }))
    .toBeVisible();
  await expect
    .element(trigger.getByRole("img", { name: "Claude and GPT models · 7d: 23% used" }))
    .toBeVisible();
  await screen.rerender(
    <RegistryContext.Provider value={appAtomRegistry}>
      <SidebarProviderUsage
        environmentId={environmentId}
        currentInstanceId={antigravityId}
        currentModel="gemini-4-neon"
      />
    </RegistryContext.Provider>,
  );
  await expect
    .element(trigger.getByRole("img", { name: "Gemini Models · 5h: 31% used" }))
    .toBeVisible();
  await expect
    .element(trigger.getByRole("img", { name: "Gemini Models · 7d: 52% used" }))
    .toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Provider usage" });
  await expect.element(dialog.getByText("Antigravity CLI account")).toBeVisible();
  await expect
    .element(dialog.getByRole("meter", { name: "Gemini Models · 5h" }))
    .toHaveAttribute("aria-valuenow", "31");
  await expect
    .element(dialog.getByRole("meter", { name: "Claude and GPT models · 5h" }))
    .toHaveAttribute("aria-valuenow", "14");
});

it("refreshes only the selected provider tab when clicking Refresh usage", async () => {
  const antigravityId = ProviderInstanceId.make("antigravity");
  const antigravity: ServerProvider = {
    ...account(antigravityId, "Antigravity", 10, 20, 0),
    driver: ProviderDriverKind.make("antigravity"),
  };
  await using screen = await setup({
    accounts: [account(workId, "Work", 12, 40, 1), antigravity],
    currentInstanceId: workId,
  });
  await screen.getByRole("button", { name: "Provider usage" }).click();
  const dialog = page.getByRole("dialog", { name: "Provider usage" });
  state.refresh.mockClear();
  await dialog.getByRole("button", { name: "Refresh usage" }).click();
  expect(state.refresh).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { instanceId: workId, limitsOnly: true },
  });
  state.refresh.mockClear();
  await dialog
    .getByRole("group", { name: "Filter providers" })
    .getByRole("button", { name: "All" })
    .click();
  await dialog.getByRole("button", { name: "Refresh usage" }).click();
  expect(state.refresh).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { limitsOnly: true },
  });
});
