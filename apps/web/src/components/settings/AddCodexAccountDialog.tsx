import { AuthProvidersManageScope } from "@t3tools/contracts";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomValue } from "@effect/atom-react";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import { findDuplicateCodexAccounts } from "@t3tools/shared/codexAutoSwitch";
import { T, useGT, Var } from "gt-react";
import { AlertTriangleIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { usesChatGptSharing } from "@t3tools/shared/usageLimits";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";
import { MultipleAccountsNote } from "./MultipleAccountsNote";
import { SettingsRow } from "./settingsLayout";

const CODEX_DRIVER_KIND = ProviderDriverKind.make("codex");

export function AddCodexAccountDialog({
  environmentId,
  mode = "managed",
  onClose,
  renderSetup,
  onAccountCreated,
}: {
  readonly environmentId: EnvironmentId;
  readonly mode?: "managed" | "existing";
  readonly onClose: () => void;
  // Told when the account is created; the dialog then runs its own sign-in.
  readonly onAccountCreated?:
    | ((instanceId: ProviderInstanceId, displayName: string) => void)
    | undefined;
  readonly renderSetup: (instanceId: ProviderInstanceId, provider: ServerProvider) => ReactNode;
}) {
  const gt = useGT();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const isCliMode = mode === "existing";
  const update = useAtomCommand(
    serverEnvironment.updateSettings,
    isCliMode ? "Add Codex CLI account" : "Add ChatGPT account",
  );
  const [name, setName] = useState(() =>
    isCliMode ? "" : gt("Personal", { $context: "default name for a ChatGPT account" }),
  );
  const displayName = isCliMode ? name.trim() : `ChatGPT - ${name.trim()}`;
  const [instanceId, setInstanceId] = useState<ProviderInstanceId | null>(null);
  const [pending, setPending] = useState(false);
  const provider = providers?.find((candidate) => candidate.instanceId === instanceId);
  const duplicateAccounts = findDuplicateCodexAccounts(provider, providers ?? []);
  const duplicateNames = duplicateAccounts
    .map((candidate) => resolveProviderInstanceDisplayName(candidate))
    .join(", ");
  // Closes itself once a non-duplicate account connects; the owner unmounts it after
  // the close animation.
  const connected =
    duplicateAccounts.length === 0 &&
    (isCliMode ? provider?.auth.status === "authenticated" : usesChatGptSharing(provider));

  const createAccount = async () => {
    if (pending || !name.trim() || !readEnvironmentScope(environmentId, AuthProvidersManageScope))
      return;
    setPending(true);
    const id = ProviderInstanceId.make(`codex_${randomUUID()}`);
    const result = await update({
      environmentId,
      input: {
        patch: {
          providerInstances: {
            ...settings.providerInstances,
            [id]: {
              driver: CODEX_DRIVER_KIND,
              displayName,
              enabled: true,
              config: { enabled: true, setupMode: mode },
            },
          },
        },
      },
    });
    if (result._tag === "Success") {
      onAccountCreated?.(id, displayName);
      setInstanceId(id);
    }
    setPending(false);
  };

  return (
    <Dialog
      open={!connected}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open && connected) onClose();
      }}
    >
      <WizardPopup size="wide">
        <WizardHeader
          title={
            instanceId
              ? displayName
              : isCliMode
                ? gt("Add Codex CLI account")
                : gt("Add ChatGPT account")
          }
          description={
            isCliMode
              ? gt(
                  "Creates an isolated Codex CLI sign-in that shares your existing chats, live usage bars, and automatic switching.",
                )
              : gt(
                  "Each account has its own Codex instance and sign-in. Choose the other account on the sign-in page.",
                )
          }
        />
        <WizardPanel>
          {instanceId ? (
            <div className="grid gap-3">
              {provider?.setup ? (
                renderSetup(instanceId, provider)
              ) : (
                <SettingsRow
                  title={gt("Codex runtime")}
                  description={
                    isCliMode
                      ? gt("Preparing isolated Codex CLI sign-in.")
                      : gt("Preparing managed setup.")
                  }
                />
              )}
              {duplicateAccounts.length > 0 ? (
                <Alert variant="warning" role="alert">
                  <AlertTriangleIcon aria-hidden />
                  <AlertDescription>
                    <p>
                      <T>
                        Signed into the same ChatGPT account as <Var>{duplicateNames}</Var>. Choose
                        Change account to sign in with a different account and avoid duplicate
                        requests.
                      </T>
                    </p>
                  </AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : (
            <form
              id="add-codex-account"
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void createAccount();
              }}
            >
              <SettingsRow
                title={gt("Account name")}
                description={gt("Shown in the provider list and model picker.")}
                control={
                  <Input
                    aria-label={gt("Account name")}
                    value={name}
                    disabled={pending}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={
                      isCliMode ? gt("e.g. Workspace 2 or Personal") : gt("e.g. Personal or Work")
                    }
                  />
                }
              />
              <MultipleAccountsNote environmentId={environmentId} driver={CODEX_DRIVER_KIND} />
            </form>
          )}
        </WizardPanel>
        <WizardFooter>
          {instanceId ? (
            <Button variant="outline" onClick={onClose}>
              {duplicateAccounts.length > 0 ? <T>Close</T> : <T>Finish later</T>}
            </Button>
          ) : (
            <>
              <Button variant="outline" disabled={pending} onClick={onClose}>
                <T>Cancel</T>
              </Button>
              <Button
                type="submit"
                form="add-codex-account"
                disabled={pending || !name.trim() || !canManageProviders}
              >
                {pending ? gt("Adding account…") : gt("Continue")}
              </Button>
            </>
          )}
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
