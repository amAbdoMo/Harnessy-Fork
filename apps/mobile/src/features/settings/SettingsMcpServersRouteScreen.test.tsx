import { EnvironmentId, type McpServerCheck, type McpServerConfig } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  TextInput: () => null,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessibilityState,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
    accessibilityState?: { expanded?: boolean };
    disabled?: boolean;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      aria-expanded={accessibilityState?.expanded}
      disabled={disabled}
      onClick={onPress}
    >
      {children}
    </button>
  ),
}));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: ({ label, onPress }: { label?: string; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: Children,
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: ({
    accessibilityLabel,
    value,
    onValueChange,
  }: {
    accessibilityLabel?: string;
    value: boolean;
    onValueChange: (next: boolean) => void;
  }) => (
    <input
      type="checkbox"
      aria-label={accessibilityLabel}
      checked={value}
      onChange={() => onValueChange(!value)}
    />
  ),
}));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));
vi.mock("./components/SettingsScreen", () => ({
  SettingsScreen: Children,
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [],
    selectedProjectKey: null,
    projectGroups: [],
  }),
}));
vi.mock("./useSettingsWriter", () => ({
  useSettingsWriter: () => vi.fn(),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    mcpServersCheck: {},
    mcpServersChecks: () => ({}),
  },
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(),
}));

import { MobileMcpCard } from "./SettingsMcpServersRouteScreen";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

const target = {
  environment: {
    environmentId: EnvironmentId.make("env-1"),
    label: "Desktop",
  },
  projectId: null,
} as unknown as ScopedMobileSettingsTarget;

const stdioServer: McpServerConfig = {
  enabled: true,
  transport: {
    type: "stdio",
    command: "npx",
    args: ["-y", "@automattic/mcp-wordpress-remote@latest"],
    env: [],
  },
};

const okCheck: McpServerCheck = {
  name: "coral_eland_847932_hostingersite_com",
  state: "ok",
  toolCount: 96,
  checkedAt: "2026-12-05T18:00:00.000Z",
};

describe("MobileMcpCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderCard = (overrides?: Partial<React.ComponentProps<typeof MobileMcpCard>>) => {
    act(() => {
      root.render(
        <MobileMcpCard
          target={target}
          name="coral_eland_847932_hostingersite_com"
          server={stdioServer}
          result={okCheck}
          testing={false}
          canTest
          canEdit
          canToggle
          onEdit={vi.fn()}
          onToggle={vi.fn()}
          onTest={vi.fn()}
          onRemove={vi.fn()}
          {...overrides}
        />,
      );
    });
  };

  it("starts collapsed and expands to reveal details without repeating the server name badge", () => {
    const onTest = vi.fn();
    renderCard({ onTest });

    const headerButton = container.querySelector(
      'button[aria-label="coral_eland_847932_hostingersite_com"]',
    ) as HTMLButtonElement | null;
    expect(headerButton).not.toBeNull();
    expect(headerButton?.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("Connected");
    expect(container.textContent).toContain("96 tools");
    expect(container.textContent).not.toContain("npx -y @automattic/mcp-wordpress-remote@latest");
    expect(container.textContent).not.toContain("Test connection");

    act(() => headerButton?.click());

    expect(headerButton?.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("npx -y @automattic/mcp-wordpress-remote@latest");
    expect(container.textContent).toContain("Test connection");
    expect(container.textContent).toContain("Edit");
    expect(container.textContent).toContain("Remove");
    // Title equals server ID, so the ID should only appear once (in the header, not as a duplicate badge).
    expect(container.textContent?.match(/coral_eland_847932_hostingersite_com/g)?.length).toBe(1);

    const testButton = container.querySelector(
      'button[aria-label="Test connection"]',
    ) as HTMLButtonElement | null;
    act(() => testButton?.click());
    expect(onTest).toHaveBeenCalledTimes(1);

    // Collapsing again hides the expanded details.
    act(() => headerButton?.click());
    expect(headerButton?.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("Test connection");
  });

  it("shows the server ID badge when a custom label differs from the ID", () => {
    renderCard({
      server: { ...stdioServer, label: "WordPress Site" },
    });

    const headerButton = container.querySelector(
      'button[aria-label="WordPress Site"]',
    ) as HTMLButtonElement | null;
    act(() => headerButton?.click());

    expect(container.textContent).toContain("WordPress Site");
    expect(container.textContent).toContain("coral_eland_847932_hostingersite_com");
  });

  it("peeks an error message while collapsed and expands when tapped", () => {
    renderCard({
      result: {
        name: "coral_eland_847932_hostingersite_com",
        state: "error",
        message: "Connection refused",
        checkedAt: "2026-12-05T18:00:00.000Z",
      },
    });

    expect(container.textContent).toContain("Connection refused");
    expect(container.textContent).not.toContain("Test connection");

    const buttons = container.querySelectorAll(
      'button[aria-label="coral_eland_847932_hostingersite_com"]',
    );
    expect(buttons.length).toBe(2);
    act(() => (buttons[1] as HTMLButtonElement).click());

    expect(container.textContent).toContain("Test connection");
    expect(container.textContent).toContain("Connection refused");
  });
});
