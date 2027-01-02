import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CloudProject } from "./projectGateway";

const mocks = vi.hoisted(() => {
  const listeners = new Set<(state: string) => void>();
  return {
    appState: {
      currentState: "active",
      addEventListener: vi.fn((_event: string, listener: (state: string) => void) => {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      }),
    },
    savedProject: vi.fn<() => Promise<string | null>>(),
    syncProject: vi.fn<(token: string) => Promise<CloudProject>>(),
  };
});

vi.mock("react-native", () => ({
  AppState: mocks.appState,
  Pressable: () => null,
  View: () => null,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (text: string) => text,
}));
vi.mock("../../components/RelativeTime", () => ({ RelativeTime: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./ProjectCloudScreen", () => ({ cloudStatus: () => "Working" }));
vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  getRandomBytes: (n: number) => new Uint8Array(n),
  digestStringAsync: vi.fn(),
}));
vi.mock("./projectGateway", async () => {
  const actual = await vi.importActual<typeof import("./projectGateway")>("./projectGateway");
  return {
    ...actual,
    savedProject: mocks.savedProject,
    syncProject: mocks.syncProject,
  };
});

import { useCloudHistory } from "./CloudChatRow";
import { invalidateCloudHistory } from "./cloudHistory";
import { GatewayError } from "./projectGateway";

const token = "hc_" + "a".repeat(43);
const runningProject: CloudProject = {
  repository: "owner/pilot",
  files: ["add.js"],
  max_files: 8,
  tasks: [
    {
      id: "a".repeat(32),
      title: "Running task",
      path: "add.js",
      revision: "1".repeat(40),
      status: "queued",
      decision: null,
      patch_sha256: null,
      account: null,
      reason: null,
      pr_number: null,
      created: 1700000000,
    },
  ],
};

const readyProject: CloudProject = {
  ...runningProject,
  tasks: [{ ...runningProject.tasks[0]!, status: "ready" }],
};

function Harness(props: { visible: boolean; onValue: (value: CloudProject | null) => void }) {
  props.onValue(useCloudHistory(props.visible));
  return null;
}

describe("useCloudHistory", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.appState.currentState = "active";
    mocks.savedProject.mockReset();
    mocks.syncProject.mockReset();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps last good data and keeps polling across transient errors, then recovers", async () => {
    mocks.savedProject.mockResolvedValue(token);
    mocks.syncProject
      .mockResolvedValueOnce(runningProject)
      .mockRejectedValueOnce(new GatewayError({ message: "offline" }))
      .mockResolvedValueOnce(readyProject);

    let latest: CloudProject | null = null;
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(<Harness visible onValue={(v) => (latest = v)} />);
    });
    expect(latest).toEqual(runningProject);

    // First poll hits transient offline error: keep last good data and continue polling.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(mocks.syncProject).toHaveBeenCalledTimes(2);
    expect(latest).toEqual(runningProject);

    // Next poll succeeds and updates to ready.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(mocks.syncProject).toHaveBeenCalledTimes(3);
    expect(latest).toEqual(readyProject);
  });

  it("clears data and stops polling on auth failure or disconnect", async () => {
    mocks.savedProject.mockResolvedValue(token);
    mocks.syncProject
      .mockResolvedValueOnce(runningProject)
      .mockRejectedValueOnce(new GatewayError({ message: "auth" }));

    let latest: CloudProject | null = null;
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(<Harness visible onValue={(v) => (latest = v)} />);
    });
    expect(latest).toEqual(runningProject);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(latest).toBeNull();

    // No further polling after auth revocation.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(mocks.syncProject).toHaveBeenCalledTimes(2);

    // Disconnect via split-view invalidation also clears immediately.
    mocks.syncProject.mockResolvedValueOnce(readyProject);
    await act(async () => {
      invalidateCloudHistory();
    });
    expect(latest).toEqual(readyProject);

    mocks.savedProject.mockResolvedValue(null);
    await act(async () => {
      invalidateCloudHistory();
    });
    expect(latest).toBeNull();
  });

  it("refreshes immediately on split-view invalidation even when a refresh is already in flight", async () => {
    const firstSync = Promise.withResolvers<CloudProject>();
    mocks.savedProject.mockResolvedValue(token);
    mocks.syncProject.mockReturnValueOnce(firstSync.promise).mockResolvedValueOnce(readyProject);

    let latest: CloudProject | null = null;
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    await act(async () => {
      root.render(<Harness visible onValue={(v) => (latest = v)} />);
    });
    expect(mocks.syncProject).toHaveBeenCalledTimes(1);

    // Mutation happens in split view while the initial sync is still in flight.
    invalidateCloudHistory();

    await act(async () => {
      firstSync.resolve(runningProject);
    });

    await vi.waitFor(() => expect(mocks.syncProject).toHaveBeenCalledTimes(2));
    expect(latest).toEqual(readyProject);
  });
});
