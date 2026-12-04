// An agent asking to share a file (item 246; row 83's "by asking an agent"), kept by the sessions store (`sessions/sessions.ts`),
// which hands this its sessions' records and chats, the shell's read of a lane's file, the runtime's two artifact ops, and its way of
// sending the app's own message to an agent. It tells the agent how to ask with each message while sharing is offered in its chat,
// reads the agent's answer when its turn ends, and turns a share block into a card, or into a line that says why there is none.
//
// The rules held here, each with its test in `shareChats.test.ts`:
// - The card opens the very ask the Artifacts page opens (`askToShare` in `src/runtime/artifactAsks.ts`): an approval-core request
//   of kind `public_post` whose detail is the whole plan, the file's text in it, read by the shell from the lane's own folder. The
//   person's press settles it once (`answerArtifactAsk`), and only after a yes is the runtime asked to publish it, by the ask's id
//   alone (`artifacts.publish`, which takes the ask's own plan through `takeSettled`). There is no other way to a link here.
// - Nothing is published before the yes: opening the card publishes nothing, a no publishes nothing, and so do an ask nobody
//   answered in time (approval-core refuses it as expired), a card the conversation moved past, a chat that ended, was stopped or
//   closed, and publishing turned off (each of these takes the ask back as it happens, so turning publishing on again makes no old
//   card answerable, and the switch is read again at the press). A request whose file is still being read when one of them happens
//   asks nothing. The asks live in memory, so an app that closes takes them all, and a card is never saved.
// - The text shown is the text published: the shell masks what it reads, so a file in which the masker hides anything (a key) is
//   refused before anything is asked, and the card shows the rest as the app shows any text (masked, hidden characters revealed).
// - Offered only where the Mac's switch (Settings › Artifacts › Allow publishing public artifact links, off by default) is on, on the
//   Connected runtime, and only in a chat the app runs as its own (`sessionMode` "chat": Claude Code, Codex, DSH, oh-my-pi, Grok,
//   OpenCode and the ACP agents added in Settings), whose answers come through this store and whose card it can draw. Not in a
//   terminal (OmO, pi, the Shell, or any agent opened in its own terminal), an oh-my-hermes folder chat, a draft, a workflow's lane
//   (nobody may be watching it), a helper lane (it works for its lead), or a chat with no lane folder of its own (the file is read
//   from the lane, as the file viewer reads it). While it is not offered the agent is not told, and a share block is its own text.
// - The agent hears what became of its request in words it can act on: at once after the person's press (yes with the link, or
//   no), and in front of the next message for everything else (refused, not answered in time, closed), so nothing here starts a
//   turn of the agent's that the person did not press for.
import { t as tr, type Key } from "../i18n";
import type { FileView } from "../code/fileRead";
import { maskSecrets, revealHidden } from "../lib/secrets";
import { answerArtifactAsk, artifactAskRecord, askToShare, ASK_WAITS_MS, withdrawArtifactAsk } from "../runtime/artifactAsks";
import { kindOfFile, MAX_ARTIFACT_BYTES, shareRefusal, titleOfFile, utf8Bytes, type ArtifactLink, type Publishing, type SharePlan } from "../runtime/artifacts";
import { refusal as refusalOf } from "../runtime/http/artifacts";
import { sessionMode, type AgentInfo, type SessionRec } from "../sessions/agents";
import type { ChatEvent } from "../sessions/host";
import type { Action } from "../state/reducer";
import type { AppState, ShareAskItem } from "../state/types";
import { heardText, laneRelative, shareOutcome, shareReply, withShareNote, type ShareGone, type ShareHeard, type ShareRefusal } from "./shareBlocks";

/** What pressing a card did: settled, or why nothing was. approval-core's refusals (`already_decided`, `expired`, `withdrawn`,
 *  `superseded`), or the card's own: `not_found` (no such card), `busy` (a press of it is on its way), `switched_off`. */
export type ShareAnswer = { ok: true } | { ok: false; refused: string };

