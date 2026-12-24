import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { speechModelDownloadPercent } from "@t3tools/shared/speech";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, CircleAlertIcon, MicIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useState,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { useNavigate } from "@tanstack/react-router";

import { ActivitySpinner } from "./ComposerActivityPillParts";
import { VoiceInputErrorPill, VOICE_ERROR_LABELS } from "./VoiceInputErrorPill";
import { VoiceInputPill, VoiceWaveform } from "./VoiceInputPill";
import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { Button, InlineButton } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type DownloadProgress = { downloaded: number; total: number } | null;

const keepFocus = (event: PointerEvent) => event.preventDefault();

/** One short status line per phase; also mirrored into the preview annotation editor. */
export function resolveSpeechPresentation(
  state: VoiceInputState,
  progress: DownloadProgress,
  resolve: MessageResolver = m,
): { status: string | null; active: boolean } {
  switch (state.phase) {
    case "idle":
      return { status: null, active: false };
    case "error":
      return { status: state.error ?? resolve(msg("Voice input failed")), active: false };
    case "preparing":
      return {
        status: progress
          ? resolve(
              msg("Downloading model {percent}%", {
                percent: speechModelDownloadPercent(
                  progress.downloaded,
                  Math.max(1, progress.total),
                ),
              }),
            )
          : resolve(msg("Starting…")),
        active: true,
      };
    case "recording":
      return {
        status: resolve(msg("Recording", { $context: "voice input status" })),
        active: true,
      };
    case "transcribing":
      return { status: resolve(msg("Transcribing…")), active: true };
    case "post-processing":
      return { status: resolve(msg("Cleaning up…")), active: true };
  }
}

function formatElapsed(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function RecordingStatus(props: {
  level: number;
  preparing: boolean;
  recordingStartedAt?: number | null | undefined;
  recordingLimitSeconds?: number | undefined;
}) {
  const { preparing, recordingStartedAt } = props;
  const [elapsedSeconds, setElapsedSeconds] = useState(() =>
    recordingStartedAt ? Math.max(0, Math.floor((Date.now() - recordingStartedAt) / 1_000)) : 0,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the timer displaying the native recording duration
  useEffect(() => {
    if (preparing) return;
    const startedAt = recordingStartedAt ?? Date.now();
    const timer = window.setInterval(
      () => setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1_000)),
      250,
    );
    return () => window.clearInterval(timer);
  }, [preparing, recordingStartedAt]);

  return (
    <>
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          preparing ? "bg-muted-foreground/40" : "bg-destructive",
        )}
      />
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {formatElapsed(preparing ? 0 : elapsedSeconds)}
        {props.recordingLimitSeconds !== undefined
          ? ` / ${formatElapsed(props.recordingLimitSeconds)}`
          : ""}
      </span>
      <div className="me-1.5 flex w-16 min-w-0 shrink grow">
        <VoiceWaveform level={props.level} />
      </div>
    </>
  );
}

function ShortcutTooltip(props: {
  label: string;
  shortcut?: string | null | undefined;
  children: ReactElement;
}) {
  return (
    <SharedTooltipTrigger
      render={props.children}
      label={
        <>
          {props.label}
          {props.shortcut ? ` (${props.shortcut})` : ""}
        </>
      }
    />
  );
}

/** The recording-stop square, matching the composer's interrupt glyph. */
function StopGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="currentColor"
      aria-hidden="true"
      className="size-3 text-destructive"
    >
      <rect x="2" y="2" width="8" height="8" rx="1.5" />
    </svg>
  );
}

/** Silence is not a failure: its note is quiet and clears itself after a moment. */
export function useQuietNoSpeech(state: VoiceInputState, onDismiss: () => void): boolean {
  const heardNothing = state.phase === "error" && state.errorCode === "no-speech";
  const dismiss = useEffectEvent(onDismiss);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer clears the "no speech" note
  useEffect(() => {
    if (!heardNothing) return;
    const timer = window.setTimeout(dismiss, 2_500);
    return () => window.clearTimeout(timer);
  }, [heardNothing]);
  return heardNothing;
}

export interface ComposerVoiceStep {
  readonly state: VoiceInputState;
  readonly level: number;
  readonly recordingStartedAt: number | null;
  readonly disabled: boolean;
  readonly finishShortcutLabel?: string | null;
  onStart(): void;
  onStop(): void;
  onCancel(): void;
  onSkipPostProcessing(): void;
}

export function composerVoiceStepShown(step: Pick<ComposerVoiceStep, "state">): boolean {
  return step.state.phase !== "idle";
}

