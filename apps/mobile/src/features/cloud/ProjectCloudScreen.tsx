import { CameraView, useCameraPermissions } from "expo-camera";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { type StaticScreenProps, useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Linking, Platform, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";

import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorSelection,
} from "../../components/ComposerEditor";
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
import { ProviderIcon } from "../../components/ProviderIcon";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import {
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  VoiceWaveform,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import { invalidateCloudHistory, isRunning } from "./cloudHistory";
import {
  CloudModelPickerSheet,
  DEFAULT_CLOUD_MODELS,
  formatCloudEffortLabel,
  shortCloudModelLabel,
} from "./CloudModelPickerSheet";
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

function Choice({
  label,
  checked,
  disabled,
  onPress,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      className="min-h-[48px] flex-row items-center gap-3 rounded-xl bg-subtle px-3 py-2 active:opacity-70"
    >
      <SymbolView
        name={checked ? "checkmark.circle.fill" : "circle"}
        size={20}
        tintColorClassName={checked ? "accent-primary-text" : "accent-icon-muted"}
      />
      <Text className={disabled ? "flex-1 text-foreground-muted" : "flex-1"}>{label}</Text>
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
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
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
    !account || project?.accounts?.some((a) => a.name === account && a.available);

  const supportsOptions = Boolean(project?.models?.length);
  const availableModels = supportsOptions ? project!.models! : DEFAULT_CLOUD_MODELS;
  const selectedModelEntry = model
    ? availableModels.find((entry) => entry.id === model)
    : undefined;
  const supportedEfforts = selectedModelEntry?.efforts ?? availableModels[0]?.efforts ?? [];
  const effectiveEffort = effort && supportedEfforts.includes(effort) ? effort : "";
  const modelLabel = shortCloudModelLabel(selectedModelEntry, gt);
  const effortLabel = effectiveEffort ? formatCloudEffortLabel(effectiveEffort, gt) : "";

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
    hidden: !focused || !project || !chat || modelPickerOpen,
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
        setModelPickerOpen(false);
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
    setModelPickerOpen(false);
    setOptions(true);
  };
  const openModelPicker = () => {
    Keyboard.dismiss();
    setModelPickerOpen(true);
  };

  const modelControl = (
    <View className={compactEditor.isExpanded ? "min-w-0 shrink" : "shrink-0"}>
      <ComposerInlineControl
        accessibilityLabel={[
          gt("Model and reasoning settings"),
          selectedModelEntry?.name ?? gt("Codex default"),
          effortLabel,
        ]
          .filter(Boolean)
          .join(", ")}
        size={chrome.controlSize}
        disabled={isSubmissionLocked}
        emphasized
        renderIcon={(size) => <ProviderIcon provider="codex" size={size} />}
        label={modelLabel}
        iconOnly={!compactEditor.isExpanded}
        suffix={
          effortLabel ? (
            <Text
              className={
                chrome.usesLargeControls
                  ? "text-sm text-foreground-muted"
                  : "text-xs text-foreground-muted"
              }
              numberOfLines={1}
            >
              {effortLabel}
            </Text>
          ) : undefined
        }
        maxWidth="100%"
        className="h-[48px] min-w-[48px]"
        onPress={openModelPicker}
      />
    </View>
  );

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
            <View className="gap-3">
              <Text className="text-foreground-muted">
                {gt("Choose up to {count} files.", { count: project.max_files })}
              </Text>
              {project.files.map((path) => (
                <Choice
                  key={path}
                  label={path}
                  checked={paths.includes(path)}
                  disabled={busy || (!paths.includes(path) && paths.length >= project.max_files)}
                  onPress={() => {
                    setSelection(
                      paths.includes(path) ? paths.filter((p) => p !== path) : [...paths, path],
                    );
                  }}
                />
              ))}
              {project.accounts?.length ? (
                <View className="gap-1">
                  <Text className="font-t3-medium">{gt("Account")}</Text>
                  <Choice
                    label={gt("Automatic")}
                    checked={!account}
                    disabled={busy}
                    onPress={() => setAccount("")}
                  />
                  {project.accounts.map((a) => (
                    <Choice
                      key={a.name}
                      label={a.name}
                      checked={account === a.name}
                      disabled={busy || !a.available}
                      onPress={() => setAccount(a.name)}
                    />
                  ))}
                </View>
              ) : null}
              <Button
                label={gt("Disconnect project")}
                tone="text"
                disabled={busy}
                onPress={disconnect}
              />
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
            <View className="items-center gap-2">
              <Text className="text-center text-2xl font-t3-medium tracking-tight">
                {gt("What should we work on?")}
              </Text>
              <ComposerInlineControl
                icon="folder"
                label={repo ?? project.repository}
                onPress={openOptions}
                maxWidth="100%"
                className="h-[48px] min-w-[48px]"
              />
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
          style={{ paddingTop: 6, paddingBottom: bottomInset + COMPOSER_BOTTOM_GUTTER }}
        >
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
                {project && (!paths.length || project.accounts?.length) ? (
                  <View className="min-w-0 shrink">
                    <ComposerInlineControl
                      icon="slider.horizontal.3"
                      label={!paths.length ? gt("Choose files") : account || gt("Automatic")}
                      tone={!paths.length || !accountReady ? "warning" : undefined}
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
      {project ? (
        <CloudModelPickerSheet
          open={modelPickerOpen}
          models={availableModels}
          supportsOptions={supportsOptions}
          model={model}
          effort={effectiveEffort}
          accounts={project.accounts}
          account={account}
          busy={isSubmissionLocked}
          onSelectModel={setModel}
          onSelectEffort={setEffort}
          onSelectAccount={setAccount}
          onClose={() => setModelPickerOpen(false)}
        />
      ) : null}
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
