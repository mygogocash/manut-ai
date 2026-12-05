// Home's rules, kept apart from its markup so they can be tested without a page, as menu.ts and team.ts are. Home is
// the design canvas's Main.dc.html: the ask box with its modes (two since the owner's word of 3 Dec 2026, where the
// canvas draws three), a few of the asks waiting on the person, and who is working now. Everything here reads what the
// store already holds, so nothing on Home is a made-up number.
import { t, type Key } from "../i18n";
import type { AgentBox, Bot } from "../lib/protocol";
import type { AgentId } from "../sessions/agents";
import { askText, type Actions, type ApprovalItem, type Ask, type BoxChange, type Chat, type ClarifyItem, type OutFile } from "../state/store";
import { riskOf } from "../chat/cards/risk";
import { maskCommand, revealHidden, showCommand } from "../lib/secrets";
import { asksOf, memberStatus } from "./team";

export type HomeMode = "chat" | "make";

/** The key Home's box keeps its words under, as a chat's box keeps its own under the chat's key (app/drafts.ts). It is also what
 *  a draft put aside from Home's box is marked as written in (app/stash.ts `from`), so Drafts puts it back here. */
export const HOME_BOX = "home";

/** The ask box's modes. The canvas draws three, Chat, Team and Code; the owner asked on 3 Dec 2026 for Chat and Team to
 *  be one mode, Chat, and for Code to be called Make. */
export const HOME_MODES: readonly HomeMode[] = ["chat", "make"];

/** Home opens on Chat, each time it opens. The canvas opens on Team (Main.dc.html: `s.mode || 'team'`), and Chat is
 *  where Team's asks go now. */
export const FIRST_MODE: HomeMode = "chat";

/** What a mode says on Home: its button, the word beside the brand in the lockup, the box's placeholder, the
 *  suggestions' title (which also names the box) and the four suggestions. */
export interface ModeWords {
  label: Key;
  word: Key;
  placeholder: Key;
  title: Key;
  chips: readonly Key[];
}

/** The words for each mode, from the canvas's (the `sets` in Main.dc.html's logic; canvas.json only places the board).
 *  Chat's are its Chat and Team made one: the box asks for a question or a job, and its four suggestions are three of
 *  Team's jobs and one of Chat's questions, since both now go to the same place. Make's are its Code words, with "make"
 *  where they said "build", and Manut where they named Kit (the owner, 3 Dec 2026: "Ask Manut to make something"); Kit
 *  still takes the ask (`askRoute`). */
export const MODE_WORDS: Record<HomeMode, ModeWords> = {
  chat: {
    label: "home.mode.chat",
    word: "home.word.chat",
    placeholder: "home.ph.chat",
    title: "home.sugg.chat",
    chips: ["home.chip.chat1", "home.chip.chat2", "home.chip.chat3", "home.chip.chat4"],
  },
  make: {
    label: "home.mode.make",
    word: "home.word.make",
    placeholder: "home.ph.make",
    title: "home.sugg.make",
    chips: ["home.chip.make1", "home.chip.make2", "home.chip.make3", "home.chip.make4"],
  },
};

/** The member Make talks to. The runtime marks no member as the engineer, so Kit is found by the name that the
 *  canvas's team and the runtime's own team both use. */
const KIT = "kit";

/** Kit, when Kit is among the listed members; otherwise nobody. */
export function kitOf(listed: readonly string[]): string | null {
  return listed.includes(KIT) ? KIT : null;
}

/** Kit on this Mac (item 251f; `docs/code-editor.md`, "The owner's view of Kit's work", open question 3). Where the team has no
 *  Kit, which is Connected's (`apps/api/src/routine-setup.ts` has no job for Kit), Make can still be asked as a lane that runs here,
 *  in the project and with the agent the person chose on Code's first visit, on their own coding plan and never the shop's AI
 *  budget. `agentWord` is the agent as this Mac names it ("Claude Code"), for the words that say where a Make goes; `account` is
 *  how the lane names the account it runs as, as the + menu's Chat with Kit does ("as work@…"; "" for the CLI's own login).
 *  pages/macKit.ts says when a Mac has one. */
export interface MacKit {
  agent: AgentId;
  agentWord: string;
  folder: string;
  account: string;
}

/** The modes Home offers. Make is a conversation with Kit, so it is left out while the team has no Kit and this Mac has none
 *  either (`mac`), as the app leaves out anything the runtime cannot do; the Code row of the menu still leads to the terminals. A
 *  team's Kit comes first: where there is one, `mac` changes nothing, so Practice's Make is as it was. */
export function offeredModes(kit: string | null, mac: MacKit | null = null): HomeMode[] {
  return HOME_MODES.filter((m) => m !== "make" || kit !== null || mac !== null);
}

/** Where an ask goes: a new thread under a member, that member's main chat, or a lane on this Mac. */
export type AskRoute = { to: "thread" | "main"; bot: string } | { to: "lane"; mac: MacKit };

