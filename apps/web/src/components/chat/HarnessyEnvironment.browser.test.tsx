import "~/index.css";
import type { HarnessyRequest, HarnessyResult, ThreadToolOverrides } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { HarnessyEnvironment } from "./HarnessyEnvironment";

function Fixture({
  bridge,
  handoff,
}: {
  bridge?: (input: HarnessyRequest) => Promise<HarnessyResult>;
  handoff?: (text: string) => void;
}) {
  const [remote, select] = useState<{ id: string; name: string } | null>(null);
  const [tools, update] = useState<ThreadToolOverrides>({
    mcpServers: { other: false },
    skills: { custom: true },
  });
  return (
    <div className="mx-auto mt-32 max-w-xl">
      <HarnessyEnvironment
        remote={remote}
        select={select}
        disabled={false}
        bridge={bridge}
        servers={{ dev_abdom_me: { enabled: true }, abdo_mohamed: { enabled: true } }}
        tools={tools}
        setTools={async (next) => {
          update(next);
          return true;
        }}
        localRoots={() => ["C:/projects/sample"]}
        readDraft={() => "Private draft"}
        handoff={(text) => {
          handoff?.(text);
          select(null);
        }}
      />
      <output>{JSON.stringify(tools)}</output>
    </div>
  );
}
const open = () => page.getByRole("button", { name: /Environment/ }).click();
const choose = async (name: RegExp) => {
  await open();
  await page.getByRole("menuitem", { name }).click();
};
it("isolates sites and keeps unrelated tools through local and reset", async () => {
  await using screen = await render(<Fixture />);
  await choose(/WordPress · Dev/);
  await expect.element(screen.getByText(/"dev_abdom_me":true,"abdo_mohamed":false/)).toBeVisible();
  await choose(/WordPress · Live/);
  await expect.element(screen.getByText(/Live changes possible/)).toBeVisible();
  await expect.element(screen.getByText(/"dev_abdom_me":false,"abdo_mohamed":true/)).toBeVisible();
  await choose(/^Local$/);
  await expect.element(screen.getByText(/"dev_abdom_me":false,"abdo_mohamed":false/)).toBeVisible();
  await choose(/Restore project tools/);
  await expect
    .element(
      screen.getByText(JSON.stringify({ mcpServers: { other: false }, skills: { custom: true } })),
    )
    .toBeVisible();
});
it("only sends explicitly copied text, resumes the selected conversation and hands off a draft", async () => {
  const handoff = vi.fn();
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "send") return { notice: "one" };
    return { tasks: [{ id: "one", title: "First", status: "completed", answer: "Cloud answer" }] };
  });
  await using screen = await render(<Fixture bridge={bridge} handoff={handoff} />);
  await choose(/^Codex Cloud$/);
  const message = screen.getByRole("textbox", { name: "Cloud message" });
  await expect.element(message).toHaveValue("");
  await screen.getByRole("button", { name: "Copy local draft text" }).click();
  await expect.element(message).toHaveValue("Private draft");
  await screen.getByRole("button", { name: "Send to Codex Cloud" }).click();
  await expect.element(screen.getByText("Cloud answer")).toBeVisible();
  await message.fill("Follow up");
  await screen.getByRole("button", { name: "Send to Codex Cloud" }).click();
  expect(bridge.mock.calls.filter(([x]) => x.action === "send")).toEqual([
    [{ action: "send", profile: "default", text: "Private draft" }],
    [{ action: "send", profile: "default", task: "one", text: "Follow up" }],
  ]);
  await screen.getByRole("button", { name: "Continue in local draft" }).click();
  expect(handoff).toHaveBeenCalledWith("Codex Cloud\n\nCloud answer");
});
it("pins selected VPS files and reuses a request key only for an identical manual retry", async () => {
  const revision = "a".repeat(40);
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "list")
      return { profiles: [{ id: "pilot", name: "VPS · example/pilot" }] };
    if (input.action === "head") return { revision };
    if (input.action === "send") return { error: "Delivery unclear" };
    return { files: ["add.js", "multiply.js"], maxFiles: 1, tasks: [] };
  });
  await using screen = await render(<Fixture bridge={bridge} />);
  await choose(/VPS · example/);
  const submit = screen.getByRole("button", { name: "Queue on VPS" });
  await screen.getByRole("textbox", { name: "Cloud message" }).fill("Test only");
  await screen.getByRole("checkbox", { name: "add.js" }).click();
  await expect.element(screen.getByRole("checkbox", { name: "multiply.js" })).toBeDisabled();
  await expect.element(submit).toBeDisabled();
  await screen.getByRole("button", { name: "Get latest commit" }).click();
  await submit.click();
  await expect.element(screen.getByText("Delivery unclear")).toBeVisible();
  const sends = () => bridge.mock.calls.filter(([x]) => x.action === "send");
  expect(sends()).toHaveLength(1);
  await submit.click();
  expect(sends()).toHaveLength(2);
  expect(sends()[0]).toEqual(sends()[1]);
  expect(sends()[0]?.[0]).toMatchObject({
    revision,
    paths: ["add.js"],
    request: expect.stringMatching(/^[a-f0-9]{32}$/),
  });
});

