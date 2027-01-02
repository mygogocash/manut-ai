// The chat helpers the reducer is built from: a chat's rows and messages kept together, a turn started, patched and
// ended, a subagent's event placed in its fan-out, and a chat read again merged with what it already shows. Split
// out of store.ts (item 125d); the reducer and the steer queue read them, and the store re-exports what it
// exported before.
import type { Away, ClarifyAnswers, EventOf, ChatOpenResult, Msg, ReplyRef, SubagentState, TurnUsage } from "../lib/protocol";
import { maskSecrets } from "../lib/secrets";
import { UNKEPT_LINE } from "../threads/types";
import type { Turn, SubagentRow, MessageItem, GivenItem, ActivityItem, ApprovalItem, ChatItem, Chat, ReplyChip, AppState } from "./types";
import { WORKING } from "./activity";
import { addUsage } from "./usage";

// ---- state helpers --------------------------------------------------------------------------

export const emptyChat = (): Chat => ({
  items: [],
  messages: [],
  turn: null,
  lastTurn: null,
  model: "",
  provider: "",
  reasoning: "",
  loaded: false,
  sessionId: null,
  turnSeq: 0,
});

/** What an ask's event says its yes does, beside the words: how they go out and the sum it pays (item 380b). A sum that is not a whole
 *  number of satang above zero is left out, so a button never names an amount its runtime did not. */
export function askActFields(ev: Pick<EventOf<"approval.request">, "how" | "amount_satang">): Pick<ApprovalItem, "how" | "amountSatang"> {
  const sum = ev.amount_satang;
  return {
    ...(ev.how ? { how: ev.how } : {}),
    ...(typeof sum === "number" && Number.isSafeInteger(sum) && sum > 0 ? { amountSatang: sum } : {}),
  };
}

/** Who an ask's event says is asking: the name the card shows and, while the team lists them, the member's id (item 381a). One function
 *  for the three ways an ask reaches a card, so none of them keeps a member the runtime no longer says. */
export function askerFields(ev: Pick<EventOf<"approval.request">, "member" | "member_id">): Pick<ApprovalItem, "member" | "memberId"> {
  return { ...(ev.member ? { member: ev.member } : {}), ...(ev.member_id ? { memberId: ev.member_id } : {}) };
}

/** An ask card with how an ask of one of several shops shows: its shop, and what the person's role there lets them do (its
 *  choices, passing it on) with any note passed on. An ask with no shop is left as it is. */
export function shopAskFields(item: ApprovalItem, ev: EventOf<"approval.request">): ApprovalItem {
  if (!ev.shop) return item;
  const { passOn: _p, passedOn: _n, outdated: _o, member: _m, memberId: _i, recipient: _r, copyText: _c, how: _h, amountSatang: _a, ...rest } = item;
  return {
    ...rest,
    title: ev.title,
    command: ev.command,
    choices: ev.choices,
    shop: ev.shop,
    outside: true,
    ...(ev.kind ? { approvalKind: ev.kind } : {}),
    ...askerFields(ev),
    ...(ev.recipient ? { recipient: ev.recipient } : {}),
    ...(ev.copy_text !== undefined ? { copyText: ev.copy_text } : {}),
    ...askActFields(ev),
    ...(ev.outdated ? { outdated: true } : {}),
    ...(ev.pass_on ? { passOn: true } : {}),
    ...(ev.passed_on ? { passedOn: ev.passed_on } : {}),
  };
}

export function withItems(chat: Chat, items: ChatItem[]): Chat {
  const messages = items
    .filter((i): i is MessageItem => i.kind === "user" || i.kind === "assistant")
    .map((i) => ({ id: i.id, role: i.kind, text: i.text, ts: i.ts }));
  return { ...chat, items, messages };
}

/** The agent took back the person's last message: it and everything after it leave the chat. */
export function rewind(c: Chat, id?: string): Chat {
  // a rewind to a turn names the message it took back; the agent's own rewind of the last message names none
  let at = id ? c.items.findIndex((i) => i.kind === "user" && i.id === id) : -1;
  for (let i = c.items.length - 1; at < 0 && i >= 0; i--) {
    if (c.items[i].kind === "user") {
      at = i;
      break;
    }
  }
  if (at < 0) return c;
  return { ...withItems(c, c.items.slice(0, at)), lastTurn: c.turn ? c.lastTurn : null };
}

