import { useGT } from "gt-react-native";
import { use, useRef, useState } from "react";
import { Pressable, ScrollView, View, type ViewInstance } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { OverlayPortal } from "../../components/ui/OverlayPortal";
import { useHardwareBack } from "../../lib/backHandler";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { flattenThemeColor, themeColorWithAlpha } from "../../lib/mobileTheme";
import { WindowHingeContext } from "../../native/window-hinge-context";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { Site } from "./destinations";

type DestinationId = "local" | "cloud" | Site;

type AnchorSnapshot = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly keyboardWasVisible: boolean;
};

type OverlayFrame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = 6;
const MIN_POPUP_WIDTH = 248;
const MAX_POPUP_WIDTH = 312;

export function DestinationMenu(props: {
  value: DestinationId;
  disabled: boolean;
  servers: Readonly<Record<string, { enabled: boolean }>>;
  onSelect: (value: DestinationId) => void;
}) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const windowHinge = use(WindowHingeContext);
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);

  const anchorRef = useRef<ViewInstance | null>(null);
  const overlayRef = useRef<ViewInstance | null>(null);
  const [anchor, setAnchor] = useState<AnchorSnapshot | null>(null);
  const [overlay, setOverlay] = useState<OverlayFrame | null>(null);

  const labels: Record<DestinationId, string> = {
    local: gt("Local"),
    cloud: gt("Codex Cloud"),
    dev_abdom_me: gt("WordPress · Dev"),
    abdo_mohamed: gt("WordPress · Live"),
  };
  const label = labels[props.value];

  const close = () => {
    setAnchor(null);
    setOverlay(null);
  };

  useHardwareBack(anchor !== null, () => {
    close();
    return true;
  });

  const open = () => {
    if (props.disabled) return;
    const node = anchorRef.current;
    if (!node || typeof node.measureInWindow !== "function") {
      setAnchor({ x: 12, y: 420, width: 140, height: 48, keyboardWasVisible: keyboardVisible });
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height, keyboardWasVisible: keyboardVisible });
    });
  };

  const measureOverlay = () => {
    const updateOverlay = (next: OverlayFrame) => {
      setOverlay((current) =>
        current &&
        current.x === next.x &&
        current.y === next.y &&
        current.width === next.width &&
        current.height === next.height
          ? current
          : next,
      );
    };
    const node = overlayRef.current;
    if (!node || typeof node.measureInWindow !== "function") {
      updateOverlay({ x: 0, y: 0, width: 390, height: 844 });
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      updateOverlay({ x, y, width, height });
    });
  };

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

  const localItems: Array<{
    readonly id: DestinationId;
    readonly title: string;
    readonly subtitle?: string;
    readonly icon: AppSymbolName;
  }> = [
    { id: "local", title: labels.local, icon: "desktopcomputer" },
    ...(props.servers.dev_abdom_me?.enabled
      ? [
          {
            id: "dev_abdom_me" as const,
            title: labels.dev_abdom_me,
            subtitle: "dev.abdom.me",
            icon: "globe" as const,
          },
        ]
      : []),
    ...(props.servers.abdo_mohamed?.enabled
      ? [
          {
            id: "abdo_mohamed" as const,
            title: labels.abdo_mohamed,
            subtitle: "abdom.me",
            icon: "globe" as const,
          },
        ]
      : []),
  ];

  const cloudItems: Array<{
    readonly id: DestinationId;
    readonly title: string;
    readonly subtitle?: string;
    readonly icon: AppSymbolName;
  }> = [
    {
      id: "cloud",
      title: labels.cloud,
      subtitle: gt("VPS project"),
      icon: "cloud",
    },
  ];

  const localAnchor =
    anchor === null || overlay === null
      ? null
      : {
          x: anchor.x - overlay.x,
          y: anchor.y - overlay.y,
          width: anchor.width,
          height: anchor.height,
        };

  const desiredWidth = overlay
    ? Math.max(MIN_POPUP_WIDTH, Math.min(MAX_POPUP_WIDTH, overlay.width - SCREEN_MARGIN * 2))
    : MIN_POPUP_WIDTH;
  const horizontal =
    localAnchor === null || overlay === null
      ? { left: SCREEN_MARGIN, width: desiredWidth }
      : deriveMenuHorizontalPlacement({
          anchorX: localAnchor.x,
          anchorWidth: localAnchor.width,
          overlayWidth: overlay.width,
          desiredWidth,
          margin: SCREEN_MARGIN,
          hinge: windowHinge && { x: windowHinge.x - overlay.x, width: windowHinge.width },
        });
  const vertical =
    localAnchor === null || overlay === null
      ? { bottom: 96, maxHeight: 320 }
      : deriveMenuVerticalPlacement({
          anchorY: localAnchor.y,
          anchorHeight: localAnchor.height,
          overlayHeight: overlay.height,
          keyboardInset: keyboardVisible ? keyboardHeight : 0,
          gap: ANCHOR_GAP,
          margin: SCREEN_MARGIN,
          minHeight: 160,
        });

  const foreground = themeVariables["--color-foreground"];
  const cardAlt = themeVariables["--color-card-alt"];
  // Default dark themes share #111111 for card and card-alt; lift slightly with a desktop-style rim border so the menu stays distinct from the chat canvas.
  const surfaceBg = isDark
    ? flattenThemeColor(themeColorWithAlpha(foreground, 0.08), cardAlt)
    : cardAlt;
  const borderColor = themeColorWithAlpha(foreground, isDark ? 0.14 : 0.12);
  const selectedBg = themeColorWithAlpha(foreground, isDark ? 0.09 : 0.06);
  const separatorColor = themeColorWithAlpha(foreground, isDark ? 0.1 : 0.08);
  const scrimColor = isDark ? "rgba(0, 0, 0, 0.34)" : "rgba(0, 0, 0, 0.12)";

  const renderRow = (item: {
    readonly id: DestinationId;
    readonly title: string;
    readonly subtitle?: string;
    readonly icon: AppSymbolName;
  }) => {
    const selected = props.value === item.id;
    return (
      <Pressable
        key={item.id}
        accessibilityRole="menuitem"
        accessibilityState={{ selected }}
        accessibilityLabel={item.subtitle ? `${item.title} · ${item.subtitle}` : item.title}
        onPress={() => {
          close();
          if (item.id !== props.value) props.onSelect(item.id);
        }}
        className="min-h-[48px] flex-row items-center gap-2.5 rounded-lg px-3 py-2 active:opacity-75"
        style={selected ? { backgroundColor: selectedBg } : undefined}
      >
        <SymbolView
          name={item.icon}
          size={16}
          type="monochrome"
          tintColorClassName={selected ? "accent-foreground" : "accent-icon-muted"}
        />
        <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
          <Text
            className={
              selected
                ? "shrink text-sm font-t3-semibold text-foreground"
                : "shrink text-sm font-t3-medium text-foreground"
            }
            numberOfLines={1}
          >
            {item.title}
          </Text>
          {item.subtitle ? (
            <Text className="shrink text-xs text-foreground-muted" numberOfLines={1}>
              · {item.subtitle}
            </Text>
          ) : null}
        </View>
        {selected ? (
          <SymbolView
            name="checkmark"
            size={14}
            type="monochrome"
            tintColorClassName="accent-foreground"
          />
        ) : null}
      </Pressable>
    );
  };

  return (
    <>
      <Pressable
        ref={anchorRef}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: anchor !== null }}
        collapsable={false}
        onPress={open}
        className="min-h-[48px] justify-center"
      >
        <View
          pointerEvents="none"
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {control}
        </View>
      </Pressable>
      {anchor === null ? null : (
        <OverlayPortal>
          <View
            ref={overlayRef}
            collapsable={false}
            className="absolute inset-0"
            onLayout={measureOverlay}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Close menu")}
              onPress={close}
              className="absolute inset-0"
              style={{ backgroundColor: scrimColor }}
            />
            {localAnchor === null ? null : (
              <View
                testID="destination-menu-popup"
                className="absolute overflow-hidden"
                style={{
                  left: horizontal.left,
                  width: horizontal.width,
                  ...vertical,
                  backgroundColor: surfaceBg,
                  borderColor,
                  borderWidth: 1,
                  borderRadius: 14,
                  shadowColor: "#000000",
                  shadowOffset: { width: 0, height: 10 },
                  shadowOpacity: isDark ? 0.55 : 0.18,
                  shadowRadius: 24,
                  elevation: 16,
                }}
              >
                <ScrollView
                  contentContainerStyle={{ padding: 6 }}
                  bounces={false}
                  keyboardShouldPersistTaps="always"
                  showsVerticalScrollIndicator={false}
                >
                  {localItems.map(renderRow)}
                  <View
                    style={{
                      height: 1,
                      marginVertical: 4,
                      marginHorizontal: 6,
                      backgroundColor: separatorColor,
                    }}
                  />
                  {cloudItems.map(renderRow)}
                </ScrollView>
              </View>
            )}
          </View>
        </OverlayPortal>
      )}
    </>
  );
}
