import type { ProviderInstanceId } from "@t3tools/contracts";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const columns = "grid grid-cols-[minmax(0,1fr)_2.25rem_2.25rem_4.5rem] items-center gap-x-1.5";

export function CodexAccountPickerStrip({
  accounts,
  selectedInstanceId,
  canBrowse,
  onBrowse,
}: {
  readonly accounts: ReadonlyArray<ProviderInstanceEntry>;
  readonly selectedInstanceId: ProviderInstanceId;
  readonly canBrowse: (account: ProviderInstanceEntry) => boolean;
  readonly onBrowse: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  return (
    <div
      role="group"
      aria-label={gt("Codex accounts")}
      className="mx-2 mb-1 shrink-0 overflow-hidden rounded-md border border-border/60 bg-background/40"
    >
      <div
        aria-hidden
        className={cn(
          columns,
          "border-b border-border/60 px-2 py-1 text-2xs text-muted-foreground",
        )}
      >
        <span>
          <T context="Codex account column heading">Account</T>
        </span>
        <span className="text-right">{gt("5h", { $context: "five-hour usage window" })}</span>
        <span className="text-right">{gt("7d", { $context: "seven-day usage window" })}</span>
        <span className="text-right">
          <T>Banked resets</T>
        </span>
      </div>
      <div className="max-h-21 overflow-y-auto overscroll-contain">
        {accounts.map((account) => (
          <CodexAccountPickerRow
            key={account.instanceId}
            account={account}
            selected={account.instanceId === selectedInstanceId}
            browse={canBrowse(account) ? () => onBrowse(account.instanceId) : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function CodexAccountPickerRow({
  account,
  selected,
  browse,
}: {
  readonly account: ProviderInstanceEntry;
  readonly selected: boolean;
  readonly browse?: (() => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  const limits = account.snapshot.usageLimits;
  const fiveHour = limits?.windows.find((limit) => limit.windowDurationMins === 300);
  const weekly = limits?.windows.find((limit) => limit.windowDurationMins === 10_080);
  const credits = limits?.resetCredits;
  const displayPercent = (used: number | undefined) =>
    used === undefined ? "–" : `${Math.round(used)}%`;

  const details = [
    {
      label: gt("5h", { $context: "five-hour usage window" }),
      usage: fiveHour
        ? gt("{used}% used", { used: Math.round(fiveHour.usedPercent) })
        : gt("Unavailable"),
      reset: fiveHour ? formatResetsIn(fiveHour, now, messages) : null,
    },
    {
      label: gt("7d", { $context: "seven-day usage window" }),
      usage: weekly
        ? gt("{used}% used", { used: Math.round(weekly.usedPercent) })
        : gt("Unavailable"),
      reset: weekly ? formatResetsIn(weekly, now, messages) : null,
    },
  ];

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt("Browse models for {account}", { account: account.displayName })}
            aria-pressed={selected}
            aria-disabled={browse ? undefined : true}
            onClick={browse}
            className={cn(
              columns,
              "min-h-7 w-full px-2 text-left text-xs tabular-nums outline-none transition-colors",
              "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring",
              selected && "bg-primary/10",
              browse ? "cursor-pointer hover:bg-primary/15" : "cursor-default opacity-60",
            )}
          />
        }
      >
        <span className={cn("truncate", selected && "font-semibold")}>{account.displayName}</span>
        <span
          className={cn("text-right", (fiveHour?.usedPercent ?? 0) >= 90 && "text-destructive")}
        >
          {displayPercent(fiveHour?.usedPercent)}
        </span>
        <span className={cn("text-right", (weekly?.usedPercent ?? 0) >= 90 && "text-destructive")}>
          {displayPercent(weekly?.usedPercent)}
        </span>
        <span className="text-right">{credits?.availableCount ?? "–"}</span>
      </TooltipTrigger>
      <TooltipPopup side="top" align="start">
        <div className="grid gap-1">
          <span className="font-medium">{account.displayName}</span>
          {details.map(({ label, usage, reset }) => (
            <div key={label} className="flex flex-wrap gap-x-2">
              <span>{label}</span>
              <span>{usage}</span>
              {reset ? <span className="opacity-75">{reset}</span> : null}
            </div>
          ))}
          <div className="flex flex-wrap gap-x-2">
            <span>
              <T>Banked resets</T>
            </span>
            <span>
              {credits
                ? gt("{count} available", { count: credits.availableCount })
                : gt("Unavailable")}
            </span>
          </div>
          {!browse ? (
            <span>
              <T>This account is unavailable in this chat.</T>
            </span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