export function ComposerVoiceStepFace({
  step,
  working,
}: {
  readonly step: ComposerVoiceStep;
  readonly working: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const navigate = useNavigate();
  const { state } = step;
  const presentation = resolveSpeechPresentation(state, null, resolve);

  let face: ReactNode;
  let controls: ReactNode = null;

  if (state.phase === "recording") {
    face = (
      <span
        data-activity="dictation"
        role="status"
        aria-live="off"
        aria-label={presentation.status ?? undefined}
        className="flex min-w-0 items-center gap-2 px-3"
      >
        {working ? <ActivitySpinner /> : null}
        <RecordingStatus
          preparing={false}
          level={step.level}
          recordingStartedAt={step.recordingStartedAt}
        />
      </span>
    );
    controls = (
      <>
        <SharedTooltipTrigger
          render={
            <InlineButton
              aria-label={gt("Cancel voice input")}
              onPointerDown={keepFocus}
              onClick={step.onCancel}
            />
          }
          label={gt("Cancel voice input ({shortcut})", { shortcut: "Esc" })}
        >
          <XIcon aria-hidden />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <InlineButton
              aria-label={gt("Finish voice input")}
              onPointerDown={keepFocus}
              onClick={step.onStop}
            />
          }
          label={
            step.finishShortcutLabel
              ? gt("Finish voice input ({shortcut})", { shortcut: step.finishShortcutLabel })
              : gt("Finish voice input")
          }
        >
          <CheckIcon aria-hidden />
        </SharedTooltipTrigger>
      </>
    );
  } else if (state.phase === "error" && state.errorCode === "no-speech") {
    face = (
      <span data-activity="main" role="status" className="text-muted-foreground">
        <span className="max-w-72 truncate">{gt("No speech heard")}</span>
      </span>
    );
  } else if (state.phase === "error") {
    const message = state.error ?? gt("Voice input failed");
    const errorLabel = state.errorCode ? VOICE_ERROR_LABELS[state.errorCode] : undefined;
    const openSettings = state.errorAction === "settings";
    const actionText = openSettings
      ? gt("Settings")
      : state.errorCode === "transcription-failed"
        ? gt("Retry", { $context: "verb, retries transcription" })
        : gt("Record again");
    const actionLabel = openSettings
      ? gt("Open voice settings")
      : state.errorCode === "transcription-failed"
        ? gt("Retry transcription")
        : gt("Record again");
    face = (
      <SharedTooltipTrigger
        render={<span data-activity="main" tabIndex={0} role="status" aria-label={message} />}
        label={message}
      >
        <CircleAlertIcon aria-hidden className="text-destructive" />
        <span className="max-w-72 truncate">
          {errorLabel ? resolve(errorLabel) : gt("Voice input failed")}
        </span>
      </SharedTooltipTrigger>
    );
    controls = (
      <>
        {state.errorAction ? (
          <InlineButton
            aria-label={actionLabel}
            disabled={step.disabled && !openSettings}
            onPointerDown={keepFocus}
            onClick={() => {
              if (openSettings) {
                step.onCancel();
                void navigate({ to: "/settings/voice" });
              } else {
                step.onStart();
              }
            }}
          >
            {actionText}
          </InlineButton>
        ) : null}
        <SharedTooltipTrigger
          render={
            <InlineButton
              aria-label={gt("Dismiss voice input error")}
              onPointerDown={keepFocus}
              onClick={step.onCancel}
            />
          }
          label={gt("Dismiss ({shortcut})", { shortcut: "Esc" })}
        >
          <XIcon aria-hidden />
        </SharedTooltipTrigger>
      </>
    );
  } else {
    face = (
      <span data-activity="main" role="status">
        <ActivitySpinner />
        <span className="max-w-72 truncate">{presentation.status}</span>
      </span>
    );
    if (state.phase === "post-processing") {
      controls = (
        <InlineButton onPointerDown={keepFocus} onClick={step.onSkipPostProcessing}>
          {gt("Skip", { $context: "verb, skips cleaning up the transcript" })}
        </InlineButton>
      );
    }
  }

  return (
    <>
      {face}
      {controls ? <span data-activity="controls">{controls}</span> : null}
    </>
  );
}

