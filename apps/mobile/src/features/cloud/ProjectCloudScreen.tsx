import { useAtomValue } from "@effect/atom-react";
import { ProviderDriverKind } from "@t3tools/contracts";
import { CameraView, useCameraPermissions } from "expo-camera";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import {
  StackActions,
  type StaticScreenProps,
  useIsFocused,
  useNavigation,
} from "@react-navigation/native";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Linking, Platform, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";

import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorSelection,
} from "../../components/ComposerEditor";
import { ComposerModelControl } from "../../components/ComposerModelControl";
import {
  COMPOSER_BOTTOM_GUTTER,
  ComposerSurface,
  INLINE_EDITOR_MIN_WIDTH,
  useCompactComposerEditor,
  useComposerBottomInset,
  useComposerChrome,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { environmentServerConfigsAtom } from "../../state/server";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  VoiceWaveform,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import {
  setCloudComposerSettingsSnapshot,
  type CloudComposerSettingsSnapshot,
} from "./cloudComposerSession";
import { invalidateCloudHistory, isRunning } from "./cloudHistory";
import { buildCloudModelCatalog, resolveCloudEffortFromOptions } from "./cloudModelCatalog";
import { DestinationMenu } from "./DestinationMenu";
import type { Site } from "./destinations";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  cancelTask,
  connectProject,
  forgetProject,
  isGatewayError,
  initialSelection,
  invitationCode,
  rememberRepository,
  loadPatch,
  queueTask,
  reviewPatch,
  savedProject,
  syncProject,
  type CloudPatch,
  type CloudProject,
  type CloudTask,
} from "./projectGateway";

