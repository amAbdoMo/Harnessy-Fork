import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useHardwareBack } from "../../lib/backHandler";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { CloudModel } from "./projectGateway";

export const DEFAULT_CLOUD_MODELS: readonly CloudModel[] = [
  {
    id: "gpt-6.3-astra",
    name: "GPT-6.3-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"],
    default_effort: "low",
  },
  {
    id: "gpt-6.2-astra",
    name: "GPT-6.2-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "low",
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "medium",
  },
  {
    id: "gpt-6.1-terra",
    name: "GPT-6.1 Terra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "low",
  },
  {
    id: "gpt-6.1-sol",
    name: "GPT-6.1-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "medium",
  },
  {
    id: "gpt-6-astra",
    name: "GPT-6-Astra",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "low",
  },
  {
    id: "gpt-6-sol",
    name: "GPT-6-Sol",
    efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    default_effort: "medium",
  },
  {
    id: "gpt-6-luna",
    name: "GPT-6-Luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    default_effort: "medium",
  },
  {
    id: "gpt-5.6-luna",
    name: "GPT-5.6-Luna",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    default_effort: "medium",
  },
];

export function formatCloudEffortLabel(effort: string, gt: ReturnType<typeof useGT>): string {
  switch (effort) {
    case "low":
      return gt("Low");
    case "medium":
      return gt("Medium");
    case "high":
      return gt("High");
    case "xhigh":
      return gt("Extra High");
    case "max":
      return gt("Max");
    case "ultra":
      return gt("Ultra");
    case "persistent":
      return gt("Persistent");
    default:
      return effort;
  }
}

export function shortCloudModelLabel(
  entry: CloudModel | undefined,
  gt: ReturnType<typeof useGT>,
): string {
  if (!entry) return gt("Codex");
  return entry.name.replace(/^GPT-/i, "").replace(/-/g, " ");
}

