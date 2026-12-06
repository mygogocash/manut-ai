// What the desktop's screens read of the shared client (packages/machine-client): one summary for each machine and one
// list of every machine's chats, as plain data, so a screen draws whatever it is given and a test can draw any state. The
// rules about what may be offered stay the client's (`MacRemote.may`, which reads the grant the machine itself answered
// with); nothing here decides what a connection may do.
import { type ChatRow, type ChatState, type DownWhy, type MacRemote, type Machines, type MacView, type Operation, type MachineInfo, type RoleView, roleView } from "@manut/machine-client";

/** The levels a connection holds, as the machine answers them (`status`'s grant). */
export type Level = "watch" | "answer" | "work";

export interface MachineSummary {
  /** The relay's name for the machine: what Forget, Revoke and a chat are addressed by. */
  readonly id: string;
  /** The machine's own name, once it said it (its `status`); null before. */
  readonly name: string | null;
  readonly state: "connecting" | "live" | "down" | "forgotten" | "unavailable";
  readonly down: DownWhy | null;
  /** What this connection holds there, once the machine said it. */
  readonly level: Level | null;
  readonly working: number;
  readonly needsYou: number;
  /** The machine says this connection may remove a device (Revoke), and it is connected now. */
  readonly canRevoke: boolean;
  readonly busy: boolean;
  readonly operation?: Operation;
  readonly info?: MachineInfo | null;
  readonly lastSeen?: number | null;
  readonly road?: "relay" | "tailnet" | "local" | null;
  /** What the machine is kept for, in the names it lists its projects by now (item 278f); Anything before it says. */
  readonly role?: RoleView;
}

/** One chat on one machine, as a row marks it. */
export interface MachineChat {
  readonly host: string;
  /** The machine's name, or "" before it said it. */
  readonly machine: string;
  readonly chat: string;
  readonly title: string;
  readonly state: ChatState;
  readonly updatedAt: number;
}

function chatsOf(view: MacView): readonly ChatRow[] {
  return view.phase === "paired" ? (view.chats ?? []) : [];
}

export function summaryOf(id: string, remote: MacRemote): MachineSummary {
  const view = remote.view;
  const chats = chatsOf(view);
  if (view.phase !== "paired") return { id, name: null, state: view.phase === "unavailable" ? "unavailable" : "connecting", down: null, level: null, working: 0, needsYou: 0, canRevoke: false, busy: false };
  return {
    id,
    name: view.machine?.status.name ?? null,
    state: view.forgotten ? "forgotten" : view.link,
    down: view.down,
    level: view.machine?.grant.level ?? null,
    working: chats.filter((c) => c.state === "working").length,
    needsYou: chats.filter((c) => c.state === "needs_you").length,
    canRevoke: remote.may("revoke"),
    busy: view.operation.busy || view.forgetting,
    operation: view.operation,
    info: view.machine,
    lastSeen: view.confirmedAt,
    road: view.road ?? null,
    role: roleView(view.machine?.status.role, view.projects),
  };
}

/** Every paired machine, in the order they were found. */
export function machineSummaries(machines: Machines | null): MachineSummary[] {
  return (machines?.entries ?? []).map((e) => summaryOf(e.id, e.remote));
}

const ORDER: Record<ChatState, number> = { needs_you: 0, working: 1, done: 2 };
/** The newest finished chats a machine shows in a short list; one that asks or works is always shown. */
const DONE_SHOWN = 3;

/** The chats of every machine that is connected, those that ask first, then those that work, then the newest finished ones
 *  (at most `DONE_SHOWN` a machine), each marked with its machine. A machine that is not connected shows none: what was
 *  last seen of it is greyed in the chat view the person already has open, never offered here. */
export function machineChats(machines: Machines | null): MachineChat[] {
  const out: MachineChat[] = [];
  for (const entry of machines?.entries ?? []) {
    const view = entry.remote.view;
    if (view.phase !== "paired" || view.link !== "live") continue;
    const name = view.machine?.status.name ?? "";
    const rows = [...chatsOf(view)].sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAt - a.updatedAt);
    let done = 0;
    for (const row of rows) {
      if (row.state === "done" && ++done > DONE_SHOWN) continue;
      out.push({ host: entry.id, machine: name, chat: row.chat, title: row.title, state: row.state, updatedAt: row.updatedAt });
    }
  }
  return out.sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAt - a.updatedAt);
}

/** The machines a New thread may go to: connected, and this connection holds Work there. */
export function threadMachines(machines: Machines | null): { id: string; name: string }[] {
  return (machines?.entries ?? []).flatMap((e) => {
    const view = e.remote.view;
    return view.phase === "paired" && e.remote.may("start") ? [{ id: e.id, name: view.machine?.status.name ?? "" }] : [];
  });
}
