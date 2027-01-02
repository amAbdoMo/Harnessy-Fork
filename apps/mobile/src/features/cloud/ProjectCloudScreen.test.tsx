import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CloudProject } from "./projectGateway";

const mocks = vi.hoisted(() => ({
  navigation: {
    goBack: vi.fn(),
    getState: vi.fn<() => { index: number; routes: Array<{ name: string }> }>(),
  },
  startNewTask: vi.fn(),
  savedProject: vi.fn<() => Promise<string | null>>(),
  syncProject: vi.fn<(token: string) => Promise<CloudProject>>(),
  queueTask: vi.fn(),
  rememberRepository: vi.fn(async () => {}),
  forgetProject: vi.fn(async () => {}),
  cancelTask: vi.fn(),
  reviewPatch: vi.fn(),
  loadPatch: vi.fn(),
  connectProject: vi.fn(),
  voiceStart: vi.fn(),
  voiceStop: vi.fn(),
  voiceCancel: vi.fn(),
  voiceQueueSend: vi.fn(),
  compactEditorOptions: [] as Array<{ minHeight?: number } | undefined>,
  inlineControls: [] as Array<{
    label: string;
    accessibilityLabel?: string;
    className?: string;
    onPress?: () => void;
  }>,
  editors: [] as Array<{
    value: string;
    style?: { height?: number; flex?: number };
    onChangeText: (text: string) => void;
    onSubmit?: () => void;
  }>,
  dictationButtons: [] as Array<{
    className?: string;
    disabled?: boolean;
    onStart: () => void;
  }>,
  actionButtons: [] as Array<{
    accessibilityLabel: string;
    className?: string;
    disabled?: boolean;
    onPress: () => void;
  }>,
  destinationProps: null as null | {
    value: string;
    onSelect: (value: "local" | "cloud" | "abdo_mohamed" | "dev_abdom_me") => void;
  },
  appBarTitle: "",
}));

vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => {} }),
  },
  Keyboard: { dismiss: vi.fn() },
  Linking: { openSettings: vi.fn(), openURL: vi.fn() },
  Platform: { OS: "android" },
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      aria-label={accessibilityLabel}
      disabled={disabled}
      onClick={() => onPress?.()}
    >
      {children}
    </button>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: true, canAskAgain: true }, vi.fn()],
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => mocks.navigation,
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (text: string) => text,
  useMessages: () => (text: string) => text,
}));
vi.mock("../settings/appearance/useScaledTextRole", () => ({
  useComposerTextRole: () => ({ fontSize: 16, lineHeight: 22 }),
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
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ startNewTask: mocks.startNewTask }),
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => {},
}));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
}));
vi.mock("../voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({
    isAvailable: true,
    state: { phase: "idle", error: null, errorAction: null },
    audioLevels: { value: [] },
    elapsedSeconds: 0,
    draftHadText: false,
    isBusy: false,
    freezesEditor: false,
    blocksSubmission: false,
    start: mocks.voiceStart,
    stop: mocks.voiceStop,
    cancel: mocks.voiceCancel,
    discard: vi.fn(),
    sendPending: false,
    queueSend: mocks.voiceQueueSend,
  }),
}));
vi.mock("../voice-input/voiceInputPresentation", () => ({
  resolveVoiceComposerPresentation: () => ({ statusLabel: null }),
}));
vi.mock("../voice-input/ComposerDictationControl", () => ({
  ComposerDictationButton: (props: {
    className?: string;
    disabled?: boolean;
    onStart: () => void;
  }) => {
    mocks.dictationButtons.push(props);
    return (
      <button
        type="button"
        aria-label="Start dictation"
        disabled={props.disabled}
        onClick={props.onStart}
      >
        Start dictation
      </button>
    );
  },
  ComposerDictationError: () => null,
  ComposerDictationLevelPill: () => null,
  VoiceWaveform: () => null,
}));
vi.mock("../../components/ComposerEditor", () => ({
  ComposerEditor: (props: {
    value: string;
    style?: { height?: number; flex?: number };
    onChangeText: (text: string) => void;
    onSubmit?: () => void;
  }) => {
    mocks.editors.push(props);
    return (
      <textarea
        data-testid="cloud-editor"
        value={props.value}
        onChange={(event) => props.onChangeText(event.target.value)}
      />
    );
  },
}));
vi.mock("../../components/ComposerSurface", () => ({
  COMPOSER_BOTTOM_GUTTER: 6,
  INLINE_EDITOR_MIN_WIDTH: "40%",
  ComposerSurface: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useComposerChrome: () => ({
    usesLargeControls: false,
    borderRadius: 27,
    paddingVertical: 2,
    controlSize: "regular",
  }),
  useComposerBottomInset: () => 12,
  useComposerTextStyle: (role: { fontSize: number; lineHeight: number }) => role,
  useCompactComposerEditor: (
    _text: { fontSize: number; lineHeight: number },
    _value: string,
    _animate: boolean,
    options?: { minHeight?: number },
  ) => {
    mocks.compactEditorOptions.push(options);
    return {
      isExpanded: false,
      containerStyle: { height: options?.minHeight ?? 44 },
      toolbarControlsEntering: undefined,
      editorStyle: { height: options?.minHeight ?? 44 },
      onRowLayout: () => {},
      onEditorLayout: () => {},
      editorProps: {
        singleLineCentered: true,
        scrollEnabled: true,
        contentInsetVertical: 6,
        onContentSizeChange: () => {},
        style: { height: options?.minHeight ?? 44 },
      },
    };
  },
}));
vi.mock("../../components/ComposerToolbar", () => ({
  ComposerInlineControl: (props: {
    label: string;
    accessibilityLabel?: string;
    className?: string;
    onPress?: () => void;
  }) => {
    mocks.inlineControls.push(props);
    return (
      <button
        type="button"
        aria-label={props.accessibilityLabel ?? props.label}
        onClick={() => props.onPress?.()}
      >
        {props.label}
      </button>
    );
  },
  ComposerActionButton: (props: {
    accessibilityLabel: string;
    className?: string;
    disabled?: boolean;
    onPress: () => void;
  }) => {
    mocks.actionButtons.push(props);
    return (
      <button
        type="button"
        aria-label={props.accessibilityLabel}
        disabled={props.disabled}
        onClick={props.onPress}
      >
        {props.accessibilityLabel}
      </button>
    );
  },
}));
vi.mock("./DestinationMenu", () => ({
  DestinationMenu: (props: {
    value: string;
    onSelect: (value: "local" | "cloud" | "abdo_mohamed" | "dev_abdom_me") => void;
  }) => {
    mocks.destinationProps = props;
    return (
      <button type="button" onClick={() => props.onSelect("local")}>
        Destination:{props.value}
      </button>
    );
  },
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ title }: { title: string }) => {
    mocks.appBarTitle = title;
    return <header data-testid="appbar">{title}</header>;
  },
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  AppTextInput: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  getRandomBytes: (n: number) => new Uint8Array(n),
  digestStringAsync: vi.fn(),
}));
vi.mock("./projectGateway", async () => {
  const actual = await vi.importActual<typeof import("./projectGateway")>("./projectGateway");
  return {
    ...actual,
    savedProject: mocks.savedProject,
    syncProject: mocks.syncProject,
    queueTask: mocks.queueTask,
    rememberRepository: mocks.rememberRepository,
    forgetProject: mocks.forgetProject,
    cancelTask: mocks.cancelTask,
    reviewPatch: mocks.reviewPatch,
    loadPatch: mocks.loadPatch,
    connectProject: mocks.connectProject,
  };
});

import { subscribeCloudHistoryInvalidation } from "./cloudHistory";
import { GatewayError } from "./projectGateway";
import { CloudConversation, ProjectCloudScreen, type CloudDraft } from "./ProjectCloudScreen";

const token = "hc_" + "a".repeat(43);
const project: CloudProject = {
  repository: "owner/pilot",
  files: ["add.js"],
  max_files: 8,
  models: [
    {
      id: "gpt-6.3-astra",
      name: "GPT-6.3-Astra",
      efforts: ["low", "medium", "high"],
      default_effort: "low",
    },
  ],
  tasks: [
    {
      id: "a".repeat(32),
      title: "Existing task",
      path: "add.js",
      revision: "1".repeat(40),
      status: "ready",
      decision: null,
      patch_sha256: null,
      account: null,
      reason: null,
      pr_number: null,
      created: 1700000000,
    },
  ],
};

function clickButton(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll("button")].find(
    (el) => el.textContent === text || el.getAttribute("aria-label") === text,
  );
  expect(button, `button "${text}" should exist`).toBeTruthy();
  button!.click();
}