export function ComposerSpeechButton(props: {
  state: VoiceInputState;
  shortcutLabel?: string | null;
  disabled?: boolean;
  /** Compact matches the `xs` buttons beside text-field editors. */
  size?: "default" | "compact";
  /** Report active dictation states in ComposerActivityPill so this button keeps one size. */
  floatingStatus?: boolean;
  onStart(): void;
  onStop?: (() => void) | undefined;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { phase } = props.state;
  if (!props.floatingStatus && phase !== "idle") return null;

  const recording = phase === "recording";
  const idle = phase === "idle" || phase === "error";
  const label = idle
    ? phase === "error" && props.state.errorCode === "transcription-failed"
      ? gt("Retry transcription")
      : gt("Start voice input")
    : recording
      ? gt("Stop voice input")
      : (resolveSpeechPresentation(props.state, null, resolve).status ?? gt("Start voice input"));

  const onClick = () => {
    if (recording) {
      props.onStop?.();
    } else if (idle && !props.disabled) {
      props.onStart();
    }
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size={props.size === "compact" ? "icon-xs" : "icon-sm"}
          variant="ghost"
          aria-label={label}
          aria-busy={!idle && !recording ? true : undefined}
          aria-disabled={!idle && !recording ? true : undefined}
          disabled={idle && props.disabled}
          onPointerDown={keepFocus}
          onClick={onClick}
          className="shrink-0"
        />
      }
      label={
        <>
          <div>
            {label}
            {(idle || recording) && props.shortcutLabel ? ` (${props.shortcutLabel})` : ""}
          </div>
          {recording ? <div>{gt("Esc discards the recording")}</div> : null}
        </>
      }
    >
      {idle ? <MicIcon /> : recording ? <StopGlyph /> : <Spinner aria-hidden size="sm" />}
    </SharedTooltipTrigger>
  );
}

export function ComposerSpeechRecordingPill(props: {
  state: VoiceInputState;
  progress: DownloadProgress;
  finishShortcutLabel?: string | null;
  cancelShortcutLabel?: string | null;
  level: number;
  recordingStartedAt?: number | null | undefined;
  recordingLimitSeconds?: number | undefined;
  /** Compact matches the `xs` buttons beside text-field editors. */
  size?: "default" | "compact";
  onStart(): void;
  disabled?: boolean;
  onStop(): void;
  onCancel(): void;
  onSkipPostProcessing(): void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { phase } = props.state;
  const compact = props.size === "compact";
  if (phase === "error") {
    return (
      <VoiceInputErrorPill
        size={props.size}
        error={props.state.error}
        errorAction={props.state.errorAction}
        errorCode={props.state.errorCode}
        disabled={props.disabled ?? false}
        cancelShortcutLabel={props.cancelShortcutLabel ?? null}
        onRetry={props.onStart}
        onDismiss={props.onCancel}
      />
    );
  }
  const presentation = resolveSpeechPresentation(props.state, props.progress, m);
  if (!presentation.active) return null;
  const recording = phase === "recording";
  const starting = phase === "preparing" && props.progress === null;
  const showRecordingLayout = starting || recording;
  const trailing = showRecordingLayout || phase === "post-processing";

  return (
    <VoiceInputPill size={props.size}>
      <ShortcutTooltip label={gt("Cancel voice input")} shortcut={props.cancelShortcutLabel}>
        <Button
          type="button"
          size={compact ? "icon-xs" : "icon-sm-pill"}
          variant="ghost"
          aria-label={gt("Cancel voice input")}
          onPointerDown={keepFocus}
          onClick={props.onCancel}
          className="shrink-0"
        >
          <XIcon />
        </Button>
      </ShortcutTooltip>
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 overflow-hidden",
          !trailing && "pe-2.5",
        )}
        role="status"
        aria-live={recording ? "off" : "polite"}
        aria-label={presentation.status ?? undefined}
      >
        {showRecordingLayout ? (
          <>
            {starting && <span className="sr-only">{presentation.status}</span>}
            <RecordingStatus
              preparing={starting}
              level={starting ? 0 : props.level}
              recordingStartedAt={props.recordingStartedAt}
              recordingLimitSeconds={props.recordingLimitSeconds}
            />
          </>
        ) : (
          <>
            <Spinner aria-hidden size="sm" tone="muted" className="shrink-0" />
            <span className="min-w-0 truncate text-sm text-muted-foreground">
              {presentation.status}
            </span>
          </>
        )}
      </div>
      {phase === "post-processing" ? (
        <Button
          type="button"
          size={compact ? "xs" : "sm-pill"}
          variant="ghost"
          onPointerDown={keepFocus}
          onClick={props.onSkipPostProcessing}
          className="shrink-0"
        >
          {gt("Skip", { $context: "verb, skips cleaning up the transcript" })}
        </Button>
      ) : showRecordingLayout ? (
        <ShortcutTooltip label={gt("Finish voice input")} shortcut={props.finishShortcutLabel}>
          <Button
            type="button"
            size={compact ? "icon-xs" : "icon-sm-pill"}
            aria-label={gt("Finish voice input")}
            disabled={starting}
            onPointerDown={keepFocus}
            onClick={props.onStop}
            className="shrink-0"
          >
            {starting ? <Spinner aria-hidden /> : <CheckIcon />}
          </Button>
        </ShortcutTooltip>
      ) : null}
    </VoiceInputPill>
  );
}