/** How long a status that came before its turn still opens that turn (Hermes sends it right before). */
export const EARLY_STATUS_MS = 5_000;

/** A row id the session core gave a turn (`session_core/turns.rs`): `ct-` and the run's sixteen hex digits for a chat of the app's own
 *  (item 221g, `row_id`), or `cl-` and sixteen hex digits of the lane's record id for a lane the terminal helper keeps (item 221k,
 *  `lane_row_id`); then a dash and the turn's number. Exact, so nothing an agent or a page could send is read as one. */
const CORE_ROW = /^c[tl]-[0-9a-f]{16}-[1-9][0-9]{0,19}$/;

/** The core's row id `v`, or null when it is none. */
export function coreRowId(v: unknown): string | null {
  return typeof v === "string" && CORE_ROW.test(v) ? v : null;
}

/** Whether row `id` was named by the core (item 221g): a turn's activity row, or its kept answer (`-a`, `onTurnEnd`). Main's store and
 *  a lane's own window give such a row the same id, so the window can tell which of main's rows its own fold holds. */
export function isCoreRow(id: string): boolean {
  return coreRowId(id.endsWith("-a") ? id.slice(0, -2) : id) !== null;
}

/** A new turn of `chat`. Its row is named by `rowId`, the core's id for it (item 221g), so main's store and a lane's own window name it
 *  alike; with none (a runtime the core does not number, a chat found running on open), or one the chat already holds (a turn's start
 *  heard again), by the chat's own count, as before. */
export function newTurn(chat: Chat, bot: string, now: number, status = "", rowId: string | null = null): [Chat, Turn] {
  const seq = chat.turnSeq + 1;
  const id = rowId && !chat.items.some((i) => i.id === rowId || i.id === `${rowId}-a`) ? rowId : `${bot}-t${seq}`;
  const turn: Turn = { id, startedAt: now, status, steps: [], skills: [], streaming: "" };
  const item: ActivityItem = { kind: "activity", id: turn.id, ts: now / 1000, turn };
  // Once a new turn starts (for example after the person clicks Try again), clear any stale cutShort marker from earlier rows.
  const cleaned = chat.items.map((i) => ((i.kind === "user" || i.kind === "assistant") && i.cutShort ? { ...i, cutShort: undefined } : i));
  return [{ ...withItems(chat, [...cleaned, item]), turn, turnSeq: seq }, turn];
}

export function patchTurn(chat: Chat, fn: (t: Turn) => Turn): Chat {
  if (!chat.turn) return chat;
  const turn = fn(chat.turn);
  const items = chat.items.map((i) => (i.kind === "activity" && i.id === turn.id ? { ...i, turn } : i));
  return { ...withItems(chat, items), turn };
}

/** Applies `fn` to the turn of activity item `id`, wherever it is (the running turn, the last one, or older). */
export function patchTurnById(chat: Chat, id: string, fn: (t: Turn) => Turn): Chat {
  let next: Turn | null = null;
  const items = chat.items.map((i) => (i.kind === "activity" && i.id === id ? { ...i, turn: (next = fn(i.turn)) } : i));
  if (!next) return chat;
  return {
    ...withItems(chat, items),
    turn: chat.turn?.id === id ? next : chat.turn,
    lastTurn: chat.lastTurn?.id === id ? next : chat.lastTurn,
  };
}

const SUB_DONE: SubagentState[] = ["done", "failed", "cancelled"];
/** How many of a subagent's own steps its row keeps. */
export const SUB_STEPS = 8;
export const subagentEnded = (s: Pick<SubagentRow, "state">) => SUB_DONE.includes(s.state);

/** A subagent's steps with the step `ev` names: a new one is added (the oldest dropped past SUB_STEPS); the same
 *  step said again (an edit that has run) takes its final change. */