describe("ProjectCloudScreen and CloudConversation", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.navigation.goBack.mockReset();
    mocks.navigation.getState.mockReset();
    mocks.navigation.getState.mockReturnValue({
      index: 1,
      routes: [{ name: "Home" }, { name: "ProjectCloud" }],
    });
    mocks.startNewTask.mockReset();
    mocks.savedProject.mockReset();
    mocks.syncProject.mockReset();
    mocks.queueTask.mockReset();
    mocks.voiceStart.mockReset();
    mocks.voiceStop.mockReset();
    mocks.voiceCancel.mockReset();
    mocks.voiceQueueSend.mockReset();
    mocks.compactEditorOptions.length = 0;
    mocks.inlineControls.length = 0;
    mocks.editors.length = 0;
    mocks.dictationButtons.length = 0;
    mocks.actionButtons.length = 0;
    mocks.destinationProps = null;
    mocks.appBarTitle = "";
    mocks.savedProject.mockResolvedValue(token);
    mocks.syncProject.mockResolvedValue(project);
  });

  it("turns ambiguous submit into a non-sendable result that stays locked across refresh until explicit New thread", async () => {
    mocks.queueTask.mockRejectedValueOnce(new GatewayError({ message: "offline" }));
    const onLeave = vi.fn<(draft: CloudDraft | undefined) => void>();
    const invalidated = vi.fn();
    const unsubscribe = subscribeCloudHistoryInvalidation(invalidated);

    const container = document.createElement("div");
    const root = createRoot(container);
    using _cleanup = {
      [Symbol.dispose]: () => {
        unsubscribe();
        act(() => root.unmount());
      },
    };

    await act(async () => {
      root.render(
        <CloudConversation
          initialDraft={{
            text: "Ship build 41",
            account: "",
            selection: ["add.js"],
            repository: project.repository,
          }}
          onLeave={onLeave}
          servers={{}}
          onSelect={vi.fn()}
        />,
      );
    });

    await vi.waitFor(() => expect(container.textContent).toContain("What should we work on?"));

    // Trigger ambiguous submit failure.
    await act(async () => {
      clickButton(container, "Send message");
    });

    expect(mocks.queueTask).toHaveBeenCalledTimes(1);
    // Parent draft cleared and Chats invalidated.
    expect(onLeave).toHaveBeenLastCalledWith(undefined);
    expect(invalidated).toHaveBeenCalled();
    // Non-sendable result displays prompt + uncertain notice directing to Chats, no editor/send button.
    expect(container.textContent).toContain("Ship build 41");
    expect(container.textContent).toContain("Delivery uncertain");
    expect(container.textContent).toContain("Chats");
    expect(container.textContent).toContain(
      "Delivery is uncertain. Check task history before sending again.",
    );
    expect(container.querySelector('[data-testid="cloud-editor"]')).toBeNull();

    // Refreshing must NOT unlock the composer or allow re-sending with a fresh request ID.
    await act(async () => {
      clickButton(container, "Refresh tasks");
    });
    expect(container.querySelector('[data-testid="cloud-editor"]')).toBeNull();
    expect(container.textContent).toContain("Ship build 41");
    expect(container.textContent).toContain("Delivery uncertain");
    expect(mocks.queueTask).toHaveBeenCalledTimes(1);

    // Explicit New thread resets to a fresh empty composer.
    await act(async () => {
      clickButton(container, "New thread");
    });
    const editor = container.querySelector('[data-testid="cloud-editor"]') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    expect(editor.value).toBe("");
    expect(mocks.queueTask).toHaveBeenCalledTimes(1);
  });

  it("preserves draft on pre-send failures without auto-replaying", async () => {
    mocks.queueTask.mockRejectedValueOnce(new GatewayError({ message: "headOffline" }));
    const onLeave = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(
        <CloudConversation
          initialDraft={{
            text: "Keep this prompt",
            account: "",
            selection: ["add.js"],
            repository: project.repository,
          }}
          onLeave={onLeave}
          servers={{}}
          onSelect={vi.fn()}
        />,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("What should we work on?"));

    await act(async () => {
      clickButton(container, "Send message");
    });

    expect(mocks.queueTask).toHaveBeenCalledTimes(1);
    expect(onLeave).not.toHaveBeenCalled();
    const editor = container.querySelector('[data-testid="cloud-editor"]') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    expect(editor.value).toBe("Keep this prompt");
    expect(container.textContent).toContain(
      "Could not reach the project. Check your connection and refresh.",
    );
  });

  it("enforces at least 48dp touch targets on empty cloud draft controls, voice button, model picker, and editor", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(<CloudConversation servers={{}} onSelect={vi.fn()} />);
    });
    await vi.waitFor(() => expect(container.textContent).toContain("What should we work on?"));

    const projectControl = mocks.inlineControls.find((c) => c.label === "pilot");
    expect(projectControl?.className).toContain("h-[48px]");
    expect(projectControl?.className).toContain("min-w-[48px]");

    const modelControl = mocks.inlineControls.find((c) =>
      c.accessibilityLabel?.includes("Model and reasoning settings"),
    );
    expect(modelControl?.className).toContain("h-[48px]");
    expect(modelControl?.className).toContain("min-w-[48px]");

    expect(mocks.compactEditorOptions.at(-1)?.minHeight).toBeGreaterThanOrEqual(48);
    const editor = mocks.editors.at(-1);
    expect(editor?.style?.height).toBeGreaterThanOrEqual(48);

    const dictationButton = mocks.dictationButtons.at(-1);
    expect(dictationButton?.className).toContain("size-[48px]");

    const sendButton = mocks.actionButtons.at(-1);
    expect(sendButton?.className).toContain("size-[48px]");
  });

  it("lets the user start voice dictation and select a Codex model and reasoning effort before sending", async () => {
    mocks.queueTask.mockResolvedValueOnce({ id: "b".repeat(32) });
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(
        <CloudConversation
          initialDraft={{
            text: "Use chosen model",
            account: "",
            selection: ["add.js"],
            repository: project.repository,
          }}
          servers={{}}
          onSelect={vi.fn()}
        />,
      );
    });
    await vi.waitFor(() => expect(container.textContent).toContain("What should we work on?"));

    await act(async () => {
      clickButton(container, "Start dictation");
    });
    expect(mocks.voiceStart).toHaveBeenCalledTimes(1);

    // Open model & reasoning picker sheet and pick GPT-6.3-Astra + High.
    const modelTrigger = [...container.querySelectorAll("button")].find((el) =>
      el.getAttribute("aria-label")?.includes("Model and reasoning settings"),
    );
    expect(modelTrigger).toBeTruthy();
    await act(async () => {
      modelTrigger!.click();
    });
    expect(container.querySelector('[data-testid="cloud-model-picker-sheet"]')).not.toBeNull();

    await act(async () => {
      clickButton(container, "GPT-6.3-Astra");
      clickButton(container, "High");
      clickButton(container, "Done");
    });

    await act(async () => {
      clickButton(container, "Send message");
    });

    expect(mocks.queueTask).toHaveBeenCalledWith(token, ["add.js"], "Use chosen model", "", {
      model: "gpt-6.3-astra",
      effort: "high",
    });
  });

  it("handles standalone ProjectCloudScreen with missing route params, title reset on New thread, and Local routing", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    // Missing route.params must not crash.
    await act(async () => {
      root.render(
        <ProjectCloudScreen
          route={{ key: "pc-1", name: "ProjectCloud", params: undefined } as never}
        />,
      );
    });
    await vi.waitFor(() => expect(mocks.appBarTitle).toBe("New thread"));

    // Selecting Local when previous route is Home opens regular new thread flow.
    await act(async () => {
      mocks.destinationProps?.onSelect("local");
    });
    expect(mocks.startNewTask).toHaveBeenCalledTimes(1);
    expect(mocks.navigation.goBack).not.toHaveBeenCalled();

    // Selecting Local when previous route is NewTaskProject goes back to project chooser.
    mocks.navigation.getState.mockReturnValue({
      index: 2,
      routes: [{ name: "Home" }, { name: "NewTaskProject" }, { name: "ProjectCloud" }],
    });
    await act(async () => {
      mocks.destinationProps?.onSelect("local");
    });
    expect(mocks.navigation.goBack).toHaveBeenCalledTimes(1);
    expect(mocks.startNewTask).toHaveBeenCalledTimes(1);

    // Opening a task sets repo title, then tapping New thread resets title to "New thread".
    await act(async () => {
      root.render(
        <ProjectCloudScreen
          route={
            {
              key: "pc-1",
              name: "ProjectCloud",
              params: { taskId: project.tasks[0]!.id, repository: project.repository },
            } as never
          }
        />,
      );
    });
    expect(mocks.appBarTitle).toBe("pilot");

    await act(async () => {
      clickButton(container, "New thread");
    });
    expect(mocks.appBarTitle).toBe("New thread");
  });
});
