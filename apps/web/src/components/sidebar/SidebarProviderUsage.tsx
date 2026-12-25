import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  defaultInstanceIdForDriver,
  isManagedDriverAllowed,
  PROVIDER_DISPLAY_NAMES,
  ProviderDriverKind,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { findDuplicateCodexAccounts } from "@t3tools/shared/codexAutoSwitch";
import { formatResetsIn, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  CODEX_AUTO_SWITCH_KEY,
  CODEX_AUTO_SWITCH_SYNCED_KEY,
  USAGE_WARNING_PERCENT,
} from "../chat/codexAutoSwitch";
import { AddProviderInstanceDialog } from "../settings/AddProviderInstanceDialog";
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
const ANTIGRAVITY = ProviderDriverKind.make("antigravity");
const ANTIGRAVITY_QUOTA_GUIDE = "https://antigravity.google/docs/cli/commands/usage/";
const WARNING_PREFERENCE = "harnessy.codex.warnNearLimit";

function usageFor(provider: ServerProvider | undefined) {
  if (
    !provider?.enabled ||
    provider.auth.status === "unauthenticated" ||
    provider.availability === "unavailable"
  ) {
    return undefined;
  }
  return provider.usageLimits;
}

function nearLimit(provider: ServerProvider | undefined) {
  return (
    usageFor(provider)?.windows.some((window) => window.usedPercent >= USAGE_WARNING_PERCENT) ??
    false
  );
}

function antigravityModelWindows(windows: ReadonlyArray<ServerProviderUsageWindow>, model: string) {
  const prefix = /(?:^|[./])gemini(?:[-.]|$)/i.test(model)
    ? "gemini"
    : /(?:^|[./])(?:claude|gpt)(?:[-.]|$)/i.test(model)
      ? "3p"
      : null;
  // The quota report identifies the pools by bucket ID. Display labels can change.
  return prefix
    ? [`${prefix}-5h`, `${prefix}-weekly`].flatMap((id) =>
        windows.filter((window) => window.id === id),
      )
    : [];
}

function UsageRing({
  label,
  window,
  compactLabel,
}: {
  label: string;
  window: ServerProviderUsageWindow | undefined;
  compactLabel?: string;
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
        background: `conic-gradient(var(${used !== undefined && used >= USAGE_WARNING_PERCENT ? "--destructive" : "--primary"}) ${used ?? 0}%, var(--border) 0)`,
      }}
    >
      <span className="grid size-full place-items-center rounded-full bg-sidebar-control-surface">
        {compactLabel ?? label}
      </span>
    </span>
  );
}

