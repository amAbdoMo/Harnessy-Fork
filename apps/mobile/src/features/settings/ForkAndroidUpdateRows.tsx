import { useSyncExternalStore } from "react";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { flushMobileAppStateForUpdate } from "../updates/app-updates";
import {
  findForkAndroidUpdate,
  getForkAndroidUpdater,
  getForkAndroidUpdateSnapshot,
  installForkAndroidUpdate,
  isForkAndroidUpdateBusy,
  pairedUpdateSource,
  resumePendingForkAndroidInstall,
  setForkAndroidUpdateChecking,
  setForkAndroidUpdateOffer,
  subscribeForkAndroidUpdateState,
  trackForkAndroidOperation,
  type ForkAndroidOffer,
} from "../updates/fork-android-updates";

export function ForkAndroidUpdateRows() {
  const gt = useGT();
  const updater = getForkAndroidUpdater();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const { offer, phase, receivedBytes, totalBytes } = useSyncExternalStore(
    subscribeForkAndroidUpdateState,
    getForkAndroidUpdateSnapshot,
  );
  if (!updater) return null;
  const client = updater;

  async function check() {
    if (isForkAndroidUpdateBusy()) return;
    const connections = Object.values(savedConnectionsById)
      .map(({ environmentId }) => pairedUpdateSource(environmentId))
      .filter((source) => source !== null);
    if (!connections.length) {
      Dialog.alert(
        gt("Connect to Harnessy on Windows"),
        gt("Connect to your paired Windows app to check for updates."),
      );
      return;
    }
    setForkAndroidUpdateChecking();
    await trackForkAndroidOperation(
      (async () => {
        try {
          const available = await findForkAndroidUpdate(client, connections);
          setForkAndroidUpdateOffer(available, true);
        } catch {
          setForkAndroidUpdateOffer(null, false);
          Dialog.alert(
            gt("Update check failed"),
            gt("Check that the paired Windows app is running and supports Android updates."),
          );
        }
      })(),
    );
  }

  async function install(target: ForkAndroidOffer) {
    if (phase === "ready" || phase === "installing") {
      await resumePendingForkAndroidInstall(client).catch(() => false);
      return;
    }
    if (isForkAndroidUpdateBusy()) return;
    await trackForkAndroidOperation(
      (async () => {
        try {
          if (!client.native.canInstallForkUpdate()) {
            Dialog.alert(
              gt("Allow Harnessy to install updates"),
              gt(
                "Allow installs from Harnessy in Android settings, then return and tap Update again.",
              ),
              [
                { text: gt("Cancel"), style: "cancel" },
                {
                  text: gt("Open Android settings"),
                  onPress: () => {
                    void client.native.openForkUpdatePermission().catch(() => {
                      Dialog.alert(
                        gt("Update failed"),
                        gt("Android could not open installation settings."),
                      );
                    });
                  },
                },
              ],
            );
            return;
          }
          const resolveSource = () => pairedUpdateSource(target.environmentId);
          if (!savedConnectionsById[target.environmentId] || !resolveSource()) {
            throw new Error("The update source is disconnected.");
          }
          await flushMobileAppStateForUpdate();
          await installForkAndroidUpdate(client, target, resolveSource);
        } catch {
          Dialog.alert(
            gt("Update failed"),
            gt("The update could not be verified or installed. Check for updates again."),
          );
        }
      })(),
    );
  }

  const busyInstalling = phase === "downloading" || phase === "preparing" || phase === "installing";
  const inProgress = busyInstalling || phase === "ready";
  const downloadPercent =
    phase === "downloading" && totalBytes > 0
      ? Math.min(100, Math.round((receivedBytes * 100) / totalBytes))
      : null;
  const offerSize = offer
    ? {
        version: offer.manifest.versionCode,
        size: Math.max(
          0.1,
          Math.round((offer.delta?.bytes ?? offer.manifest.bytes) / 100_000) / 10,
        ),
      }
    : null;
  const updateDescription =
    phase === "downloading"
      ? downloadPercent !== null && downloadPercent > 0
        ? `${gt("Downloading update…")} ${downloadPercent}%`
        : gt("Downloading update…")
      : phase === "preparing"
        ? gt("Preparing")
        : phase === "ready"
          ? gt("Update ready")
          : phase === "installing"
            ? gt("Installing update…")
            : offer?.delta && offerSize
              ? gt("Build {version} · {size} MB delta", offerSize)
              : offerSize
                ? gt("Build {version} · {size} MB", offerSize)
                : undefined;

  return (
    <>
      <ListActionRow
        icon="arrow.clockwise"
        label={gt("Check for updates")}
        description={phase === "current" ? gt("No newer Android build is available.") : undefined}
        loading={phase === "checking"}
        disabled={inProgress}
        onPress={() => void check()}
      />
      {(offer && offerSize) || inProgress ? (
        <ListActionRow
          icon="arrow.up.circle"
          label={gt("Update", { $context: "verb, install an update" })}
          description={updateDescription}
          loading={busyInstalling}
          disabled={phase === "checking"}
          onPress={() => {
            if (offer) {
              void install(offer);
            } else {
              void resumePendingForkAndroidInstall(client).catch(() => false);
            }
          }}
        />
      ) : null}
    </>
  );
}
