import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Alert, AppState, Linking, Pressable, View } from "react-native";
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
  latestCommit,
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
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => navigation.navigate("ProjectCloud")}
      className="mx-3 my-1 min-h-12 flex-row items-center gap-3 rounded-2xl bg-subtle px-4 py-2 active:opacity-70"
    >
      <SymbolView name="cloud" size={21} tintColorClassName="accent-primary-text" />
      <Text className="flex-1 font-t3-medium">{gt("Harnessy Cloud")}</Text>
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
      className="min-h-12 flex-row items-center gap-3 rounded-xl bg-subtle px-3 py-2 active:opacity-70"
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
  const [paths, setPaths] = useState<string[]>([]);
  const [account, setAccount] = useState("");
  const [base, setBase] = useState("");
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
    setPaths((current) => current.filter((path) => data.files.includes(path)));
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
        setBase("");
        setPaths([]);
        setDraft("");
        setAccount("");
        setUncertain(false);
      },
    );
  }
  function submit() {
    if (!project) return;
    confirm(
      gt("Send to Codex Cloud?"),
      [
        project.repository,
        base,
        ...paths,
        gt("The worker sends these files and your instructions to Codex. Your PC can stay off."),
      ].join("\n"),
      gt("Send"),
      async () => {
        await queueTask(token, base, paths, draft, account);
        setDraft("");
        setBase("");
        setNotice(gt("Task queued. You can close the app."));
        await refresh(token);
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
      },
    );
  }
  const blocked = busy || uncertain;
  const accountReady =
    !account || project?.accounts?.some((a) => a.name === account && a.available);
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={gt("Harnessy Cloud")}
        onClose={() => navigation.goBack()}
        refresh={{ accessibilityLabel: gt("Refresh tasks"), disabled: busy, onPress: restore }}
      />
      <ScreenScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          gap: 14,
          paddingHorizontal: 18,
          paddingTop: 16,
          paddingBottom: insets.bottom + 32,
        }}
      >
        {notice ? (
          <Text accessibilityLiveRegion="polite" className="rounded-xl bg-subtle p-3">
            {notice}
          </Text>
        ) : null}
        {busy ? <Text className="text-foreground-muted">{gt("Connecting…")}</Text> : null}
        {!token && !busy ? (
          <View className="gap-3">
            <Text textRole="title" className="font-t3-medium">
              {gt("Work with your PC off")}
            </Text>
            <Text className="text-foreground-muted">
              {gt(
                "Use Codex in your browser, or connect a VPS project to run and review tasks here.",
              )}
            </Text>
            <Button
              fullWidth
              label={gt("Open Codex in browser")}
              onPress={() =>
                void Linking.openURL("https://chatgpt.com/codex/").catch(() =>
                  setNotice(gt("Could not open the browser.")),
                )
              }
            />
            <Text textRole="headline" className="mt-4 font-t3-medium">
              {gt("VPS project")}
            </Text>
            <Text className="text-foreground-muted">
              {gt("Paste a single-use invitation from your Harnessy worker at harnessy.abdom.me.")}
            </Text>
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
            <Button
              fullWidth
              label={gt("Connect project")}
              tone="primary"
              disabled={!code.trim()}
              onPress={() =>
                void run(async () => {
                  const key = await connectProject(code);
                  setToken(key);
                  setCode("");
                  await refresh(key);
                })
              }
            />
          </View>
        ) : null}
        {project ? (
          <View className="gap-1">
            <Text textRole="caption" className="text-foreground-muted">
              {gt("VPS project")}
            </Text>
            <Text selectable textRole="headline" className="font-t3-medium">
              {project.repository}
            </Text>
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
        ) : project ? (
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
                  setPaths((current) =>
                    current.includes(path) ? current.filter((p) => p !== path) : [...current, path],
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
              disabled={busy}
              label={gt("Get latest commit")}
              onPress={() =>
                void run(async () => {
                  setBase("");
                  setBase((await latestCommit(token)).revision);
                })
              }
            />
            {base ? (
              <Text selectable textRole="caption" className="text-foreground-muted">
                {base}
              </Text>
            ) : null}
            <AppTextInput
              multiline
              editable={!busy}
              value={draft}
              onChangeText={setDraft}
              placeholder={gt("Describe the change…")}
              accessibilityLabel={gt("Cloud task")}
              className="min-h-24"
              textAlignVertical="top"
            />
            <Button
              fullWidth
              tone="primary"
              disabled={blocked || !base || !paths.length || !draft.trim() || !accountReady}
              label={gt("Run in Codex Cloud")}
              onPress={submit}
            />
            <Text textRole="headline" className="mt-3 font-t3-medium">
              {gt("Project tasks")}
            </Text>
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
        {token && !patch ? (
          <Button
            fullWidth
            tone="text"
            disabled={busy}
            label={gt("Disconnect project")}
            onPress={disconnect}
          />
        ) : null}
      </ScreenScrollView>
    </View>
  );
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
  return (
    <View className="gap-2 rounded-2xl bg-subtle p-4">
      <Text className="font-t3-medium">{row.title}</Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {[row.decision ?? row.status, row.account, row.revision.slice(0, 8)]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      <Text textRole="caption" className="text-foreground-muted">
        {row.path}
      </Text>
      {row.reason ? <Text selectable>{row.reason}</Text> : null}
      {row.status === "ready" ? (
        <Button label={gt("View patch")} disabled={busy} onPress={onPreview} />
      ) : null}
      {row.status === "queued" || row.status === "fetching" ? (
        <Button label={gt("Cancel task")} disabled={busy} onPress={onCancel} />
      ) : null}
    </View>
  );
}
