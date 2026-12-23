// A lead lane's helper requests (item 102e; `docs/several-agents.md`, "4. Helper lanes a lane asks for", rules R1, R3 and R4), kept
// by the sessions store (`sessions/sessions.ts`), which hands this its sessions' records, their chats and their events. It decides
// where the Helpers switch is offered, puts the lead's note in front of each message while the switch is on, reads the lead's
// answer when its turn ends, and turns a request into the Start helpers card or a line that says why there is none.
//
// Nothing here starts an agent. Start helpers settles the card's one approval in approval-core (`helperAsks.ts`), records the round
// with item 102d's rules (`openRound` in `rules.ts`), and hands the round to whoever listens on `whenRoundApproved`: item 102h does,
// to start each helper lane in its asking mode (`helperRuns.ts`, which the sessions store hands every approved round). The person's
// press is the only way there: `answer` is called from the card's buttons, and nothing an agent writes reaches it.
import { t as tr, type Key } from "../i18n";
import { agentDef, sessionMode, type AgentInfo, type SessionRec } from "../sessions/agents";
import type { ChatEvent, OutboxEffect, OutboxReceipt } from "../sessions/host";
import type { ModelOption } from "../sessions/sessionTypes";
import type { AppState, HelpersAskItem } from "../state/types";
import type { Action } from "../state/reducer";
import { BRIEF_MAX, helperOutcome, helperReply, type HelperRefusal } from "./helperBlocks";
import { answerHelpersAsk, helperRows, openHelpersAsk, withdrawHelpersAsk, type HelperRow, type HelpersAsk } from "./helperAsks";
import { withHelperPolicy } from "./helperPolicy";
import { MAX_ROUNDS, mayStartRound, noRounds, openRound, personSpoke, type Rounds } from "./rules";

/** A round the person approved with Start helpers: the hand-off to item 102h, which starts its helper lanes. Its rows are exactly
 *  what the card showed, at most `ROUND_MAX`; `heldBack` counts the ones asked for past that. */
export interface HelperRoundApproved {
  /** the lead lane's session */
  readonly lead: string;
  /** the round's id: the card's approval id */
  readonly round: string;
  readonly helpers: readonly HelperRow[];
  readonly heldBack: number;
}

/** What pressing a card's button did: settled, or why nothing was (approval-core's refusal, `already_decided` or `superseded`, or
 *  `roundsSpent` when the message had its rounds, `not_found` for a card that is gone). */
export type HelpersAnswer = { ok: true } | { ok: false; refused: string };

/** Core outbox hooks provided by the sessions store so Start helpers cards survive reloads and settle once in Rust (item 219a). */
export interface LeadOutbox {
  post(session: string, turn: number, outcome: string, payload: unknown): Promise<string | null>;
  settle(id: string, commandId: string, answer: string): Promise<OutboxReceipt | null>;
  done(ids: string[]): Promise<void>;
}

/** What the lead lanes need from the sessions store. */
export interface LeadDeps {
  rec(id: string): SessionRec | undefined;
  chatKey(id: string): string | undefined;
  store(): { getState(): Pick<AppState, "chats">; dispatch(a: Action): void };
  agents(): readonly AgentInfo[] | null;
  /** the models and efforts session `id`'s agent listed */
  models(id: string): readonly ModelOption[];
  efforts(id: string): readonly string[];
  outbox?: LeadOutbox;
  now?(): number;
}

/** What a turn of a lead lane wrote, as its agent sent it (the chat keeps it with the blocks taken out). */
interface Said {
  texts: string[];
  streaming: string;
  helpers: boolean;
}

/** The words for a request that could not be read. */
function refusalWords(r: HelperRefusal): string {
  switch (r.why) {
    case "key":
      return tr("helpers.why.key", { key: r.key });
    case "value":
      return tr("helpers.why.value", { key: r.key });
    case "long":
      return tr("helpers.why.long", { max: BRIEF_MAX.toLocaleString("en-US") });
    default:
      return tr(`helpers.why.${r.why}` as Key);
  }
}

/** Whether session `rec` may offer the Helpers switch (R1, R4): a lane's chat with a folder of its own, so a landing can only ever
 *  write there, never the developer's own folder; not a workflow's lane, which nobody may be watching and which is read careful;
 *  and only an agent that runs as a chat in the app. Buddy's chat and a terminal are not sessions of this kind at all. A helper
 *  lane (item 102h, `helperOf`) does not offer it either: a helper lane cannot ask for helper lanes. */
