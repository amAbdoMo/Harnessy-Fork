import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  defaultInstanceIdForDriver,
  isManagedDriverAllowed,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useState, useTransition } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { AddProviderInstanceDialog } from "../settings/AddProviderInstanceDialog";
import { ChatGptUsageButton } from "../settings/ChatGptUsageButton";
import { RedactedSensitiveText } from "../settings/RedactedSensitiveText";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { RefreshIcon } from "../ui/refresh-icon";
import { Switch } from "../ui/switch";
import { ResetCredits } from "../usage/UsageLimits";

const CODEX = ProviderDriverKind.make("codex");
const WARN_AT = 95;
const WARNING_PREFERENCE = "harnessy.codex.warnNearLimit";

function usageFor(provider: ServerProvider | undefined) {
  if (provider?.auth.status !== "authenticated" || !provider.enabled) return undefined;
  return provider.usageLimits;
}

function nearLimit(provider: ServerProvider | undefined) {
  return (
    usageFor(provider)?.windows.some(
      (window) =>
        (window.windowDurationMins === 300 || window.windowDurationMins === 10_080) &&
        window.usedPercent >= WARN_AT,
    ) ?? false
  );
}

function UsageRing({
  label,
  window,
}: {
  label: string;
  window: ServerProviderUsageWindow | undefined;
}) {
  const gt = useGT();
  const used = window?.usedPercent;
  const summary =
    used === undefined
      ? gt("{window} usage unavailable", { window: label })
      : gt("{window}: {used}% used", { window: label, used: Math.round(used) });
  return (
    <span
      role="img"
      aria-label={summary}
      className="grid size-7 shrink-0 place-items-center rounded-full p-0.5 text-2xs font-semibold"
      style={{
        background: `conic-gradient(var(${used !== undefined && used >= WARN_AT ? "--destructive" : "--primary"}) ${used ?? 0}%, var(--border) 0)`,
      }}
    >
      <span className="grid size-full place-items-center rounded-full bg-sidebar-control-surface">
        {label}
      </span>
    </span>
  );
}

export function SidebarCodexAccounts({
  environmentId,
  currentInstanceId,
}: {
  readonly environmentId: EnvironmentId;
  readonly currentInstanceId: ProviderInstanceId | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const policy = useManagedPolicy(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRefresh = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: true });
  const [warning, setWarning] = useLocalStorage(WARNING_PREFERENCE, false, Schema.Boolean);
  const [open, setOpen] = useState(false);
  const [addingAccount, setAddingAccount] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const now = Date.parse(`${useNowMinute()}Z`);
  const accounts = providers.filter((provider) => provider.driver === CODEX);
  if (accounts.length === 0 || !isManagedDriverAllowed(policy, CODEX)) return null;
  const active = accounts.find((provider) => provider.instanceId === currentInstanceId);
  const signedIn = accounts.filter(
    (provider) => provider.enabled && provider.auth.status === "authenticated",
  );
  const reference =
    active ??
    signedIn.find((provider) => provider.instanceId === defaultInstanceIdForDriver(CODEX)) ??
    signedIn[0];
  const usage = usageFor(reference);
  const name = active?.displayName ?? gt("Codex accounts");

  const manage = (instanceId: ProviderInstanceId) => {
    setOpen(false);
    void navigate({ to: "/settings/providers", search: { environmentId, instanceId } });
  };
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          aria-label={gt("Codex accounts")}
          render={
            <button
              type="button"
              className="flex w-full min-w-0 items-center gap-2 rounded-lg bg-sidebar-control-surface px-2 py-1.5 text-left text-xs text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          <ProviderInstanceIcon driverKind={CODEX} displayName={name} className="size-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
          {warning && nearLimit(reference) ? (
            <TriangleAlertIcon
              role="img"
              aria-label={gt("Near limit")}
              className="size-3.5 shrink-0 text-warning"
            />
          ) : null}
          <UsageRing
            label={gt("5h", { $context: "five-hour usage window" })}
            window={usage?.windows.find((window) => window.windowDurationMins === 300)}
          />
          <UsageRing
            label={gt("7d", { $context: "seven-day usage window" })}
            window={usage?.windows.find((window) => window.windowDurationMins === 10_080)}
          />
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </DialogTrigger>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              <T>Codex accounts</T>
            </DialogTitle>
            <DialogDescription>
              <T>Choose the account for each chat from its model picker.</T>
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[min(65vh,34rem)] space-y-3 overflow-y-auto px-4 pb-4 pt-1 sm:px-5">
            <div className="flex flex-wrap justify-end gap-2">
              {canRefresh ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={refreshing}
                  aria-busy={refreshing}
                  onClick={() =>
                    startRefresh(async () => {
                      await refresh({ environmentId, input: { limitsOnly: true } });
                    })
                  }
                >
                  <RefreshIcon refreshing={refreshing} />
                  <T>Refresh usage</T>
                </Button>
              ) : null}
              {canManage ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setOpen(false);
                    setAddingAccount(true);
                  }}
                >
                  <PlusIcon />
                  <T>Add account</T>
                </Button>
              ) : null}
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5">
              <span>
                <span className="block text-sm font-medium">
                  <T>Warn near limit</T>
                </span>
                <span className="block text-xs text-muted-foreground">
                  <T>Mark accounts at 95% usage.</T>
                </span>
              </span>
              <Switch
                checked={warning}
                onCheckedChange={setWarning}
                aria-label={gt("Warn near limit")}
              />
            </label>
            {accounts.map((account) => (
              <CodexUsageCard
                key={account.instanceId}
                account={account}
                environmentId={environmentId}
                active={account.instanceId === active?.instanceId}
                warning={warning && nearLimit(account)}
                now={now}
                onManage={() => manage(account.instanceId)}
              />
            ))}
          </div>
        </DialogPopup>
      </Dialog>
      {addingAccount ? (
        <AddProviderInstanceDialog
          open
          environmentId={environmentId}
          environmentLabel={gt("this environment")}
          initialDriver={CODEX}
          onOpenChange={(open) => {
            if (!open) setAddingAccount(false);
          }}
        />
      ) : null}
    </>
  );
}