/** Where each mode sends an ask. Chat goes to Buddy's main chat, the one place where Buddy both answers and hands work
 *  to the team, opening a thread for a job: a question and a job reach the same place, which is what lets Chat and
 *  Team be one mode. (The canvas's Chat started a new thread with Buddy instead, where Buddy could answer but not hand
 *  work on.) Make starts a new thread with Kit: the app holds a coding conversation as a member's thread since threads
 *  replaced chat-mode coding sessions (src/sessions/entry.ts), and a terminal session takes no first prompt. Where the team
 *  has no Kit, Make starts a lane on this Mac instead while the Mac has one (`mac`, item 251f), and a team's Kit is never
 *  passed over for it. Null while there is nobody to take the ask. `home` is the member homeBot names (Buddy). */
export function askRoute(mode: HomeMode, home: string | null, kit: string | null, mac: MacKit | null = null): AskRoute | null {
  if (mode === "make") {
    if (kit) return { to: "thread", bot: kit };
    return mac ? { to: "lane", mac } : null;
  }
  return home ? { to: "main", bot: home } : null;
}

/** Where a send from Home went: the member's main chat, the thread it started, or the lane (its session's id). */
export type Sent = { to: "main"; bot: string } | { to: "thread"; bot: string; thread: string } | { to: "lane"; lane: string };

/** What starts a lane: the Code page's own box does (`startNextLane`, code/NextStep.tsx), handed in here because the Code page
 *  reaches this file back through the chat box, and these rules stay free of it. Its answer is the session's id, or null when
 *  nothing was started. */
export type StartLane = (p: { agent: AgentId; folder: string; text: string; account: string }) => string | null;

/** What goes with the words (item 248): the files attached in the box, and, for a new thread, the model, effort and approval
 *  level picked in the box before the thread existed (a main chat has its own, which the box changes as it is picked). */
export interface AskExtra {
  files?: OutFile[];
  choice?: BoxChange;
}

/** Sends `text` where `route` says, through the store's own actions: `sendTo` opens a member's main chat and sends
 *  there, `newThreadWith` opens a new thread and sends its first message. With `stay` (Cmd+Enter, item 95) nothing is
 *  opened: `sendAway` sends to the main chat where it is, and the new thread is made without opening it. Files are attached
 *  first by the same actions, as a chat's box does, so one that cannot be sends nothing and throws. Null when the thread
 *  could not be made, so the ask box keeps the words. A lane is Kit's work on this Mac and never the team's, so it is
 *  started by `startLane` and no action above runs: nothing is sent to the runtime, and it takes words alone (Home's box
 *  offers no + for it). It opens in front whichever key sent it, as the Code page's box opens the lane it starts (`stay`
 *  belongs to the team's chats), and null when nothing was started. */
export async function sendAsk(
  actions: Pick<Actions, "sendTo" | "sendAway" | "newThreadWith">,
  route: AskRoute,
  text: string,
  stay = false,
  extra: AskExtra = {},
  startLane?: StartLane,
): Promise<Sent | null> {
  if (route.to === "lane") {
    const lane = startLane?.({ agent: route.mac.agent, folder: route.mac.folder, text, account: route.mac.account }) ?? null;
    return lane === null ? null : { to: "lane", lane };
  }
  if (route.to === "main") {
    await (stay ? actions.sendAway(route.bot, text, extra.files) : actions.sendTo(route.bot, text, extra.files));
    return { to: "main", bot: route.bot };
  }
  const thread = await actions.newThreadWith(route.bot, text, stay, extra);
  return thread === null ? null : { to: "thread", bot: route.bot, thread };
}

/** The picks the agent still offers (item 248): a model, effort or approval level it no longer lists is left out, as the runtime
 *  would refuse it. Home holds the picks made for a chat it has not made yet and checks them again as the first message goes. */
export function liveChoice(box: AgentBox, pick: BoxChange): BoxChange {
  return {
    ...(pick.model !== undefined && box.models.some((m) => m.id === pick.model) ? { model: pick.model } : {}),
    ...(pick.effort !== undefined && box.efforts.includes(pick.effort) ? { effort: pick.effort } : {}),
    ...(pick.approval !== undefined && box.approvals.includes(pick.approval) ? { approval: pick.approval } : {}),
  };
}

/** The box of a chat Home has not made yet: what the agent lists, with the person's picks for it and nothing of the main
 *  chat's own. A new chat starts at the agent's own model and effort and at the first approval level it lists (Buddy's `default`,
 *  where everything that acts asks first, runtime/mock/buddy.ts), so a model picked here and the one the first message is
 *  answered with are the same. */
export function newChatBox(box: AgentBox, pick: BoxChange): AgentBox {
  const keep = liveChoice(box, pick);
  return { ...box, model: keep.model ?? "", running: "", effort: keep.effort ?? "", approval: keep.approval ?? box.approvals[0] ?? "" };
}

/** Whether Home may offer Approve on an ask, beside Look first. Only for an approval whose chat card would show no more
 *  than Home does: one that offers Allow once (the choice Approve sends) and names its exact action (the command), with
 *  no plan to read, no folder it runs in, no risk warning, no subagent asking, and a command its card shows with no note
 *  (item 121: not one shown as it is because it may hold a key, nor one that holds hidden characters). Every other ask is
 *  settled on its card, after Look first.
 *  Either way it goes through the one approval path the card uses (chat/cards/respond.ts). */
