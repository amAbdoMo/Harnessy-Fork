import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <button type="button" onClick={() => onPress?.()}>
      {children}
    </button>
  ),
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/NewThreadButton", () => ({
  NewThreadButton: ({ onPress }: { onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      New thread
    </button>
  ),
}));
vi.mock("../../components/ui/FloatingActionButton", () => ({
  FloatingActionButton: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({
    title,
    detail,
    action,
  }: {
    title: string;
    detail: string;
    action?: ReactNode;
  }) => (
    <div>
      <h1>{title}</h1>
      <p>{detail}</p>
      {action}
    </div>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));

import { WorkspaceEmptyDetail } from "./WorkspaceEmptyDetail";

describe("WorkspaceEmptyDetail Android no-PC Cloud access", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it("shows secondary Codex Cloud action alongside Add environment when no PC is paired", () => {
    const onAddConnection = vi.fn();
    const onOpenCloud = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() => {
      root.render(
        <WorkspaceEmptyDetail onAddConnection={onAddConnection} onOpenCloud={onOpenCloud} />,
      );
    });

    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Add environment", "Codex Cloud"]);
    act(() => {
      buttons[1]!.click();
    });
    expect(onOpenCloud).toHaveBeenCalledTimes(1);
    expect(onAddConnection).not.toHaveBeenCalled();
  });

  it("leaves paired empty detail flow unchanged when an environment is paired", () => {
    const onStartNewTask = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() => {
      root.render(<WorkspaceEmptyDetail onStartNewTask={onStartNewTask} />);
    });

    const buttons = [...container.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["New thread"]);
  });
});
