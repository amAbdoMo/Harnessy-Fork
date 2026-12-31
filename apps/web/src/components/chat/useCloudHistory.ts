import {
  MessageId,
  type HarnessyCloudTurn,
  type HarnessyRequest,
  type HarnessyResult,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";
import type { ChatMessage } from "../../types";
import { randomUUID } from "../../lib/utils";

function cloudMessages(turns: readonly HarnessyCloudTurn[]): ChatMessage[] {
  return turns.flatMap((turn) => {
    const message = (role: "user" | "assistant", text: string): ChatMessage => ({
      id: MessageId.make("cloud-" + turn.id + "-" + role),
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
  key: string,
  saved: boolean,
) {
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
  return {
    turns,
    messages: cloudMessages(bridge && sending?.key === key ? [...turns, sending.turn] : turns),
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