export function helpersOffered(rec: SessionRec | undefined, agents: readonly AgentInfo[] | null): boolean {
  if (!rec || rec.status === "draft" || rec.workflow || rec.helperOf || !rec.lane?.dir) return false;
  return sessionMode(agents as AgentInfo[] | null, rec) === "chat";
}

export function createLeadLanes(deps: LeadDeps) {
  const now = () => deps.now?.() ?? Date.now();
  const rounds = new Map<string, Rounds<HelperRow>>();
  const said = new Map<string, Said>();
  const replayedSaid = new Map<string, Said>();
  const replayedTurns = new Map<string, Map<number, Said>>();
  const outboxIds = new Set<string>();
  const evaluatedTurns = new Set<string>();
  const listeners = new Set<(r: HelperRoundApproved) => void>();
  let seq = 0;
  let cmdSeq = 0;

  const offered = (id: string) => helpersOffered(deps.rec(id), deps.agents());
  const active = (id: string) => offered(id) && deps.rec(id)?.helpers === true;
  const note = (key: string, text: string) => deps.store().dispatch({ type: "system.note", bot: key, text, now: now() });
  const cardsOf = (key: string): HelpersAskItem[] =>
    (deps.store().getState().chats[key]?.items ?? []).filter((i): i is HelpersAskItem => i.kind === "helpersAsk");

  /** The agents a block may name, the lead's own first: those installed on this Mac that run as a chat. */
  const agentsFor = (r: SessionRec): string[] => {
    const others = (deps.agents() ?? []).filter((a) => a.path && (a.mode ?? agentDef(a.id).mode) === "chat" && a.id !== r.agent).map((a) => a.id);
    return [r.agent, ...others];
  };

  /** Settles an outbox-backed card as gone and removes it from the outbox when accepted (a press that settled first still wins). */
  const settleGone = (askId: string) => {
    if (!outboxIds.has(askId) || !deps.outbox) return;
    outboxIds.delete(askId);
    const cmdId = `helpers:gone:${askId}:${++cmdSeq}`;
    void deps.outbox
      .settle(askId, cmdId, "gone")
      .then((r) => (r?.status === "accepted" ? deps.outbox?.done([askId]) : undefined))
      .catch(() => undefined);
  };

  /** Every card of the lead still open is taken back: a later press settles nothing, and the card says why. */
  const withdrawOpen = (id: string) => {
    const key = deps.chatKey(id);
    if (!key) return;
    for (const card of cardsOf(key)) {
      if (card.done) continue;
      void withdrawHelpersAsk(card.id);
      settleGone(card.id);
      deps.store().dispatch({ type: "helpers.done", bot: key, id: card.id, done: "gone" });
    }
  };

  /** Opens a card in approval-core, tolerating a card already open under the same canonical outbox id. */
  const openAsk = async (ask: HelpersAsk) => {
    try {
      await openHelpersAsk(ask);
    } catch (e) {
      if (!(e instanceof Error && e.message === "duplicate_id")) throw e;
    }
  };

  /** The lead's turn ended (live or recovered from the outbox after a reload): what its answer asked for becomes the card, or a
   *  line that says why there is none. */
  const evaluateTurn = async (id: string, s: Said | undefined, outcome: unknown, turnSeq?: number) => {
    if (turnSeq !== undefined) {
      const turnKey = `${id}:${turnSeq}`;
      if (evaluatedTurns.has(turnKey)) return;
      evaluatedTurns.add(turnKey);
    }
    const r = deps.rec(id);
    const key = deps.chatKey(id);
    if (!s?.helpers || !r || !key) return;
    const texts = [...s.texts, ...(s.streaming.trim() ? [s.streaming] : [])];
    const at = helperReply(texts);
    if (at === null) return;
    const asked = helperOutcome(texts[at]);
    // a stopped or failed turn asks for nothing: the person did not see it finish
    if (outcome !== "done") return note(key, tr("helpers.unfinished"));
    if (!active(id)) return note(key, tr("helpers.switchedOff"));
    if (asked.kind === "refused") return note(key, tr("helpers.refused", { why: refusalWords(asked.refusal) }));
    if (asked.kind !== "helpers") return;
    // a third round for one message of the person's shows no card (R4, GoSpark's maxDelegationRounds)
    if (!mayStartRound(rounds.get(id) ?? noRounds())) return note(key, tr("helpers.spent", { max: MAX_ROUNDS }));
    const turn = deps.store().getState().chats[key]?.lastTurn?.id;
    if (!turn) return;
    const { rows, heldBack } = helperRows(asked.helpers, { agent: r.agent, models: deps.models(id), efforts: deps.efforts(id) }, deps.agents());
    const useOutbox = typeof turnSeq === "number" && Number.isSafeInteger(turnSeq) && turnSeq > 0 && !!deps.outbox;
    let ask: HelpersAsk = { id: `helpers-${id}-${turn}-${++seq}`, lead: id, leadAgent: r.agent, turn, rows, heldBack };
    if (useOutbox && deps.outbox) {
      const canonical: HelpersAsk = { ...ask, id: `${id}:${turnSeq}:start_helpers` };
      const posted = await deps.outbox.post(id, turnSeq, String(outcome ?? "done"), { ask: canonical }).catch(() => null);
      if (posted) {
        ask = { ...canonical, id: posted };
        outboxIds.add(posted);
      }
    }
    await openAsk(ask);
    deps.store().dispatch({ type: "helpers.ask", bot: key, item: { kind: "helpersAsk", id: ask.id, ts: now() / 1000, ask } });
  };

  /** Validate an outbox payload carrying a Start helpers ask. */
  const payloadAskOf = (e: OutboxEffect): HelpersAsk | null => {
    const raw = e.payload && typeof e.payload === "object" ? (e.payload as { ask?: unknown }).ask : undefined;
    if (!raw || typeof raw !== "object") return null;
    const a = raw as Partial<HelpersAsk>;
    if (typeof a.id !== "string" || a.lead !== e.session || typeof a.leadAgent !== "string" || typeof a.turn !== "string" || !Array.isArray(a.rows) || typeof a.heldBack !== "number") return null;
    return a as HelpersAsk;
  };

  return {
    /** Session `id` may show the Helpers switch. */
    offered,
    /** Session `id` has Helpers on where it may. */
    active,
    /** The text that goes to session `id`'s agent for a message the person sent: with the lead's note in front while Helpers is
     *  on, as it is otherwise. */
    wire(id: string, text: string): string {
      const r = deps.rec(id);
      return r && active(id) ? withHelperPolicy(text, agentsFor(r)) : text;
    },
    /** Whether lead `id` may still start a round for the person's current message (R4): the app's report says so, and only then
     *  is the lead's note, with its block, put in front of it (GoSpark's closed policy leaves the block out once rounds are spent). */
    roundsLeft: (id: string): boolean => mayStartRound(rounds.get(id) ?? noRounds()),
    /** A message of the person's went to session `id`'s agent: it gets its own rounds (R4). */
    personSpoke(id: string): void {
      const r = rounds.get(id);
      if (r) rounds.set(id, personSpoke(r));
    },
    /** Helpers was turned off in session `id`: a card still open is taken back. */
    switchedOff(id: string): void {
      withdrawOpen(id);
    },
    /** An event of session `id`'s agent, before the chat takes it: a turn that starts with Helpers on is marked so (the chat then
     *  hides its blocks), and what the turn writes is kept as the agent sent it, for its end to read. */
    before(id: string, ev: ChatEvent): ChatEvent {
      if (ev.event === "turn.start") {
        // a new turn of the lead, the person's or the agent's own: an older card no longer answers what is going on
        withdrawOpen(id);
        const helpers = active(id);
        said.set(id, { texts: [], streaming: "", helpers });
        return helpers ? { ...ev, helpers: true } : ev;
      }
      const s = said.get(id);
      if (!s?.helpers) return ev;
      if (ev.event === "delta" && typeof ev.text === "string") s.streaming += ev.text;
      else if (ev.event === "message" && typeof ev.text === "string") {
        s.texts.push(ev.text);
        s.streaming = "";
      } else if (ev.event === "tool.start" && s.streaming) {
        // what was written before a tool call is commentary the chat never shows; a block in it still counts
        s.texts.push(s.streaming);
        s.streaming = "";
      }
      return ev;
    },
    /** Pure replay collector (item 219a): marks replayed turns with Helpers on so helper blocks stay hidden in the timeline, and
     *  buffers each replayed turn's texts keyed by `chat_seq` with zero side effects until the outbox says a turn end is unworked. */
    replay(id: string, ev: ChatEvent): ChatEvent {
      if (ev.event === "turn.start") {
        const helpers = active(id);
        replayedSaid.set(id, { texts: [], streaming: "", helpers });
        return helpers ? { ...ev, helpers: true } : ev;
      }
      const s = replayedSaid.get(id);
      if (ev.event === "turn.end") {
        replayedSaid.delete(id);
        if (s?.helpers && typeof ev.chat_seq === "number" && Number.isSafeInteger(ev.chat_seq) && ev.chat_seq > 0) {
          let byTurn = replayedTurns.get(id);
          if (!byTurn) {
            byTurn = new Map();
            replayedTurns.set(id, byTurn);
          }
          byTurn.set(ev.chat_seq, s);
        }
        return ev;
      }
      if (!s?.helpers) return ev;
      if (ev.event === "delta" && typeof ev.text === "string") s.streaming += ev.text;
      else if (ev.event === "message" && typeof ev.text === "string") {
        s.texts.push(ev.text);
        s.streaming = "";
      } else if (ev.event === "tool.start" && s.streaming) {
        s.texts.push(s.streaming);
        s.streaming = "";
      }
      return ev;
    },
    /** Work a turn that ended while no page listened (called from `workOutbox` on `Finished`), using texts collected during replay. */
    fromTurnEnd(id: string, turnSeq: number, outcome: string): Promise<void> {
      const byTurn = replayedTurns.get(id);
      const s = byTurn?.get(turnSeq);
      byTurn?.delete(turnSeq);
      return s ? evaluateTurn(id, s, outcome, turnSeq) : Promise.resolve();
    },
    /** Drop buffered replay texts for session `id` once adoption outbox work has drained. */
    clearReplay(id: string): void {
      replayedSaid.delete(id);
      replayedTurns.delete(id);
    },
    /** Restore a `start_helpers` card from the core outbox (item 219a). Returns true when the caller may mark the effect done
     *  (uncertain or already superseded), false while the card stays open waiting for the person to settle it. */
    async fromOutbox(e: OutboxEffect): Promise<boolean> {
      const payloadAsk = payloadAskOf(e);
      if (!payloadAsk) return false;
      evaluatedTurns.add(`${e.session}:${e.turn}`);
      const key = deps.chatKey(e.session);
      const chat = key ? deps.store().getState().chats[key] : undefined;
      if (!key || !chat) return false;
      if (e.state === "uncertain") {
        // A press whose carrying-out was cut short by reload is never repeated by itself; show it settled and mark done.
        const done: NonNullable<HelpersAskItem["done"]> = e.answer === "notNow" ? "notNow" : "gone";
        const ask: HelpersAsk = { ...payloadAsk, id: e.id };
        deps.store().dispatch({ type: "helpers.ask", bot: key, item: { kind: "helpersAsk", id: ask.id, ts: now() / 1000, ask } });
        deps.store().dispatch({ type: "helpers.done", bot: key, id: ask.id, done });
        return true;
      }
      if (cardsOf(key).some((c) => c.id === e.id)) return false;
      if (chat.turn) {
        // A newer turn is already running, so this card is superseded; settle it gone in the outbox.
        const r = await deps.outbox?.settle(e.id, `helpers:superseded:${e.id}:${++cmdSeq}`, "gone").catch(() => null);
        return r?.status === "accepted";
      }
      const ask: HelpersAsk = { ...payloadAsk, id: e.id, turn: chat.lastTurn?.id ?? payloadAsk.turn };
      outboxIds.add(e.id);
      await openAsk(ask);
      deps.store().dispatch({ type: "helpers.ask", bot: key, item: { kind: "helpersAsk", id: ask.id, ts: now() / 1000, ask } });
      return false;
    },
    /** An event of session `id`'s agent, after the chat took it: a turn's end reads what it asked for. */
    after(id: string, ev: ChatEvent): Promise<void> {
      if (ev.event !== "turn.end") return Promise.resolve();
      const s = said.get(id);
      said.delete(id);
      const turnSeq = typeof ev.chat_seq === "number" && Number.isSafeInteger(ev.chat_seq) && ev.chat_seq > 0 ? ev.chat_seq : undefined;
      return evaluateTurn(id, s, ev.outcome, turnSeq);
    },
    /** The person pressed Start helpers (`start`) or Not now on card `askId` of session `id`. The card's approval settles once in
     *  approval-core (and in the core outbox when backed by one), against the lead's turn now (read from its chat, never from the
     *  card); a press after another turn started, or a second press, settles nothing. Start helpers then records the round (item
     *  102d's `openRound`) and hands it to `whenRoundApproved`'s listeners; no agent starts here. */
    async answer(id: string, askId: string, start: boolean): Promise<HelpersAnswer> {
      const key = deps.chatKey(id);
      const chat = key ? deps.store().getState().chats[key] : undefined;
      const card = key ? cardsOf(key).find((c) => c.id === askId) : undefined;
      if (!key || !chat || !card) return { ok: false, refused: "not_found" };
      // the rounds of this message are spent: refused before anything is settled, so the card cannot read as approved
      if (start && !card.done && !mayStartRound(rounds.get(id) ?? noRounds())) {
        void withdrawHelpersAsk(askId);
        settleGone(askId);
        deps.store().dispatch({ type: "helpers.done", bot: key, id: askId, done: "gone" });
        return { ok: false, refused: "roundsSpent" };
      }
      const currentTurn = chat.turn?.id ?? chat.lastTurn?.id ?? null;
      const inOutbox = outboxIds.has(askId) && !!deps.outbox;
      if (inOutbox && !card.done && currentTurn !== null && currentTurn !== card.ask.turn) {
        await answerHelpersAsk(askId, start, { turnId: currentTurn });
        settleGone(askId);
        deps.store().dispatch({ type: "helpers.done", bot: key, id: askId, done: "gone" });
        return { ok: false, refused: "superseded" };
      }
      if (inOutbox && deps.outbox) {
        const receipt = await deps.outbox.settle(askId, `helpers:${askId}:${++cmdSeq}`, start ? "start" : "notNow").catch(() => null);
        if (!receipt) return { ok: false, refused: "not_settled" };
        if (receipt.status === "refused") {
          if (receipt.code === "already_decided") {
            const done: NonNullable<HelpersAskItem["done"]> = receipt.answer === "notNow" ? "notNow" : receipt.answer === "start" ? "started" : "gone";
            deps.store().dispatch({ type: "helpers.done", bot: key, id: askId, done });
            outboxIds.delete(askId);
          }
          return { ok: false, refused: receipt.code };
        }
      }
      const decided = await answerHelpersAsk(askId, start, { turnId: currentTurn });
      if (!decided.ok) {
        if (decided.refused === "superseded") {
          settleGone(askId);
          deps.store().dispatch({ type: "helpers.done", bot: key, id: askId, done: "gone" });
        }
        return { ok: false, refused: decided.refused };
      }
      if (!start) {
        deps.store().dispatch({ type: "helpers.done", bot: key, id: askId, done: "notNow" });
        if (inOutbox && deps.outbox) {
          outboxIds.delete(askId);
          await deps.outbox.done([askId]).catch(() => undefined);
        }
        return { ok: true };
      }
      const opened = openRound(rounds.get(id) ?? noRounds<HelperRow>(), askId, card.ask.rows, now());
      if (opened.refused) return { ok: false, refused: opened.refused };
      rounds.set(id, opened.rounds);
      deps.store().dispatch({ type: "helpers.done", bot: key, id: askId, done: "started" });
      const approved: HelperRoundApproved = { lead: id, round: askId, helpers: card.ask.rows, heldBack: card.ask.heldBack };
      for (const l of [...listeners]) l(approved);
      if (inOutbox && deps.outbox) {
        outboxIds.delete(askId);
        await deps.outbox.done([askId]).catch(() => undefined);
      }
      return { ok: true };
    },
    /** Item 102h's hand-off: hear each round the person approved, to start its helper lanes (the sessions store hands each to
     *  `helperRuns.ts`). The returned function stops it. */
    whenRoundApproved(fn: (r: HelperRoundApproved) => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    /** Session `id`'s rounds as item 102d's rules keep them (tests, and item 102h). */
    roundsOf: (id: string): Rounds<HelperRow> => rounds.get(id) ?? noRounds<HelperRow>(),
    /** Item 102h moves session `id`'s rounds on as its helper lanes start, stop and come back (`startNext`, `recordBack`,
     *  `dropWaiting`); this store keeps the one value, so a card's next press reads where they stand. */
    setRounds(id: string, r: Rounds<HelperRow>): void {
      rounds.set(id, r);
    },
    /** Session `id` closed: what was kept for it goes. */
    forget(id: string): void {
      rounds.delete(id);
      said.delete(id);
      replayedSaid.delete(id);
      replayedTurns.delete(id);
      const prefix = `${id}:`;
      for (const k of [...outboxIds]) if (k.startsWith(prefix)) outboxIds.delete(k);
      for (const k of [...evaluatedTurns]) if (k.startsWith(prefix)) evaluatedTurns.delete(k);
    },
  };
}
