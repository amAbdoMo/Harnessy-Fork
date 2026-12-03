import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter } from "./SidebarChrome";

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useIssuesSupported: () => true,
  usePullRequestsSupported: () => true,
}));

it("keeps Issues and Usage in the sidebar without a dedicated pull requests button", async () => {
  const footer = { environmentId: null, currentInstanceId: null, currentModel: null };
  await using screen = await render(
    <SidebarProvider>
      <SidebarChromeFooter {...footer} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "Issues", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Usage", exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: "Pull requests", exact: true }).query()).toBeNull();
});