function withStep(steps: NonNullable<SubagentRow["steps"]>, ev: EventOf<"subagent">): NonNullable<SubagentRow["steps"]> {
  const diff = Array.isArray(ev.diff) ? ev.diff.filter((f) => f && typeof f.path === "string" && Array.isArray(f.lines)) : [];
  const last = steps.at(-1);
  if (last && last.text === ev.step) return diff.length ? [...steps.slice(0, -1), { ...last, diff }] : steps;
  return [...steps, { tool: ev.tool, text: ev.step ?? "", ...(diff.length ? { diff } : {}) }].slice(-SUB_STEPS);
}

/** A subagent event into its fan-out. A fan-out is named by its delegation id once Hermes gives one; the turn that
 *  already shows that delegation takes the event. Otherwise the running turn takes it, and with none running, the
 *  latest turn whose fan-out holds that subagent still out, else the latest turn that ran a delegate_task (a
 *  background fan-out outlives its turn). An event no turn can take (the chat opened afterwards) is left to Plans. */
export function withSubagent(chat: Chat, ev: EventOf<"subagent">, now: number): Chat {
  const acts = [...chat.items.filter((i): i is ActivityItem => i.kind === "activity")].reverse();
  const byDeleg = (t: Turn) => !!ev.delegation && !!t.fanouts?.some((f) => f.delegation === ev.delegation);
  const outHere = (t: Turn) => !!t.fanouts?.some((f) => f.subs.some((s) => s.id === ev.id && !subagentEnded(s)));
  const target =
    acts.find((i) => byDeleg(i.turn))?.id ??
    chat.turn?.id ??
    acts.find((i) => outHere(i.turn))?.id ??
    acts.find((i) => i.turn.steps.some((s) => s.name === "delegate_task"))?.id;
  if (!target) return chat;
  return patchTurnById(chat, target, (t) => {
    const fanouts = [...(t.fanouts ?? [])];
    // its fan-out by delegation id; a subagent id is matched only inside a fan-out with no other delegation id
    let fi = fanouts.findIndex(
      (f) => (!!ev.delegation && f.delegation === ev.delegation) || (f.subs.some((s) => s.id === ev.id) && (!f.delegation || !ev.delegation)),
    );
    // a first event names no delegation yet: it joins the newest fan-out still filling with that many children
    if (fi < 0) fi = fanouts.findIndex((f) => !f.delegation && f.count === ev.count && f.subs.length < f.count && !f.subs.some((s) => s.index === ev.index));
    if (fi < 0) {
      fanouts.push({ key: ev.delegation ?? `${t.id}-f${fanouts.length}`, count: ev.count, startedAt: now, updatedAt: now, subs: [] });
      fi = fanouts.length - 1;
    }
    const f = fanouts[fi];
    const old = f.subs.find((s) => s.id === ev.id);
    const ended = SUB_DONE.includes(ev.state);
    const row: SubagentRow = {
      ...(old ?? { id: ev.id, startedAt: now }),
      index: ev.index,
      goal: ev.goal || old?.goal || "",
      state: old && subagentEnded(old) && !ended ? old.state : ev.state,
      ...(ev.model ? { model: ev.model } : {}),
      ...(ev.agent ? { agent: ev.agent } : {}),
      ...(ev.name ? { name: ev.name } : {}),
      ...(ev.step ? { steps: withStep(old?.steps ?? [], ev) } : {}),
      ...(ev.dag ? { dag: ev.dag } : {}),
      // the step line is the current tool's; it goes when the child ends (its result line takes its place)
      ...(ev.step !== undefined ? { step: ev.step, tool: ev.tool } : {}),
      ...(ended ? { endedAt: old?.endedAt ?? now, summary: ev.summary, seconds: ev.seconds, step: undefined, tool: undefined } : {}),
    };
    const subs = old ? f.subs.map((s) => (s.id === ev.id ? row : s)) : [...f.subs, row].sort((a, b) => a.index - b.index);
    fanouts[fi] = { ...f, subs, updatedAt: now, count: Math.max(f.count, ev.count), ...(ev.delegation ? { delegation: ev.delegation } : {}) };
    return { ...t, fanouts };
  });
}

