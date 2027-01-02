import { CameraView, useCameraPermissions } from "expo-camera";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { type StaticScreenProps, useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Linking, Pressable, View } from "react-native";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";

import { ComposerEditor } from "../../components/ComposerEditor";
import {
  ComposerSurface,
  useComposerChrome,
  useComposerBottomInset,
  useComposerTextStyle,
} from "../../components/ComposerSurface";
import { ComposerActionButton, ComposerInlineControl } from "../../components/ComposerToolbar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { invalidateCloudHistory, isRunning } from "./cloudHistory";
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
  const textStyle = useComposerTextStyle(useComposerTextRole());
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
  const [draft, setDraft] = useState(props.initialDraft?.text ?? "");
  const [height, setHeight] = useState(0);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const uncertainNotice = gt("Delivery is uncertain. Check task history before sending again.");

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
      setDraft("");
      setAccount("");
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
        setDraft("");
        setAccount("");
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
    if (!project || !paths.length || !draft.trim() || blocked || !accountReady) return;
    const prompt = draft.trim();
    Keyboard.dismiss();
    void run(
      async () => {
        const submitted = await queueTask(token, paths, prompt, account);
        props.onLeave?.(undefined);
        props.onTaskChange?.(submitted.id, project.repository);
        setUncertainSubmit(null);
        setId(submitted.id);
        setSent(prompt);
        setDraft("");
        invalidateCloudHistory();
        await refresh(token).catch(() => setNotice(gt("Task queued. You can close the app.")));
      },
      {
        write: true,
        onUncertain: () => {
          props.onLeave?.(undefined);
          props.onTaskChange?.(undefined);
          setDraft("");
          setSent(prompt);
          setUncertainSubmit(prompt);
          invalidateCloudHistory();
        },
      },
    );
  }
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
  const blocked = busy || uncertain;
  const accountReady =
    !account || project?.accounts?.some((a) => a.name === account && a.available);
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
      setProject((previous) => previous && { ...previous, tasks: data.tasks });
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
  const chat = !id && !uncertainSubmit && !options && !scanning;
  const repo = project?.repository.split("/").at(-1);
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
        <View className="px-3" style={{ paddingBottom: bottomInset }}>
          {chat ? (
            <>
              <View className="flex-row items-center px-1">
                <DestinationMenu
                  value="cloud"
                  servers={props.servers}
                  disabled={busy}
                  onSelect={(value) => {
                    if (project)
                      props.onLeave?.({
                        text: draft,
                        account,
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
                      disabled={busy}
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
                    overflow: "hidden",
                    paddingVertical: chrome.paddingVertical,
                  }}
                >
                  <View className="flex-row items-center">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt("Choose files")}
                      disabled={busy}
                      onPress={openOptions}
                      className="size-[48px] items-center justify-center rounded-full active:bg-subtle"
                    >
                      <SymbolView name="plus" size={22} tintColorClassName="accent-icon" />
                    </Pressable>
                    <View className="min-w-0 flex-1 justify-center min-h-[48px]">
                      <ComposerEditor
                        value={draft}
                        onChangeText={setDraft}
                        editable={!busy}
                        placeholder={gt("Ask anything")}
                        multiline
                        style={{
                          height: Math.max(
                            48,
                            Math.min(textStyle.lineHeight * 4 + 12, height + 12),
                          ),
                        }}
                        textStyle={textStyle}
                        contentInsetVertical={6}
                        singleLineCentered={height <= textStyle.lineHeight * 1.5}
                        onContentSizeChange={(size) => setHeight(size.height)}
                        onSubmit={submit}
                        submitTitle={gt("Send message")}
                      />
                    </View>
                    <ComposerActionButton
                      size={chrome.controlSize}
                      icon="arrow.up"
                      accessibilityLabel={gt("Send message")}
                      disabled={blocked || !paths.length || !draft.trim() || !accountReady}
                      onPress={submit}
                      className="size-[48px]"
                    />
                  </View>
                </ComposerSurface>
              ) : null}
            </>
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
          {[row.account, row.path, row.revision.slice(0, 8), row.reason]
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
  return row.decision === "approved"
    ? gt("Approved")
    : row.decision === "rejected"
      ? gt("Rejected")
      : row.status === "queued"
        ? gt("Queued")
        : isRunning(row.status)
          ? gt("Working")
          : row.status === "ready"
            ? gt("Review changes")
            : row.status === "uncertain"
              ? gt("Delivery uncertain")
              : row.status === "cancelled"
                ? gt("Cancelled")
                : gt("Failed");
}
