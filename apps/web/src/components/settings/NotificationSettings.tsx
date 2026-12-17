import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  DESKTOP_NOTIFICATION_AUTO_DISMISS_MS,
  hasDesktopNotifications,
  hasNotificationBadge,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  playNotificationSound,
  previewNotificationBadge,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const handleTestNotification = () => {
    setPermissionMessage(null);
    if (hasNotificationSound(mode)) {
      unlockNotificationAudio();
      void playNotificationSound("completion", () => true);
    }
    if (hasNotificationBadge(mode)) {
      previewNotificationBadge();
    }
    if (hasDesktopNotifications(mode)) {
      if (typeof Notification === "undefined" || Notification.permission !== "granted") {
        setPermissionMessage(
          gt("Allow notifications in your browser or system settings to preview desktop pop-ups."),
        );
        return;
      }
      try {
        const notification = new Notification(gt("Test notification · Harnessy"), {
          body: gt("Desktop notifications dismiss automatically after 7 seconds."),
          silent: true,
        });
        const timer = setTimeout(() => {
          notification.close();
        }, DESKTOP_NOTIFICATION_AUTO_DISMISS_MS);
        notification.addEventListener("close", () => clearTimeout(timer));
        notification.addEventListener("click", () => {
          clearTimeout(timer);
          notification.close();
        });
      } catch {
        setPermissionMessage(gt("Desktop notifications could not be displayed on this device."));
      }
    }
  };

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        gt(
          "System alerts, sounds, and app icon unread count when a thread finishes, fails, or needs input or approval. Choose Sound & badge only to hide desktop pop-ups.",
        )
      }
      control={
        <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
          {mode !== "off" ? (
            <Button
              size="sm"
              variant="outline"
              disabled={requesting}
              onClick={handleTestNotification}
            >
              {gt("Test")}
            </Button>
          ) : null}
          <Select
            value={mode}
            disabled={requesting}
            onValueChange={async (value) => {
              if (
                value !== "off" &&
                value !== "notifications" &&
                value !== "sound" &&
                value !== "notifications-and-sound"
              )
                return;
              setPermissionMessage(null);
              if (hasNotificationSound(value)) unlockNotificationAudio();
              if (hasDesktopNotifications(value)) {
                if (typeof Notification === "undefined" || !window.isSecureContext) {
                  setPermissionMessage(
                    gt(
                      "Notifications need a supported browser over HTTPS, or the desktop app. Sound & badge only is still available.",
                    ),
                  );
                  return;
                }
                setRequesting(true);
                const permission = await settlePromise(() => Notification.requestPermission());
                setRequesting(false);
                if (permission._tag === "Failure") {
                  setPermissionMessage(
                    gt(
                      "Notifications are unavailable in this browser. Sound & badge only is still available.",
                    ),
                  );
                  return;
                }
                if (permission.value !== "granted") {
                  setPermissionMessage(
                    gt(
                      "Allow notifications in your browser or system settings, then choose this option again. Sound & badge only is still available.",
                    ),
                  );
                  return;
                }
              }
              updateSettings({ notificationMode: value });
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-56"
              aria-label={gt("Thread notifications")}
            >
              <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
                <SelectItem key={value} hideIndicator value={value}>
                  {m(label)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      }
    />
  );
}
