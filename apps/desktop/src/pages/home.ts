// Home's rules, kept apart from its markup so they can be tested without a page, as menu.ts and team.ts are. Home is
// the design canvas's Main.dc.html: the ask box with its modes (two since the owner's word of 3 Dec 2026, where the
// canvas draws three), a few of the asks waiting on the person, and who is working now. Everything here reads what the
// store already holds, so nothing on Home is a made-up number.
import { t, type Key } from "../i18n";
import type { AgentBox, Bot } from "../lib/protocol";
import type { AgentId } from "../sessions/agents";
import { askText, type Actions, type ApprovalItem, type Ask, type BoxChange, type Chat, type ClarifyItem, type OutFile } from "../state/store";
import { riskOf } from "../chat/cards/risk";
import { parsePhotoReadAsk, PHOTO_READ_OPERATION } from "../computer/photoReadGrant";
import { maskCommand, revealHidden, showCommand } from "../lib/secrets";
import type { JobRow } from "../runtime/mission";
import type { JobsRead } from "./jobList";
import { asksOf, memberStatus, runningJobOf } from "./team";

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

/** What a mode says on the new-chat screen (item 324, the chat-first redesign the owner approved on 4 Dec 2026): its name on
 *  the strip over the box, the box's placeholder, and the starter cards under the box. The name and the placeholder name the
 *  member who takes the ask, Buddy for Chat and Kit for Make, as the redesign's flow does ("Make with Kit", "What should Kit
 *  make?"): the owner's word of 3 Dec named Manut there while the mode sat in a menu at the top left, and the redesign gives
 *  Kit the strip. Kit still takes the ask (`askRoute`). */
export interface ModeWords {
  /** the strip's segment; Make's says `{kit}` */
  label: Key;
  /** the box's placeholder, with the member's name as `{name}` (Chat) or `{kit}` (Make) */
  placeholder: Key;
  /** The starter cards a new workspace sees (the flow's Empty state: "three general ones"): the first three of the canvas's
   *  suggestions for the mode, which were Home's chips. Cards written from what is waiting need a runtime that writes them. */
  starters: readonly Key[];
}

export const MODE_WORDS: Record<HomeMode, ModeWords> = {
  chat: {
    label: "nc.chat",
    placeholder: "nc.ph.chat",
    starters: ["home.chip.chat1", "home.chip.chat2", "home.chip.chat3"],
  },
  make: {
    label: "nc.make",
    placeholder: "nc.ph.make",
    starters: ["home.chip.make1", "home.chip.make2", "home.chip.make3"],
  },
};

/** A mode's name on the strip: Make names Kit as the team calls Kit (`kit`, Kit's display name). */
export function modeLabel(mode: HomeMode, kit: string): string {
  return t(MODE_WORDS[mode].label, { kit });
}

/** The box's placeholder for a mode, naming the member who takes the ask (`member`, that member's display name). */
export function modePlaceholder(mode: HomeMode, member: string): string {
  return t(MODE_WORDS[mode].placeholder, { name: member, kit: member });
}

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

/** The line Home shows after a send that left the person there (Cmd+Enter, item 95): where it went, its words, and the workspace shown
 *  when it was sent (`shops.current`, null for none). */
export type Started = { sent: Exclude<Sent, { to: "lane" }>; words: string; shop: string | null };

/** The started line to show on Home while workspace `shown` is the one on screen: only one sent there (item 375). A line of another
 *  workspace says where a send of that workspace went, and its Open would open that workspace's chat in this one. */
export const startedHere = (started: Started | null, shown: string | null): Started | null => (started && started.shop === shown ? started : null);

/** What starts a lane: the Code page's own box does (`startNextLane`, code/NextStep.tsx), handed in here because the Code page
 *  reaches this file back through the chat box, and these rules stay free of it. Its answer is the session's id, or null when
 *  nothing was started. */
export type StartLane = (p: { agent: AgentId; folder: string; text: string; account: string }) => string | null;

/** What goes with the words (item 248): the files attached in the box, and, for a new thread, the model, effort and approval
 *  level picked in the box before the thread existed (a main chat has its own, which the box changes as it is picked). */
