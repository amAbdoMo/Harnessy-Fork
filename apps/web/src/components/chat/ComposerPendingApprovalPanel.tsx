import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { type ProviderApprovalDecision, type RuntimeRequestId } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { ShieldIcon } from "lucide-react";
import { memo, useState } from "react";
import { type PendingApproval } from "../../session-logic";
import { InlineButton } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ApprovalText } from "./ApprovalText";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";

const APPROVAL_PRESENTATION = {
  command: {
    label: msg("Command approval"),
    detailLabel: msg("Command", { $context: "noun, shell command awaiting approval" }),
  },
  "file-change": {
    label: msg("File change approval"),
    detailLabel: msg("File change"),
  },
  "file-read": {
    label: msg("File read approval"),
    detailLabel: msg("File to read"),
  },
  permission: {
    label: msg("App permission approval"),
    detailLabel: msg("Permission request"),
  },
  "mcp-elicitation": {
    label: msg("App access approval"),
    detailLabel: msg("App access request"),
  },
} satisfies Record<PendingApproval["requestKind"], { label: string; detailLabel: string }>;

export function approvalPanelTitle(approval: PendingApproval): string {
  return approval.pushHooks
    ? PUSH_HOOKS_APPROVAL_LABEL
    : APPROVAL_PRESENTATION[approval.requestKind].label;
}

export const ComposerPendingApprovalPanel = memo(function ComposerPendingApprovalPanel({
  approval,
  pendingCount,
  disabled,
  isResponding,
  onRespondToApproval,
  inPill = false,
}: {
  approval: PendingApproval;
  pendingCount: number;
  disabled: boolean;
  isResponding: boolean;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
  inPill?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [collapsedRequestId, setCollapsedRequestId] = useState<RuntimeRequestId | null>(null);
  const isCollapsed = collapsedRequestId === approval.requestId;
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  const { pushHooks } = approval;
  const label = m(pushHooks ? PUSH_HOOKS_APPROVAL_LABEL : presentation.label);
  const canRespond = approval.responseCapability === "live";
  const collapsedSummary = pushHooks
    ? m(PUSH_HOOKS_APPROVAL_QUESTION)
    : approval.detail?.trim() || null;

  const body = (
    <div
      role="group"
      aria-label={label}
      data-v2-item-type="approval_request"
      data-pending-approval-dock="true"
      className={
        inPill
          ? "flex min-w-0 flex-col gap-2 px-1 pt-1 pb-0.5 text-xs"
          : "flex flex-col gap-2.5 px-3.5 pt-2.5 pb-2"
      }
    >
      {inPill && (approval.appName || approval.fullAccessOverride) ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-1">
          {approval.appName ? (
            <span className="min-w-0 truncate text-muted-foreground">{approval.appName}</span>
          ) : null}
          {approval.fullAccessOverride ? (
            <span className="ms-auto">
              <Popover>
                <PopoverTrigger openOnHover render={<InlineButton tone="muted" />}>
                  {m(FULL_ACCESS_OVERRIDE_QUESTION)}
                </PopoverTrigger>
                <PopoverPopup
                  aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
                  tooltipStyle
                  side="top"
                  align="start"
                >
                  <p className="max-w-72 text-xs leading-relaxed text-foreground">
                    {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
                  </p>
                </PopoverPopup>
              </Popover>
            </span>
          ) : null}
        </div>
      ) : null}
      <div className={inPill ? "flex min-w-0 flex-col gap-2 px-1 pt-0.5" : "contents"}>
        {pushHooks ? (
          <div className="flex flex-col gap-1.5">
            <span className="block min-w-0 text-xs text-foreground select-text! wrap-anywhere">
              {m(PUSH_HOOKS_APPROVAL_QUESTION)}
            </span>
            <PushHooksApprovalDetails pushHooks={pushHooks} />
          </div>
        ) : (
          <ApprovalText
            text={approval.detail || label}
            label={m(presentation.detailLabel)}
            className={
              inPill
                ? approval.requestKind === "command"
                  ? "text-xs/5 text-foreground"
                  : "font-sans text-xs/5 text-muted-foreground"
                : "rounded-lg bg-background/55 px-2.5 py-2 text-xs/5 text-foreground"
            }
          />
        )}
        {!inPill && approval.appName ? (
          <span className="text-xs text-muted-foreground wrap-anywhere">{approval.appName}</span>
        ) : null}
        {approval.reason ? (
          <span className="text-xs text-muted-foreground select-text wrap-anywhere">
            {approval.reason}
          </span>
        ) : null}
      </div>
      {canRespond ? (
        <ComposerPendingApprovalActions
          presentation={inPill ? "pill" : "dock"}
          requestId={approval.requestId}
          disabled={disabled}
          isResponding={isResponding}
          canRespond={canRespond}
          options={approval.options}
          onRespondToApproval={onRespondToApproval}
        />
      ) : (
        <span className="text-xs text-warning">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </span>
      )}
      {!inPill && approval.fullAccessOverride ? (
        <div>
          <Popover>
            <PopoverTrigger openOnHover render={<InlineButton tone="muted" />}>
              {m(FULL_ACCESS_OVERRIDE_QUESTION)}
            </PopoverTrigger>
            <PopoverPopup
              aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
              tooltipStyle
              side="top"
              align="start"
            >
              <p className="max-w-72 text-xs leading-relaxed text-foreground">
                {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
              </p>
            </PopoverPopup>
          </Popover>
        </div>
      ) : null}
    </div>
  );

  if (inPill) {
    return body;
  }

  return (
    <Collapsible
      open={!isCollapsed}
      onOpenChange={(open) => {
        setCollapsedRequestId(open ? null : approval.requestId);
      }}
      data-pending-approval-dock="true"
    >
      <CollapsiblePanel>
        <ComposerBanner.Scroll>
          <ComposerBanner.Body className="p-0">{body}</ComposerBanner.Body>
        </ComposerBanner.Scroll>
      </CollapsiblePanel>
      <CollapsibleTrigger
        render={<ComposerBanner.Row render={<button type="button" />} />}
        title={isCollapsed ? gt("Show approval request") : gt("Hide approval request")}
        data-pending-approval-toggle={isCollapsed ? "collapsed" : "expanded"}
        className="border-t border-border/40 px-3.5 py-1.5"
      >
        <ComposerBanner.Content className={isCollapsed ? undefined : "justify-center"}>
          <ShieldIcon aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="shrink-0 font-medium text-foreground">{label}</span>
          {pendingCount > 1 ? <ComposerBanner.Count>1/{pendingCount}</ComposerBanner.Count> : null}
          {!isCollapsed ? <ComposerBanner.ToggleIcon expanded /> : null}
          {isCollapsed && collapsedSummary ? (
            <>
              <ComposerBanner.Separator />
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                {collapsedSummary}
              </span>
            </>
          ) : null}
        </ComposerBanner.Content>
        {isCollapsed ? (
          <ComposerBanner.Actions className="gap-0">
            <ComposerBanner.ToggleIcon expanded={false} />
          </ComposerBanner.Actions>
        ) : null}
      </CollapsibleTrigger>
    </Collapsible>
  );
});