const HEADING_PROJECT_SLOT = "\uE000";
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function GroupedOptionRow({
  label,
  description,
  checked,
  disabled,
  isLast,
  onPress,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  isLast: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      className={
        isLast
          ? "min-h-[56px] flex-row items-center gap-3 bg-grouped-card px-4 py-3 active:bg-subtle"
          : "min-h-[56px] flex-row items-center gap-3 border-b border-border-subtle bg-grouped-card px-4 py-3 active:bg-subtle"
      }
    >
      <View className={disabled ? "min-w-0 flex-1 gap-0.5 opacity-50" : "min-w-0 flex-1 gap-0.5"}>
        <Text className="text-base font-t3-medium text-foreground">{label}</Text>
        {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
      </View>
      {checked ? (
        <SymbolView
          name="checkmark"
          size={16}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="semibold"
        />
      ) : null}
    </Pressable>
  );
}

export function ProjectCloudScreen({
  route,
}: StaticScreenProps<{ taskId?: string; repository?: string } | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const routeTaskId = route.params?.taskId;
  const routeRepository = route.params?.repository;
  const [routeSnapshot, setRouteSnapshot] = useState({
    taskId: routeTaskId,
    repository: routeRepository,
  });
  const [activeTask, setActiveTask] = useState<{
    taskId: string | undefined;
    repository: string | undefined;
  }>({ taskId: routeTaskId, repository: routeRepository });
  if (routeSnapshot.taskId !== routeTaskId || routeSnapshot.repository !== routeRepository) {
    setRouteSnapshot({ taskId: routeTaskId, repository: routeRepository });
    setActiveTask({ taskId: routeTaskId, repository: routeRepository });
  }
  const back = () => navigation.goBack();
  const handleSelect = (value: Site | "local" | "cloud") => {
    if (value === "cloud") return;
    const state = navigation.getState();
    const previous = state && state.index > 0 ? state.routes[state.index - 1] : undefined;
    if (previous?.name === "NewTaskProject") {
      back();
      return;
    }
    startNewTask();
  };
  return (
    <View className="flex-1">
      <AppBar
        title={
          activeTask.taskId
            ? (activeTask.repository?.split("/").at(-1) ?? gt("Codex Cloud"))
            : gt("New thread")
        }
        onBack={back}
      />
      <ScreenContent surface="canvas">
        <CloudConversation
          taskId={routeTaskId}
          repository={routeRepository}
          servers={{}}
          onSelect={handleSelect}
          onTaskChange={(taskId, repository) =>
            setActiveTask({ taskId, repository: repository ?? activeTask.repository })
          }
        />
      </ScreenContent>
    </View>
  );
}

export type CloudDraft = {
  text: string;
  account: string;
  model?: string;
  effort?: string;
  selection: string[] | undefined;
  repository: string;
};

export function CloudConversation(props: {
  initialDraft?: CloudDraft | undefined;
  onLeave?: (draft: CloudDraft | undefined) => void;
  onTaskChange?: (taskId: string | undefined, repository?: string) => void;
  taskId?: string;
  repository?: string;
  servers: Readonly<Record<string, { enabled: boolean }>>;
  onSelect: (value: Site | "local" | "cloud") => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const [id, setId] = useState(props.taskId);
  const [routeTaskId, setRouteTaskId] = useState(props.taskId);
  const [sent, setSent] = useState("");
  const [uncertainSubmit, setUncertainSubmit] = useState<string | null>(null);
  const [patch, setPatch] = useState<CloudPatch>();
  if (routeTaskId !== props.taskId) {
    setRouteTaskId(props.taskId);
    setId(props.taskId);
    setSent("");
    setUncertainSubmit(null);
    setPatch(undefined);
  }
  const chrome = useComposerChrome();
  const bottomInset = useComposerBottomInset();
  const bodyText = useComposerTextRole();
  const textStyle = useComposerTextStyle(bodyText);
  const firstLineHeight = Math.ceil(bodyText.lineHeight);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [project, setProject] = useState<CloudProject>();
  const [selection, setSelection] = useState(props.initialDraft?.selection);
  const paths = selection ?? (project ? initialSelection(project) : []);
  const [options, setOptions] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [, requestCamera] = useCameraPermissions();
  const focused = useIsFocused();
  const [account, setAccount] = useState(props.initialDraft?.account ?? "");
  const [model, setModel] = useState(props.initialDraft?.model ?? "");
  const [effort, setEffort] = useState(props.initialDraft?.effort ?? "");
  const [draft, setDraft] = useState(props.initialDraft?.text ?? "");
  const latestDraft = useRef(draft);
  const changeDraft = (next: string) => {
    latestDraft.current = next;
    setDraft(next);
  };
  const [editorSelection, setEditorSelection] = useState<ComposerEditorSelection>({
    start: draft.length,
    end: draft.length,
  });
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const uncertainNotice = gt("Delivery is uncertain. Check task history before sending again.");

  const chat = !id && !uncertainSubmit && !options && !scanning;
  const repo = project?.repository.split("/").at(-1);
  const blocked = busy || uncertain;
  const accountReady =
    !account || project?.accounts?.some((a) => a.name === account && a.available !== false);

  const cloudCatalog = project
    ? buildCloudModelCatalog({
        project,
        serverConfigs,
        selectedAccount: account,
        selectedModel: model,
        selectedEffort: effort,
        resolve: messages,
      })
    : null;
  const supportsOptions = cloudCatalog?.supportsOptions ?? false;
  const effectiveEffort = cloudCatalog?.effectiveEffort ?? "";

  const buildSettingsSnapshot = (): CloudComposerSettingsSnapshot | null => {
    if (!cloudCatalog) return null;
    return {
      providerGroups: cloudCatalog.providerGroups,
      selectedModel: cloudCatalog.selectedModelSelection,
      prompt: draft,
      optionDescriptors: cloudCatalog.optionDescriptors,
      onPromptChange: changeDraft,
      onSelectModel: (option) => {
        const nextAccount = cloudCatalog.accountForInstanceId(option.selection.instanceId);
        if (project?.accounts?.length) {
          setAccount(nextAccount);
        }
        const nextModel = option.selection.model;
        setModel(nextModel);
        const pickedEntry = cloudCatalog.availableModels.find((entry) => entry.id === nextModel);
        if (effort && pickedEntry && !pickedEntry.efforts.includes(effort)) {
          setEffort("");
        }
      },
      onUpdateOptionSelections: (selections) => {
        const nextEffort = resolveCloudEffortFromOptions(selections);
        setEffort(nextEffort);
        if (nextEffort && cloudCatalog.effectiveModelId) {
          setModel((current) => current || cloudCatalog.effectiveModelId);
        }
      },
    };
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the native ThreadSettings sheet route synchronized with live Cloud composer state
  useEffect(() => {
    const snapshot = buildSettingsSnapshot();
    if (snapshot) {
      setCloudComposerSettingsSnapshot(snapshot);
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the shared Cloud ThreadSettings snapshot when the Cloud conversation unmounts
  useEffect(
    () => () => {
      setCloudComposerSettingsSnapshot(null);
    },
    [],
  );

  const compactEditor = useCompactComposerEditor(
    bodyText,
    draft,
    Platform.OS === "ios" && isFocused,
    { minHeight: 48 },
  );

  const voiceInput = useVoiceInputController({
    ownerKey: "harnessy-cloud:draft",
    label: repo ?? gt("Codex Cloud"),
    readDraftMessage: () => latestDraft.current,
    selection: editorSelection,
    disabled: blocked || !project || !chat,
    hidden: !focused || !project || !chat,
    onChangeDraftMessage: changeDraft,
    onChangeSelection: setEditorSelection,
  });
  const voicePresentation = resolveVoiceComposerPresentation(voiceInput.state, messages);
  const isRecordingDictation = voiceInput.state.phase === "recording";
  const isSubmissionLocked = blocked || voiceInput.blocksSubmission;
  const dictationCoversDraft =
    !voiceInput.draftHadText &&
    (isRecordingDictation ||
      voiceInput.state.phase === "transcribing" ||
      voiceInput.state.phase === "post-processing");
  const dictationLevelFloats =
    voiceInput.draftHadText && (isRecordingDictation || voiceInput.state.phase === "transcribing");

  const canSendAfterDictation = Boolean(project && paths.length && !blocked && accountReady);
  const canSend = canSendAfterDictation && draft.trim().length > 0 && !voiceInput.blocksSubmission;
  const canTapSend = isRecordingDictation
    ? canSendAfterDictation && !voiceInput.sendPending
    : canSend;

  async function run(
    action: () => Promise<void>,
    writeOrOptions: boolean | { write?: boolean; onUncertain?: () => void } = false,
  ) {
    const write =
      typeof writeOrOptions === "boolean" ? writeOrOptions : Boolean(writeOrOptions.write);
    const onUncertain =
      typeof writeOrOptions === "boolean" ? undefined : writeOrOptions.onUncertain;
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action().finally(() => {
        lock.current = false;
        setBusy(false);
      });
    } catch (error) {
      const reason = isGatewayError(error) ? error.message : "";
      if (reason === "auth")
        setNotice(gt("Access denied. Disconnect and use a fresh project invitation."));
      else if (reason === "instruction") setNotice(gt("Shorten the task to 4,096 bytes or less."));
      else if (reason === "changed")
        setNotice(gt("The patch could not be verified. Refresh and reopen it."));
      else if (reason === "rejected")
        setNotice(
          gt("The gateway declined this request. Refresh and check the project and commit."),
        );
      else if (reason === "headOffline")
        setNotice(gt("Could not reach the project. Check your connection and refresh."));
      else if (write) {
        setUncertain(true);
        onUncertain?.();
        setNotice(uncertainNotice);
      } else setNotice(gt("Could not reach the project. Check your connection and refresh."));
    }
  }

  async function refresh(key: string) {
    const data = await syncProject(key);
    if (props.initialDraft && !project && props.initialDraft.repository !== data.repository) {
      changeDraft("");
      setAccount("");
      setModel("");
      setEffort("");
      setSelection(undefined);
      props.onLeave?.(undefined);
    }
    setProject(data);
    setUncertain(false);
    setPatch(undefined);
    setSelection((current) => current?.filter((path) => data.files.includes(path)));
    await rememberRepository(data.repository).catch(() => {});
  }
  function restore() {
    void run(async () => {
      const key = await savedProject();
      if (key) {
        setToken(key);
        await refresh(key);
        invalidateCloudHistory();
      }
    });
  }

  const onOpen = useEffectEvent((key: string | null) => {
    if (key) {
      setToken(key);
      void run(() => refresh(key));
    } else setBusy(false);
  });
  const storageFailure = useEffectEvent(() => {
    setNotice(gt("Could not reach the project. Check your connection and refresh."));
    setBusy(false);
  });
  const onForeground = useEffectEvent(() => {
    if (token && !patch && !uncertain) void run(() => refresh(token));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore the OS keychain grant and sync remote tasks on foreground
  useEffect(() => {
    let active = true;
    void savedProject().then(
      (key) => {
        if (active) onOpen(key);
      },
      () => {
        if (active) storageFailure();
      },
    );
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") onForeground();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  function confirm(title: string, detail: string, label: string, action: () => Promise<void>) {
    Alert.alert(title, detail, [
      { text: gt("Cancel"), style: "cancel" },
      { text: label, onPress: () => void run(action, true) },
    ]);
  }
  function disconnect() {
    confirm(
      gt("Disconnect this project?"),
      gt("This removes the saved key from this device. Remote tasks keep running."),
      gt("Disconnect"),
      async () => {
        await forgetProject();
        invalidateCloudHistory();
        props.onLeave?.(undefined);
        props.onTaskChange?.(undefined);
        setId(undefined);
        setSent("");
        setUncertainSubmit(null);
        setToken("");
        setProject(undefined);
        setPatch(undefined);
        setSelection(undefined);
        setOptions(false);
        changeDraft("");
        setAccount("");
        setModel("");
        setEffort("");
        setUncertain(false);
      },
    );
  }
  function connect(value: string) {
    if (lock.current) return;
    setScanning(false);
    const invitation = invitationCode(value);
    if (!invitation) {
      setNotice(gt("Scan a Harnessy Cloud invitation."));
      return;
    }
    void run(async () => {
      const key = await connectProject(invitation);
      setToken(key);
      setCode("");
      await refresh(key);
      invalidateCloudHistory();
    });
  }

  async function scan() {
    Keyboard.dismiss();
    setNotice("");
    const permission = await requestCamera();
    if (permission.granted) setScanning(true);
    else if (permission.canAskAgain) setNotice(gt("Camera access needed"));
    else
      Alert.alert(
        gt("Camera access needed"),
        gt("Camera access was denied for this app. Open Settings to enable it."),
        [
          { text: gt("Cancel"), style: "cancel" },
          { text: gt("Settings"), onPress: () => void Linking.openSettings() },
        ],
      );
  }

  function submit() {
    if (
      !project ||
      !paths.length ||
      !latestDraft.current.trim() ||
      isSubmissionLocked ||
      !accountReady
    )
      return;
    Keyboard.dismiss();
    const taskOptions =
      supportsOptions && (model || effectiveEffort)
        ? {
            ...(model ? { model } : {}),
            ...(effectiveEffort ? { effort: effectiveEffort } : {}),
          }
        : undefined;
    let prompt = latestDraft.current.trim();
    void run(
      async () => {
        await editorRef.current?.flushPendingInput?.();
        prompt = latestDraft.current.trim();
        if (!prompt) return;
        const submitted = taskOptions
          ? await queueTask(token, paths, prompt, account, taskOptions)
          : await queueTask(token, paths, prompt, account);
        props.onLeave?.(undefined);
        props.onTaskChange?.(submitted.id, project.repository);
        setUncertainSubmit(null);
        setId(submitted.id);
        setSent(prompt);
        changeDraft("");
        invalidateCloudHistory();
        await refresh(token).catch(() => setNotice(gt("Task queued. You can close the app.")));
      },
      {
        write: true,
        onUncertain: () => {
          props.onLeave?.(undefined);
          props.onTaskChange?.(undefined);
          changeDraft("");
          setSent(prompt);
          setUncertainSubmit(prompt);
          invalidateCloudHistory();
        },
      },
    );
  }

  const [releasedDictationSend, setReleasedDictationSend] = useState<{
    readonly token: symbol;
  } | null>(null);
  const consumedDictationSend = useRef<object | null>(null);
  const sendAfterDictation = useEffectEvent(() => {
    if (canSend) submit();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends from the render where voice dictation committed the transcript and released its lock
  useEffect(() => {
    if (
      !releasedDictationSend ||
      voiceInput.blocksSubmission ||
      consumedDictationSend.current === releasedDictationSend
    ) {
      return;
    }
    consumedDictationSend.current = releasedDictationSend;
    sendAfterDictation();
  }, [releasedDictationSend, voiceInput.blocksSubmission]);
  const handleDictationSend = () => {
    if (!canSendAfterDictation) return;
    voiceInput.queueSend(() => setReleasedDictationSend({ token: Symbol() }));
  };

  function review(data: CloudPatch, decision: "approved" | "rejected") {
    const title = decision === "approved" ? gt("Approve patch") : gt("Reject patch");
    confirm(
      title,
      gt("This records a final decision for this exact patch. It does not change the repository.") +
        "\n" +
        data.sha,
      title,
      async () => {
        await reviewPatch(token, data, decision);
        setPatch(undefined);
        await refresh(token);
        invalidateCloudHistory();
      },
    );
  }

  const task = project?.tasks.find((row) => row.id === id);
  const pending = task && isRunning(task.status);
  const updateHistory = useEffectEvent(async (isActive: () => boolean) => {
    if (!token || lock.current || AppState.currentState !== "active") return;
    const data = await syncProject(token).catch(() => null);
    if (
      isActive() &&
      data &&
      !lock.current &&
      !patch &&
      !uncertain &&
      data.repository === project?.repository
    ) {
      setProject((previous) =>
        previous
          ? {
              ...previous,
              tasks: data.tasks,
              ...(data.models ? { models: data.models } : {}),
              ...(data.accounts ? { accounts: data.accounts } : {}),
            }
          : previous,
      );
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync active gateway jobs only while their list is visible
  useEffect(() => {
    if (!focused || !pending || patch || options || uncertain || busy) return;
    let active = true;
    let timer = setTimeout(tick, 7000);
    async function tick() {
      await updateHistory(() => active);
      if (active) timer = setTimeout(tick, 7000);
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [focused, pending, patch, options, uncertain, busy]);

  const openOptions = () => {
    Keyboard.dismiss();
    setOptions(true);
  };
  const openModelPicker = () => {
    if (isSubmissionLocked) return;
    Keyboard.dismiss();
    const snapshot = buildSettingsSnapshot();
    if (!snapshot) return;
    setCloudComposerSettingsSnapshot(snapshot);
    navigation.dispatch(StackActions.push("CloudThreadSettings"));
  };

  const modelControl = (
    <View className={compactEditor.isExpanded ? "min-w-0 shrink" : "shrink-0"}>
      <ComposerModelControl
        size={chrome.controlSize}
        modelOption={cloudCatalog?.selectedModelOption ?? null}
        selection={cloudCatalog?.selectedModelSelection ?? null}
        provider={CODEX_DRIVER}
        prompt={draft}
        surfaceColor={composerPanel}
        disabled={isSubmissionLocked}
        iconOnly={!compactEditor.isExpanded}
        className="h-[48px] min-w-[48px]"
        onPress={openModelPicker}
      />
    </View>
  );

  const headingParts = gt("What should we build in {project}?", {
    project: HEADING_PROJECT_SLOT,
  }).split(HEADING_PROJECT_SLOT);
  const headingBefore = headingParts[0] ?? "";
  const headingAfter = headingParts[1] ?? "";
  const headingBreak = headingBefore.trimEnd().lastIndexOf(" ");
  const headingFirstLine = headingBreak < 0 ? headingBefore : headingBefore.slice(0, headingBreak);
  const headingLead = headingBreak < 0 ? "" : headingBefore.slice(headingBreak + 1);

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <View className="flex-1">
        <ScreenScrollView
          key={
            patch?.id ?? (options ? "options" : (id ?? (uncertainSubmit ? "uncertain" : "draft")))
          }
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            gap: 14,
            paddingHorizontal: 18,
            paddingTop: 16,
            paddingBottom: 16,
            ...(chat && project ? { flexGrow: 1, justifyContent: "center" } : {}),
          }}
        >
          {notice && (!uncertainSubmit || notice !== uncertainNotice) ? (
            <Text accessibilityLiveRegion="polite" className="rounded-xl bg-subtle p-3">
              {notice}
            </Text>
          ) : null}
          {busy && !project ? (
            <Text className="text-foreground-muted">{gt("Connecting…")}</Text>
          ) : null}
          {!token && !busy ? (
            <View className="gap-3">
              {scanning && focused ? (
                <>
                  <View className="overflow-hidden rounded-2xl">
                    <CameraView
                      style={{ height: 260 }}
                      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                      onBarcodeScanned={({ data }) => connect(data)}
                      onMountError={() => {
                        setScanning(false);
                        setNotice(gt("Camera access needed"));
                      }}
                    />
                  </View>
                  <Button label={gt("Cancel")} onPress={() => setScanning(false)} />
                </>
              ) : (
                <>
                  <Button
                    fullWidth
                    tone="primary"
                    icon="qrcode.viewfinder"
                    label={gt("Scan QR code")}
                    onPress={() => void scan().catch(() => setNotice(gt("Camera access needed")))}
                  />
                  <AppTextInput
                    value={code}
                    onChangeText={setCode}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    accessibilityLabel={gt("Project invitation")}
                    placeholder={gt("Project invitation")}
                  />
                  {code.trim() ? (
                    <Button fullWidth label={gt("Connect project")} onPress={() => connect(code)} />
                  ) : null}
                  <Button
                    fullWidth
                    tone="text"
                    label={gt("Open Codex in browser")}
                    onPress={() =>
                      void Linking.openURL("https://chatgpt.com/codex/").catch(() =>
                        setNotice(gt("Could not open the browser.")),
                      )
                    }
                  />
                </>
              )}
            </View>
          ) : null}
          {patch ? (
            <View className="gap-3">
              <Button label={gt("Back")} disabled={busy} onPress={() => setPatch(undefined)} />
              <Text selectable textRole="caption" className="text-foreground-muted">
                {patch.sha}
              </Text>
              <Text selectable className="rounded-xl bg-subtle p-3 font-mono text-sm">
                {patch.patch}
              </Text>
              {patch.decision ? (
                <Text>{patch.decision}</Text>
              ) : (
                <>
                  <Button
                    fullWidth
                    tone="primary"
                    disabled={blocked}
                    label={gt("Approve patch")}
                    onPress={() => review(patch, "approved")}
                  />
                  <Button
                    fullWidth
                    tone="danger"
                    disabled={blocked}
                    label={gt("Reject patch")}
                    onPress={() => review(patch, "rejected")}
                  />
                </>
              )}
            </View>
          ) : project && options ? (
            <View className="gap-5">
              <View className="gap-2">
                <Text className="px-1 text-sm font-t3-medium text-foreground-muted">
                  {gt("Choose up to {count} files.", { count: project.max_files })}
                </Text>
                <View className="overflow-hidden rounded-2xl bg-grouped-card">
                  {project.files.map((path, index) => (
                    <GroupedOptionRow
                      key={path}
                      label={path}
                      checked={paths.includes(path)}
                      disabled={
                        busy || (!paths.includes(path) && paths.length >= project.max_files)
                      }
                      isLast={index === project.files.length - 1}
                      onPress={() => {
                        setSelection(
                          paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path],
                        );
                      }}
                    />
                  ))}
                </View>
              </View>
              {project.accounts?.length ? (
                <View className="gap-2">
                  <Text className="px-1 text-sm font-t3-medium text-foreground-muted">
                    {gt("Account")}
                  </Text>
                  <View className="overflow-hidden rounded-2xl bg-grouped-card">
                    <GroupedOptionRow
                      label={gt("Automatic")}
                      description={gt("Uses any signed-in VPS account with remaining quota")}
                      checked={!account}
                      disabled={busy}
                      isLast={false}
                      onPress={() => setAccount("")}
                    />
                    {project.accounts.map((a, index) => (
                      <GroupedOptionRow
                        key={a.name}
                        label={a.name}
                        description={
                          a.available === false
                            ? gt("Not signed in or limit reached on VPS · Unavailable for Cloud")
                            : gt("Signed in on VPS (CLI)")
                        }
                        checked={account === a.name}
                        disabled={busy || a.available === false}
                        isLast={index === project.accounts!.length - 1}
                        onPress={() => setAccount(a.name)}
                      />
                    ))}
                  </View>
                </View>
              ) : null}
              <View className="overflow-hidden rounded-2xl bg-grouped-card">
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={disconnect}
                  className="min-h-[52px] items-center justify-center bg-grouped-card px-4 py-3 active:bg-subtle disabled:opacity-50"
                >
                  <Text className="text-base font-t3-medium text-danger-foreground">
                    {gt("Disconnect project")}
                  </Text>
                </Pressable>
              </View>
              <Button
                fullWidth
                tone="primary"
                label={gt("Done")}
                onPress={() => setOptions(false)}
              />
            </View>
          ) : task ? (
            <TaskRow
              row={task}
              message={sent}
              busy={blocked}
              onPreview={() =>
                void run(async () => {
                  setPatch(await loadPatch(token, task));
                })
              }
              onCancel={() =>
                confirm(gt("Cancel task?"), task.title, gt("Cancel task"), async () => {
                  await cancelTask(token, task.id);
                  await refresh(token);
                  invalidateCloudHistory();
                })
              }
            />
          ) : id ? (
            <Text className="text-foreground-muted">{sent || gt("Codex Cloud")}</Text>
          ) : uncertainSubmit ? (
            <View className="gap-4 py-1">
              <View className="max-w-[90%] self-end rounded-3xl bg-subtle px-4 py-3">
                <Text selectable>{uncertainSubmit}</Text>
              </View>
              <View className="gap-1 py-2">
                <Text className="font-t3-medium">{gt("Codex Cloud")}</Text>
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt("Delivery uncertain")} ·{" "}
                  {gt("Chats", { $context: "navigation tab, list of chat threads" })}
                </Text>
                <Text accessibilityLiveRegion="polite" className="mt-2 rounded-xl bg-subtle p-3">
                  {uncertainNotice}
                </Text>
              </View>
            </View>
          ) : project ? (
            <View className="items-center gap-6 px-2" testID="cloud-draft-hero">
              <View className="w-full items-center gap-1.5">
                <Text className="text-center text-2xl font-t3-medium tracking-tight text-foreground">
                  {headingFirstLine}
                </Text>
                <View className="max-w-full flex-row items-center justify-center">
                  <Text className="text-2xl font-t3-medium tracking-tight text-foreground">
                    {headingLead}
                  </Text>
                  <Pressable
                    accessibilityHint={gt("Opens project files and options")}
                    accessibilityLabel={repo ?? project.repository}
                    accessibilityRole="button"
                    disabled={isSubmissionLocked}
                    onPress={openOptions}
                    className="min-h-[48px] min-w-[48px] max-w-[250px] justify-center active:opacity-65"
                  >
                    <View className="border-b border-foreground-muted">
                      <Text
                        className="text-2xl font-t3-medium tracking-tight text-foreground"
                        numberOfLines={1}
                      >
                        {repo ?? project.repository}
                      </Text>
                    </View>
                  </Pressable>
                  <Text className="text-2xl font-t3-medium tracking-tight text-foreground">
                    {headingAfter}
                  </Text>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Codex Cloud project options")}
                disabled={isSubmissionLocked}
                onPress={openOptions}
                className="min-h-[48px] flex-row items-center gap-1.5 rounded-xl px-3 py-2 active:opacity-65"
              >
                <SymbolView
                  name="cloud"
                  size={13}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
                  <T>
                    on <Var>{gt("Codex Cloud")}</Var>
                  </T>
                </Text>
                <SymbolView
                  name="chevron.right"
                  size={11}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <ConnectionStatusDot
                  state={uncertain ? "error" : "connected"}
                  pulse={false}
                  size={6}
                />
              </Pressable>
            </View>
          ) : null}
          {!patch && !options && (id || uncertainSubmit || notice) && !busy ? (
            <Button label={gt("Refresh tasks")} tone="text" onPress={restore} />
          ) : null}
          {token && !project && !busy ? (
            <Button label={gt("Disconnect project")} onPress={disconnect} />
          ) : null}
        </ScreenScrollView>
        <View
          className="px-[12px]"
          style={{
            paddingTop: 6,
            paddingBottom: bottomInset + COMPOSER_BOTTOM_GUTTER,
            backgroundColor:
              Platform.OS === "android" ? themeColorWithAlpha(composerPanel, 1) : undefined,
          }}
        >
          <View
            className={
              Platform.OS === "android"
                ? "hidden"
                : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
            }
            pointerEvents="none"
          />
          {chat ? (
            <View className="relative w-full">
              {dictationLevelFloats ? (
                <View pointerEvents="none" className="absolute inset-x-0 bottom-full z-10 pb-2">
                  <ComposerDictationLevelPill audioLevels={voiceInput.audioLevels} />
                </View>
              ) : null}
              {voiceInput.state.phase === "error" ? (
                <View
                  pointerEvents={voiceInput.state.errorCode === "no-speech" ? "none" : undefined}
                  className="absolute inset-x-0 bottom-full z-10 pb-2"
                >
                  <ComposerDictationError
                    floating
                    error={voiceInput.state.error}
                    code={voiceInput.state.errorCode}
                    onDismiss={voiceInput.cancel}
                  />
                </View>
              ) : null}
              <View className="flex-row flex-wrap items-center gap-x-1 px-2 pb-1">
                <DestinationMenu
                  value="cloud"
                  servers={props.servers}
                  disabled={isSubmissionLocked}
                  onSelect={(value) => {
                    if (project)
                      props.onLeave?.({
                        text: draft,
                        account,
                        model,
                        effort: effectiveEffort,
                        selection,
                        repository: project.repository,
                      });
                    props.onSelect(value);
                  }}
                />
                {project && (!paths.length || !accountReady) ? (
                  <View className="min-w-0 shrink">
                    <ComposerInlineControl
                      icon="slider.horizontal.3"
                      label={!paths.length ? gt("Choose files") : account || gt("Automatic")}
                      tone="warning"
                      onPress={openOptions}
                      disabled={isSubmissionLocked}
                      maxWidth="100%"
                      className="h-[48px] min-w-[48px]"
                    />
                  </View>
                ) : null}
              </View>
              {project ? (
                <ComposerSurface
                  animateLayout={false}
                  style={{
                    borderRadius: chrome.borderRadius,
                    borderCurve: "circular",
                    overflow: "hidden",
                    paddingVertical: chrome.paddingVertical,
                  }}
                >
                  <View onLayout={compactEditor.onRowLayout}>
                    <View className="flex-row items-end">
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={gt("Choose files")}
                        disabled={isSubmissionLocked}
                        onPress={openOptions}
                        className="size-[48px] shrink-0 items-center justify-center rounded-full active:bg-subtle disabled:opacity-50"
                      >
                        <SymbolView name="plus" size={22} tintColorClassName="accent-icon" />
                      </Pressable>
                      <Animated.View
                        className="min-w-0 flex-1"
                        onLayout={compactEditor.onEditorLayout}
                        style={[
                          {
                            minWidth: compactEditor.isExpanded ? 0 : INLINE_EDITOR_MIN_WIDTH,
                          },
                          compactEditor.containerStyle,
                          compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                        ]}
                      />
                      {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
                      <Animated.View
                        accessible={dictationCoversDraft || undefined}
                        accessibilityLabel={
                          dictationCoversDraft
                            ? (voicePresentation.statusLabel ?? gt("Ask anything"))
                            : undefined
                        }
                        style={compactEditor.editorStyle}
                      >
                        <View
                          collapsable={false}
                          accessibilityElementsHidden={dictationCoversDraft}
                          importantForAccessibility={
                            dictationCoversDraft ? "no-hide-descendants" : "auto"
                          }
                          pointerEvents={dictationCoversDraft ? "none" : "auto"}
                          style={{
                            flex: 1,
                            minHeight: 0,
                            opacity: dictationCoversDraft ? 0 : 1,
                          }}
                        >
                          <ComposerEditor
                            ref={editorRef}
                            value={draft}
                            readOnly={isSubmissionLocked}
                            editable={!isSubmissionLocked}
                            selection={editorSelection}
                            onSelectionChange={setEditorSelection}
                            onChangeText={(text) => {
                              if (isSubmissionLocked) return;
                              changeDraft(text);
                            }}
                            placeholder={gt("Ask anything")}
                            multiline
                            onFocus={() => setIsFocused(true)}
                            onBlur={() => setIsFocused(false)}
                            onSubmit={submit}
                            submitTitle={gt("Send message")}
                            {...compactEditor.editorProps}
                            textStyle={textStyle}
                          />
                        </View>
                        {dictationCoversDraft ? (
                          <View
                            accessibilityElementsHidden
                            importantForAccessibility="no-hide-descendants"
                            pointerEvents="none"
                            className="absolute inset-x-0 flex-row items-center"
                            style={
                              compactEditor.isExpanded
                                ? {
                                    top: compactEditor.editorProps.contentInsetVertical,
                                    height: firstLineHeight,
                                  }
                                : { top: 0, bottom: 0 }
                            }
                          >
                            <VoiceWaveform
                              audioLevels={voiceInput.audioLevels}
                              height={firstLineHeight}
                            />
                          </View>
                        ) : null}
                      </Animated.View>
                      <View
                        className="min-w-0 shrink flex-row items-center"
                        style={
                          compactEditor.isExpanded
                            ? { flex: 1, justifyContent: "flex-end" }
                            : undefined
                        }
                      >
                        <Animated.View
                          key={compactEditor.isExpanded ? "expanded" : "compact"}
                          className="min-w-0 shrink flex-row items-center"
                          entering={compactEditor.toolbarControlsEntering}
                        >
                          {modelControl}
                        </Animated.View>
                        <ComposerDictationButton
                          size={chrome.controlSize}
                          state={voiceInput.state}
                          statusLabel={voicePresentation.statusLabel}
                          isAvailable={voiceInput.isAvailable}
                          disabled={isSubmissionLocked}
                          onStart={voiceInput.start}
                          onStop={voiceInput.stop}
                          onCancel={voiceInput.cancel}
                          className="size-[48px]"
                        />
                        <ComposerActionButton
                          size={chrome.controlSize}
                          icon="arrow.up"
                          variant="primary"
                          accessibilityLabel={gt("Send message")}
                          disabled={!canTapSend}
                          onPress={isRecordingDictation ? handleDictationSend : submit}
                          className="size-[48px]"
                        />
                      </View>
                    </View>
                  </View>
                </ComposerSurface>
              ) : null}
            </View>
          ) : (id || uncertainSubmit) && !patch ? (
            <Button
              label={gt("New thread")}
              disabled={busy}
              onPress={() => {
                setSent("");
                setId(undefined);
                setUncertainSubmit(null);
                setUncertain(false);
                setNotice("");
                props.onTaskChange?.(undefined);
              }}
            />
          ) : null}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

export { isRunning };

function TaskRow({
  row,
  message,
  busy,
  onPreview,
  onCancel,
}: {
  row: CloudTask;
  message: string;
  busy: boolean;
  onPreview: () => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const status = cloudStatus(row, gt);
  return (
    <View className="gap-4 py-1">
      <View className="max-w-[90%] self-end rounded-3xl bg-subtle px-4 py-3">
        <Text selectable>{message || row.title}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="gap-1 py-2 active:opacity-70"
      >
        <Text className="font-t3-medium">{gt("Codex Cloud")}</Text>
        <View className="flex-row items-center gap-2">
          <Text textRole="footnote" className="flex-1 text-foreground-muted">
            {status}
          </Text>
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={15}
            tintColorClassName="accent-icon-muted"
          />
        </View>
      </Pressable>
      {expanded ? (
        <Text selectable textRole="caption" className="pb-2 text-foreground-muted">
          {[row.model, row.effort, row.account, row.path, row.revision.slice(0, 8), row.reason]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      ) : null}
      {row.status === "ready" ? (
        <Button label={gt("View patch")} disabled={busy} onPress={onPreview} />
      ) : null}
      {row.status === "queued" || row.status === "fetching" ? (
        <Button label={gt("Cancel task")} disabled={busy} onPress={onCancel} />
      ) : null}
    </View>
  );
}

export function cloudStatus(row: CloudTask, gt: ReturnType<typeof useGT>) {
  if (row.decision) return gt("Patch {decision}", { decision: row.decision });
  if (row.status === "ready") return gt("Patch ready for review");
  if (row.status === "queued") return gt("Queued for Codex");
  if (row.status === "fetching") return gt("Fetching repository");
  if (row.status === "running") return gt("Codex is working");
  if (row.status === "cancelled") return gt("Cancelled");
  return gt("Failed");
}
