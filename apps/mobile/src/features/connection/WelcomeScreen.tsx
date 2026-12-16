import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { FadeInDown, ReduceMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, Ellipse, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { MOBILE_BRAND_MARK_SOURCE } from "../../components/brandAssets";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { MOBILE_BRAND_NAME } from "../../lib/mobileBranding";
import { hasCloudPublicConfig } from "../cloud/publicConfig";

function WelcomeArt({ dark }: { dark: boolean }) {
  const blue = dark ? "#72bcff" : "#2861cc";
  return (
    <View
      accessible={false}
      className="w-full items-center justify-center"
      style={{ aspectRatio: 1.8 }}
    >
      <Svg width="100%" height="100%" viewBox="0 0 360 200">
        <Defs>
          <RadialGradient id="glow" cx="50%" cy="55%" rx="50%" ry="45%">
            <Stop offset="0" stopColor="#387bff" stopOpacity={dark ? 0.53 : 0.23} />
            <Stop offset="1" stopColor="#387bff" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="horizon" cx="50%" cy="0%" rx="36%" ry="45%">
            <Stop offset="0" stopColor={blue} stopOpacity={0.85} />
            <Stop offset="1" stopColor="#185ddb" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="360" height="200" fill="url(#glow)" />
        <Ellipse
          cx="180"
          cy="91"
          rx="119"
          ry="30"
          rotation={-16}
          origin="180,91"
          fill="none"
          stroke={blue}
          strokeOpacity={0.45}
        />
        <Ellipse
          cx="180"
          cy="91"
          rx="98"
          ry="41"
          rotation={22}
          origin="180,91"
          fill="none"
          stroke={blue}
          strokeOpacity={0.28}
        />
        <Path d="M0 195 Q180 88 360 195 V200 H0 Z" fill="url(#horizon)" />
        <Path d="M36 176 Q180 107 324 176" fill="none" stroke={blue} strokeOpacity={0.6} />
        {[
          [71, 129],
          [94, 48],
          [263, 122],
          [286, 51],
          [232, 35],
          [141, 121],
          [116, 80],
          [227, 54],
        ].map(([x, y], i) => (
          <Circle key={x} cx={x} cy={y} r={i % 3 === 0 ? 2.8 : 1.6} fill={blue} />
        ))}
      </Svg>
      <Animated.View
        entering={ZoomIn.duration(480).reduceMotion(ReduceMotion.System)}
        style={{ position: "absolute", top: "25%" }}
      >
        <Image
          source={MOBILE_BRAND_MARK_SOURCE}
          style={{ width: 72, height: 72, borderRadius: 18 }}
        />
      </Animated.View>
    </View>
  );
}

export function WelcomeScreen({
  onPair,
  onAccount,
  onSettings,
}: {
  onPair: () => void;
  onAccount: () => void;
  onSettings: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const dark = useControlTheme().colorScheme === "dark";
  const cloud = hasCloudPublicConfig();
  const foreground = dark ? "#fff" : "#111318";
  const background = dark ? "#000" : "#fff";
  return (
    <ScrollView
      style={{ backgroundColor: background }}
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: insets.top + 16,
        paddingBottom: insets.bottom + 24,
        paddingHorizontal: Math.max(20, insets.left, insets.right),
      }}
    >
      <View className="w-full max-w-[420px] items-center">
        <WelcomeArt dark={dark} />
        <Animated.View
          entering={FadeInDown.duration(320).reduceMotion(ReduceMotion.System)}
          className="w-full items-center"
        >
          <Text
            accessibilityRole="header"
            className="text-center font-t3-bold"
            style={{ fontSize: 32, lineHeight: 39, letterSpacing: -1.2, color: foreground }}
          >
            {gt("Welcome to {product}", { product: MOBILE_BRAND_NAME })}
          </Text>
          <Text
            className="mt-3 max-w-[290px] text-center"
            style={{ fontSize: 17, lineHeight: 24, color: dark ? "#b3b5be" : "#575967" }}
          >
            {cloud
              ? gt("Sign in once to connect to all your computers.")
              : gt("Pair with a QR code or address")}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={cloud ? onAccount : onPair}
            className="mt-9 min-h-[54px] w-full flex-row items-center justify-center gap-2.5 rounded-[18px] px-4 py-3 active:opacity-75"
            style={{ backgroundColor: foreground }}
          >
            <Text
              className="shrink text-center font-t3-bold"
              style={{ color: background, fontSize: 17 }}
            >
              {cloud
                ? gt("Sign in to {product}", { product: "Remote Access" })
                : gt("Connect a computer")}
            </Text>
            <SymbolView name="arrow.right" size={17} weight="semibold" tintColor={background} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={cloud ? onPair : onSettings}
            className="mt-1.5 min-h-[54px] items-center justify-center px-4 py-3 active:opacity-70"
          >
            <Text className="text-center underline" style={{ color: foreground }}>
              {cloud ? gt("Connect locally instead") : gt("Settings")}
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </ScrollView>
  );
}