/** What the share cards need from the sessions store. */
export interface ShareDeps {
  rec(id: string): SessionRec | undefined;
  chatKey(id: string): string | undefined;
  store(): { getState(): Pick<AppState, "chats">; dispatch(a: Action): void };
  agents(): readonly AgentInfo[] | null;
  /** Settings › Artifacts › Allow publishing public artifact links, read at the moment it is asked */
  allowed(): boolean;
  /** the Connected runtime, the only one that makes links */
  connected(): boolean;
  /** the shell's read of a file in a lane's folder (the file viewer's, `lane_file`): masked, cut, and with a hash only when what it
   *  answers is the file's whole text, unmasked */
  readFile(dir: string, path: string): Promise<FileView>;
  /** `artifacts.list`: the shop links are made for, and whether the API publishes now */
  list(): Promise<{ shop: string; publishing: Publishing }>;
  /** `artifacts.publish`: publishes the page a settled ask holds, by its id alone */
  publish(ask: string): Promise<{ link: ArtifactLink }>;
  /** the app's own message to session `id`'s agent, with no bubble; false when it did not go */
  sendFromApp(id: string, text: string): Promise<boolean>;
  now?(): number;
}

/** What a turn of a chat where sharing was offered wrote, as its agent sent it. */
interface Said {
  texts: string[];
  streaming: string;
  share: boolean;
}

/** A refusal: the line the person reads, and the words the agent is told. */
interface Why {
  person: string;
  agent: string;
}

/** What overtook a request while its file was read: the conversation moved on, its agent ended or was stopped, or publishing was
 *  turned off. */
type Overtaken = "moved_on" | "chat_ended" | "switched_off";

/** The words for a request something overtook while its file was read (`off`: sharing is not offered in the chat now for another
 *  reason, such as the Practice runtime), each a reason the person's line can hold. */
function overtakenWhy(why: Overtaken | "off"): Why {
  switch (why) {
    case "moved_on":
      return { person: tr("ashare.why.movedOn"), agent: "the conversation moved on before the owner could be asked" };
    case "chat_ended":
      return { person: tr("ashare.why.ended"), agent: "the chat ended before the owner could be asked" };
    case "switched_off":
      return { person: tr("ashare.why.switchedOff"), agent: "publishing public links was turned off on this Mac before the owner could be asked" };
    case "off":
      return { person: tr("ashare.why.notOffered"), agent: "sharing is not offered in this chat now" };
  }
}

/** The person's words for a block that could not be read. */
function blockWords(r: ShareRefusal): string {
  if (r.why === "key") return tr("ashare.why.key", { key: r.key });
  if (r.why === "value") return tr("ashare.why.value", { key: r.key });
  return tr(`ashare.why.${r.why}` as Key);
}

/** The agent's words for a block that could not be read: the keys it may use, so it can ask again rightly. */
function blockWhy(r: ShareRefusal): string {
  switch (r.why) {
    case "json":
      return "the share block is not valid JSON";
    case "shape":
      return "the share block is not one JSON object";
    case "key":
      return `the share block has a key Manut AI does not take (${r.key}); only "path" and "title" are read`;
    case "value":
      return r.key === "title" ? "the title must be 1 to 120 characters on one line" : `"${r.key}" must be one line of text`;
    case "path":
      return "the share block names no file";
    case "unclosed":
      return "the share block was never closed";
    case "many":
      return "an answer may ask to share one file at a time";
  }
}

/** The agent's words for a code a runtime op or the shell refused with. */
const AGENT_WHY: Record<string, string> = {
  switched_off: "publishing public links is off on this Mac",
  practice: "links can be made only once Manut AI is connected to the shop",
  signed_out: "nobody is signed in to the shop",
  owner_only: "only the shop's owner shares links, and this person is not the owner of the shop they have open",
  no_shop: "no shop is open",
  offline: "Manut AI is offline",
  feature_disabled: "public links are not turned on for Manut AI yet",
  artifact_origin_not_configured: "public links have no web address yet",
  too_many: "the shop holds the most links it can",
  too_large: `the file is over ${MAX_ARTIFACT_BYTES / 1024} KB`,
  invalid_title: "the file's name cannot be a title",
  invalid_kind: "only an HTML or Markdown file can be shared",
  invalid_text: "the file is empty",
  path_refused: "it is not a file in your folder",
  not_a_lane: "your folder is not a lane of Manut AI's",
  unread: "it could not be read as one of your lane's files (git may ignore it, or it is not there)",
  time_limit: "reading it took too long",
};

