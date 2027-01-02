import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { View } from "react-native";

import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { useCloudComposerSettingsSnapshot } from "./cloudComposerSession";

/** Native ThreadSettings sheet bound to the active Codex Cloud composer draft. */
export function CloudThreadSettingsRouteScreen() {
  const snapshot = useCloudComposerSettingsSnapshot();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();

  if (!snapshot) {
    return <View className="flex-1 bg-sheet" />;
  }

  return (
    <ThreadSettingsPickerScreen
      environmentId={null}
      projectId={null}
      cwd={null}
      {...(snapshot.selectedModel ? { providerInstanceId: snapshot.selectedModel.instanceId } : {})}
      providerGroups={snapshot.providerGroups}
      selectedModel={snapshot.selectedModel}
      prompt={snapshot.prompt}
      onPromptChange={snapshot.onPromptChange}
      onSelectModel={snapshot.onSelectModel}
      optionDescriptors={snapshot.optionDescriptors}
      onUpdateOptionSelections={snapshot.onUpdateOptionSelections}
      runtimeMode="full-access"
      onUpdateRuntimeMode={() => {}}
      showRuntimeOption={false}
      showManageHidden={false}
      showFavorites={false}
      onClose={() => navigation.goBack()}
    />
  );
}
