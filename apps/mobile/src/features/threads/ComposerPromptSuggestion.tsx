import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  ScopedThreadRef,
  ServerConfig as T3ServerConfig,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useComposerDraftSettings } from "../../state/use-composer-drafts";
import { usePromptSuggestion } from "./usePromptSuggestion";

const ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.duration(160).reduceMotion(ReduceMotion.System);
const EXITING =
  Platform.OS === "android"
    ? FadeOut.duration(120)
    : FadeOut.duration(120).reduceMotion(ReduceMotion.System);

/**
 * Isolated sibling above the composer pill so prompt suggestion arrivals and run structure
 * updates do not re-render the composer editor or timeline.
 */
export function ComposerPromptSuggestion(props: {
  readonly environmentId: EnvironmentId;
  readonly thread: EnvironmentThreadShell;
  readonly detailRef: ScopedThreadRef | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly draftKey: string;
  readonly subscribe: boolean;
  readonly visible: boolean;
  readonly onAccept: (text: string) => void;
}) {
  const gt = useGT();
  const freshContext = useComposerDraftSettings(props.draftKey).freshContext === true;
  const { suggestion, dismiss } = usePromptSuggestion({
    environmentId: props.environmentId,
    thread: props.thread,
    detailRef: props.detailRef,
    serverConfig: props.serverConfig,
    active: props.subscribe,
  });

  if (!props.visible || freshContext || suggestion === null) {
    return null;
  }

  const row = (
    <View className="flex-row items-center gap-2.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={suggestion}
        onPress={() => props.onAccept(suggestion)}
        className="min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70"
      >
        <SymbolView name="plus.bubble" size={14} tintColorClassName="accent-icon-muted" />
        <AppText
          textRole="footnote"
          numberOfLines={2}
          className="min-w-0 flex-1 text-foreground-muted"
        >
          {suggestion}
        </AppText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Dismiss")}
        onPress={dismiss}
        hitSlop={10}
        className="min-h-6 min-w-6 items-center justify-center active:opacity-60"
      >
        <SymbolView name="xmark" size={13} tintColorClassName="accent-icon-muted" />
      </Pressable>
    </View>
  );

  return (
    <Animated.View className="mb-2" entering={ENTERING} exiting={EXITING}>
      {Platform.OS === "ios" ? (
        <GlassSurface className="px-3.5 py-2.5" style={{ borderRadius: 18 }}>
          {row}
        </GlassSurface>
      ) : (
        <View className="rounded-2xl border border-composer-border bg-card px-3.5 py-2.5">
          {row}
        </View>
      )}
    </Animated.View>
  );
}
