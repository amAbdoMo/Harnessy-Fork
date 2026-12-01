import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useMessages, T } from "gt-react";
import { PlusIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { ChatGptUsageButton } from "./ChatGptUsageButton";
import { RedactedSensitiveText } from "./RedactedSensitiveText";
import { SettingsSection } from "./settingsLayout";

type CodexAccount = Pick<
  ServerProvider,
  "instanceId" | "driver" | "displayName" | "auth" | "usageLimits" | "enabled"
>;

export function CodexAccountsSection({
  accounts,
  onAdd,
  onManage,
  onRefresh,
  refreshing,
}: {
  readonly accounts: ReadonlyArray<CodexAccount>;
  readonly onAdd?: (() => void) | undefined;
  readonly onManage: (instanceId: ProviderInstanceId) => void;
  readonly onRefresh?: (() => void) | undefined;
  readonly refreshing: boolean;
}) {
  const gt = useGT();
  const now = Date.parse(`${useNowMinute()}Z`);
  return (
    <SettingsSection
      title={gt("Codex accounts")}
      variant="plain"
      headerAction={
        <div className="flex flex-wrap items-center gap-2">
          {onRefresh &&
          accounts.some((account) => account.enabled && account.auth.status === "authenticated") ? (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={refreshing}
              aria-busy={refreshing}
              onClick={onRefresh}
            >
              <RefreshIcon refreshing={refreshing} />
              <T>Refresh usage</T>
            </Button>
          ) : null}
          {onAdd ? (
            <Button size="xs" variant="outline" onClick={onAdd}>
              <PlusIcon />
              <T>Add account</T>
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-2.5 px-3 sm:px-4">
        <p className="text-xs text-muted-foreground">
          <T>Choose your work or personal account from the model picker in each chat.</T>
        </p>
        {accounts.length === 0 ? (
          <p className="rounded-lg border border-border/60 px-3 py-3 text-sm text-muted-foreground">
            <T>Set up a Codex account to see its usage here.</T>
          </p>
        ) : null}
        {accounts.map((account) => (
          <CodexAccountCard
            key={account.instanceId}
            account={account}
            now={now}
            onManage={onManage}
          />
        ))}
      </div>
    </SettingsSection>
  );
}

function CodexAccountCard({
  account,
  now,
  onManage,
}: {
  readonly account: CodexAccount;
  readonly now: number;
  readonly onManage: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const signedIn = account.enabled && account.auth.status === "authenticated";
  const limits = signedIn ? account.usageLimits : undefined;
  const windows = limits?.windows ?? [];
  const credits = limits?.resetCredits;
  const name = account.displayName ?? gt("Codex", { $context: "provider name" });
  const limitsFailed = limits?.unavailable?.reason === "probeFailed";
  const hasDirectUsage = windows.length > 0 || credits !== undefined;

  return (
    <article aria-label={name} className="rounded-lg border border-border/60 bg-card/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProviderInstanceIcon
            driverKind={account.driver}
            displayName={name}
            className="size-8 rounded-md bg-muted"
          />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold">{name}</h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              <span>
                {!account.enabled
                  ? gt("Disabled")
                  : signedIn
                    ? (account.auth.label ?? gt("Signed in"))
                    : gt("Sign-in required")}
              </span>
              {account.enabled ? (
                <RedactedSensitiveText
                  value={account.auth.email}
                  ariaLabel={gt("Show or hide email for {account}", { account: name })}
                  revealTooltip={gt("Click to reveal email")}
                  hideTooltip={gt("Click to hide email")}
                />
              ) : null}
            </div>
          </div>
        </div>
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={gt("Manage {account}", { account: name })}
          onClick={() => onManage(account.instanceId)}
        >
          <T>Manage</T>
        </Button>
      </div>

      {hasDirectUsage ? (
        <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
          {windows.map((window) => {
            const label =
              window.windowDurationMins === 300
                ? gt("5h", { $context: "five-hour usage window" })
                : window.windowDurationMins === 10_080
                  ? gt("7d", { $context: "seven-day usage window" })
                  : window.label;
            const used = Math.round(window.usedPercent);
            return (
              <div
                key={window.id}
                className="space-y-1.5 rounded-md border border-border/60 px-2.5 py-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium">
                  <span>{label}</span>
                  <span className="shrink-0 tabular-nums">{gt("{used}% used", { used })}</span>
                </div>
                <div
                  role="meter"
                  aria-label={label}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={window.usedPercent}
                  className="h-1 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={
                      used >= 90
                        ? "h-full rounded-full bg-destructive"
                        : "h-full rounded-full bg-primary"
                    }
                    style={{ width: `${window.usedPercent}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {formatResetsIn(window, now, m) ?? gt("Reset time unavailable")}
                </p>
              </div>
            );
          })}
          {credits ? (
            <div className="space-y-1 rounded-md border border-border/60 px-2.5 py-2 text-xs">
              <h4 className="font-medium">
                <T>Banked resets</T>
              </h4>
              <p className="tabular-nums">
                {gt("{count} available", { count: credits.availableCount })}
              </p>
              {credits.nextExpiresAt ? (
                <p className="text-muted-foreground">
                  {gt("Next expires {date}", {
                    date: new Date(credits.nextExpiresAt).toLocaleDateString(),
                  })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {limitsFailed || (signedIn && !hasDirectUsage && !limits?.externalUsage) ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {limitsFailed && hasDirectUsage
            ? gt("Refresh failed. Showing the last reported usage.")
            : gt("Usage is unavailable for this account.")}
        </p>
      ) : null}
      {limits?.externalUsage && !hasDirectUsage ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>
            <T>Open ChatGPT Usage with this account to see its limits and banked resets.</T>
          </span>
          <ChatGptUsageButton size="xs" />
        </div>
      ) : null}
    </article>
  );
}
