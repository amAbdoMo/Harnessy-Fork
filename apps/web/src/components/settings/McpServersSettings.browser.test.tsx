import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type McpServerChecksResult,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { McpServersSettings } from "./McpServersSettings";

const commands = vi.hoisted(() => ({ save: vi.fn(), check: vi.fn() }));

vi.mock(import("../../state/server"), () => ({
  serverEnvironment: {
    settingsValueAtom: () => settingsAtom,
    configValueAtom: () => configAtom,
    updateSettings: "save",
    mcpServersCheck: "check",
    mcpServersChecks: ({ input }: { input: { toolsFor?: string } }) =>
      input.toolsFor ? toolsAtom : checksAtom,
  } as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: string) =>
    command === "save" ? commands.save : commands.check) as never,
}));

const configAtom = Atom.make({ environment: { capabilities: { mcpServerChecks: true } } });
const settingsAtom = Atom.make({
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: {
    wp: {
      label: "WordPress tools",
      enabled: true,
      transport: {
        type: "http" as const,
        url: "https://example.test/mcp",
        headers: [{ name: "Authorization", value: "", sensitive: true, valueRedacted: true }],
      },
    },
  },
} as typeof DEFAULT_SERVER_SETTINGS);
const checksAtom = Atom.make(AsyncResult.success<McpServerChecksResult>({ checks: [] }));
const toolsAtom = Atom.make(
  AsyncResult.success<McpServerChecksResult>({
    checks: [],
    tools: Array.from({ length: 207 }, (_, index) => ({ name: `wordpress_tool_${index}` })),
  }),
);
const environmentId = EnvironmentId.make("mcp-settings");

it("edits and toggles saved configuration and loads large tool lists on demand", async () => {
  const registry = AtomRegistry.make();
  commands.save.mockImplementation(async ({ input }: { input: { patch: ServerSettingsPatch } }) => {
    const settings = applyServerSettingsPatch(registry.get(settingsAtom), input.patch);
    registry.set(settingsAtom, settings);
    return { _tag: "Success", value: settings };
  });
  commands.check.mockImplementation(async () => {
    const check = {
      name: "wp",
      state: "ok" as const,
      checkedAt: "2026-11-30T20:00:00.000Z",
      toolCount: 207,
    };
    registry.set(checksAtom, AsyncResult.success({ checks: [check] }));
    return { _tag: "Success", value: { check, tools: [] } };
  });
  await using screen = await render(
    <RegistryContext value={registry}>
      <McpServersSettings environmentId={environmentId} projectId={undefined} label={undefined} />
    </RegistryContext>,
  );
  await screen.getByRole("switch", { name: "Enable WordPress tools" }).click();
  await expect
    .element(screen.getByRole("switch", { name: "Enable WordPress tools" }))
    .not.toBeChecked();
  await screen.getByRole("switch", { name: "Enable WordPress tools" }).click();
  await screen.getByRole("button", { name: "Edit", exact: true }).click();
  await expect.element(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Display name" }).fill("Production WordPress");
  await page.getByRole("button", { name: "Save & test" }).click();
  await expect.element(screen.getByRole("heading", { name: "Production WordPress" })).toBeVisible();
  expect(commands.check).toHaveBeenCalledWith({ environmentId, input: { name: "wp" } });
  expect(
    commands.save.mock.lastCall?.[0].input.patch.mcpServers.wp.transport.headers[0],
  ).toMatchObject({
    value: "",
    valueRedacted: true,
    storedAs: { server: "wp", variable: "Authorization" },
  });
  await expect
    .element(screen.getByRole("textbox", { name: "Search tools" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "207 tools" }).click();
  await screen.getByRole("textbox", { name: "Search tools" }).fill("wordpress_tool_206");
  await expect.element(screen.getByText("wordpress_tool_206", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("wordpress_tool_0", { exact: true }))
    .not.toBeInTheDocument();
});