export interface AskExtra {
  files?: OutFile[];
  choice?: BoxChange;
  /** The workspace the box was opened in (item 375): what is sent goes there only while it is still the one shown. */
  shop?: string;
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
    await (stay ? actions.sendAway(route.bot, text, extra.files, extra.shop) : actions.sendTo(route.bot, text, extra.files, extra.shop));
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

/** Whether an approval asks to read photos (computer/photoReadGrant.ts): by what it says it is, so also one whose folder or time cannot be read
 *  and has no card to give a yes on. */
export function isPhotoReadApproval(item: ApprovalItem): boolean {
  return (
    item.approvalKind === PHOTO_READ_OPERATION ||
    item.command.startsWith(`${PHOTO_READ_OPERATION}:`) ||
    (item.tool?.kind === "read" && item.tool.name === PHOTO_READ_OPERATION) ||
    parsePhotoReadAsk(item) !== null
  );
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
    !isPhotoReadApproval(item) &&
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
  if (isPhotoReadApproval(item)) {
    const parsed = parsePhotoReadAsk(item);
    return {
      title: parsed ? parsed.purpose : revealHidden(item.title) || t("folderPerm.photo.title"),
      action: parsed
        ? `${t("folderPerm.photo.operationValue")} · ${parsed.folderName}`
        : t("folderPerm.photo.operationValue"),
      whole: false,
    };
  }
  // as its card shows it: a browser write's sentence exactly as typed, any other command whole with only its keys masked
  // (maskCommand, item 117), each with every character that does not show as a visible mark (item 121)
  const action = item.command.trim() ? (item.whole ? revealHidden(item.command) : maskCommand(item.command)) : null;
  return {
    title: item.plan ? t("card.startPlan") : revealHidden(item.title) || t("card.approvalNeeded"),
    action,
    whole: action !== null && !!item.whole,
  };
}

/** Whether an action is a person's words (a customer's message or a draft reply, as in `Reply to Khun Mali on LINE: "..."`), which
 *  read in the reading face as a quote (item 306), and not a command, which stays in the mono face. A browser write's sentence is
 *  always words; any other action is words only when it names its quoted text after a colon, and that colon is not itself inside a
 *  quoted shell argument (`printf 'Status: "ok"'` is a command, so an open quote before the colon rules the words out). */
export function isQuote(action: string, whole?: boolean): boolean {
  return whole || /^[^"'`\u201c\u300c]*:\s*["\u201c\u300c]/.test(action);
}

/** The class an ask's action is drawn with: `act` (a command, mono), `quote` (words, reading face) and `whole` (never cut). */
export function actClass(action: string, whole?: boolean): string {
  return ["act", whole ? "whole" : "", isQuote(action, whole) ? "quote" : ""].filter(Boolean).join(" ");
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
  /** what the running turn says it is doing ("Drafting the post"), or the title of the job that runs; "" when neither says it */
  status: string;
  /** when that turn started (ms), or null */
  since: number | null;
}

/** The listed members who are working, by the Team page's own rule (team.ts `memberStatus`): a member whose ask waits in the
 *  workspace shown (`shop`) is under Needs you instead, and one the runtime cannot reach is not working. Each with what its
 *  running turn says and when the turn started, when its main chat has one, else the title of the job of theirs that runs. `jobs` are
 *  the runtime's and `read` is how the read of them stands, so Home, My team and the side menu name the same members (item 381a). */
export function workingMembers(listed: readonly Bot[], chats: Readonly<Record<string, Chat>>, asks: readonly Ask[], shop: string | null, jobs: readonly JobRow[] = [], read: JobsRead = "ready"): Working[] {
  return listed.flatMap((b) => {
    const theirs = read === "ready" ? jobs.filter((j) => j.bot === b.name) : [];
    if (memberStatus(b, chats[b.name], asksOf(asks, b.name, shop).length, theirs, read) !== "working") return [];
    const turn = chats[b.name]?.turn ?? null;
    return [{ name: b.name, displayName: b.display_name, description: b.description, status: turn?.status || runningJobOf(theirs)?.title || "", since: turn?.startedAt ?? null }];
  });
}

/** How long a turn has run: "38s", "3m", "2h". */
export function elapsed(since: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - since) / 1000));
  if (s < 60) return t("unit.s", { n: s });
  if (s < 3600) return t("unit.m", { n: Math.floor(s / 60) });
  return t("unit.h", { n: Math.floor(s / 3600) });
}
