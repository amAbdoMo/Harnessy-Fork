import "~/index.css";
import type { HarnessyRequest, HarnessyResult } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { clearPendingVpsSelection, usePendingVpsSelection } from "../chat/useVpsCloudTasks";
import { SidebarVpsCloudSection } from "./SidebarVpsCloudSection";

function PendingSelectionProbe() {
  const pending = usePendingVpsSelection();
  return <output data-testid="pending">{pending ? JSON.stringify(pending) : "none"}</output>;
}

it("lists connected VPS Codex Cloud tasks in the Windows sidebar and dispatches selection", async () => {
  const bridge = vi.fn(async (input: HarnessyRequest): Promise<HarnessyResult> => {
    if (input.action === "list") {
      return {
        profiles: [
          { id: "default", name: "Codex Cloud", kind: "codex" },
          {
            id: "vps-pilot",
            name: "VPS · amAbdoMo/Harnessy-Cloud-Pilot",
            kind: "vps",
            repository: "amAbdoMo/Harnessy-Cloud-Pilot",
          },
        ],
      };
    }
    if (input.action === "sync" && input.profile === "vps-pilot") {
      return {
        repository: "amAbdoMo/Harnessy-Cloud-Pilot",
        files: ["add.js", "multiply.js"],
        tasks: [
          {
            id: "52243acf723947b2b0a3b936fae90913",
            title: "Fix add.js and multiply.js",
            status: "ready",
            created: Math.floor(Date.now() / 1000) - 60,
          },
        ],
      };
    }
    return { tasks: [] };
  });

  const previousBridge = window.desktopBridge;
  window.desktopBridge = {
    ...(previousBridge as NonNullable<typeof window.desktopBridge>),
    harnessyEnvironment: bridge,
  };
  const onSelectTask = vi.fn();

  try {
    await using screen = await render(
      <div>
        <ul>
          <SidebarVpsCloudSection onSelectTask={onSelectTask} />
        </ul>
        <PendingSelectionProbe />
      </div>,
    );

    await expect.element(screen.getByTestId("sidebar-vps-cloud-header")).toBeVisible();
    const row = screen.getByTestId("sidebar-vps-task-52243acf723947b2b0a3b936fae90913");
    await expect.element(row).toBeVisible();
    await expect.element(screen.getByText("Fix add.js and multiply.js")).toBeVisible();
    await expect.element(screen.getByText("Review changes · Harnessy-Cloud-Pilot")).toBeVisible();

    await row.click();
    expect(onSelectTask).toHaveBeenCalledTimes(1);
    const pendingText = await screen.getByTestId("pending").element().textContent;
    const parsed = JSON.parse(pendingText ?? "{}") as {
      profile?: { id: string; name: string };
      taskId?: string;
      nonce?: number;
    };
    expect(parsed.profile).toEqual({
      id: "vps-pilot",
      name: "VPS · amAbdoMo/Harnessy-Cloud-Pilot",
    });
    expect(parsed.taskId).toBe("52243acf723947b2b0a3b936fae90913");
    if (parsed.nonce) clearPendingVpsSelection(parsed.nonce);
  } finally {
    if (previousBridge === undefined) {
      delete window.desktopBridge;
    } else {
      window.desktopBridge = previousBridge;
    }
  }
});