it("shows the verified local diff and target before applying, lets you switch folders or go back", async () => {
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "prepareLocal" || input.action === "chooseLocal")
      return {
        patch:
          "diff --git a/add.js b/add.js\n--- a/add.js\n+++ b/add.js\n@@ -1 +1 @@\n-return a - b;\n+return a + b;\n",
        directory: input.action === "prepareLocal" ? "C:/projects/sample" : "D:/code/sample",
        repository: "example/sample",
        revision: "1".repeat(40),
        reviewId: input.action === "prepareLocal" ? "first" : "second",
        sha: "2".repeat(64),
      };
    if (input.action === "applyLocal")
      return { applied: true, notice: "Applied to D:/code/sample." };
    return {
      tasks: [
        { id: "one", title: "Fix addition", status: "completed", answer: "One patch ready." },
      ],
    };
  });
  await using screen = await render(<Fixture bridge={bridge} />);
  await choose(/^Codex Cloud$/);
  await screen.getByRole("button", { name: "New task" }).click();
  await page.getByRole("menuitem", { name: /Fix addition/ }).click();
  const start = screen.getByRole("button", { name: "Continue on this PC" });
  await start.click();
  await expect.element(screen.getByText(/C:\/projects\/sample/)).toBeVisible();
  await expect.element(screen.getByText("+return a + b;")).toBeVisible();
  expect(bridge).toHaveBeenCalledWith({
    profile: "default",
    task: "one",
    action: "prepareLocal",
    roots: ["C:/projects/sample"],
  });

  await screen.getByRole("button", { name: "Back to Cloud" }).click();
  expect(bridge.mock.calls.some(([input]) => input.action === "applyLocal")).toBe(false);
  await start.click();
  await screen.getByRole("button", { name: "Choose another folder" }).click();
  await expect.element(screen.getByText(/D:\/code\/sample/)).toBeVisible();
  await screen.getByRole("button", { name: "Apply locally" }).click();
  expect(bridge).toHaveBeenLastCalledWith({
    profile: "default",
    task: "one",
    action: "applyLocal",
    reviewId: "second",
    directory: "D:/code/sample",
  });
  await expect.element(screen.getByText("Applied to D:/code/sample.")).toBeVisible();
});

it("blocks Cloud when depleted, refreshes without submitting and stops Enter after uncertain delivery", async () => {
  let blocked = true;
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "quota")
      return { blocked, quota: blocked ? "Workspace credits depleted" : "5h available" };
    if (input.action === "send") return { uncertain: true, error: "Check history before retrying" };
    return { tasks: [] };
  });
  await using screen = await render(<Fixture bridge={bridge} />);
  await choose(/^Codex Cloud$/);
  const text = screen.getByRole("textbox", { name: "Cloud message" });
  const submit = screen.getByRole("button", { name: "Send to Codex Cloud" });
  await text.fill("Keep my prompt");
  await expect.element(screen.getByText("Workspace credits depleted")).toBeVisible();
  await expect.element(submit).toBeDisabled();
  blocked = false;
  await screen.getByRole("button", { name: "Refresh" }).click();
  await expect.element(submit).toBeEnabled();
  await text.click();
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByText("Check history before retrying")).toBeVisible();
  await expect.element(text).toHaveValue("Keep my prompt");
  await expect.element(submit).toBeDisabled();
  expect(bridge.mock.calls.filter(([input]) => input.action === "send")).toHaveLength(1);
});

