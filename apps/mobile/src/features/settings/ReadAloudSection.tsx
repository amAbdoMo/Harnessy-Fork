import { READ_ALOUD_SPEEDS, type ReadAloudSettings } from "@t3tools/contracts";
import * as Speech from "expo-speech";
import { useGT } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { alertReadAloudError } from "../read-aloud/ReadAloudButton";
import { readAloudController } from "../read-aloud/playback";
import { useReadAloudSettings } from "../read-aloud/useReadAloudSettings";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { CatalogPicker } from "./CatalogPicker";

export function ReadAloudSection() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const settings = useReadAloudSettings();
  const save = useAtomCommand(saveMobilePreferences);
  const enabled = settings.provider === "system";
  const [picker, setPicker] = useState<"speed" | "voice" | null>(null);
  const [voices, setVoices] = useState<Speech.Voice[]>([]);
  const state = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const preview = state.id === "preview" && state.status !== "error";
  const format = new Intl.NumberFormat(locale);
  const change = (patch: Partial<ReadAloudSettings>) => {
    readAloudController.stop();
    setPicker(null);
    void save({ readAloud: { ...settings, ...patch } });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Enumerate installed system voices only when the picker is opened.
  useEffect(() => {
    if (picker !== "voice") return;
    let active = true;
    void Speech.getAvailableVoicesAsync().then(
      (list) => {
        if (active) setVoices(list);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [picker]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The voice sample belongs to this settings screen.
  useEffect(
    () => () => {
      if (readAloudController.getSnapshot().id === "preview") readAloudController.stop();
    },
    [],
  );
  return (
    <>
      <SettingsSection title={gt("Read aloud")}>
        <SettingsSwitchRow
          label={gt("System voices")}
          value={enabled}
          onValueChange={(on) => change({ provider: on ? "system" : "off" })}
        />
        {enabled ? (
          <>
            <ListActionRow
              label={gt("Voice")}
              onPress={() => setPicker(picker === "voice" ? null : "voice")}
            />
            <ListActionRow
              label={gt("Playback speed: {speed}×", { speed: format.format(settings.speed) })}
              onPress={() => setPicker(picker === "speed" ? null : "speed")}
            />
            <SettingsSwitchRow
              label={gt("Skip code blocks")}
              value={settings.skipCodeBlocks}
              onValueChange={(skipCodeBlocks) => change({ skipCodeBlocks })}
            />
            <SettingsSwitchRow
              label={gt("Background playback")}
              value={settings.backgroundPlayback}
              onValueChange={(backgroundPlayback) => change({ backgroundPlayback })}
            />
            <ListActionRow
              label={preview ? gt("Stop") : gt("Preview voice")}
              onPress={() =>
                preview
                  ? readAloudController.stop()
                  : void readAloudController
                      .start("preview", gt("This is how your replies will sound."), settings)
                      .then(() => alertReadAloudError("preview", gt("Could not read aloud")))
              }
            />
          </>
        ) : null}
      </SettingsSection>
      {enabled && picker === "speed" ? (
        <SettingsSection title={gt("Playback speed")}>
          {READ_ALOUD_SPEEDS.map((speed) => (
            <ListChoiceRow
              key={speed}
              label={gt("{speed}×", { speed: format.format(speed) })}
              selected={settings.speed === speed}
              onPress={() => change({ speed })}
            />
          ))}
        </SettingsSection>
      ) : null}
      {enabled && picker === "voice" ? (
        <CatalogPicker
          items={[
            { id: "", name: gt("Default"), language: "auto" },
            ...voices.map((v) => ({ id: v.identifier, name: v.name, language: v.language })),
          ]}
          value={settings.voice}
          onChange={(v) => change({ voice: v.id, language: v.language })}
          describe={(v) => (v.id ? v.language : undefined)}
          searchLabel={gt("Search voices")}
          placeholder={gt("Search voices")}
          empty={gt("No voices found")}
          showAllLabel={() => gt("Show all")}
        />
      ) : null}
    </>
  );
}