function CodexUsageCard({
  account,
  environmentId,
  active,
  warning,
  now,
  onManage,
}: {
  readonly account: ServerProvider;
  readonly environmentId: EnvironmentId;
  readonly active: boolean;
  readonly warning: boolean;
  readonly now: number;
  readonly onManage: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const limits = usageFor(account);
  const windows = limits?.windows ?? [];
  const credits = limits?.resetCredits;
  const name = account.displayName ?? gt("Codex", { $context: "provider name" });
  return (
    <article
      aria-label={name}
      className={cn(
        "space-y-3 rounded-lg border bg-card/50 p-3",
        active ? "border-primary/50" : "border-border/60",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProviderInstanceIcon
            driverKind={CODEX}
            displayName={name}
            className="size-8 rounded-md bg-muted"
          />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold">{name}</h3>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span>
                {!account.enabled
                  ? gt("Disabled")
                  : (account.auth.label ??
                    (account.auth.status === "authenticated"
                      ? gt("Signed in")
                      : gt("Sign-in required")))}
              </span>
              <RedactedSensitiveText
                value={account.auth.email}
                ariaLabel={gt("Show or hide email for {account}", { account: name })}
                revealTooltip={gt("Click to reveal email")}
                hideTooltip={gt("Click to hide email")}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {active ? (
            <span className="text-xs font-medium text-primary">
              <T>Current chat</T>
            </span>
          ) : null}
          {warning ? (
            <span className="text-xs font-medium text-warning">
              <T>Near limit</T>
            </span>
          ) : null}
          <Button
            size="xs"
            variant="ghost-muted"
            aria-label={gt("Manage {account}", { account: name })}
            onClick={onManage}
          >
            <T>Manage</T>
          </Button>
        </div>
      </div>
      {windows.length || credits ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
          {windows.map((window) => {
            const label =
              window.windowDurationMins === 300
                ? gt("5h", { $context: "five-hour usage window" })
                : window.windowDurationMins === 10_080
                  ? gt("7d", { $context: "seven-day usage window" })
                  : window.label;
            return (
              <div
                key={window.id}
                className="rounded-md border border-border/60 px-2.5 py-2 text-xs"
              >
                <div className="flex justify-between gap-2 font-medium">
                  <span>{label}</span>
                  <span className="shrink-0 tabular-nums">
                    {gt("{used}% used", { used: Math.round(window.usedPercent) })}
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label={label}
                  aria-valuenow={window.usedPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="my-1.5 h-1 rounded-full bg-muted"
                >
                  <div
                    className={cn(
                      "h-full rounded-full",
                      window.usedPercent >= WARN_AT ? "bg-destructive" : "bg-primary",
                    )}
                    style={{ width: `${window.usedPercent}%` }}
                  />
                </div>
                <p className="text-muted-foreground">
                  {formatResetsIn(window, now, messages) ?? gt("Reset time unavailable")}
                </p>
              </div>
            );
          })}
          {credits ? (
            <div className="space-y-1 rounded-md border border-border/60 px-2.5 py-2 text-xs">
              <h4 className="font-medium">
                <T>Banked resets</T>
              </h4>
              <ResetCredits
                environmentId={environmentId}
                input={{ instanceId: account.instanceId }}
                credits={credits}
                now={now}
                compact
                accountName={name}
                disabled={limits?.unavailable?.reason === "probeFailed"}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {limits?.unavailable?.reason === "probeFailed" ? (
        <p className="text-xs text-muted-foreground">
          <T>Refresh failed. Showing the last reported usage.</T>
        </p>
      ) : !windows.length && !credits && limits?.externalUsage ? (
        <ChatGptUsageButton size="xs" />
      ) : !windows.length && !credits && account.auth.status === "authenticated" ? (
        <p className="text-xs text-muted-foreground">
          <T>Usage is unavailable for this account.</T>
        </p>
      ) : null}
    </article>
  );
}