export function canApproveHere(item: ApprovalItem | ClarifyItem): item is ApprovalItem {
  return (
    item.kind === "approval" &&
    item.choices.includes("once") &&
    item.command.trim() !== "" &&
    !item.plan &&
    !item.cwd &&
    !item.subagent &&
    riskOf(item.command).length === 0 &&
    plainCommand(item)
  );
}

/** Whether an approval's card shows its command with no note: not one shown as it is because it may hold a key, nor one
 *  that holds characters that do not show (item 121). */
function plainCommand(item: ApprovalItem): boolean {
  if (item.whole) return revealHidden(item.command) === item.command;
  const shown = showCommand(item.command);
  return !shown.unmasked && !shown.hidden;
}

/** An ask in the words of its chat card: an approval's title (or the card's own words for an untitled one, or for one
 *  that starts on a plan) over the exact action it names, and whether that action must be shown whole (a browser write's
 *  sentence, never cut or scrolled away, as its card shows it); a question as asked, or an interview's count and first
 *  question. */
export function askLines(item: ApprovalItem | ClarifyItem): { title: string; action: string | null; whole: boolean } {
  if (item.kind === "clarify") return { title: askText(item), action: null, whole: false };
  // as its card shows it: a browser write's sentence exactly as typed, any other command whole with only its keys masked
  // (maskCommand, item 117), each with every character that does not show as a visible mark (item 121)
  const action = item.command.trim() ? (item.whole ? revealHidden(item.command) : maskCommand(item.command)) : null;
  return {
    title: item.plan ? t("card.startPlan") : revealHidden(item.title) || t("card.approvalNeeded"),
    action,
    whole: action !== null && !!item.whole,
  };
}

/** How many open asks Home lists; the rest are a press away on Needs you. Three two-line rows fit, as they did in the
 *  sidebar's old Needs-you list. */
const HOME_ASKS = 3;

/** An ask as Home lists it: still open, or settled here. */
export interface HomeAsk extends Ask {
  settled: boolean;
}

/** The asks Home lists under Needs you: the `n` newest open ones, and the ones approved here since Home opened, each
 *  in its place by when it was asked, newest first. An ask approved here stays as its settled line instead of
 *  jumping out of the list; one that is open again (its approval was not taken) is listed once, open. */
export function homeAsks(open: readonly Ask[], settled: readonly Ask[], n = HOME_ASKS): HomeAsk[] {
  const key = (a: Ask) => `${a.bot}\n${a.item.id}`;
  const isOpen = new Set(open.map(key));
  const newest = [...open].sort((a, b) => b.ts - a.ts).slice(0, n);
  const rows = [...newest.map((a) => ({ ...a, settled: false })), ...settled.filter((a) => !isOpen.has(key(a))).map((a) => ({ ...a, settled: true }))];
  // The sort is stable, so asks of the same moment keep the order above.
  return rows.sort((a, b) => b.ts - a.ts);
}

/** An ask Home approved: the chat it was asked in and its card's id. */
export interface DoneHere {
  bot: string;
  id: string;
}

/** The asks approved from Home that the store now shows settled, read from the chats they were asked in, each once. One
 *  that is gone, one that was not taken after all and anything that is not an approval are left out. */
export function settledAsks(chats: Readonly<Record<string, Pick<Chat, "items">>>, done: readonly DoneHere[]): Ask[] {
  const out: Ask[] = [];
  const seen = new Set<string>();
  for (const { bot, id } of done) {
    const key = `${bot}\n${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const it = chats[bot]?.items.find((i) => i.id === id);
    if (it?.kind === "approval" && it.resolved) out.push({ bot, item: it, ts: it.ts });
  }
  return out;
}

/** A member at work, as Working now lists it. */
export interface Working {
  name: string;
  displayName: string;
  description: string;
  /** what the running turn says it is doing ("Drafting the post"); "" when its main chat has no turn to say it */
  status: string;
  /** when that turn started (ms), or null */
  since: number | null;
}

/** The listed members who are working, by the Team page's own rule (team.ts `memberStatus`): a member whose ask waits
 *  is under Needs you instead, and one the runtime cannot reach is not working. Each with what its running turn says
 *  and when the turn started, when its main chat has one. */
export function workingMembers(listed: readonly Bot[], chats: Readonly<Record<string, Chat>>, asks: readonly Ask[]): Working[] {
  return listed
    .filter((b) => memberStatus(b, chats[b.name], asksOf(asks, b.name).length) === "working")
    .map((b) => {
      const turn = chats[b.name]?.turn ?? null;
      return { name: b.name, displayName: b.display_name, description: b.description, status: turn?.status ?? "", since: turn?.startedAt ?? null };
    });
}

/** How long a turn has run: "38s", "3m", "2h". */
export function elapsed(since: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - since) / 1000));
  if (s < 60) return t("unit.s", { n: s });
  if (s < 3600) return t("unit.m", { n: Math.floor(s / 60) });
  return t("unit.h", { n: Math.floor(s / 3600) });
}
