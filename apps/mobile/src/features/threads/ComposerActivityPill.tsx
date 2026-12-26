import { useIsFocused } from "@react-navigation/native";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useGT, useMessages } from "gt-react-native";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import Animated, {
  FadeInDown,
  FadeOut,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppActive } from "../../lib/appState";
import { useVisibleSecondClock } from "./use-visible-second-clock";

const enter = FadeInDown.duration(180).reduceMotion(ReduceMotion.System);
const leave = FadeOut.duration(140).reduceMotion(ReduceMotion.System);

export function ComposerActivityPill(props: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
  readonly compacting: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const focused = useIsFocused();
  const active = useAppActive();
  const reducedMotion = useReducedMotion();
  const start = props.startedAt === null ? Number.NaN : Date.parse(props.startedAt);
  const now = useVisibleSecondClock(Number.isFinite(start));
  const elapsed = toServerClock(props.environmentId, now) - start;
  const label = props.compacting
    ? gt("Compacting context")
    : gt("Working", { $context: "thread status" });

  return (
    <Animated.View
      entering={enter}
      exiting={leave}
      pointerEvents="none"
      className="mb-2 min-h-9 max-w-full flex-row items-center gap-2 self-center rounded-full border border-composer-border bg-composer-surface px-3 py-1.5"
    >
      {focused && active && !reducedMotion ? (
        <AppActivityIndicator size="small" colorClassName="accent-foreground-muted" />
      ) : (
        <SymbolView
          name="circle.dashed"
          size={18}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      )}
      <Text
        accessibilityLiveRegion="polite"
        className="shrink font-t3-medium text-sm text-foreground"
        numberOfLines={1}
      >
        {label}
      </Text>
      {Number.isFinite(elapsed) ? (
        <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
          {elapsed >= 1000
            ? formatDuration(Math.floor(elapsed / 1000) * 1000, messages)
            : gt("{seconds}s", { seconds: 0 })}
        </Text>
      ) : null}
    </Animated.View>
  );
}
