import { maskSecrets } from "../lib/secrets";
import type { ChatItem } from "../state/types";
import { decodeSnapshot, LIMITS, type Result, type Snapshot, type SnapshotIdentity, type ViewItem } from "./protocol";

export interface LanePresentation {
  readonly title: string;
  readonly draft: string;
  readonly shop: string | null;
  readonly items: readonly ChatItem[];
}

/** Explicit fields prevent live actions, tool payloads and other chats from entering the wire format. */
export function projectLane(identity: SnapshotIdentity, lane: LanePresentation): Result<Snapshot> {
  if (identity.target.kind !== "lane") return { ok: false, reason: "wrong_target" };
  const items: ViewItem[] = [];
  for (const item of lane.items) {
    if (item.kind === "approval" && item.shop && item.shop.id !== lane.shop) continue;
    let text: string;
    switch (item.kind) {
      case "user": case "assistant": case "system": text = item.text; break;
      case "activity": text = item.turn.streaming; break;
      // Until 163e supplies owner render receipts, asks have text only and no answering affordance.
      // An over-limit ask refuses the projection; its exact action is never sliced to fit.
      case "approval": text = [item.title, item.command, item.plan].filter(Boolean).join("\n"); break;
      case "clarify": text = [item.question, ...(item.choices ?? []), ...(item.questions ?? []).flatMap((q) => [q.question, ...q.options.map((o) => o.label)])].join("\n"); break;
      default: continue;
    }
    items.push({ kind: "text", itemId: item.id, text: maskSecrets(text) });
  }
  // The bounded tail is a presentation page. Older history and richer cards remain owner-held.
  const offset = Math.max(0, items.length - LIMITS.items);
  return decodeSnapshot({ kind: "snapshot", identity, view: { kind: "lane", title: maskSecrets(lane.title), draft: maskSecrets(lane.draft), offset, hasMore: offset > 0, items: items.slice(offset) } });
}
