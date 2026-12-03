import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  startedTurn: null as ReturnType<typeof deferred<unknown>> | null,
}));

vi.mock(import("../../state/use-orchestration-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useOrchestrationCommand: (() => async (value: { readonly input: unknown }) => {
    state.startedTurn?.resolve(value.input);
    return AsyncResult.success(undefined);
  }) as never,
}));

import { render } from "../../../test/render";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { deriveProviderInstanceEntries, type ProviderInstanceEntry } from "../../providerInstances";
import { CODEX_AUTO_SWITCH_KEY } from "./codexAutoSwitch";
import { useComposerResume } from "./useComposerResume";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function setup() {
  const startedTurn = deferred<unknown>();
  state.startedTurn = startedTurn;
  return { startedTurn };
}

const threadA = ThreadId.make("thread:a");
const threadAModel = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
const threadBModel = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus" };

function composerShowing(selectedModelSelection: typeof threadAModel) {
  return { getSendContext: () => ({ selectedModelSelection }) } as never;
}

function ResumeButton(props: {
  readonly activeThread?: { readonly id: ThreadId; readonly runtime?: unknown };
  readonly providerInstanceEntries?: ReadonlyArray<ProviderInstanceEntry>;
  readonly composerRef: ComposerHandleRef;
  readonly persistSettings: () => Promise<AtomCommandResult<void, unknown>>;
}) {
  const { onResume } = useComposerResume({
    environmentId: EnvironmentId.make("environment:test"),
    routeThreadKey: "environment:test:thread:a",
    currentRouteThreadKeyRef: { current: "environment:test:thread:a" },
    activeThread: (props.activeThread ?? { id: threadA }) as never,
    resumableRunId: RunId.make("run:interrupted"),
    hasHeldQueuedRuns: false,
    canResume: true,
    isSendBusy: false,
    isRevertingCheckpoint: false,
    threadDetailLoading: false,
    activeEnvironmentUnavailable: false,
    runtimeMode: "full-access",
    localCheckoutBranchMismatch: null,
    ...(props.providerInstanceEntries
      ? { providerInstanceEntries: props.providerInstanceEntries }
      : {}),
    composerRef: props.composerRef,
    persistThreadSettingsForNextTurn: props.persistSettings,
    clearUsageLimitsFor: () => undefined,
    scrollToEnd: () => undefined,
    setThreadError: () => undefined,
  });
  return (
    <button type="button" onClick={() => void onResume()}>
      Resume
    </button>
  );
}

it("continues on the resumed thread's model after the composer moves to another thread", async () => {
  const { startedTurn } = setup();
  const settingsPersisted = deferred<AtomCommandResult<void, unknown>>();
  // ChatView keeps one composer across thread routes, so its ref follows navigation.
  const composerRef: ComposerHandleRef = { current: composerShowing(threadAModel) };
  await using screen = await render(
    <ResumeButton composerRef={composerRef} persistSettings={() => settingsPersisted.promise} />,
  );

  await screen.getByRole("button", { name: "Resume" }).click();
  composerRef.current = composerShowing(threadBModel);
  settingsPersisted.resolve(AsyncResult.success(undefined));

  expect(await startedTurn.promise).toMatchObject({
    threadId: threadA,
    manualContinuationOfRunId: "run:interrupted",
    modelSelection: threadAModel,
  });
});

it("attaches codexQuotaFallback when resuming a usage-limited Codex run", async () => {
  const { startedTurn } = setup();
  const checkedAt = "2099-12-02T12:00:00.000Z";
  const makeCodex = (id: string, usedPercent: number): ServerProvider => ({
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    status: "ready",
    checkedAt,
    version: null,
    auth: { status: "authenticated", email: `${id}@example.test` },
    continuation: { groupKey: "shared" },
    models: [
      { slug: threadAModel.model, name: threadAModel.model, isCustom: false, capabilities: null },
    ],
    skills: [],
    slashCommands: [],
    usageLimits: {
      checkedAt,
      windows: [
        { id: "primary", kind: "session", label: "5h", windowDurationMins: 300, usedPercent },
        {
          id: "secondary",
          kind: "weekly",
          label: "7d",
          windowDurationMins: 10_080,
          usedPercent: 10,
        },
      ],
    },
  });
  const alternate = makeCodex("codex_backup", 12);
  window.localStorage.setItem(CODEX_AUTO_SWITCH_KEY, JSON.stringify(true));
  try {
    const composerRef: ComposerHandleRef = { current: composerShowing(threadAModel) };
    await using screen = await render(
      <ResumeButton
        activeThread={{
          id: threadA,
          runtime: {
            status: "failed",
            lastErrorClass: "usage_limit",
            providerInstanceId: threadAModel.instanceId,
            usageLimitResetAt: null,
          },
        }}
        providerInstanceEntries={deriveProviderInstanceEntries([makeCodex("codex", 40), alternate])}
        composerRef={composerRef}
        persistSettings={async () => AsyncResult.success(undefined)}
      />,
    );

    await screen.getByRole("button", { name: "Resume" }).click();

    expect(await startedTurn.promise).toMatchObject({
      threadId: threadA,
      manualContinuationOfRunId: "run:interrupted",
      modelSelection: threadAModel,
      codexQuotaFallback: alternate.instanceId,
    });
  } finally {
    window.localStorage.removeItem(CODEX_AUTO_SWITCH_KEY);
  }
});
