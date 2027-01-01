import { RelativeTime } from "../../components/RelativeTime";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cloudStatus, isRunning } from "./ProjectCloudScreen";
import { savedProject, syncProject, type CloudProject } from "./projectGateway";
import type { CloudItem } from "./cloudHistory";

export function useCloudHistory(visible: boolean) {
  const [project, setProject] = useState<CloudProject | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sync the saved VPS grant while Chats is visible, including when the paired computer is offline
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    async function refresh() {
      if (loading || !active || AppState.currentState !== "active") return;
      clearTimeout(timer);
      loading = true;
      const data = await savedProject()
        .then((token) => (token ? syncProject(token) : null))
        .catch(() => null);
      loading = false;
      if (!active) return;
      setProject(data);
      if (data?.tasks.some((row) => isRunning(row.status))) timer = setTimeout(refresh, 10000);
    }
    void refresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      active = false;
      clearTimeout(timer);
      sub.remove();
    };
  }, [visible]);
  return project;
}
export function CloudChatRow({ item }: { item: CloudItem }) {
  const navigation = useNavigation();
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        navigation.navigate("ProjectCloud", { taskId: item.task.id, repository: item.repository })
      }
      className="mx-2 flex-row items-start gap-2 rounded-2xl pl-7 pr-3 py-2 active:bg-subtle"
    >
      <View className="mt-0.5 size-[20px] items-center justify-center rounded-md bg-subtle">
        <SymbolView name="cloud" size={15} tintColorClassName="accent-icon-muted" />
      </View>
      <View className="flex-1 gap-1">
        <Text className="text-base font-t3-medium" numberOfLines={1}>
          {item.task.title}
        </Text>
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          {cloudStatus(item.task, gt)} · {item.repository.split("/").at(-1)}
        </Text>
      </View>
      {item.task.created && Number.isFinite(new Date(item.task.created * 1000).getTime()) ? (
        <Text className="text-xs text-foreground-muted">
          <RelativeTime timestamp={new Date(item.task.created * 1000).toISOString()} />
        </Text>
      ) : null}
    </Pressable>
  );
}