export function CloudModelPickerSheet(props: {
  readonly open: boolean;
  readonly models: readonly CloudModel[];
  readonly supportsOptions: boolean;
  readonly model: string;
  readonly effort: string;
  readonly accounts?: ReadonlyArray<{ readonly name: string; readonly available?: boolean }>;
  readonly account: string;
  readonly busy: boolean;
  readonly onSelectModel: (model: string) => void;
  readonly onSelectEffort: (effort: string) => void;
  readonly onSelectAccount: (account: string) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  useHardwareBack(props.open, () => {
    props.onClose();
    return true;
  });

  if (!props.open) return null;

  const foreground = themeVariables["--color-foreground"];
  const cardAlt = themeVariables["--color-card-alt"];
  const surfaceBg = isDark
    ? flattenThemeColor(themeColorWithAlpha(foreground, 0.08), cardAlt)
    : cardAlt;
  const borderColor = themeColorWithAlpha(foreground, isDark ? 0.14 : 0.12);
  const selectedBg = themeColorWithAlpha(foreground, isDark ? 0.1 : 0.07);
  const separatorColor = themeColorWithAlpha(foreground, isDark ? 0.1 : 0.08);
  const scrimColor = isDark ? "rgba(0, 0, 0, 0.56)" : "rgba(0, 0, 0, 0.24)";

  const selectedModel = props.models.find((entry) => entry.id === props.model);
  const efforts = selectedModel?.efforts ?? props.models[0]?.efforts ?? [];
  const effectiveEffort = props.effort && efforts.includes(props.effort) ? props.effort : "";

  return (
    <OverlayPortal>
      <View className="absolute inset-0 justify-end">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Close model settings")}
          onPress={props.onClose}
          className="absolute inset-0"
          style={{ backgroundColor: scrimColor }}
        />
        <View
          testID="cloud-model-picker-sheet"
          className="max-h-[82%] overflow-hidden rounded-t-3xl"
          style={{
            backgroundColor: surfaceBg,
            borderTopColor: borderColor,
            borderLeftColor: borderColor,
            borderRightColor: borderColor,
            borderTopWidth: 1,
            borderLeftWidth: 1,
            borderRightWidth: 1,
            paddingBottom: Math.max(insets.bottom, 16),
            elevation: 20,
          }}
        >
          <View className="flex-row items-center justify-between px-5 pt-4 pb-2">
            <Text className="text-base font-t3-semibold text-foreground">
              {gt("Model and reasoning")}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Done")}
              onPress={props.onClose}
              className="min-h-[48px] min-w-[48px] items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView
                name="xmark"
                size={16}
                type="monochrome"
                tintColorClassName="accent-icon-muted"
              />
            </Pressable>
          </View>
          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="always"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, gap: 14 }}
          >
            {!props.supportsOptions ? (
              <Text textRole="footnote" className="rounded-xl bg-subtle p-3 text-foreground-muted">
                {gt("This VPS gateway uses its default Codex model and reasoning settings.")}
              </Text>
            ) : null}

            <View className="gap-1">
              <Text textRole="caption" className="px-2 pb-1 font-t3-medium text-foreground-muted">
                {gt("Model")}
              </Text>
              <Pressable
                accessibilityRole="menuitem"
                accessibilityState={{
                  selected: !props.model,
                  disabled: props.busy || !props.supportsOptions,
                }}
                disabled={props.busy || !props.supportsOptions}
                onPress={() => {
                  props.onSelectModel("");
                  props.onSelectEffort("");
                }}
                className="min-h-[48px] flex-row items-center gap-3 rounded-xl px-3 py-2 active:opacity-75"
                style={[
                  !props.model ? { backgroundColor: selectedBg } : undefined,
                  !props.supportsOptions ? { opacity: 0.55 } : undefined,
                ]}
              >
                <ProviderIcon provider="codex" size={18} />
                <Text className="flex-1 text-sm font-t3-medium text-foreground">
                  {gt("Codex default")}
                </Text>
                {!props.model ? (
                  <SymbolView
                    name="checkmark"
                    size={15}
                    type="monochrome"
                    tintColorClassName="accent-foreground"
                  />
                ) : null}
              </Pressable>
              {props.models.map((entry) => {
                const selected = props.model === entry.id;
                return (
                  <Pressable
                    key={entry.id}
                    accessibilityRole="menuitem"
                    accessibilityState={{
                      selected,
                      disabled: props.busy || !props.supportsOptions,
                    }}
                    disabled={props.busy || !props.supportsOptions}
                    onPress={() => {
                      props.onSelectModel(entry.id);
                      if (props.effort && !entry.efforts.includes(props.effort)) {
                        props.onSelectEffort("");
                      }
                    }}
                    className="min-h-[48px] flex-row items-center gap-3 rounded-xl px-3 py-2 active:opacity-75"
                    style={[
                      selected ? { backgroundColor: selectedBg } : undefined,
                      !props.supportsOptions ? { opacity: 0.55 } : undefined,
                    ]}
                  >
                    <ProviderIcon provider="codex" size={18} />
                    <Text
                      className={
                        selected
                          ? "flex-1 text-sm font-t3-semibold text-foreground"
                          : "flex-1 text-sm font-t3-medium text-foreground"
                      }
                    >
                      {entry.name}
                    </Text>
                    {selected ? (
                      <SymbolView
                        name="checkmark"
                        size={15}
                        type="monochrome"
                        tintColorClassName="accent-foreground"
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>

            {efforts.length > 0 ? (
              <>
                <View style={{ height: 1, backgroundColor: separatorColor }} />
                <View className="gap-2">
                  <Text textRole="caption" className="px-2 font-t3-medium text-foreground-muted">
                    {gt("Reasoning effort")}
                  </Text>
                  <View className="flex-row flex-wrap gap-2 px-1">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{
                        selected: !effectiveEffort,
                        disabled: props.busy || !props.supportsOptions,
                      }}
                      disabled={props.busy || !props.supportsOptions}
                      onPress={() => props.onSelectEffort("")}
                      className="min-h-[48px] items-center justify-center rounded-xl border px-3.5 py-2 active:opacity-75"
                      style={{
                        borderColor: !effectiveEffort ? foreground : borderColor,
                        backgroundColor: !effectiveEffort ? selectedBg : "transparent",
                        opacity: props.supportsOptions ? 1 : 0.55,
                      }}
                    >
                      <Text className="text-sm font-t3-medium text-foreground">
                        {gt("Default")}
                      </Text>
                    </Pressable>
                    {efforts.map((level) => {
                      const selected = effectiveEffort === level;
                      return (
                        <Pressable
                          key={level}
                          accessibilityRole="button"
                          accessibilityState={{
                            selected,
                            disabled: props.busy || !props.supportsOptions,
                          }}
                          disabled={props.busy || !props.supportsOptions}
                          onPress={() => props.onSelectEffort(level)}
                          className="min-h-[48px] items-center justify-center rounded-xl border px-3.5 py-2 active:opacity-75"
                          style={{
                            borderColor: selected ? foreground : borderColor,
                            backgroundColor: selected ? selectedBg : "transparent",
                            opacity: props.supportsOptions ? 1 : 0.55,
                          }}
                        >
                          <Text
                            className={
                              selected
                                ? "text-sm font-t3-semibold text-foreground"
                                : "text-sm font-t3-medium text-foreground"
                            }
                          >
                            {formatCloudEffortLabel(level, gt)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </>
            ) : null}

            {props.accounts && props.accounts.length > 0 ? (
              <>
                <View style={{ height: 1, backgroundColor: separatorColor }} />
                <View className="gap-1">
                  <Text
                    textRole="caption"
                    className="px-2 pb-1 font-t3-medium text-foreground-muted"
                  >
                    {gt("Account")}
                  </Text>
                  <Pressable
                    accessibilityRole="menuitem"
                    accessibilityState={{ selected: !props.account, disabled: props.busy }}
                    disabled={props.busy}
                    onPress={() => props.onSelectAccount("")}
                    className="min-h-[48px] flex-row items-center gap-3 rounded-xl px-3 py-2 active:opacity-75"
                    style={!props.account ? { backgroundColor: selectedBg } : undefined}
                  >
                    <Text className="flex-1 text-sm font-t3-medium text-foreground">
                      {gt("Automatic")}
                    </Text>
                    {!props.account ? (
                      <SymbolView
                        name="checkmark"
                        size={15}
                        type="monochrome"
                        tintColorClassName="accent-foreground"
                      />
                    ) : null}
                  </Pressable>
                  {props.accounts.map((entry) => {
                    const selected = props.account === entry.name;
                    const disabled = props.busy || !entry.available;
                    return (
                      <Pressable
                        key={entry.name}
                        accessibilityRole="menuitem"
                        accessibilityState={{ selected, disabled }}
                        disabled={disabled}
                        onPress={() => props.onSelectAccount(entry.name)}
                        className="min-h-[48px] flex-row items-center gap-3 rounded-xl px-3 py-2 active:opacity-75"
                        style={[
                          selected ? { backgroundColor: selectedBg } : undefined,
                          disabled ? { opacity: 0.5 } : undefined,
                        ]}
                      >
                        <Text className="flex-1 text-sm font-t3-medium text-foreground">
                          {entry.name}
                        </Text>
                        {selected ? (
                          <SymbolView
                            name="checkmark"
                            size={15}
                            type="monochrome"
                            tintColorClassName="accent-foreground"
                          />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}

            <View className="pt-2">
              <Button fullWidth tone="primary" label={gt("Done")} onPress={props.onClose} />
            </View>
          </ScrollView>
        </View>
      </View>
    </OverlayPortal>
  );
}
