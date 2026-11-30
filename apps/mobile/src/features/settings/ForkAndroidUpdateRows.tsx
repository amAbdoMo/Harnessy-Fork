import { useRef, useState } from "react";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { flushMobileAppStateForUpdate } from "../updates/app-updates";
import {
  findForkAndroidUpdate,
  getForkAndroidUpdater,
  installForkAndroidUpdate,
  pairedUpdateSource,
  type ForkAndroidOffer,
} from "../updates/fork-android-updates";

export function ForkAndroidUpdateRows() {
  const gt = useGT();
  const updater = getForkAndroidUpdater();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const busy = useRef(false);
  const [offer, setOffer] = useState<ForkAndroidOffer | null>(null);
  const [state, setState] = useState<
    "idle" | "checking" | "current" | "downloading" | "installing"
  >("idle");
  if (!updater) return null;
  const client = updater;

  async function check() {
    if (busy.current) return;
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
    busy.current = true;
    setState("checking");
    try {
      const available = await findForkAndroidUpdate(client, connections);
      setOffer(available);
      setState(available ? "idle" : "current");
    } catch {
      setOffer(null);
      setState("idle");
      Dialog.alert(
        gt("Update check failed"),
        gt("Check that the paired Windows app is running and supports Android updates."),
      );
    } finally {
      busy.current = false;
    }
  }

  async function install(target: ForkAndroidOffer) {
    if (busy.current) return;
    busy.current = true;
    let listener: { remove(): void } | undefined;
    try {
      if (!client.native.canInstallForkUpdate()) {
        Dialog.alert(
          gt("Allow Harnessy to install updates"),
          gt("Allow installs from Harnessy in Android settings, then return and tap Update again."),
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
      const source = savedConnectionsById[target.environmentId]
        ? pairedUpdateSource(target.environmentId)
        : null;
      if (!source) throw new Error("The update source is disconnected.");
      listener = client.native.addListener("forkUpdateInstalling", () => setState("installing"));
      setState("downloading");
      await flushMobileAppStateForUpdate();
      await installForkAndroidUpdate(client, target, source);
    } catch {
      Dialog.alert(
        gt("Update failed"),
        gt("The update could not be verified or installed. Check for updates again."),
      );
    } finally {
      listener?.remove();
      busy.current = false;
      setState("idle");
    }
  }

  const installing = state === "downloading" || state === "installing";
  const offerSize = offer
    ? {
        version: offer.manifest.versionCode,
        size: Math.max(
          0.1,
          Math.round((offer.delta?.bytes ?? offer.manifest.bytes) / 100_000) / 10,
        ),
      }
    : null;
  return (
    <>
      <ListActionRow
        icon="arrow.clockwise"
        label={gt("Check for updates")}
        description={state === "current" ? gt("No newer Android build is available.") : undefined}
        loading={state === "checking"}
        disabled={installing}
        onPress={() => void check()}
      />
      {offer && offerSize ? (
        <ListActionRow
          icon="arrow.up.circle"
          label={gt("Update", { $context: "verb, install an update" })}
          description={
            state === "downloading"
              ? gt("Downloading update…")
              : state === "installing"
                ? gt("Installing update…")
                : offer.delta
                  ? gt("Build {version} · {size} MB delta", offerSize)
                  : gt("Build {version} · {size} MB", offerSize)
          }
          loading={installing}
          disabled={state === "checking"}
          onPress={() => void install(offer)}
        />
      ) : null}
    </>
  );
}
