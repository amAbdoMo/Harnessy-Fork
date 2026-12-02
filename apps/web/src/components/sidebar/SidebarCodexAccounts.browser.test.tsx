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

import { SidebarCodexAccounts } from "./SidebarCodexAccounts";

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
      resetCredits: { availableCount: credits, nextExpiresAt: reset },
    },
  };
}

async function setup() {
  state.consume.mockReset().mockResolvedValue({ _tag: "Success", value: { outcome: "reset" } });
  state.refresh.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
  await act(() =>
    appAtomRegistry.set(state.providers, [
      account(workId, "Work", 12, 95, 3),
      account(personalId, "Personal", 37, 42, 2),
    ]),
  );
  return render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <SidebarCodexAccounts environmentId={environmentId} currentInstanceId={workId} />
    </RegistryContext.Provider>,
  );
}

function isolateWarningPreference() {
  window.localStorage.removeItem(warningKey);
  return {
    [Symbol.dispose]() {
      window.localStorage.removeItem(warningKey);
      state.canManage = true;
    },
  };
}

it("shows the current chat's rings and saves an opt-in warning", async () => {
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  const trigger = screen.getByRole("button", { name: "Codex accounts" });
  await expect.element(trigger.getByRole("img", { name: /5h: 12% used/ })).toBeVisible();
  await expect.element(trigger.getByRole("img", { name: /7d: 95% used/ })).toBeVisible();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Codex accounts" });
  const work = dialog.getByRole("article", { name: "Work" });
  const personal = dialog.getByRole("article", { name: "Personal" });
  await expect.element(work.getByText("Current chat")).toBeVisible();
  await expect
    .element(personal.getByRole("meter", { name: "5h" }))
    .toHaveAttribute("aria-valuenow", "37");
  await expect.element(work.getByText(/3 banked · expires in/)).toBeVisible();
  const warning = dialog.getByRole("switch", { name: "Warn near limit" });
  await expect.element(warning).not.toBeChecked();
  await warning.click();
  await expect.element(warning).toBeChecked();
  await expect.element(work.getByText("Near limit")).toBeVisible();
  expect(personal.getByText("Near limit").query()).toBeNull();
  expect(JSON.parse(window.localStorage.getItem(warningKey) ?? "null")).toBe(true);
  expect(state.consume).not.toHaveBeenCalled();
});

it("uses only the selected account's next reset after confirmation", async () => {
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  await screen.getByRole("button", { name: "Codex accounts" }).click();
  const accountCard = page.getByRole("article", { name: "Personal" });
  await accountCard.getByRole("button", { name: "Use reset" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Use a reset credit?" });
  await expect.element(confirm.getByText(/next available credit for Personal/)).toBeVisible();
  expect(state.consume).not.toHaveBeenCalled();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect.element(confirm).not.toBeInTheDocument();
  expect(state.consume).not.toHaveBeenCalled();
  await accountCard.getByRole("button", { name: "Use reset" }).click();
  await confirm.getByRole("button", { name: "Use credit" }).click();
  expect(state.consume).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { instanceId: personalId },
  });
  await expect
    .element(accountCard.getByRole("status"))
    .toHaveTextContent("Reset applied. Your windows have cleared.");
});

it("keeps reset and account setup controls unavailable without permission", async () => {
  state.canManage = false;
  using _preference = isolateWarningPreference();
  await using screen = await setup();
  await userEvent.click(screen.getByRole("button", { name: "Codex accounts" }));
  const accountCard = page.getByRole("article", { name: "Work" });
  await expect.element(accountCard.getByRole("button", { name: "Use reset" })).toBeDisabled();
  expect(page.getByRole("button", { name: "Add account" }).query()).toBeNull();
});
