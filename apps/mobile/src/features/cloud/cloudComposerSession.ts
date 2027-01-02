import type {
  ModelSelection,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";

export interface CloudComposerSettingsSnapshot {
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly selectedModel: ModelSelection | null;
  readonly prompt: string;
  readonly optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly onPromptChange: (prompt: string) => void;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly onUpdateOptionSelections: (selections: ReadonlyArray<ProviderOptionSelection>) => void;
}

let currentSnapshot: CloudComposerSettingsSnapshot | null = null;
const listeners = new Set<() => void>();

export function setCloudComposerSettingsSnapshot(
  snapshot: CloudComposerSettingsSnapshot | null,
): void {
  currentSnapshot = snapshot;
  for (const listener of listeners) {
    listener();
  }
}

export function getCloudComposerSettingsSnapshot(): CloudComposerSettingsSnapshot | null {
  return currentSnapshot;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCloudComposerSettingsSnapshot(): CloudComposerSettingsSnapshot | null {
  return useSyncExternalStore(
    subscribe,
    getCloudComposerSettingsSnapshot,
    getCloudComposerSettingsSnapshot,
  );
}
