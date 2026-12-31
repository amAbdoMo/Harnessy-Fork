import {
  cloudHistoryMessageId,
  type ScopedThreadRef,
  type ThreadId,
  type HarnessyCloudTurn,
  type HarnessyRequest,
  type HarnessyResult,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { ChatMessage } from "../../types";
import { randomUUID } from "../../lib/utils";

function cloudMessages(threadId: ThreadId, turns: readonly HarnessyCloudTurn[]): ChatMessage[] {
  return turns.flatMap((turn) => {
    const message = (role: "user" | "assistant", text: string): ChatMessage => ({
      id: cloudHistoryMessageId(threadId, turn.id, role),
      role,
      text,
      runId: null,
      streaming: false,
      createdAt: turn.createdAt,
      updatedAt: turn.createdAt,
      cloudProfile: turn.name,
    });
    return turn.reply
      ? [message("user", turn.prompt), message("assistant", turn.reply)]
      : [message("user", turn.prompt)];
  });
}
const empty: readonly HarnessyCloudTurn[] = [];
export function useCloudHistory(
  bridge: ((input: HarnessyRequest) => Promise<HarnessyResult>) | undefined,
  destinationRef: ScopedThreadRef,
  saved: boolean,
) {
  const key = scopedThreadKey(destinationRef);
  const record = useOrchestrationCommand(threadEnvironment.recordCloudTurn, {
    reportFailure: false,
  });
  const [snapshot, setSnapshot] = useState<{
    key: string;
    version: number;
    turns: readonly HarnessyCloudTurn[];
  } | null>(null);
  const [sending, setSending] = useState<{ key: string; turn: HarnessyCloudTurn } | null>(null);
  const [version, setVersion] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restore only this Windows thread's encrypted history on navigation or completion.
  useEffect(() => {
    if (!bridge || !saved) return;
    let active = true;
    void bridge({ action: "history", profile: "", threadKey: key })
      .then((result) => {
        if (active) setSnapshot({ key, version, turns: result.turns ?? empty });
      })
      .catch(() => {
        if (active) setSnapshot(null);
      });
    return () => {
      active = false;
    };
  }, [bridge, key, saved, version]);
  const turns = bridge && saved && snapshot?.key === key ? snapshot.turns : empty;
  const local = turns.filter((turn) => !turn.synced);
  const pending = bridge && sending?.key === key ? sending.turn : null;
  const messages = cloudMessages(destinationRef.threadId, pending ? [...local, pending] : local);
  async function publish(destination: ScopedThreadRef, batch: readonly HarnessyCloudTurn[]) {
    if (!bridge) return false;
    for (const turn of batch) {
      const result = await record({
        environmentId: destination.environmentId,
        input: {
          threadId: destination.threadId,
          turnId: turn.id,
          createdAt: turn.createdAt,
          prompt: turn.prompt,
          reply: turn.reply,
        },
      });
      if (result._tag !== "Success") return false;
      const ack = await bridge({
        action: "ackHistory",
        profile: "",
        threadKey: scopedThreadKey(destination),
        turnId: turn.id,
      });
      if (ack.error) return false;
    }
    return true;
  }
  async function sync(destination: ScopedThreadRef, batch: readonly HarnessyCloudTurn[]) {
    const success = await publish(destination, batch).catch(() => false);
    setVersion((v) => v + 1);
    return success;
  }
  return {
    turns,
    sync,
    syncLocal: local.length ? () => sync(destinationRef, local) : undefined,
    messages,
    refresh: () => setVersion((v) => v + 1),
    pending(prompt: string, name: string) {
      if (!prompt) {
        setSending((previous) => (previous?.key === key ? null : previous));
        return;
      }
      setSending({
        key,
        turn: {
          id: randomUUID(),
          name,
          prompt,
          createdAt: new Date().toISOString(),
          task: "",
          profile: "",
          reply: "",
        },
      });
    },
  };
}
