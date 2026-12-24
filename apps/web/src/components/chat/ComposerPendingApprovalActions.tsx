import {
  type ProviderApprovalDecision,
  type ProviderApprovalOption,
  type RuntimeRequestId,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { memo } from "react";
import { EllipsisIcon, TriangleAlertIcon } from "lucide-react";
import { Button, InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { composerFloatingLayerProps } from "./composerEventScope";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface ComposerPendingApprovalActionsProps {
  presentation?: "composer" | "inline" | "dock" | "pill";
  requestId: RuntimeRequestId;
  isResponding: boolean;
  canRespond: boolean;
  disabled?: boolean;
  options?: ReadonlyArray<ProviderApprovalOption> | undefined;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ) => Promise<unknown>;
}

const DEFAULT_APPROVAL_OPTIONS = [
  {
    decision: "cancel",
    label: msg("Cancel", { $context: "verb, response to an approval request" }),
  },
  {
    decision: "decline",
    label: msg("Decline", { $context: "verb, response to an approval request" }),
  },
  { decision: "acceptForSession", label: msg("Always allow this session") },
  {
    decision: "accept",
    label: msg("Approve", { $context: "verb, response to an approval request" }),
  },
] satisfies ReadonlyArray<ProviderApprovalOption>;

export const ComposerPendingApprovalActions = memo(function ComposerPendingApprovalActions({
  presentation = "composer",
  requestId,
  isResponding,
  canRespond,
  disabled = false,
  options = DEFAULT_APPROVAL_OPTIONS,
  onRespondToApproval,
}: ComposerPendingApprovalActionsProps) {
  const gt = useGT();
  const m = useMessages();
  // Provider options carry server-authored labels; only the built-in defaults are translated.
  const optionLabel = (label: string) => (options === DEFAULT_APPROVAL_OPTIONS ? m(label) : label);
  const primaryOptions = options.filter(
    (option) => option.decision === "decline" || option.decision === "accept",
  );
  const moreOptions = options.filter(
    (option) => option.decision !== "decline" && option.decision !== "accept",
  );

  const isDock = presentation === "dock" || presentation === "pill";
  const isPill = presentation === "pill";
  const primaryButtons = primaryOptions.map((option) => {
    const buttonProps = {
      disabled: disabled || isResponding || !canRespond,
      "aria-description": option.warning,
      onClick: () => {
        if (!disabled && !isResponding && canRespond) {
          void onRespondToApproval(requestId, option.decision);
        }
      },
    };
    const content = (
      <>
        {option.warning ? <TriangleAlertIcon className="size-3 shrink-0" /> : null}
        <span
          className={
            presentation === "inline"
              ? "whitespace-normal"
              : isDock
                ? "truncate"
                : "max-w-40 truncate"
          }
        >
          {optionLabel(option.label)}
        </span>
      </>
    );
    const button =
      presentation === "inline" ? (
        <InlineButton
          key={option.decision}
          {...buttonProps}
          tone={option.decision === "accept" ? "default" : "muted"}
        >
          {content}
        </InlineButton>
      ) : isPill ? (
        <Button
          key={option.decision}
          {...buttonProps}
          size="sm-multiline"
          variant="ghost"
          className="min-w-0 flex-1 wrap-anywhere"
        >
          {content}
        </Button>
      ) : (
        <Button
          key={option.decision}
          {...buttonProps}
          size={isDock ? "sm" : "xs"}
          variant={option.decision === "accept" ? "default" : "outline"}
        >
          {content}
        </Button>
      );
    return option.warning ? (
      <SharedTooltipTrigger key={option.decision} render={button} label={option.warning} />
    ) : (
      button
    );
  });

  const moreMenu =
    moreOptions.length > 0 ? (
      <Menu>
        <MenuTrigger
          disabled={disabled || isResponding || !canRespond}
          render={
            presentation === "inline" ? (
              <InlineButton tone="muted" aria-label={gt("More approval options")} />
            ) : (
              <Button
                size={isDock ? "icon-sm" : "icon-xs"}
                variant={isPill ? "ghost" : "outline"}
                className={isPill ? "shrink-0" : undefined}
                aria-label={gt("More approval options")}
              />
            )
          }
        >
          {presentation === "inline" ? (
            gt("More", { $context: "button that opens more approval options" })
          ) : (
            <EllipsisIcon />
          )}
        </MenuTrigger>
        <MenuPopup {...composerFloatingLayerProps} side="top" align="end" width="content">
          {moreOptions.map((option) => {
            const item = (
              <MenuItem
                key={option.decision}
                disabled={disabled || isResponding || !canRespond}
                aria-description={option.warning}
                onClick={() => {
                  if (!disabled && !isResponding && canRespond)
                    void onRespondToApproval(requestId, option.decision);
                }}
              >
                {option.warning ? <TriangleAlertIcon className="size-3 text-warning" /> : null}
                <span className="min-w-0 whitespace-normal wrap-break-word">
                  {optionLabel(option.label)}
                </span>
              </MenuItem>
            );
            return option.warning ? (
              <SharedTooltipTrigger key={option.decision} render={item} label={option.warning} />
            ) : (
              item
            );
          })}
        </MenuPopup>
      </Menu>
    ) : null;

  if (isPill) {
    return (
      <div data-activity="choices" className="flex min-w-0 items-center gap-1.5">
        {primaryButtons}
        {moreMenu}
      </div>
    );
  }

  if (isDock) {
    return (
      <div className="flex min-w-0 items-center gap-1.5">
        <div
          className={
            primaryButtons.length > 1
              ? "grid min-w-0 flex-1 grid-cols-2 gap-1.5 [&>*]:w-full"
              : "flex min-w-0 flex-1 [&>*]:w-full"
          }
        >
          {primaryButtons}
        </div>
        {moreMenu}
      </div>
    );
  }

  return (
    <>
      {primaryButtons}
      {moreMenu}
    </>
  );
});