export function SidebarProviderUsage({
  environmentId,
  currentInstanceId,
  currentModel,
}: {
  readonly environmentId: EnvironmentId;
  readonly currentInstanceId: ProviderInstanceId | null;
  readonly currentModel?: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const policy = useManagedPolicy(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRefresh = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canUpdateSettings = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(environmentId),
  );
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: true });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: true });
  const [warning, setWarning] = useLocalStorage(WARNING_PREFERENCE, false, Schema.Boolean);
  const [autoSwitchLocal, setAutoSwitchLocal] = useLocalStorage(
    CODEX_AUTO_SWITCH_KEY,
    false,
    Schema.Boolean,
  );
  const [autoSwitchSynced, setAutoSwitchSynced] = useLocalStorage(
    CODEX_AUTO_SWITCH_SYNCED_KEY,
    false,
    Schema.Boolean,
  );
  const autoSwitch =
    serverConfig !== null && autoSwitchSynced
      ? serverConfig.settings.codexAutoSwitchNearLimit === true
      : serverConfig?.settings.codexAutoSwitchNearLimit === true || autoSwitchLocal;
  const setAutoSwitch = (checked: boolean) => {
    setAutoSwitchLocal(checked);
    if (serverConfig !== null && canUpdateSettings) {
      setAutoSwitchSynced(true);
      void updateSettings({
        environmentId,
        input: { patch: { codexAutoSwitchNearLimit: checked } },
      });
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- One-time migration of legacy localStorage auto-switch preference into server settings.
  useEffect(() => {
    if (serverConfig === null || !canUpdateSettings || autoSwitchSynced) return;
    setAutoSwitchSynced(true);
    if (autoSwitchLocal && !serverConfig.settings.codexAutoSwitchNearLimit) {
      void updateSettings({
        environmentId,
        input: { patch: { codexAutoSwitchNearLimit: true } },
      });
    }
  }, [
    autoSwitchLocal,
    autoSwitchSynced,
    canUpdateSettings,
    environmentId,
    serverConfig,
    setAutoSwitchSynced,
    updateSettings,
  ]);
  const [open, setOpen] = useState(false);
  const [selectedDriver, setSelectedDriver] = useState<ProviderDriverKind | null>(null);
  const [addingAccount, setAddingAccount] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const now = Date.parse(`${useNowMinute()}Z`);
  const accounts = providers.filter(
    (provider) =>
      (provider.driver === CODEX ||
        (provider.enabled && (provider.installed || provider.usageLimits !== undefined))) &&
      isManagedDriverAllowed(policy, provider.driver),
  );
  if (accounts.length === 0) return null;
  const active = accounts.find((provider) => provider.instanceId === currentInstanceId);
  const reference =
    active ??
    accounts.find(
      (provider) => provider.instanceId === defaultInstanceIdForDriver(CODEX) && usageFor(provider),
    ) ??
    accounts.find((provider) => Boolean(usageFor(provider)?.windows.length)) ??
    accounts.find((provider) => provider.enabled) ??
    accounts[0];
  const driver = reference?.driver ?? CODEX;
  const windows = usageFor(reference)?.windows ?? [];
  const modelWindows =
    active?.driver === ANTIGRAVITY && currentModel
      ? antigravityModelWindows(windows, currentModel)
      : windows;
  const name = reference ? resolveProviderInstanceDisplayName(reference) : gt("Provider usage");
  const driverLabels = new Map(
    accounts.map(
      (account) =>
        [account.driver, PROVIDER_DISPLAY_NAMES[account.driver] ?? account.driver] as const,
    ),
  );
  const selected = selectedDriver && driverLabels.has(selectedDriver) ? selectedDriver : null;
  const visibleAccounts = selected
    ? accounts.filter((account) => account.driver === selected)
    : accounts;

  const manage = (instanceId: ProviderInstanceId) => {
    setOpen(false);
    void navigate({ to: "/settings/providers", search: { environmentId, instanceId } });
  };
  const refreshVisibleUsage = (
    targetAccounts: ReadonlyArray<ServerProvider>,
    automatic: boolean,
  ) => {
    if (!canRefresh) return;
    startRefresh(async () => {
      const scoped =
        !automatic && targetAccounts.length > 0 && targetAccounts.length < accounts.length;
      if (scoped) {
        await Promise.all(
          targetAccounts.map((account) =>
            refresh({
              environmentId,
              input: { instanceId: account.instanceId, limitsOnly: true },
            }),
          ),
        );
        return;
      }
      await refreshUsageLimits(
        environmentId,
        () => refresh({ environmentId, input: { limitsOnly: true } }),
        automatic,
      );
    });
  };
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) {
            setSelectedDriver(active?.driver ?? null);
            refreshVisibleUsage(accounts, true);
          }
          setOpen(next);
        }}
      >
        <DialogTrigger
          aria-label={gt("Provider usage")}
          render={
            <button
              type="button"
              className="flex w-full min-w-0 items-center gap-2 rounded-lg bg-sidebar-control-surface px-2 py-1.5 text-left text-xs text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          <ProviderInstanceIcon
            driverKind={driver}
            displayName={name}
            className="size-5 shrink-0"
          />
          <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
          {warning && modelWindows.some((window) => window.usedPercent >= USAGE_WARNING_PERCENT) ? (
            <TriangleAlertIcon
              role="img"
              aria-label={gt("Near limit")}
              className="size-3.5 shrink-0 text-warning"
            />
          ) : null}
          {driver === CODEX ? (
            <>
              <UsageRing
                label={gt("5h", { $context: "five-hour usage window" })}
                window={windows.find((window) => window.windowDurationMins === 300)}
              />
              <UsageRing
                label={gt("7d", { $context: "seven-day usage window" })}
                window={windows.find((window) => window.windowDurationMins === 10_080)}
              />
            </>
          ) : (
            modelWindows
              .slice(0, 2)
              .map((window) => (
                <UsageRing
                  key={window.id}
                  label={window.label}
                  window={window}
                  compactLabel={
                    window.windowDurationMins === 300
                      ? gt("5h", { $context: "five-hour usage window" })
                      : window.windowDurationMins === 10_080
                        ? gt("7d", { $context: "seven-day usage window" })
                        : `${Math.round(window.usedPercent)}%`
                  }
                />
              ))
          )}
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        </DialogTrigger>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              <T>Provider usage</T>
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
                  onClick={() => refreshVisibleUsage(visibleAccounts, false)}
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
            {driverLabels.size > 1 ? (
              <div
                role="group"
                aria-label={gt("Filter providers")}
                className="flex flex-wrap gap-1 border-b border-border/60 pb-2"
              >
                <Button
                  size="xs"
                  variant={selected === null ? "secondary" : "ghost-muted"}
                  aria-pressed={selected === null}
                  onClick={() => setSelectedDriver(null)}
                >
                  <T>All</T>
                </Button>
                {[...driverLabels].map(([provider, label]) => (
                  <Button
                    key={provider}
                    size="xs"
                    variant={selected === provider ? "secondary" : "ghost-muted"}
                    aria-pressed={selected === provider}
                    onClick={() => setSelectedDriver(provider)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            ) : null}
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
            {canManage && visibleAccounts.some((account) => account.driver === CODEX) ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm font-medium">
                    <T>Auto-switch Codex at limit</T>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    <T>
                      When a Codex account reaches 100% or hits a usage limit, switch to a
                      compatible account with the same model and settings.
                    </T>
                  </span>
                </span>
                <Switch
                  checked={autoSwitch}
                  onCheckedChange={setAutoSwitch}
                  aria-label={gt("Auto-switch Codex at limit")}
                />
              </label>
            ) : null}
            {visibleAccounts.map((account) => {
              const duplicateNames = findDuplicateCodexAccounts(account, accounts)
                .map((candidate) => resolveProviderInstanceDisplayName(candidate))
                .join(", ");
              return (
                <ProviderUsageCard
                  key={account.instanceId}
                  account={account}
                  environmentId={environmentId}
                  active={account.instanceId === active?.instanceId}
                  warning={warning && nearLimit(account)}
                  duplicateNames={duplicateNames || null}
                  now={now}
                  onManage={() => manage(account.instanceId)}
                />
              );
            })}
          </div>
        </DialogPopup>
      </Dialog>
      {addingAccount ? (
        <AddProviderInstanceDialog
          open
          environmentId={environmentId}
          environmentLabel={gt("this environment")}
          initialDriver={selected ?? undefined}
          onOpenChange={(open) => {
            if (!open) setAddingAccount(false);
          }}
        />
      ) : null}
    </>
  );
}

function ProviderUsageCard({
  account,
  environmentId,
  active,
  warning,
  duplicateNames,
  now,
  onManage,
}: {
  readonly account: ServerProvider;
  readonly environmentId: EnvironmentId;
  readonly active: boolean;
  readonly warning: boolean;
  readonly duplicateNames: string | null;
  readonly now: number;
  readonly onManage: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const limits = usageFor(account);
  const windows = limits?.windows ?? [];
  const credits = limits?.resetCredits;
  const name = resolveProviderInstanceDisplayName(account);
  const externalUsage = limits?.externalUsage;
  const externalUrl = externalUsage ? URL.parse(externalUsage.url) : null;
  const showAntigravityQuotaGuide =
    !limits &&
    account.driver === ANTIGRAVITY &&
    account.enabled &&
    account.auth.status === "authenticated" &&
    account.auth.type === "oauth-personal";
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
            driverKind={account.driver}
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
      {duplicateNames ? (
        <p role="alert" className="text-xs text-warning-foreground">
          <T>
            Same ChatGPT account as <Var>{duplicateNames}</Var>. Sign in with a different account or
            disable one to avoid duplicate requests.
          </T>
        </p>
      ) : null}
      {windows.length > 0 && account.driver === ANTIGRAVITY ? (
        <p className="text-xs font-medium text-muted-foreground">
          <T>Antigravity CLI account</T>
        </p>
      ) : null}
      {windows.length || credits ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-2">
          {windows.map((window) => {
            const label =
              account.driver === ANTIGRAVITY
                ? window.label
                : window.windowDurationMins === 300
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
                      window.usedPercent >= USAGE_WARNING_PERCENT ? "bg-destructive" : "bg-primary",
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
                driver={account.driver}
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
      ) : !windows.length && !credits && externalUsage && externalUrl?.protocol === "https:" ? (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => void ensureLocalApi().shell.openExternal(externalUrl.href)}
        >
          <T>Manage usage</T>
        </Button>
      ) : showAntigravityQuotaGuide ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            <T>In Google Antigravity, open Settings → Models to see your quota.</T>
          </p>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => void ensureLocalApi().shell.openExternal(ANTIGRAVITY_QUOTA_GUIDE)}
          >
            <T>Google quota guide</T>
          </Button>
        </div>
      ) : !windows.length &&
        !credits &&
        account.enabled &&
        account.auth.status !== "unauthenticated" ? (
        <p className="text-xs text-muted-foreground">
          {limits ? limitsNotice(limits, messages) : gt("Usage is unavailable for this account.")}
        </p>
      ) : null}
    </article>
  );
}
