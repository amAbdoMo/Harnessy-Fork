import { toServerClock } from "@t3tools/client-runtime/clock";
import { formatWorkingDurationLabel } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useMessages } from "gt-react";
import { CircleDashedIcon } from "lucide-react";
import { memo } from "react";

import { useNowSecond } from "../../hooks/useNowSecond";

function WorkingPillElapsed(props: {
  readonly environmentId: EnvironmentId;
  readonly startedMs: number;
}) {
  const nowMs = useNowSecond();
  const messages = useMessages();
  const elapsed = formatWorkingDurationLabel(
    toServerClock(props.environmentId, nowMs) - props.startedMs,
    messages,
  );
  if (!elapsed) return null;
  return <span className="tabular-nums text-muted-foreground">{elapsed}</span>;
}

export const ComposerWorkingPill = memo(function ComposerWorkingPill({
  environmentId,
  startedAt,
}: {
  readonly environmentId: EnvironmentId;
  readonly startedAt: string | null;
}) {
  const startedMs = startedAt !== null ? Date.parse(startedAt) : Number.NaN;
  return (
    <div
      role="status"
      data-composer-working-pill="true"
      className="pointer-events-none mx-auto mb-2 flex w-fit items-center gap-2 rounded-full border border-border/60 bg-card/90 px-3.5 py-1 text-xs shadow-sm backdrop-blur-md"
    >
      <CircleDashedIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="font-medium text-foreground">
        <T context="thread status">Working</T>
      </span>
      {!Number.isNaN(startedMs) ? (
        <WorkingPillElapsed environmentId={environmentId} startedMs={startedMs} />
      ) : null}
    </div>
  );
});