/** Closes the running turn (if any) and moves it to lastTurn. A step still open when the person stopped the turn
 *  reads as stopped, not as finished. */
export function endTurn(chat: Chat, now: number, outcome: NonNullable<Turn["outcome"]>, error?: string): Chat {
  if (!chat.turn) return chat;
  const stop = outcome === "interrupted";
  const patched = patchTurn(chat, (t) => ({
    ...t,
    endedAt: now,
    outcome,
    ...(error ? { error } : {}),
    steps: t.steps.map((s) => (s.endedAt ? s : { ...s, endedAt: now, ...(stop ? { ok: false, stopped: true } : {}) })),
  }));
  return { ...patched, lastTurn: patched.turn, turn: null };
}

/** The end of a step the person stopped, reported after its turn was over (Codex's command ran on): the stopped
 *  step, in whichever turn holds it, says it kept running and how it ended. Any other step end outside its turn
 *  is dropped. */
export function lateStepEnd(chat: Chat, ev: EventOf<"tool.end">, now: number): Chat {
  const held = [...chat.items]
    .reverse()
    .find((i): i is ActivityItem => i.kind === "activity" && i.turn.steps.some((s) => s.id === ev.tool_id && s.stopped && !s.late));
  if (!held) return chat;
  return patchTurnById(chat, held.id, (t) => ({
    ...t,
    steps: t.steps.map((s) => (s.id === ev.tool_id ? { ...s, late: { ok: ev.ok, endedAt: now, ms: ev.ms > 0 ? ev.ms : now - s.startedAt } } : s)),
  }));
}

/** A stopped turn's usage, reported after its end: it joins that turn's activity line and the chat's tally. Only the newest turn
 *  takes it, and only when it was stopped, has no usage yet and no later turn has started; anything else is dropped. */
export function lateUsage(chat: Chat, usage: TurnUsage, tally = true): Chat {
  const last = chat.lastTurn;
  if (chat.turn || !last || last.outcome !== "interrupted" || last.usage) return chat;
  const patched = patchTurnById(chat, last.id, (t) => ({ ...t, usage }));
  // a replayed report stays on the line but is not part of what was used since the page opened
  return tally ? { ...patched, spent: addUsage(chat.spent, usage) } : patched;
}

export function touchChat(state: AppState, bot: string, fn: (c: Chat) => Chat): AppState {
  const chat = state.chats[bot] ?? emptyChat();
  return { ...state, chats: { ...state.chats, [bot]: fn(chat) } };
}

export function bumpUnread(state: AppState, bot: string): AppState {
  if (bot === state.selectedBot) return state;
  return { ...state, unread: { ...state.unread, [bot]: (state.unread[bot] ?? 0) + 1 } };
}

/** Where the running turn's answer goes: right before the message the person sent while that answer was already
 *  showing (`Turn.before`: it reads under the answer, as in a messenger, and is answered next), else at the end. */
export function answerSlot(chat: Chat): number {
  const id = chat.turn?.before;
  const at = id ? chat.items.findIndex((i) => i.kind === "user" && i.id === id) : -1;
  return at < 0 ? chat.items.length : at;
}

/** Insert `extra` rows into `base` by ts, after the last row whose ts is <= theirs. */
function mergeByTs(base: ChatItem[], extra: ChatItem[]): ChatItem[] {
  const out = [...base];
  for (const r of extra) {
    let idx = out.length;
    while (idx > 0 && out[idx - 1].ts > r.ts) idx -= 1;
    out.splice(idx, 0, r);
  }
  return out;
}

/** "slack:C1:1794.5" + "#og-dev" -> { source: "slack", label: "#og-dev" }. */
export function replyOf(ref: ReplyRef): { source: string; label: string } {
  return { source: ref.target.split(":")[0] || "elsewhere", label: ref.label };
}

