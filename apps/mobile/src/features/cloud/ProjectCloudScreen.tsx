import { CameraView, useCameraPermissions } from "expo-camera";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, AppState, Keyboard, Linking, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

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
  savedRepository,
  loadPatch,
  queueTask,
  reviewPatch,
  savedProject,
  syncProject,
  type CloudPatch,
  type CloudProject,
  type CloudTask,
} from "./projectGateway";

export function ProjectCloudEntry() {
  const navigation = useNavigation();
  const gt = useGT();
  const [name, setName] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void savedRepository().then(
        (repository) => {
          if (active) setName(repository);
        },
        () => {},
      );
      return () => {
        active = false;
      };
    }, []),
  );
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => navigation.navigate("ProjectCloud")}
      className="mx-3 my-1 min-h-[48px] flex-row items-center gap-3 rounded-2xl bg-subtle px-4 py-2 active:opacity-70"
    >
      <SymbolView name="cloud" size={21} tintColorClassName="accent-primary-text" />
      <Text numberOfLines={1} className="flex-1 font-t3-medium">
        {name?.split("/").at(-1) || gt("Harnessy Cloud")}
      </Text>
      <SymbolView name="chevron.right" size={16} tintColorClassName="accent-foreground-muted" />
    </Pressable>
  );
}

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

export function ProjectCloudScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState("");
  const [token, setToken] = useState("");
  const [project, setProject] = useState<CloudProject>();
  const [selection, setSelection] = useState<string[]>();
  const paths = selection ?? (project ? initialSelection(project) : []);
  const [options, setOptions] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [, requestCamera] = useCameraPermissions();
  const focused = useIsFocused();
  const [account, setAccount] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState("");
  const [patch, setPatch] = useState<CloudPatch>();
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);

  async function run(action: () => Promise<void>, write = false) {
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
        setNotice(gt("Delivery is uncertain. Check task history before sending again."));
      } else setNotice(gt("Could not reach the project. Check your connection and refresh."));
    }
  }

  async function refresh(key: string) {
    const data = await syncProject(key);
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
    Keyboard.dismiss();
    void run(async () => {
      await queueTask(token, paths, draft, account);
      setDraft("");
      await refresh(token).catch(() => setNotice(gt("Task queued. You can close the app.")));
    }, true);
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
      },
    );
  }
  const blocked = busy || uncertain;
  const accountReady =
    !account || project?.accounts?.some((a) => a.name === account && a.available);
  const pending = project?.tasks.some((task) => isRunning(task.status));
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

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <View collapsable={false} className="flex-1 bg-sheet">
        <AppBar
          title={project?.repository.split("/").at(-1) || gt("Harnessy Cloud")}
          subtitle={
            project ? [gt("Codex Cloud"), project.repository.split("/")[0]].join(" · ") : undefined
          }
          onClose={() => {
            if (patch) setPatch(undefined);
            else if (options) setOptions(false);
            else if (scanning) setScanning(false);
            else navigation.goBack();
          }}
          actions={
            token && !patch
              ? [
                  {
                    accessibilityLabel: gt("Disconnect project"),
                    icon: "xmark.circle.fill",
                    overflowOnly: true,
                    disabled: busy,
                    onPress: disconnect,
                    destructive: true,
                  },
                ]
              : []
          }
          refresh={{ accessibilityLabel: gt("Refresh tasks"), disabled: busy, onPress: restore }}
        />
        <ScreenScrollView
          key={patch?.id ?? (options ? "options" : "tasks")}
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            gap: 14,
            paddingHorizontal: 18,
            paddingTop: 16,
            paddingBottom: insets.bottom + 16,
          }}
        >
          {notice ? (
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
              <Button
                label={gt("Back to tasks")}
                disabled={busy}
                onPress={() => setPatch(undefined)}
              />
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
                fullWidth
                tone="primary"
                label={gt("Done")}
                onPress={() => setOptions(false)}
              />
            </View>
          ) : project ? (
            <View>
              {!project.tasks.length ? (
                <Text className="text-foreground-muted">{gt("No tasks yet")}</Text>
              ) : null}
              {project.tasks.map((row) => (
                <TaskRow
                  key={row.id}
                  row={row}
                  busy={blocked}
                  onPreview={() =>
                    void run(async () => {
                      setPatch(await loadPatch(token, row));
                    })
                  }
                  onCancel={() =>
                    confirm(gt("Cancel task?"), row.title, gt("Cancel task"), async () => {
                      await cancelTask(token, row.id);
                      await refresh(token);
                    })
                  }
                />
              ))}
            </View>
          ) : null}
        </ScreenScrollView>
        {project && !patch && !options ? (
          <View className="px-3 pt-2" style={{ paddingBottom: Math.max(insets.bottom, 10) }}>
            <View className="rounded-3xl bg-subtle px-2">
              <View className="flex-row items-end gap-1">
                <AppTextInput
                  multiline
                  editable={!busy}
                  value={draft}
                  onChangeText={setDraft}
                  accessibilityLabel={gt("Cloud task")}
                  placeholder={gt("Describe the change…")}
                  className="max-h-32 min-h-[52px] flex-1 border-0 bg-transparent px-2"
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Send message")}
                  disabled={blocked || !paths.length || !draft.trim() || !accountReady}
                  onPress={submit}
                  className="mt-1 size-[48px] items-center justify-center rounded-full bg-primary disabled:opacity-40"
                >
                  <SymbolView
                    name="arrow.up"
                    size={23}
                    tintColorClassName="accent-primary-foreground"
                  />
                </Pressable>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => {
                  Keyboard.dismiss();
                  setOptions(true);
                }}
                className="min-h-[48px] flex-row items-center gap-2 px-2"
              >
                <SymbolView
                  name="slider.horizontal.3"
                  size={17}
                  tintColorClassName="accent-icon-muted"
                />
                <Text textRole="footnote" className="flex-1 text-foreground-muted">
                  {paths.length ? paths.join(", ") : gt("Choose files")}
                </Text>
                {account ? <Text textRole="caption">{account}</Text> : null}
                <SymbolView name="chevron.right" size={14} tintColorClassName="accent-icon-muted" />
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
}

function isRunning(status: string) {
  return ["queued", "fetching", "requesting", "verifying"].includes(status);
}

function TaskRow({
  row,
  busy,
  onPreview,
  onCancel,
}: {
  row: CloudTask;
  busy: boolean;
  onPreview: () => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const status =
    row.decision === "approved"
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
  return (
    <View className="py-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="gap-1 py-2 active:opacity-70"
      >
        <Text numberOfLines={expanded ? undefined : 2} className="font-t3-medium">
          {row.title}
        </Text>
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
      {row.status === "ready" && (expanded || !row.decision) ? (
        <Button label={gt("View patch")} disabled={busy} onPress={onPreview} />
      ) : null}
      {row.status === "queued" || row.status === "fetching" ? (
        <Button label={gt("Cancel task")} disabled={busy} onPress={onCancel} />
      ) : null}
    </View>
  );
}