const agentWhy = (code: string): string => AGENT_WHY[code] ?? (code.startsWith("config:") ? "your lane's git settings could not be trusted" : `it was refused (${code})`);

/** A shell refusal of a read, in the person's words. */
function readWords(code: string): string {
  if (code === "path_refused") return tr("ashare.why.outside");
  if (code === "not_a_lane") return tr("ashare.why.noLane");
  if (code === "time_limit") return tr("ashare.why.slow");
  return tr("ashare.why.unread");
}

const codeOf = (e: unknown): string => {
  const err = e as { code?: unknown; message?: unknown } | null;
  if (err && typeof err.code === "string" && err.code) return err.code;
  if (err && typeof err.message === "string" && err.message) return err.message;
  return String(e);
};

/** A path the agent wrote, as the person's line shows it: masked, its hidden characters marked, and at most 200 characters. */
const shownPath = (path: string): string => {
  const shown = revealHidden(maskSecrets(path));
  return shown.length <= 200 ? shown : `${shown.slice(0, 199)}…`;
};

const messageOf = (e: unknown): string => {
  const err = e as { message?: unknown } | null;
  return err && typeof err.message === "string" && err.message ? err.message : tr("rt.change.refused");
};

export function createShare(deps: ShareDeps) {
  const now = () => deps.now?.() ?? Date.now();
  const said = new Map<string, Said>();
  /** What each session's agent is still to be told about its requests, in front of its next message. */
  const heard = new Map<string, { text: string; pending: boolean }[]>();
  /** The cards whose press is on its way: nothing takes them back meanwhile. */
  const pressing = new Set<string>();
  /** Where each session's conversation is: a new mark each time something moves it on (a message to its agent, a turn that starts,
   *  its agent ending or being stopped, publishing turned off), with what did, and none once its chat is closed. A turn's end that
   *  is still reading its file opens its card only while the mark is the one it ended at, so a request is never asked after what
   *  overtook it, even once the overtaking turn has ended too. `why` is null on a first mark, which nothing made. */
  const moments = new Map<string, { n: number; why: Overtaken | null; chat: symbol }>();
  let lastMoment = 0;
  const moveOn = (id: string, why: Overtaken | null) => {
    lastMoment += 1;
    const moment = { n: lastMoment, why, chat: moments.get(id)?.chat ?? Symbol() };
    moments.set(id, moment);
    return moment;
  };

  const cardsOf = (key: string): ShareAskItem[] => (deps.store().getState().chats[key]?.items ?? []).filter((i): i is ShareAskItem => i.kind === "shareAsk");
  const note = (key: string, text: string) => deps.store().dispatch({ type: "system.note", bot: key, text, now: now() });
  const settle = (key: string, id: string, what: Omit<Extract<Action, { type: "share.done" }>, "type" | "bot" | "id">) => deps.store().dispatch({ type: "share.done", bot: key, id, ...what });
  const hear = (id: string, h: ShareHeard) => heard.set(id, [...(heard.get(id) ?? []), { text: heardText(h), pending: false }]);

  /** Sharing is offered in session `id`'s chat now: the switch on, the Connected runtime, and a started chat the app runs as its own,
   *  in a lane folder of its own, that is neither a workflow's lane nor a helper lane. */
  const offered = (id: string): boolean => {
    const r = deps.rec(id);
    if (!r || r.status === "draft" || r.workflow || r.helperOf || !r.lane?.dir) return false;
    if (sessionMode(deps.agents() as AgentInfo[] | null, r) !== "chat") return false;
    return deps.allowed() && deps.connected();
  };

  /** A card nobody has answered and nobody is pressing: a card being pressed is left to its press. */
  const answerable = (card: ShareAskItem) => !card.done && !pressing.has(card.id);

  /** Card `card` of chat `key` taken back unanswered (`why`, or `expired` once its time is up): its ask withdrawn in approval-core,
   *  so no later yes settles it, the card saying so, and the agent that asked to hear it with its next message. */
  const takeBack = (key: string, card: ShareAskItem, why: Exclude<ShareGone, "expired">) => {
    void withdrawArtifactAsk(card.id);
    const expired = now() >= card.ask.expiresAt;
    settle(key, card.id, { done: "gone", why: expired ? "expired" : why });
    hear(card.ask.asker, expired ? { kind: "expired", path: card.ask.path } : { kind: "closed", path: card.ask.path, why });
  };

  /** Every open card of session `id` taken back, unanswered. */
  const closeOpen = (id: string, why: Exclude<ShareGone, "expired">) => {
    const key = deps.chatKey(id);
    if (!key) return;
    for (const card of cardsOf(key)) if (answerable(card) && card.ask.asker === id) takeBack(key, card, why);
  };

  /** Tells session `id`'s agent `h` now, as the app's own message; kept for its next message when it cannot take one now. */
  const tell = async (id: string, key: string, h: ShareHeard) => {
    if (await deps.sendFromApp(id, heardText(h))) note(key, tr("ashare.told"));
    else hear(id, h);
  };

  /** The turn ended: a share block becomes its card, or a line that says why there is none. */
  const turnEnded = async (id: string, outcome: unknown) => {
    // where the conversation was as the turn ended, taken before anything is awaited
    const moment = moments.get(id) ?? moveOn(id, null);
    const s = said.get(id);
    said.delete(id);
    const r = deps.rec(id);
    const key = deps.chatKey(id);
    if (!s?.share || !r || !key) return;
    const texts = [...s.texts, ...(s.streaming.trim() ? [s.streaming] : [])];
    const at = shareReply(texts);
    if (at === null) return;
    const asked = shareOutcome(texts[at]);
    const sameChat = () => moments.get(id)?.chat === moment.chat && deps.chatKey(id) === key;
    const refuse = (path: string | null, why: Why) => {
      if (!sameChat()) return;
      // the path is the agent's words: shown as the app shows text, a character that hides or reorders it marked, and cut short
      note(key, path ? tr("ashare.notShared", { path: shownPath(path), why: why.person }) : why.person);
      hear(id, { kind: "refused", path, why: why.agent });
    };
    // a stopped or failed turn asks for nothing: the person did not see it finish
    if (outcome !== "done") return refuse(null, { person: tr("ashare.unfinished"), agent: "the turn that asked did not finish" });
    if (asked.kind === "refused") return refuse(null, { person: tr("ashare.refused", { why: blockWords(asked.refusal) }), agent: blockWhy(asked.refusal) });
    if (asked.kind !== "request") return;
    const named = asked.request.path;
    if (!offered(id)) return refuse(null, { person: tr("ashare.notOffered"), agent: "sharing is not offered in this chat now" });
    const dir = r.lane?.dir ?? "";
    const path = laneRelative(named, dir);
    if (!path) return refuse(named, { person: tr("ashare.why.outside"), agent: agentWhy("path_refused") });
    const kind = kindOfFile(path);
    if (!kind) return refuse(path, { person: tr("art.err.kind"), agent: agentWhy("invalid_kind") });
    // the shop a link is made for, and whether the API publishes now, read as the Artifacts page reads them: nothing is sent
    let listed: { shop: string; publishing: Publishing };
    try {
      listed = await deps.list();
    } catch (e) {
      return refuse(path, { person: messageOf(e), agent: agentWhy(codeOf(e)) });
    }
    if (listed.publishing !== "on") return refuse(path, { person: refusalOf(listed.publishing).message, agent: agentWhy(listed.publishing) });
    let view: FileView;
    try {
      view = await deps.readFile(dir, path);
    } catch (e) {
      return refuse(path, { person: readWords(codeOf(e)), agent: agentWhy(codeOf(e)) });
    }
    if (view.path !== path || (view.kind !== "text" && view.kind !== "markdown")) return refuse(path, { person: tr("ashare.why.binary"), agent: "it is not a text file" });
    if (view.cut) return refuse(path, { person: refusalOf("too_large").message, agent: agentWhy("too_large") });
    // the shell hashes what it answers only when it is the file's whole text, unmasked: with no hash its masker hid something. The
    // card masks again as it shows the text, so a file in which either masker would hide anything is refused: a key is never
    // published, and what is published is never other than what the card shows
    if (!view.hash || maskSecrets(view.content) !== view.content) {
      return refuse(path, { person: tr("ashare.why.secret"), agent: "it holds something that looks like a key, which is never published; take it out and ask again" });
    }
    const plan: SharePlan = { shop: listed.shop, title: asked.request.title ?? (titleOfFile(path) || tr("art.untitled")), kind, text: view.content, bytes: utf8Bytes(view.content) };
    const refused = shareRefusal(plan);
    if (refused) return refuse(path, { person: refusalOf(refused).message, agent: agentWhy(refused) });
    // what overtook the request while its file was read, if anything, checked again once its ask is open: the chat closed (nobody
    // is left to tell), the conversation moved on (a message to the agent, which reaches no turn until the agent starts one; another
    // turn, which may have ended too), the agent ended or was stopped, or publishing went off, even if it is on again now
    const overtaken = (): Overtaken | "off" | "closed" | null => {
      const m = moments.get(id);
      if (!m || !sameChat()) return "closed";
      if (m.n !== moment.n) return m.why ?? "moved_on";
      if (offered(id)) return null;
      return deps.allowed() ? "off" : "switched_off";
    };
    const notAsked = (why: Overtaken | "off" | "closed") => (why === "closed" ? undefined : refuse(path, overtakenWhy(why)));
    let late = overtaken();
    if (late) return notAsked(late);
    const askId = await askToShare(plan);
    const expiresAt = (await artifactAskRecord(askId))?.request.expiresAt ?? now() + ASK_WAITS_MS;
    late = overtaken();
    if (late) {
      await withdrawArtifactAsk(askId);
      return notAsked(late);
    }
    const item: ShareAskItem = { kind: "shareAsk", id: askId, ts: now() / 1000, ask: { asker: id, path, plan, expiresAt } };
    deps.store().dispatch({ type: "share.ask", bot: key, item });
  };

  return {
    /** Sharing is offered in session `id`'s chat now: its agent is told, and its blocks are read. */
    offered,
    /** The text that goes to session `id`'s agent: what became of its earlier requests, then the note while sharing is offered, then
     *  what was sent. A message moves the conversation on, so a card still open is taken back first, and the agent hears that too. */
    wire(id: string, text: string) {
      moveOn(id, "moved_on");
      closeOpen(id, "moved_on");
      // Leave the lines in their original order until the host accepts them. Concurrent sends skip reserved lines.
      const batch = new Set(heard.get(id)?.filter((line) => !line.pending));
      const message = withShareNote(text, [...batch].map((line) => line.text), offered(id));
      for (const line of batch) line.pending = true;
      return {
        text: message,
        finish(accepted: boolean) {
          if (!accepted) {
            for (const line of batch) line.pending = false;
          } else if (batch.size) {
            const remaining = heard.get(id)?.filter((line) => !batch.has(line));
            if (remaining?.length) heard.set(id, remaining);
            else heard.delete(id);
          }
        },
      };
    },
    /** An event of session `id`'s agent, before the chat takes it: a turn that starts while sharing is offered is marked so (the chat
     *  then hides its share block), and what the turn writes is kept as the agent sent it, for its end to read. */
    before(id: string, ev: ChatEvent): ChatEvent {
      if (ev.event === "turn.start") {
        // a new turn, the person's or the agent's own: a card still open no longer answers what is going on
        moveOn(id, "moved_on");
        closeOpen(id, "moved_on");
        const share = offered(id);
        said.set(id, { texts: [], streaming: "", share });
        return share ? { ...ev, share: true } : ev;
      }
      const s = said.get(id);
      if (!s?.share) return ev;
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
    /** An event of session `id`'s agent, after the chat took it: a turn's end reads what it asked for. */
    after(id: string, ev: ChatEvent): Promise<void> {
      return ev.event === "turn.end" ? turnEnded(id, ev.outcome) : Promise.resolve();
    },
    /** Session `id`'s agent ended (it exited, or was stopped): its open cards are taken back, a file it is still reading asks
     *  nothing, and what it was still to hear waits for the chat's next message, should it be resumed. */
    ended(id: string): void {
      moveOn(id, "chat_ended");
      closeOpen(id, "chat_ended");
      said.delete(id);
    },
    /** Settings › Artifacts changed. With publishing off now, every open card in every chat is taken back, its ask withdrawn, so
     *  turning publishing on again makes none of them answerable, and a file still being read asks nothing; each agent hears it
     *  with its next message. A card being pressed is left to its press, whose publish the runtime refuses while the switch is off
     *  (`artifacts.publish`). */
    switched(): void {
      if (deps.allowed()) return;
      for (const [key, chat] of Object.entries(deps.store().getState().chats)) {
        for (const card of chat?.items ?? []) if (card.kind === "shareAsk" && answerable(card)) takeBack(key, card, "switched_off");
      }
      for (const id of [...moments.keys()]) moveOn(id, "switched_off");
    },
    /** The person pressed a card's yes (`yes`) or no on card `askId` of session `id`. The switch is read again first; then the ask
     *  settles once in approval-core; only after a yes is the runtime asked to publish it, by its id alone. */
    async answer(id: string, askId: string, yes: boolean): Promise<ShareAnswer> {
      const key = deps.chatKey(id);
      const card = key ? cardsOf(key).find((c) => c.id === askId && c.ask.asker === id) : undefined;
      if (!key || !card) return { ok: false, refused: "not_found" };
      if (card.done) return { ok: false, refused: "already_decided" };
      if (pressing.has(askId)) return { ok: false, refused: "busy" };
      pressing.add(askId);
      const path = card.ask.path;
      try {
        if (yes && !deps.allowed()) {
          await withdrawArtifactAsk(askId);
          settle(key, askId, { done: "gone", why: "switched_off" });
          hear(id, { kind: "closed", path, why: "switched_off" });
          return { ok: false, refused: "switched_off" };
        }
        const settled = await answerArtifactAsk(askId, yes);
        if (!settled.ok) {
          if (settled.refused !== "already_decided") {
            const expired = settled.refused === "expired";
            settle(key, askId, { done: "gone", why: expired ? "expired" : "closed" });
            hear(id, expired ? { kind: "expired", path } : { kind: "closed", path, why: "closed" });
          }
          return { ok: false, refused: settled.refused };
        }
        if (!yes) {
          settle(key, askId, { done: "no" });
          await tell(id, key, { kind: "no", path });
          return { ok: true };
        }
        let heardOf: ShareHeard;
        try {
          const made = await deps.publish(askId);
          settle(key, askId, { done: "yes", url: made.link.url });
          heardOf = { kind: "published", path, url: made.link.url };
        } catch (e) {
          const code = codeOf(e);
          if (code === "publish_outcome_unknown") {
            settle(key, askId, { done: "unknown" });
            heardOf = { kind: "unknown", path };
          } else {
            settle(key, askId, { done: "yes", error: messageOf(e) });
            heardOf = { kind: "failed", path, why: agentWhy(code) };
          }
        }
        await tell(id, key, heardOf);
        return { ok: true };
      } finally {
        pressing.delete(askId);
      }
    },
    /** Session `id` closed: its open cards are taken back, and what was kept for it goes. */
    forget(id: string): void {
      closeOpen(id, "closed");
      said.delete(id);
      heard.delete(id);
      // no mark is a mark of its own: a file still being read for it asks nothing
      moments.delete(id);
    },
  };
}
