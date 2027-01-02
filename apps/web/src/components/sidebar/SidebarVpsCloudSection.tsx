import { msg, useGT, useMessages } from "gt-react";
import { CloudIcon } from "lucide-react";
import {
  isVpsTaskRunning,
  openVpsCloudTask,
  useVpsCloudTasks,
  type VpsCloudTask,
} from "../chat/useVpsCloudTasks";
import { formatRelativeTime } from "../../timestampFormat";

function vpsTaskStatusLabel(task: VpsCloudTask, gt: ReturnType<typeof useGT>): string {
  if (task.decision === "approved") return gt("Approved");
  if (task.decision === "rejected") return gt("Rejected");
  if (task.status === "queued") return gt("Queued");
  if (isVpsTaskRunning(task.status)) return gt("Working");
  if (task.status === "ready") return gt("Review changes");
  if (task.status === "uncertain") return gt("Delivery uncertain");
  if (task.status === "cancelled") return gt("Cancelled");
  return gt("Failed");
}

function compactRelativeLabel(
  createdSeconds: number | undefined,
  resolve: ReturnType<typeof useMessages>,
): string {
  if (!createdSeconds || !Number.isFinite(createdSeconds)) return "";
  const iso = new Date(createdSeconds * 1000).toISOString();
  const parts = formatRelativeTime(iso, Date.now(), resolve);
  if (!parts) return "";
  return parts.suffix === null ? resolve(msg("now", { $context: "relative time" })) : parts.value;
}

export function SidebarVpsCloudSection({ onSelectTask }: { readonly onSelectTask: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const items = useVpsCloudTasks(true);
  if (items.length === 0) return null;

  return (
    <>
      <li
        data-testid="sidebar-vps-cloud-header"
        className="flex h-7 list-none items-center gap-1.5 px-2.5 pt-1 text-xs font-medium text-muted-foreground"
      >
        <CloudIcon className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{gt("Codex Cloud")}</span>
        <span className="font-normal tabular-nums text-muted-foreground/75">{items.length}</span>
      </li>
      {items.map((item) => {
        const repoName = item.repository.split("/").at(-1) ?? item.repository;
        const timeLabel = compactRelativeLabel(item.task.created, messages);
        const statusLabel = vpsTaskStatusLabel(item.task, gt);
        return (
          <li key={`${item.profileId}:${item.task.id}`} className="list-none">
            <button
              type="button"
              data-testid={`sidebar-vps-task-${item.task.id}`}
              onClick={() => {
                openVpsCloudTask({ id: item.profileId, name: item.profileName }, item.task.id);
                onSelectTask();
              }}
              className="group flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-sidebar-row-hover"
            >
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-sidebar-control-surface text-sidebar-muted-foreground">
                <CloudIcon className="size-3.5" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-sidebar-foreground">
                  {item.task.title}
                </span>
                <span className="mt-0.5 block truncate text-xs text-sidebar-muted-foreground">
                  {statusLabel} · {repoName}
                </span>
              </span>
              {timeLabel ? (
                <span className="shrink-0 pt-0.5 text-2xs tabular-nums text-sidebar-muted-foreground">
                  {timeLabel}
                </span>
              ) : null}
            </button>
          </li>
        );
      })}
    </>
  );
}
