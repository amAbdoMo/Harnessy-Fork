import "~/index.css";
import type { HarnessyRequest, HarnessyResult, ThreadToolOverrides } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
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
