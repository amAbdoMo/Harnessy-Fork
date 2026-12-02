import { useGT } from "gt-react";
import { LockIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { McpServerConfig } from "@t3tools/contracts";
import {
  decodeMcpServerDraft,
  isLikelySensitiveMcpVariable,
  makeMcpServerDraft,
  slugifyMcpServerName,
} from "@t3tools/shared/agentTools";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

export function McpServerEditor({
  name,
  server,
  existingNames,
  canTest,
  saving,
  close,
  save,
}: {
  readonly name: string | undefined;
  readonly server: McpServerConfig | undefined;
  readonly existingNames: ReadonlySet<string>;
  readonly canTest: boolean;
  readonly saving: boolean;
  readonly close: () => void;
  readonly save: (name: string, server: McpServerConfig, test: boolean) => Promise<void>;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(() => makeMcpServerDraft(name, server));
  const [manualId, setManualId] = useState(name !== undefined);
  const [attempted, setAttempted] = useState(false);
  const parsed = decodeMcpServerDraft(draft);
  const duplicate = draft.name !== name && existingNames.has(draft.name);
  const persist = async (probe: boolean) => {
    setAttempted(true);
    if (parsed && !duplicate) await save(parsed.name, parsed.server, probe);
  };
  const changeRow = (id: number, patch: Partial<(typeof draft.rows)[number]>) =>
    setDraft((current) => ({
      ...current,
      rows: current.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  const local = draft.type === "stdio";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{server ? gt("Edit MCP server") : gt("Add MCP server")}</DialogTitle>
          <DialogDescription>{gt("Applies to new sessions")}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id="mcp-server-form"
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void persist(false);
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                {gt("Display name")}
                <Input
                  value={draft.label}
                  maxLength={64}
                  onChange={(event) => {
                    const label = event.target.value;
                    setDraft((current) => ({
                      ...current,
                      label,
                      ...(!manualId
                        ? { name: label.trim() ? slugifyMcpServerName(label) : "" }
                        : {}),
                    }));
                  }}
                />
              </label>
              <label className="grid gap-1 text-sm">
                {gt("Server ID")}
                <Input
                  value={draft.name}
                  maxLength={48}
                  onChange={(event) => {
                    setManualId(true);
                    setDraft({ ...draft, name: event.target.value });
                  }}
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Select
                value={draft.type}
                onValueChange={(type) => {
                  if (type !== null && type !== draft.type)
                    setDraft({ ...draft, type, endpoint: "", rows: [] });
                }}
              >
                <SelectTrigger aria-label={gt("Transport")}>
                  <SelectValue>{local ? gt("Local command") : gt("Remote URL")}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="stdio">{gt("Local command")}</SelectItem>
                  <SelectItem value="http">{gt("Remote URL")}</SelectItem>
                </SelectPopup>
              </Select>
              <label className="flex items-center gap-2 text-sm">
                {gt("Enabled")}
                <Switch
                  checked={draft.enabled}
                  onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
                />
              </label>
            </div>
            {server && server.transport.type !== draft.type && (
              <p className="text-sm text-warning-foreground">
                {gt("Re-enter any saved secrets when changing the transport.")}
              </p>
            )}
            <label className="grid gap-1 text-sm">
              {local ? gt("Command") : gt("URL")}
              <Input
                value={draft.endpoint}
                onChange={(event) => setDraft({ ...draft, endpoint: event.target.value })}
              />
            </label>
            {local && (
              <label className="grid gap-1 text-sm">
                {gt("Arguments (JSON array)")}
                <Textarea
                  rows={3}
                  value={draft.argsJson}
                  onChange={(event) => setDraft({ ...draft, argsJson: event.target.value })}
                />
              </label>
            )}
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {local ? gt("Environment variables") : gt("HTTP headers")}
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      rows: [
                        ...draft.rows,
                        { id: draft.nextId, name: "", value: "", sensitive: false },
                      ],
                      nextId: draft.nextId + 1,
                    })
                  }
                >
                  <PlusIcon />
                  {gt("Add variable")}
                </Button>
              </div>
              {draft.rows.map((row) => (
                <div key={row.id} className="grid gap-2 rounded-md border p-2">
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={gt("Variable name")}
                      placeholder={gt("Name")}
                      value={row.name}
                      onChange={(event) =>
                        changeRow(row.id, {
                          name: event.target.value,
                          ...(!row.secretEdited
                            ? { sensitive: isLikelySensitiveMcpVariable(event.target.value) }
                            : {}),
                        })
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={gt("Remove variable")}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          rows: draft.rows.filter((entry) => entry.id !== row.id),
                        })
                      }
                    >
                      <XIcon />
                    </Button>
                  </div>
                  {row.valueRedacted && !row.replacingSecret ? (
                    <div className="flex items-center gap-2">
                      <span className="flex flex-1 items-center gap-1 text-xs text-muted-foreground">
                        <LockIcon className="size-3" />
                        {gt("Saved")}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => changeRow(row.id, { replacingSecret: true })}
                      >
                        {gt("Replace")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => changeRow(row.id, { valueRedacted: false, value: "" })}
                      >
                        {gt("Clear")}
                      </Button>
                    </div>
                  ) : (
                    <Input
                      aria-label={gt("Variable value")}
                      disabled={saving}
                      type={row.sensitive ? "password" : "text"}
                      autoComplete="off"
                      placeholder={gt("Value")}
                      value={row.value}
                      onChange={(event) =>
                        changeRow(row.id, {
                          value: event.target.value,
                          valueRedacted: row.replacingSecret === true && event.target.value === "",
                        })
                      }
                    />
                  )}
                  <label className="flex items-center gap-2 text-xs">
                    <Switch
                      checked={row.sensitive}
                      disabled={row.valueRedacted}
                      onCheckedChange={(sensitive) =>
                        changeRow(row.id, { sensitive, secretEdited: true })
                      }
                    />
                    {gt("Secret")}
                  </label>
                </div>
              ))}
            </div>
            {attempted && (duplicate || !parsed) && (
              <p role="alert" className="text-sm text-destructive-foreground">
                {duplicate
                  ? gt("A server already uses this ID.")
                  : gt("Check the server ID, connection details, and variable names.")}
              </p>
            )}
          </form>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={close}>
            {gt("Cancel")}
          </Button>
          <Button
            variant={canTest ? "outline" : "default"}
            disabled={saving}
            type="submit"
            form="mcp-server-form"
          >
            {gt("Save")}
          </Button>
          {canTest && (
            <Button disabled={saving} onClick={() => void persist(true)}>
              {gt("Save & test")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
