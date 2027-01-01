import { useGT } from "gt-react-native";
import { View } from "react-native";
import { Menu } from "../../components/ui/Menu";
import { ComposerInlineControl } from "../../components/ComposerToolbar";
import type { Site } from "./destinations";

export function DestinationMenu(props: {
  value: "local" | "cloud" | Site;
  disabled: boolean;
  servers: Readonly<Record<string, { enabled: boolean }>>;
  onSelect: (value: "local" | "cloud" | Site) => void;
}) {
  const gt = useGT();
  const labels = {
    local: gt("Local"),
    cloud: gt("Codex Cloud"),
    dev_abdom_me: gt("WordPress · Dev"),
    abdo_mohamed: gt("WordPress · Live"),
  };
  const choices = ["local", "cloud", "dev_abdom_me", "abdo_mohamed"] as const;
  const label = labels[props.value];
  const control = (
    <ComposerInlineControl
      static
      disabled={props.disabled}
      label={label}
      icon={
        props.value === "cloud" ? "cloud" : props.value === "local" ? "desktopcomputer" : "globe"
      }
    />
  );
  if (props.disabled) return control;
  return (
    <Menu
      accessibilityLabel={label}
      actions={choices
        .filter((id) => id === "local" || id === "cloud" || props.servers[id]?.enabled)
        .map((id) => ({
          id,
          title:
            id === "cloud"
              ? labels.cloud + " · " + gt("VPS project")
              : id === "abdo_mohamed"
                ? labels[id] + " · abdom.me"
                : id === "dev_abdom_me"
                  ? labels[id] + " · dev.abdom.me"
                  : labels.local,
          state: props.value === id ? "on" : "off",
        }))}
      onPressAction={({ nativeEvent }) => {
        const next = choices.find((id) => id === nativeEvent.event);
        if (next && next !== props.value) props.onSelect(next);
      }}
    >
      <View pointerEvents="none" className="min-h-[48px] justify-center">
        {control}
      </View>
    </Menu>
  );
}