/** The chip for an away session, or null when it has no thread to reply in. */
export function replyChipFor(a: Away): ReplyChip | null {
  if (!a.reply_target) return null;
  const parts = a.reply_target.split(":");
  const source = parts[0] || a.source;
  const name = SOURCE_NAMES[source] ?? source;
  return { session_id: a.id, source, place: a.place?.trim() || name, kind: parts.length >= 3 ? "thread" : "channel" };
}
const SOURCE_NAMES: Record<string, string> = { slack: "Slack", discord: "Discord", telegram: "Telegram" };

/** Shared monotone 1-to-1 matcher pairing unhydrated `local-N` user rows in `prevItems` to durable rows in `server`.
 *  Durable user rows already in `prevItems` pre-claim their own server ids; eligible locals are grouped by sent text
 *  and matched monotonically in arrival/server order via exact KxM DP maximizing matched count, then non-errored matches,
 *  then minimizing sum of local indices, then total timestamp distance, then earlier server indices. */
function matchLocalTwins<T extends { role?: string; kind?: string; id: string; text: string; ts: number }>(
  prevItems: readonly ChatItem[],
  server: readonly T[],
): Map<string, T> {
  const matched = new Map<string, T>();
  const serverIds = new Set(server.map((s) => s.id));
  const claimed = new Set<string>();
  for (const item of prevItems) {
    if (item.kind === "user" && !item.leaving && !item.id.startsWith("local-") && serverIds.has(item.id)) {
      claimed.add(item.id);
    }
  }
  const groups = new Map<string, { item: MessageItem; origIdx: number }[]>();
  for (let origIdx = 0; origIdx < prevItems.length; origIdx += 1) {
    const item = prevItems[origIdx];
    if (item.kind !== "user" || item.held || item.leaving || !item.id.startsWith("local-")) continue;
    const sent = item.sent ?? item.text;
    let list = groups.get(sent);
    if (!list) {
      list = [];
      groups.set(sent, list);
    }
    list.push({ item, origIdx });
  }

  for (const [sent, groupLocals] of groups) {
    const masked = maskSecrets(sent);
    const candidates = server.filter(
      (s) => (s.role === "user" || s.kind === "user") && !claimed.has(s.id) && (s.text === sent || s.text === masked),
    );
    if (candidates.length === 0) continue;

    const selected = groupLocals.filter((g) => candidates.some((c) => c.ts >= g.item.ts - 120 && c.id !== g.item.id));
    if (selected.length === 0) continue;

    const k = selected.length;
    const m = candidates.length;
    type Cell = { count: number; nonErrored: number; sumLocalIdx: number; cost: number; sumIdx: number };
    const better = (a: Cell, b: Cell): boolean =>
      a.count !== b.count
        ? a.count > b.count
        : a.nonErrored !== b.nonErrored
          ? a.nonErrored > b.nonErrored
          : a.sumLocalIdx !== b.sumLocalIdx
            ? a.sumLocalIdx < b.sumLocalIdx
            : a.cost !== b.cost
              ? a.cost < b.cost
              : a.sumIdx < b.sumIdx;
    const dp: Cell[][] = Array.from({ length: k + 1 }, () =>
      Array.from({ length: m + 1 }, () => ({ count: 0, nonErrored: 0, sumLocalIdx: 0, cost: 0, sumIdx: 0 })),
    );
    const choice: ("skipI" | "skipJ" | "match")[][] = Array.from({ length: k + 1 }, () =>
      Array.from({ length: m + 1 }, () => "skipI"),
    );

    for (let i = 1; i <= k; i += 1) {
      const localItem = selected[i - 1].item;
      for (let j = 1; j <= m; j += 1) {
        const candItem = candidates[j - 1];
        let best = dp[i - 1][j];
        let dir: "skipI" | "skipJ" | "match" = "skipI";
        if (better(dp[i][j - 1], best)) {
          best = dp[i][j - 1];
          dir = "skipJ";
        }
        if (candItem.ts >= localItem.ts - 120 && candItem.id !== localItem.id) {
          const prev = dp[i - 1][j - 1];
          const paired: Cell = {
            count: prev.count + 1,
            nonErrored: prev.nonErrored + (localItem.error ? 0 : 1),
            sumLocalIdx: prev.sumLocalIdx + (localItem.error ? 0 : i - 1),
            cost: prev.cost + Math.abs(candItem.ts - localItem.ts),
            sumIdx: prev.sumIdx + (j - 1),
          };
          if (better(paired, best)) {
            best = paired;
            dir = "match";
          }
        }
        dp[i][j] = best;
        choice[i][j] = dir;
      }
    }

    const groupPairs: [string, T][] = [];
    let i = k;
    let j = m;
    while (i > 0 && j > 0) {
      const dir = choice[i][j];
      if (dir === "match") {
        groupPairs.push([selected[i - 1].item.id, candidates[j - 1]]);
        i -= 1;
        j -= 1;
      } else if (dir === "skipI") {
        i -= 1;
      } else {
        j -= 1;
      }
    }
    groupPairs.reverse();
    for (const [localId, twin] of groupPairs) {
      claimed.add(twin.id);
      matched.set(localId, twin);
    }
  }
  return matched;
}