it("uses the native ProviderModelPicker with docked effort and marks non-Cloud providers unavailable", async () => {
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "quota") {
      return {
        quota: "5h available",
        models: [
          {
            id: "gpt-6.3-astra",
            name: "GPT-6.3-Astra",
            efforts: ["low", "medium", "high"],
            defaultEffort: "low",
          },
          {
            id: "gpt-6.2-sol",
            name: "GPT-6.2-Sol",
            efforts: ["medium", "high"],
            defaultEffort: "medium",
          },
        ],
      };
    }
    if (input.action === "send") return { notice: "one" };
    return { tasks: [] };
  });
  await using screen = await render(<Fixture bridge={bridge} />);
  await choose(/^Codex Cloud$/);
  await screen.container
    .querySelector<HTMLButtonElement>('[data-chat-provider-model-picker="true"]')!
    .click();

  // Other main-app providers (e.g. Claude) appear on the rail and list their models as unavailable.
  await page.getByRole("button", { name: /Claude/ }).click();
  await expect.element(page.getByText(/Not available for Codex Cloud/)).toBeVisible();
  const claudeOption = page.getByRole("option", { name: /Claude Opus/ });
  await expect.element(claudeOption).toHaveAttribute("aria-disabled", "true");

  // Switch back to active Codex, pick GPT-6.2-Sol and High effort in the docked column.
  await page.getByRole("button", { name: /^Codex$/ }).click();
  await page.getByRole("option", { name: /GPT-6\.2-Sol/ }).click();
  await page.getByRole("radio", { name: "High" }).click();
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("textbox", { name: "Cloud message" }).fill("Use high effort");
  await screen.getByRole("button", { name: "Send to Codex Cloud" }).click();
  expect(bridge.mock.calls.filter(([input]) => input.action === "send")).toEqual([
    [
      {
        action: "send",
        profile: "default",
        text: "Use high effort",
        model: "gpt-6.2-sol",
        effort: "high",
      },
    ],
  ]);
});

it("shows signed-in VPS CLI accounts as active and unsigned VPS accounts as unavailable for Cloud", async () => {
  const revision = "b".repeat(40);
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "list")
      return { profiles: [{ id: "pilot", name: "VPS · example/pilot" }] };
    if (input.action === "head") return { revision };
    if (input.action === "send") return { notice: "Queued" };
    return {
      files: ["add.js"],
      maxFiles: 4,
      supportsOptions: true,
      accounts: [
        { name: "Work CLI", available: true },
        { name: "Exhausted CLI", available: false },
      ],
      models: [
        {
          id: "gpt-6.3-astra",
          name: "GPT-6.3-Astra",
          efforts: ["low", "high"],
          defaultEffort: "low",
        },
      ],
      tasks: [],
    };
  });
  await using screen = await render(<Fixture bridge={bridge} />);
  await choose(/VPS · example/);
  await screen.container
    .querySelector<HTMLButtonElement>('[data-chat-provider-model-picker="true"]')!
    .click();

  await page.getByRole("button", { name: /Exhausted CLI/ }).click();
  await expect
    .element(page.getByText(/Not signed in or limit reached on VPS · Unavailable for Cloud/))
    .toBeVisible();
  await page.getByRole("button", { name: /Claude/ }).click();
  await expect
    .element(page.getByText(/Not signed in on VPS · Unavailable for Cloud/))
    .toBeVisible();
  await page.getByRole("button", { name: /^Work CLI$/ }).click();
  await page.getByRole("radio", { name: "High" }).click();
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("textbox", { name: "Cloud message" }).fill("Run on Work CLI");
  await screen.getByRole("button", { name: "Get latest commit" }).click();
  await screen.getByRole("button", { name: "Queue on VPS" }).click();
  expect(bridge.mock.calls.filter(([input]) => input.action === "send")).toEqual([
    [
      expect.objectContaining({
        action: "send",
        profile: "pilot",
        text: "Run on Work CLI",
        model: "gpt-6.3-astra",
        effort: "high",
      }),
    ],
  ]);
});
