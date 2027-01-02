import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
    accessibilityRole,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
    accessibilityRole?: string;
  }) => (
    <button
      type="button"
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={() => onPress?.()}
    >
      {children}
    </button>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  View: ({
    children,
    testID,
    style,
    onLayout,
  }: {
    children?: ReactNode;
    testID?: string;
    style?: Record<string, unknown>;
    onLayout?: () => void;
  }) => (
    <div
      data-testid={testID}
      data-style={style ? JSON.stringify(style) : undefined}
      ref={(node) => {
        if (node && onLayout && !node.dataset.laidOut) {
          node.dataset.laidOut = "1";
          onLayout();
        }
      }}
    >
      {children}
    </div>
  ),
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector({ isVisible: false, height: 0 }),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (text: string) => text,
}));
vi.mock("../../components/ComposerToolbar", () => ({
  ComposerInlineControl: ({ label }: { label: string }) => <span>{label}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => {},
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeAppearance: "dark",
    themeVariables: {
      "--color-foreground": "#ededed",
      "--color-card-alt": "#111111",
    },
  }),
}));

import { DestinationMenu } from "./DestinationMenu";

describe("DestinationMenu", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it("opens an elevated bordered popup card over dark themes and selects destinations", async () => {
    const onSelect = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(
        <DestinationMenu
          value="cloud"
          disabled={false}
          servers={{ dev_abdom_me: { enabled: true }, abdo_mohamed: { enabled: true } }}
          onSelect={onSelect}
        />,
      );
    });

    expect(container.querySelector('[data-testid="destination-menu-popup"]')).toBeNull();

    const trigger = container.querySelector(
      'button[aria-label="Codex Cloud"]',
    ) as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
    });

    const popup = container.querySelector('[data-testid="destination-menu-popup"]') as HTMLElement;
    expect(popup).not.toBeNull();
    const style = JSON.parse(popup.getAttribute("data-style") ?? "{}") as {
      backgroundColor?: string;
      borderWidth?: number;
      borderColor?: string;
      borderRadius?: number;
    };
    expect(style.backgroundColor).toBeTruthy();
    expect(style.backgroundColor).not.toBe("#111111");
    expect(style.borderWidth).toBe(1);
    expect(style.borderColor).toBeTruthy();
    expect(style.borderRadius).toBe(14);

    expect(container.textContent).toContain("Local");
    expect(container.textContent).toContain("WordPress · Dev");
    expect(container.textContent).toContain("WordPress · Live");
    expect(container.textContent).toContain("Codex Cloud");

    const localItem = container.querySelector(
      'button[role="menuitem"][aria-label="Local"]',
    ) as HTMLButtonElement | null;
    expect(localItem).not.toBeNull();
    await act(async () => {
      localItem!.click();
    });

    expect(onSelect).toHaveBeenCalledWith("local");
    expect(container.querySelector('[data-testid="destination-menu-popup"]')).toBeNull();
  });
});
