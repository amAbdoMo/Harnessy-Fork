import { toServerClock } from "@t3tools/client-runtime/clock";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { EnvironmentId } from "@t3tools/contracts";
import type { SecretRequestItem } from "@t3tools/client-runtime/secret-request";
import { useGT, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  LockIcon,
  MessageCircleQuestionMarkIcon,
  ShieldIcon,
} from "lucide-react";
import {
  type ComponentProps,
  memo,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { tickTextContent } from "~/lib/tickTextContent";
import { ActivitySpinner, measurePill } from "./ComposerActivityPillParts";
import { approvalPanelTitle, ComposerPendingApprovalPanel } from "./ComposerPendingApprovalPanel";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import { type ComposerVoiceStep, ComposerVoiceStepFace } from "./ComposerSpeechButton";
import { ComposerPendingSecretRequestPanel } from "./SecretRequestCard";
import "./ComposerActivityPill.css";

function ActivityTime({ start, environmentId }: { start: number; environmentId: EnvironmentId }) {
  const m = useMessages();
  return (
    <span
      data-activity="elapsed"
      className="truncate text-muted-foreground tabular-nums"
      ref={tickTextContent((now) => {
        const duration = Math.max(
          0,
          Math.floor((toServerClock(environmentId, now) - start) / 1000),
        );
        return duration === 0 ? "0s" : formatDuration(duration * 1000, m);
      }, true)}
    />
  );
}

/** The pill's face. It stays as it was while the pill fades out, instead of turning into another. */
const PillFace = memo(
  function PillFace({ children }: { readonly children: ReactNode; readonly leaving: boolean }) {
    return children;
  },
  (_shown, next) => next.leaving,
);

export interface ComposerActivityPillProps {
  readonly environmentId: EnvironmentId;
  readonly working: boolean;
  readonly compacting?: boolean;
  readonly startedAt: string | null;
  readonly question: Omit<
    ComponentProps<typeof ComposerPendingUserInputPanel>,
    "inPill" | "pillCollapsed"
  > | null;
  readonly approval: Omit<ComponentProps<typeof ComposerPendingApprovalPanel>, "inPill"> | null;
  readonly secret: {
    readonly environmentId: EnvironmentId;
    readonly item: SecretRequestItem;
  } | null;
  readonly voice?: ComposerVoiceStep | null;
  readonly scroll?: {
    readonly summary: string | null;
    readonly onClick: () => void;
  } | null;
  /** Hidden while the composer command menu covers it, while staying mounted to keep draft answers. */
  readonly parked?: boolean;
}

export const ComposerActivityPill = memo(function ComposerActivityPill({
  environmentId,
  working,
  compacting = false,
  startedAt,
  question,
  approval,
  secret,
  voice = null,
  scroll = null,
  parked = false,
}: ComposerActivityPillProps) {
  const gt = useGT();
  const m = useMessages();

  const activeQuestion = question && question.pendingUserInputs.length > 0 ? question : null;
  const activeApproval = activeQuestion ? null : approval;
  const activeSecret = activeQuestion || activeApproval ? null : secret;
  const hasRequest = activeQuestion !== null || activeApproval !== null || activeSecret !== null;
  const activeVoice = !parked && !hasRequest ? voice : null;
  const isBusy = working || compacting;
  const shown = hasRequest || activeVoice !== null || isBusy;

  const questionRequest = activeQuestion?.pendingUserInputs[0];
  const questionKey =
    questionRequest && activeQuestion
      ? `${questionRequest.requestId}-${activeQuestion.questionIndex}`
      : null;
  const key =
    questionKey ??
    activeApproval?.approval.requestId ??
    activeSecret?.item.id ??
    (compacting ? "compacting" : "working");

  const [toggle, setToggle] = useState<{ key: string; open: boolean } | null>(null);
  const expanded = toggle?.key === key ? toggle.open : hasRequest;
  const detail = hasRequest;
  const open = !parked && expanded && detail;

  const frameRef = useRef<HTMLDivElement>(null);
  const closesOnOutsidePress = open && !hasRequest;
  const closeOnOutsidePress = useEffectEvent((event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Element) || frameRef.current?.contains(target)) return;
    if (target.closest("[data-base-ui-portal]")) return;
    setToggle({ key, open: false });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for presses outside an expandable pill
  useEffect(() => {
    const ownerDocument = frameRef.current?.ownerDocument;
    if (!closesOnOutsidePress || !ownerDocument) return;
    ownerDocument.addEventListener("pointerdown", closeOnOutsidePress, true);
    return () => ownerDocument.removeEventListener("pointerdown", closeOnOutsidePress, true);
  }, [closesOnOutsidePress]);

  const visible = shown || scroll !== null;
  const [faded, setFaded] = useState(true);
  if (visible && faded) setFaded(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the held face once the 140ms fade is over
  useEffect(() => {
    if (visible || faded) return;
    const timer = window.setTimeout(() => setFaded(true), 160);
    return () => window.clearTimeout(timer);
  }, [visible, faded]);

  const startedMs = startedAt !== null ? Date.parse(startedAt) : Number.NaN;
  const showElapsed = !hasRequest && isBusy && Number.isFinite(startedMs);

  const label = activeQuestion
    ? gt("Question waiting")
    : activeApproval
      ? m(approvalPanelTitle(activeApproval.approval))
      : activeSecret
        ? activeSecret.item.label
        : compacting
          ? gt("Compacting context")
          : gt("Working", { $context: "thread status" });

  const scrollTitle = [gt("Scroll to end"), scroll?.summary].filter(Boolean).join(" · ");

  return (
    <div
      data-activity="anchor"
      data-composer-working-pill={
        isBusy && !hasRequest && activeVoice === null ? "true" : undefined
      }
      data-chat-composer-dictation-pill={activeVoice !== null ? "true" : undefined}
      data-reserve-space={(!parked && shown) || undefined}
      style={parked ? { display: "none" } : undefined}
    >
      <div ref={frameRef} data-activity="frame" data-expanded={open} inert={!visible || parked}>
        <div
          ref={measurePill}
          data-activity="inner"
          style={{
            width: open ? "min(460px,100cqi)" : "max-content",
          }}
        >
          {activeQuestion ? (
            <div hidden={!open} data-activity="question">
              <ComposerPendingUserInputPanel {...activeQuestion} inPill pillCollapsed={!open} />
            </div>
          ) : activeApproval && open ? (
            <div data-activity="question">
              <ComposerPendingApprovalPanel {...activeApproval} inPill />
            </div>
          ) : activeSecret && open ? (
            <div data-activity="question">
              <ComposerPendingSecretRequestPanel
                environmentId={activeSecret.environmentId}
                item={activeSecret.item}
                inPill
              />
            </div>
          ) : null}
          <div data-activity="summary" data-paired={shown && scroll !== null ? "" : undefined}>
            <PillFace leaving={!visible && !faded}>
              {activeVoice !== null ? (
                <ComposerVoiceStepFace step={activeVoice} working={isBusy} />
              ) : shown ? (
                <button
                  type="button"
                  data-activity="main"
                  disabled={!detail}
                  aria-expanded={detail ? open : undefined}
                  data-pending-user-input-toggle={
                    activeQuestion ? (open ? "expanded" : "collapsed") : undefined
                  }
                  data-pending-approval-toggle={
                    activeApproval ? (open ? "expanded" : "collapsed") : undefined
                  }
                  data-pending-secret-toggle={
                    activeSecret ? (open ? "expanded" : "collapsed") : undefined
                  }
                  onClick={() => setToggle({ key, open: !open })}
                >
                  {activeQuestion ? (
                    <MessageCircleQuestionMarkIcon className="text-warning" aria-hidden />
                  ) : activeApproval ? (
                    <ShieldIcon className="text-warning" aria-hidden />
                  ) : activeSecret ? (
                    <LockIcon className="text-warning" aria-hidden />
                  ) : (
                    <ActivitySpinner />
                  )}
                  <span aria-live={hasRequest ? "polite" : undefined} className="max-w-72 truncate">
                    {label}
                  </span>
                  {activeApproval && activeApproval.pendingCount > 1 ? (
                    <span className="text-muted-foreground tabular-nums">
                      1/{activeApproval.pendingCount}
                    </span>
                  ) : null}
                  {showElapsed ? (
                    <ActivityTime start={startedMs} environmentId={environmentId} />
                  ) : null}
                  {hasRequest ? (
                    open ? (
                      <ChevronDownIcon aria-hidden className="text-muted-foreground" />
                    ) : (
                      <ChevronUpIcon aria-hidden className="text-muted-foreground" />
                    )
                  ) : null}
                </button>
              ) : (
                <button
                  type="button"
                  aria-label={scrollTitle}
                  data-scroll-to-end={scroll ? "true" : undefined}
                  disabled={!scroll}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={scroll?.onClick}
                  data-activity="main"
                >
                  <ChevronDownIcon aria-hidden />
                  <span className="truncate">{scrollTitle}</span>
                </button>
              )}
            </PillFace>
          </div>
        </div>
        {shown ? (
          <button
            type="button"
            aria-label={scrollTitle}
            data-scroll-to-end={scroll ? "true" : undefined}
            aria-hidden={!scroll}
            disabled={!scroll}
            onPointerDown={(event) => event.preventDefault()}
            onClick={scroll?.onClick}
            data-activity="arrow"
          >
            <ArrowDownIcon aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
});
