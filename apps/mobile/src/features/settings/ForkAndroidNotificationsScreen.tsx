import { useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  FORK_ANDROID_NOTIFICATIONS_PATH,
  ForkAndroidNotificationStatus,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Linking, Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { usePreparedConnection } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { requestAgentNotificationPermission } from "../agent-awareness/notificationPermissions";
import { pairedRequestHeaders } from "../connection/paired-http";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { SettingsRow } from "./components/SettingsRow";

export const forkAndroidPushConfigured =
  Platform.OS === "android" && Constants.expoConfig?.extra?.forkAndroidPushEnabled === true;
const decodeStatus = Schema.decodeUnknownSync(ForkAndroidNotificationStatus);

async function requestStatus(
  connection: PreparedConnection,
  update?: { readonly token?: string | null; readonly notifyOnCompletion?: boolean },
) {
  if (!connection.httpAuthorization) throw new Error("Connect to Harnessy on Windows");
  const url = new URL(FORK_ANDROID_NOTIFICATIONS_PATH, connection.httpBaseUrl).href;
  const method = update ? "POST" : "GET";
  const headers = await pairedRequestHeaders(connection.httpAuthorization, url, method);
  const response = await fetch(url, {
    method,
    headers: { ...headers, ...(update ? { "content-type": "application/json" } : {}) },
    ...(update ? { body: JSON.stringify(update) } : {}),
  });
  if (!response.ok) throw new Error("Notifications unavailable");
  return decodeStatus(await response.json());
}

function EnvironmentNotificationsRow(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly environmentSubtitle?: string;
  readonly notifyOnCompletion: boolean;
  readonly preferencesReady: boolean;
}) {
  const gt = useGT();
  const connection = Option.getOrNull(usePreparedConnection(props.environmentId));
  const [status, setStatus] = useState<typeof ForkAndroidNotificationStatus.Type | null>(null);
  const [saving, setSaving] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read notification enrollment from the paired host and sync alert filter when connected.
  useEffect(() => {
    if (connection === null) return;
    let current = true;
    void requestStatus(connection).then(
      async (value) => {
        if (!current) return;
        setStatus(value);
        if (
          props.preferencesReady &&
          value.enabled &&
          value.notifyOnCompletion !== undefined &&
          value.notifyOnCompletion !== props.notifyOnCompletion
        ) {
          try {
            const updated = await requestStatus(connection, {
              notifyOnCompletion: props.notifyOnCompletion,
            });
            if (current) setStatus(updated);
          } catch {
            // Keep local preference; retry next time this screen opens while connected.
          }
        }
      },
      () => {
        if (current) setStatus({ available: false, enabled: false });
      },
    );
    return () => {
      current = false;
    };
  }, [connection, props.notifyOnCompletion, props.preferencesReady]);

  async function retryCheck() {
    if (connection === null || saving) return;
    setStatus(null);
    try {
      setStatus(await requestStatus(connection));
    } catch {
      setStatus({ available: false, enabled: false });
    }
  }

  async function change(enabled: boolean) {
    if (connection === null || saving) return;
    setSaving(true);
    try {
      let token: string | null = null;
      if (enabled) {
        const permission = await Effect.runPromise(requestAgentNotificationPermission);
        if (permission.type !== "granted") {
          Dialog.alert(
            gt("Notifications disabled"),
            gt("Notifications were denied for this app. Open Settings to enable them."),
            [
              { text: gt("Cancel"), style: "cancel" },
              { text: gt("Open Settings"), onPress: () => void Linking.openSettings() },
            ],
          );
          return;
        }
        const push = await Notifications.getDevicePushTokenAsync();
        if (push.type !== "android" || typeof push.data !== "string")
          throw new Error("Notifications unavailable");
        token = push.data;
      }
      setStatus(
        await requestStatus(
          connection,
          enabled ? { token, notifyOnCompletion: props.notifyOnCompletion } : { token: null },
        ),
      );
    } catch {
      Dialog.alert(gt("Notifications unavailable"), gt("Try again when connected."));
    } finally {
      setSaving(false);
    }
  }

  const subtitle =
    connection === null
      ? gt("Connect to Harnessy on Windows")
      : status === null
        ? gt("Checking…")
        : !status.available
          ? gt("Notifications unavailable")
          : props.environmentSubtitle;

  return (
    <>
      <SettingsSwitchRow
        icon="bell.badge"
        label={props.label}
        subtitle={subtitle}
        disabled={connection === null || status?.available !== true || saving}
        value={status?.enabled === true}
        onValueChange={(enabled) => void change(enabled)}
      />
      {connection !== null && status?.available === false ? (
        <SettingsRow
          icon="arrow.clockwise"
          label={gt("Try again")}
          onPress={() => void retryCheck()}
        />
      ) : null}
    </>
  );
}

export function ForkAndroidNotificationsSection() {
  const gt = useGT();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const connections = Object.values(savedConnectionsById);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [savingOnlyWhenNeeded, setSavingOnlyWhenNeeded] = useState(false);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const notificationsOnlyWhenNeeded =
    AsyncResult.isSuccess(preferencesResult) &&
    preferencesResult.value.notificationsOnlyWhenNeeded === true;
  const notifyOnCompletion = !notificationsOnlyWhenNeeded;

  const handleOnlyWhenNeededChange = async (value: boolean) => {
    setSavingOnlyWhenNeeded(true);
    await savePreferences({ notificationsOnlyWhenNeeded: value });
    setSavingOnlyWhenNeeded(false);
  };

  return (
    <SettingsSection title={gt("Notifications")}>
      {connections.length === 0 ? (
        <SettingsRow icon="bell.badge" label={gt("No environments connected")} disabled />
      ) : (
        connections.map((connection) => (
          <EnvironmentNotificationsRow
            key={connection.environmentId}
            environmentId={connection.environmentId}
            label={
              connections.length === 1 ? gt("Device Notifications") : connection.environmentLabel
            }
            environmentSubtitle={
              connections.length === 1 ? connection.environmentLabel : gt("Device Notifications")
            }
            notifyOnCompletion={notifyOnCompletion}
            preferencesReady={preferencesReady}
          />
        ))
      )}
      <SettingsSwitchRow
        icon="person.badge.clock"
        label={gt("Only when a thread needs you")}
        subtitle={gt("Approvals, questions and failures. Finished turns stay quiet.")}
        disabled={!preferencesReady || savingOnlyWhenNeeded}
        value={notificationsOnlyWhenNeeded}
        onValueChange={(value) => void handleOnlyWhenNeededChange(value)}
      />
    </SettingsSection>
  );
}

export function ForkAndroidNotificationsScreen() {
  const gt = useGT();
  return (
    <SettingsScreen title={gt("Notifications")}>
      <ScreenScrollView contentContainerClassName="gap-6 px-5 py-4">
        <ForkAndroidNotificationsSection />
      </ScreenScrollView>
    </SettingsScreen>
  );
}