/** Returns 1-to-1 `[localId, durableId]` pairs in arrival order for every unhydrated `local-N` user row in `prevItems`
 *  that `res.messages` replaces, matching monotonically by timestamp and claiming each durable row at most once. */
export function hydratedLocalPairs(prevItems: readonly ChatItem[], messages: readonly ChatOpenResult["messages"][number][]): [string, string][] {
  const matched = matchLocalTwins(prevItems, messages);
  const pairs: [string, string][] = [];
  for (const item of prevItems) {
    if (item.kind !== "user") continue;
    const twin = matched.get(item.id);
    if (twin) pairs.push([item.id, twin.id]);
  }
  return pairs;
}

/** The row of the line where a message was given to a member of the team (item 383c3a), or null for any other message of a runtime's. Only a
 *  message with no words is one: words that were written are the answer they are, whatever else is said about them. */
export function givenRow(m: Pick<Msg, "id" | "role" | "text" | "ts" | "job" | "given">): GivenItem | null {
  if (m.role !== "assistant" || !m.job || !m.given || m.text.trim()) return null;
  return { kind: "given", id: m.id, ts: m.ts, job: { id: m.job.id, draft: m.job.draft }, work: m.given.kind, member: m.given.member };
}

/** The id of the note beside a line (`SentGiven.note`): what the chat could not keep of it. */
export const givenNoteId = (line: string): string => `${line}-note`;

/** `since`: when the chat.open request went out. A turn that started or ended after that is newer than the reply's
 *  `running`, which then changes nothing: the live events are the truth for it. */
export function applyOpened(chat: Chat, res: ChatOpenResult, now: number, bot: string, since = Infinity): Chat {
  const server: (MessageItem | GivenItem)[] = res.messages.map((m) => givenRow(m) ?? ({
    kind: m.role,
    id: m.id,
    ts: m.ts,
    text: m.text,
    ...(m.reply_to ? { reply: replyOf(m.reply_to) } : {}),
    ...(m.role === "user" && m.files?.length ? { kept: m.files } : {}),
    ...(m.watch ? { watch: m.watch } : {}),
    ...(m.job && m.role === "assistant" ? { job: { id: m.job.id, draft: m.job.draft, ...(m.job.who ? { who: m.job.who } : {}) } } : {}),
    ...(m.steered && m.role === "user" ? { steered: true, ...(m.steer_reply ? { steerReply: m.steer_reply } : {}) } : {}),
    ...(m.cut_short ? { cutShort: true as const } : {}),
  }));
  // a reopened chat: a row of the person's with any bot row after it reached the bot (read at that row's time; a
  // steer at the time of the bot's first words after it); in a turn still running, its last row did too. A line that says who
  // the message was given to is such a row: the message was read, though nobody answered it in words.
  server.forEach((m, k) => {
    if (m.kind !== "user") return;
    const next = server.slice(k + 1).find((x) => x.kind !== "user");
    const steerAt = res.messages[k]?.steer_read;
    if (next || steerAt) m.readAt = (steerAt ?? next?.ts ?? 0) * 1000;
  });
  const spoken = server.filter((m): m is MessageItem => m.kind !== "given");
  const lastUser = [...spoken].reverse().find((m) => m.kind === "user");
  if (res.running && lastUser && lastUser.readAt === undefined) lastUser.readAt = 0;
  const ids = new Set(server.map((m) => m.id));
  const localTwins = matchLocalTwins(chat.items, spoken);
  const lastServerTs = server.length ? server[server.length - 1].ts : 0;
  const keep = chat.items.filter((i) => {
    if (i.kind !== "user" && i.kind !== "assistant" && i.kind !== "given") return true;
    // a line the chat could not keep is in no read of it, and neither is the message above it
    if (i.kind === "given" && i.id.startsWith(UNKEPT_LINE)) return true;
    if (i.kind === "user" && i.held) return true; // never sent: no server row can be its twin
    // On its way out and not handed over yet (`leaving`, item 377): no server row can be its twin either, though the history may hold the
    // same words sent earlier, and a deliberate sign-out must still find it to take it (`drafts.cleared`; CodeRabbit on #1180). Once handed
    // over (`local.handoff` clears the mark) it is matched as before.
    if (i.kind === "user" && i.leaving) return true;
    if (ids.has(i.id)) {
      const twin = spoken.find((s) => s.id === i.id);
      if (twin && i.kind === "user" && i.readAt !== undefined && twin.readAt === undefined) twin.readAt = i.readAt;
      return false;
    }
    // the words before a question, kept live above its card: the history now carries that row too (bridge
    // `_ask_notes`), so the local copy goes once the server has it
    if (i.kind === "assistant" && i.id.startsWith("clarify-note-")) {
      const said = i.text.trim();
      return !spoken.some((s) => s.kind === "assistant" && s.text.trim() === said);
    }
    if (i.kind === "user" && i.id.startsWith("local-")) {
      const sent = i.sent ?? i.text;
      const twin = localTwins.get(i.id);
      // what this app already saw (the send went through) stays read until the history says when
      if (twin && i.readAt !== undefined && twin.readAt === undefined) twin.readAt = i.readAt;
      // keep the local pictures, and the text as typed with its skill tokens (they go out hoisted)
      if (twin && (i.files || i.sent || i.skills))
        Object.assign(twin, { text: i.text, sent, ...(i.files ? { files: i.files } : {}), ...(i.skills ? { skills: i.skills } : {}) });
      return !twin;
    }
    return i.ts >= lastServerTs;
  });
  // what the read says of older messages replaces what the chat knew: a chat read again shows its newest page, so the older rows a
  // press of Show older added are not kept (above), and the cursor is the page's own
  const { older: _older, unreadable: _unreadable, ...held } = withItems(chat, mergeByTs(server, keep));
  let next: Chat = {
    ...held,
    ...(res.older !== undefined ? { older: res.older } : {}),
    ...(res.unreadable ? { unreadable: true as const } : {}),
    model: res.model,
    provider: res.provider,
    reasoning: res.reasoning,
    loaded: true,
    sessionId: res.session_id,
    stale: false,
  };
  if (res.running && !next.turn && !((next.lastTurn?.endedAt ?? -Infinity) >= since)) {
    next = newTurn(next, bot, now, WORKING)[0];
  } else if (!res.running && next.turn && next.turn.startedAt < since) {
    next = endTurn(next, now, "done");
  }
  return next;
}

/** The words an interview's card reads once it is answered, "2 of 3": how many questions were answered of how many. Main's store keeps them
 *  as the question's answer, and a lane's own window draws the same from the core's record of the decision (item 221f), so the two windows
 *  say the same to the person. It holds none of the answers' own text. */
export function answersSummary(answers: ClarifyAnswers): string {
  const given = Object.values(answers).filter((v) => v !== null).length;
  return `${given} of ${Object.keys(answers).length}`;
}

/** `v` read as an interview's answers: a non-empty object whose every value is text or null; anything else is none. */
export function asClarifyAnswers(v: unknown): ClarifyAnswers | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const entries = Object.entries(v);
  return entries.length > 0 && entries.every(([, x]) => x === null || typeof x === "string") ? (v as ClarifyAnswers) : null;
}
