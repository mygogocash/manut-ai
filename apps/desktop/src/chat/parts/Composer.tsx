import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ToastShelf, useToasts } from "@manut/ui-kit";
import type { Bot, Skill } from "../../lib/protocol";
import { useStore, type OutFile, type ReplyChip } from "../../state/store";
import type { PluginRow } from "../../lib/protocol";
import { ArrowUp, CloseIcon, SourceIcon, StopIcon } from "../../ui";
import { Icon } from "../../ui/icons";
import { NewThreadIcon } from "../../threads/NewThreadIcon";
import { AttachButton, Chips, chipsFor, dropSmallerIfAnimated, pluginName, useDropZone, withoutSmaller, type Chip } from "./Attach";
import {
  CONNECTED_MAX_TEXT_CHARS,
  MAX_FILES,
  type AttachmentIssue,
  extractPastePlainText,
  holdsPictureOrPdf,
  inspectAttachment,
  leftAfter,
  needsUpfrontInspection,
  nextManualTextFileName,
  nextPastedChipName,
  pasteCollapseRefusal,
  readFileBytes,
  shouldAutoCollapsePaste,
  takeFiles,
  upfrontFileIssue,
} from "./attachFiles";
import "./attach.css";
import { CommandPicker, SkillPicker, mirrorText } from "./Skills";
import { SIGIL, findTokens, fragmentAt, leadRow, matchSkills } from "./skillTokens";
import { CHAT_CMD, commandsFor, isWholeCommand, threadCommand, threadFragment } from "./threadCommand";
import { ThreadPicker } from "./ThreadPicker";
import { commandQuery, matchCommands, parseCommands, pickText, type AgentCommand } from "./commands";
import { cutDraft } from "../../app/draftCut";
import { adoptedDraft, adoptedFit, draftLeftOut, draftLineage, draftRev, getDraft, leftOfAdopted, leftOfDraft, leftOfReopened, markLeftOut, onDraftAdopt, pinDraftRev, putWordsBack, setDraft, setDraftLeftOut, setUnsentWords, settleSent, syncDraftLineage } from "../../app/drafts";
import { draftEpoch, draftGen, draftShop, isCodingKey, shopOf, useDraftEpoch, useDraftGen } from "../../app/draftScope";
import { locale, t, tx } from "../../i18n";
import { composing as imeComposing } from "../../lib/ime";
import { newer, older, onFirstLine, onLastLine, type Recall, type Step } from "./promptHistory";
import { promptLog, walkable } from "../box/promptLog";
import { addAt, matchMembers, mentionAt, putMention, withAction, withFolders, type Member } from "../box/context";
import { CarriedChips, FolderChips, MentionPicker } from "../box/BoxParts";
import { isPaused } from "../box/mentionState";
import { getCarried, goes, onlyTyped, setCarried, tookIn, useCarried, withCarried, type Scope } from "../box/carry";
import { clearReplyDestination, consumeReplyDestination, useReplyDestination, withReplyDestination } from "../box/replyDestination";
import { SelectionNote } from "../box/SelectionNote";
import { BringPicker, bringInto, bringRows } from "../box/Bring";
import { readRef, THREAD_DRAG, type ThreadRef } from "../box/threadContext";
import { FolderPermission } from "../../computer/FolderPermission";
import { folderLabel, probeFolder } from "../../computer/folderRead";
import { getSessions } from "../../sessions/sessions";
import { runtimeKind } from "../../runtime";
import type { RuntimeKind } from "../../runtime/adapter";
import { useBoxVoice } from "../box/Voice";
import { voiceOffered } from "../../voice/engine";
import { followUpPlan, keysCaption, sendKey, stashKey, useFollowUp, whileRunning, type BoxKind, type FollowUp } from "../box/keys";
import { handBack, handLoose, isNewestHandoff, readFiles, releaseFiles, stashDraft, takeHanded, takeLoose, type Stashed } from "../../app/stash";
import { BoxDraftContext } from "../box/boxDraft";
import type { Away } from "../../app/connection";
import { asFileRefusal, fileChars, lengthOf, refusesInsert, wordsAsFile } from "./length";
import { detectPastedApiKey } from "../keyBox/detectPastedKey";
import { KeyPasteGuard } from "../keyBox/KeyPasteGuard";
import { listenInBox } from "./boxNotes";
import { frontAfter, handDraft, handReturned, handSpent, handWords, leaveWords, listenForDraft, listenForReturned, listenForSpent, listenForWords, releaseWords, typedAfter } from "./boxWords";

const MAX_H = 200;

// A pending send or hand-off must see the last committed box, even if React discards a later render.
function useCommittedRef<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

/** How tall the text may grow before it scrolls inside the box: 40% of the window (the flow's "grows line by line up to 40% of
 *  the window"), and never less than the 200px it always had, so a short window still shows a few lines. chat.css says the same. */
export function boxMaxHeight(windowHeight: number = typeof window === "undefined" ? 0 : window.innerHeight): number {
  return Math.max(MAX_H, Math.round(windowHeight * 0.4));
}

/** The text the app last put in a box (`ui.draft`) that a box took, by the draft's own object. A box that mounts again later
 *  (Home's, shown and left again) must not take an old one a second time, over what the person typed since; one that no box was
 *  there to take is still new when its chat opens, so a draft put in the chat that opens next is taken then. */
// A set mutated in place, not a variable reassigned during render (react/globals); a draft object is new each time, so never taken twice.
const takenDrafts = new WeakSet();

// Each box's own name among its chat's kept words (app/drafts.ts `setUnsentWords`). Not `useId`, which gives a box opened again in the
// same place the same name as the one that was left there, and so the same entry.
let boxSeq = 0;

/** The chat box (`ComposerBox`, below). A workspace's chat is another box in every workspace, though a member's key is the same in all of
 *  them ("buddy", Manut's own chat), so it is made again when another workspace is shown: it reads that workspace's draft, holds none of
 *  the last one's files and carries none of its walk through earlier prompts (item 361, app/draftScope.ts). It is not made again when the
 *  first workspace is learnt, since that box was open already and the person may be typing in it, nor for a coding chat, which belongs to
 *  no workspace. Every box, a coding chat's too, is made again once a deliberate sign-out has cleared what was half done (item 377,
 *  app/signOutClear.ts): the new one reads the empty draft and holds no file, folder or walk of the old one. */
export function Composer(props: Parameters<typeof ComposerBox>[0]) {
  const epoch = useDraftEpoch();
  const gen = useDraftGen();
  return <ComposerBox key={`${gen}:${isCodingKey(props.bot.name) ? "coding" : epoch}`} {...props} />;
}

/** Autosizing textarea with a + at its left edge for files (menu, drop on the chat, paste). Enter sends,
 * Shift+Enter breaks the line, Stop interrupts. Files go first (`chat.attach`), then
 * the text; if one fails nothing is sent and the chips stay. A "Reply there" chip sits above the text: the
 * next message points the bot at that thread (manut posts nothing). With `skills`, `$` at the start or after a
 * space opens the bot's skills, anywhere in the message, and only while one matches; a `$name` token is drawn as a
 * gray pill by a mirror layer under the textarea (same font, padding and wrapping, scrolled with it), and goes out
 * hoisted to the front as `/name` (store `send`). `/name` and `./name` go out as typed, except `./chat` and its old name `./thread` at the start
 * when `onNewThread` is given: `./` opens a one-row picker for it, and a send makes a new thread of this bot with the
 * rest of the message as its first message (threadCommand.ts); the token never reaches the bot.
 * ArrowUp on the first line and ArrowDown on the last walk what the person sent before, newest first, in this chat or any
 * other (promptHistory.ts walks it, chat/box/promptLog.ts keeps it, on this computer only).
 * The + is Add context (item 80): files, a folder (named on its own line by its path when the message goes,
 * chat/box/context.ts), a teammate with `@` (`mentions`: typing `@` at a word's start opens the same menu) and the
 * agent's actions (`actions`: the `/` menu, which the + opens over text already typed, the action then going first).
 * With `voice` (item 81, the Mac app), the microphone and voice mode sit before Send (chat/box/Voice.tsx).
 * While an answer runs (item 95), Enter does Settings' "While an answer is running" (wait for it, or add it now) and
 * Cmd+Enter the other, for that one message (chat/box/keys.ts); a quiet line under the box says which. With no answer
 * running both keys send. Cmd+S puts the draft aside, words, folders and files, in Drafts on Home (app/stash.ts), and a
 * draft taken from there into this chat brings its files along. Notes on a selection and other chats' context (item 97,
 * chat/box/carry.ts) are chips above the text, kept with this chat's draft by workspace and key. A send puts the ones that may go here in front of
 * the text and clears them, Cmd+S takes them along as that same text. */
function ComposerBox({
  bot,
  running,
  asking = false,
  offline,
  onSend,
  onSendFiles,
  filesWait,
  onSendingFiles,
  onStop,
  reply,
  onClearReply,
  offlineText,
  skills: skillsOn = false,
  plugins: pluginsOn = false,
  commands,
  tools,
  toolsEnd,
  action,
  foot,
  routeStatus,
  heldNote,
  onNewThread,
  history,
  onFolder,
  mentions,
  onAddMember,
  onResumeMember,
  actions,
  rows = false,
  suggestion,
  onSuggestionTaken,
  voice = false,
  steers = true,
  boxKind = "member",
  limit,
  scope = {},
  waitNote = null,
  placeholder: placeholderText,
  label: labelText,
  sendTitle,
  autoFocus = true,
  canSend = true,
  away = false,
  maxChars,
  compareOption,
}: {
  bot: Bot;
  running: boolean;
  /** An approval or question card of this bot is waiting above: the placeholder points at it. */
  asking?: boolean;
  offline: boolean;
  /** `how`: while an answer runs, whether the message waits for it or goes into it now (absent: Settings' choice). `key`:
   *  the key that sent it, Enter or Cmd+Enter (a click on Send is Enter), for a box where the two mean something besides
   *  waiting or adding to a running answer: Home's box, where one opens what it started and the other stays. A send that
   *  could not start says so with `false`, or a promise of it: the box then keeps the text and the chips as they were. A
   *  promise also holds the box (Send off) until it settles; any other result clears the box at once, as always. `shop`: the
   *  workspace this box was opened in, for a caller that needs it after another workspace is shown (item 361). `settle`: takes what the
   *  send took out of the box, which the box does itself once the send has gone, and a caller that must have it done sooner (Home opens the
   *  chat it started, which leaves the page, so the words must not be the draft by then) calls it at that moment: once, as a second call does
   *  nothing, and only after the send has gone. `typed`: the text is only what the person typed or said, with nothing that the box brought in
   *  beside it (a message's quote, a note, another chat's context, a folder), which is all that may be read as a request for the team (item
   *  383c3c). */
  onSend: (text: string, how?: FollowUp, key?: "enter" | "cmd", shop?: string, settle?: () => void, typed?: boolean) => void | boolean | Promise<boolean | void>;
  /** Files with the text (a bot's main chat, a SESSIONS chat agent). Without it there is no +, drop or file paste. It throws
   *  when a file cannot go, or resolves to `false` when nothing was sent, and the box then keeps the text and the chips. It is called
   *  after each file has been checked, which is later than Send was pressed, so `shop` names the workspace the box was opened in and
   *  not the one that is shown by then, and `settle` is as for `onSend`. */
  onSendFiles?: (text: string, files: OutFile[], how?: FollowUp, key?: "enter" | "cmd", taken?: string, shop?: string, settle?: () => void) => Promise<boolean | void>;
  /** Why the files this box holds cannot go to who it names now. Whom Home's box names can change after files were added, and Kit on this Mac
   *  starts with words alone: the message then waits, with this line, until the files are taken out or someone else is picked. */
  filesWait?: string | undefined;
  /** A send with files has begun (`true`), before its files are checked and handed over, and has ended (`false`), went or not. Told
   *  even after the box has gone, as a send outlives its box: Home keeps no Drafts row of words a send still holds. */
  onSendingFiles?: (on: boolean) => void;
  onStop: () => void;
  reply?: ReplyChip | null;
  onClearReply?: () => void;
  /** Placeholder while `offline` (default: "<bot> is offline"). */
  offlineText?: string;
  /** Offer the bot's skills on `$` (a bot's main chat). */
  skills?: boolean;
  /** List the bot's plugins in the + menu (a bot's main chat). */
  plugins?: boolean;
  /** An agent's own commands and skills, listed when the box starts with `/` (or `$`); none = no menu. */
  commands?: AgentCommand[];
  /** Controls at the row's start, after the + (who gets it, the approval level, a New session chat's agent picker). */
  tools?: ReactNode;
  /** Controls at the row's end, before the microphone and Send (which AI answers a team's chat, item 382d). */
  toolsEnd?: ReactNode;
  /** Stands in for Send (a terminal agent's Start). */
  action?: ReactNode;
  /** A quiet line under the box (a session's folder and account). */
  foot?: ReactNode;
  /** This box owns the attachments, including files that did not start as draft text. */
  routeStatus?: (attached: boolean) => ReactNode;
  /** A quiet line shown while the box holds unsent text or files that the draft will not send (a New session that
   *  opens as a terminal). */
  heldNote?: string;
  /** `./chat [text]` or `./thread [text]`: a new thread of this bot, `text` its first message (absent: the command goes out as typed). */
  onNewThread?: (first: string) => void;
  /** The person's earlier prompts of this chat, oldest first (promptHistory.ts). ArrowUp/ArrowDown walk what was sent in any
   *  chat (chat/box/promptLog.ts); these are joined in for what the log does not hold, such as prompts sent before it began. */
  history?: string[];
  /** Add context › Folder: picks a folder (null when the person cancelled); it is named in the message by its path. */
  onFolder?: () => Promise<string | null>;
  /** Add context › Mention, and `@` typed at a word's start: the teammates this chat can mention. An empty list is a team with no other
   *  member yet: `@` then shows the one row that says where to add one (`onAddMember`). */
  mentions?: Member[];
  /** The `@` list's one row on a team with nobody else on it: opens My team, where a member is added. */
  onAddMember?: () => void;
  /** Resume everyone, offered when a paused member is picked from the `@` list (the flow's "picking them offers Resume"): null once it
   *  is taken, else why it was not. Left out, a paused member is mentioned as any other. */
  onResumeMember?: () => Promise<string | null>;
  /** Add context › Actions: this chat has a `/` menu (the agent's commands and skills). */
  actions?: boolean;
  /** The text field on a row of its own, with the +, the controls and Send under it, as the design canvas draws its ask
   *  box: a chat whose box carries the model and the approval level (item 80) keeps a wide field however many there are. */
  rows?: boolean;
  /** The next message the agent predicted (a coding chat with suggestions turned on, lib/suggest.ts): shown greyed in the empty box, Tab
   *  takes it and typing replaces it. It never sends anything; the box must be empty and quiet for it to show. */
  suggestion?: string | null;
  /** Tab took the suggestion into the box: the chat drops it, so clearing the box does not bring it back. */
  onSuggestionTaken?: () => void;
  /** The microphone, which puts the words heard into the text, and voice mode, which talks with the agent of this chat
   *  (item 81): a chat whose box carries the agent's controls, in the Mac app. */
  voice?: boolean;
  /** This chat's agent can take a message mid-answer (a steer). Without one, a message typed during an answer always
   *  waits, with Enter or Cmd+Enter, and the line under the box says so. */
  steers?: boolean;
  /** A team member's chat (the default) or a coding chat: what a message typed mid-answer does until the person picks (chat/box/keys.ts). */
  boxKind?: BoxKind;
  /** The account this chat runs on is at its limit (item 95, chat/box/later.ts): until when, and how to keep what is
   *  typed to send then. `onWait` is false when a message already waits in this chat. */
  limit?: { until: string; onWait: (text: string) => boolean } | null;
  /** The shop or coding account this chat belongs to (chat/box/scope.ts): a chip made under another is shown refused and
   *  never sent. */
  scope?: Scope;
  /** Why Send waits now (a lane's other chat works there, item 97): the box keeps what is typed, Send and Enter do nothing, and
   *  this line under the box says why. */
  waitNote?: string | null;
  /** The field's own words where "Message <name>" is not what the box is for (Home's, which says where each mode sends), and
   *  the name screen readers give it. They are the box's own words only: `offline`, a reply chip and an ask above still win. */
  placeholder?: string;
  label?: string;
  /** What hovering Send says, where it does more than send (Home's: whether the person stays or is taken to the chat). */
  sendTitle?: string;
  /** The box takes the focus when it shows (the default, as a chat's does); Home's leaves it where the person was. */
  autoFocus?: boolean;
  /** There is nobody to take the message (Home with no member to ask): the box keeps what is typed and Send, with Enter, does nothing. */
  canSend?: boolean;
  /** No connection (item 324, the flow's Offline; app/connection.ts): on its own, unlike `offline`, the box still takes words,
   *  kept as this chat's draft (app/drafts.ts) as any unsent text is, and Send, with Enter, waits for the connection. "offline"
   *  (no connection for more than a moment) also says so in a chip while the box holds something; "connecting" says nothing yet.
   *  Nothing sends by itself when the connection is back: the person presses Send. */
  away?: Away;
  /** The most one message may hold (item 324, chat/parts/length.ts `boxLimit`): a counter from 90% of it, no more words at
   *  it, and past it (a paste) Send waits and the box offers to attach the words as a file. None: no limit (a coding
   *  session's box, whose agent reads long pastes). */
  maxChars?: number;
  /** Optional compare-lane identity (UX E08/#1122 hook for UX E10/#1124): names which option receives the follow-up. */
  compareOption?: string;
}) {
  // The workspace this box was opened in. A draft is kept under its workspace (app/draftScope.ts), and the box is made again when another
  // workspace is shown (`Composer`), so everything it writes names this one, however late it writes: the cleanup of a box that was left,
  // and a send that ends after a switch, must not land in the workspace that is open by then (CodeRabbit standard, rules 1 and 5).
  const [home] = useState(draftShop);
  // The deliberate sign-outs there had been when this box was made (item 377, app/draftScope.ts `draftGen`). One after it cleared every draft,
  // and the box is made again once it has (`Composer`), so from then on this one writes nothing: not its text as it draws or is left, not a
  // file's words, and not what a send, a Set aside or a draft's file read that ends later would give back (CodeRabbit standard, rule 1).
  const [bornGen] = useState(draftGen);
  // Fallback revision read on mount for a `handSpent` caller that omits `rev`; normal sends look up their `rev` in `inheritedRevs`.
  const [bornRev] = useState(() => draftRev(bot.name, home));
  const cleared = () => draftGen() !== bornGen;
  // unsent text survives switching chats and restarts (drafts.ts; the composer is keyed by its chat and its workspace)
  const [text, setText] = useState(() => getDraft(bot.name, home));
  /** The words a failed send handed this box (`takeWords`), while they are still in front of its text. The box shows them and what was
   *  typed whole, but the draft holds 20,000 characters, and what the person typed has its room first there (`putWordsBack`): the words
   *  give way, as they do when a box is left with the file unsent. A box that was never handed words writes its text as it is. */
  const front = useRef("");
  /** Writes `shown`, the words the box holds, as this chat's draft. A box that is shown words with some in front of them writes the two
   *  apart, so what was typed has its room first (`front` above). The box does it as each text draws (the effect below), and a change that
   *  takes the person off the page in the same task writes it by hand, as the box may be gone before it draws. */
  const keepDraft = useCallback(
    (shown: string) => {
      if (draftGen() !== bornGen) return;
      const typed = typedAfter(front.current, shown);
      if (typed === null) {
        setDraft(bot.name, shown, home);
        syncDraftLineage(bot.name, inheritedRevs.current, home, false);
      } else putWordsBack(bot.name, [front.current], typed, home);
    },
    [bot.name, home, bornGen],
  );
  // Whether the draft a walk through earlier prompts began from had come back short (`leftOut`). The prompt on show is written as the
  // draft while the walk lasts (a Retry or a queued message's edit joins onto what the box shows), which clears the mark, so it is put
  // back when the walk returns to that draft or the box is left mid-walk. An edit ends the walk with the person's own text (`edit`).
  const walkShort = useRef(false);
  useEffect(() => {
    if (draftGen() !== bornGen) return;
    keepDraft(text);
    if (!recall.current && walkShort.current) {
      walkShort.current = false;
      markLeftOut(bot.name, home);
    }
  }, [keepDraft, text, bot.name, home, bornGen]);
  const [chips, setChips] = useState<Chip[]>([]);
  /** Per-chip plain-language banner reasons for rejected attachments so Send stays blocked with an explanation until removed. */
  const [chipDetails, setChipDetails] = useState<Map<string, string>>(() => new Map());
  /** Chip ids whose upfront pre-send inspection is still running: Send waits until every added file finishes inspection. */
  const [validatingIds, setValidatingIds] = useState<Set<string>>(() => new Set());
  const validatingIdsRef = useRef<Set<string>>(new Set());
  /** In-flight automatic long-paste conversions tracked by chip id so removing a chip mid-conversion never leaves Send stuck. */
  const [pasteBusyCount, setPasteBusyCount] = useState(0);
  const pastingIdsRef = useRef<Set<string>>(new Set());
  /** Coding chats stay mounted across workspace switches and send files locally (never through Connected HTTP attachment caps). */
  const isCodingChat = isCodingKey(bot.name);
  const effectiveRuntime = useCallback(
    (): RuntimeKind => (isCodingChat || boxKind === "code" ? "websocket" : runtimeKind()),
    [isCodingChat, boxKind],
  );
  const attachRuntime = effectiveRuntime();
  /** Generation counter bumped on unmount and workspace reset so late async inspection/conversion results and queued sends are discarded. */
  const boxOpGenRef = useRef(0);
  /** Enter pressed while a paste conversion or upfront attachment inspection is running waits here until every chip settles. */
  const queuedSendRef = useRef<{ key: "enter" | "cmd"; gen: number } | null>(null);
  const [pastedKeyGuard, setPastedKeyGuard] = useState<{ masked: string; start: number; end: number } | null>(null);
  const sendMaskedPending = useRef(false);
  const sendRef = useRef<(key?: "enter" | "cmd") => Promise<void>>(async () => {});
  /** The words of the files made by Attach as file that are in the box unsent, kept beside the draft (app/drafts.ts `setUnsentWords`)
   *  and not in it: the draft is what the box shows, and other places read it while the box is open (a Retry puts the failed message
   *  back after it), where the file's words would be shown twice, once in the file and once in the text. Only a restart reads them, and
   *  puts them in front of the draft as leaving the chat does, so a quit or a reload with the file unsent no longer loses them. A file a
   *  send has been given (`given`) is the send's, so its words are not kept while the send is on its way. Until the send is given the
   *  file (while each file is checked by its first byte) nothing else holds them, so they are still kept here. */
  const given = useRef(new Set<string>());
  // this box's own entry among its chat's kept words (app/drafts.ts): a box for the same chat opened later keeps its own beside it
  const [owner] = useState(() => `box-${++boxSeq}`);
  const keepUnsent = useCallback(() => {
    if (draftGen() !== bornGen) return;
    const kept = [...asWords.current]
      .filter(([id]) => latest.current.some((c) => c.id === id) && !given.current.has(id))
      .map(([, words]) => words);
    setUnsentWords(bot.name, kept, owner, home);
  }, [bot.name, owner, home, bornGen]);
  // as the chips change: a file made, sent, set aside or taken out
  useEffect(() => keepUnsent(), [keepUnsent, chips]);
  /** The toasts this box says (the design system's Toast: 4 seconds, held while the pointer or the focus is on one): "Already attached",
   *  and what the chat's answers say here, which is "Copied" (boxNotes.ts). */
  const toasts = useToasts();
  /** Folders named for the next message (Add context › Folder), by path. */
  const [folders, setFolders] = useState<string[]>([]);
  /** The folder just chosen that macOS refused (item 324c): the folder-permission page shows for it until the next pick reads. The
   *  page grants nothing and this is not a folder named for the message. */
  const [refused, setRefused] = useState<string | null>(null);
  const pickGen = useRef(0);
  // another chat's box, or this one going away, ends a pick still waiting
  useEffect(() => {
    return () => {
      pickGen.current += 1;
      setRefused(null);
    };
  }, [bot.name]);
  /** Actions from the + over text already typed: the `/` menu is open for it, and a pick goes in front of the text. */
  const [forced, setForced] = useState(false);
  const [sending, setSending] = useState(false);
  /** Bring context from… is open over the box (item 97); a row dragged over the box is on it. */
  const [bringing, setBringing] = useState(false);
  const [dropOn, setDropOn] = useState(false);
  const [err, setErrWords] = useState<string | null>(null);
  /** Why a choice made in the row's own controls was not taken (chat/box/boxDraft.ts `refused`, item 382d). */
  const [refusedChoice, setRefusedChoice] = useState<string | null>(null);
  /** What went wrong just now takes the place of a choice that was not taken before it: the red line has the newer of the two. */
  const setErr = useCallback((why: string | null) => {
    setErrWords(why);
    if (why !== null) setRefusedChoice(null);
  }, []);
  /** Cmd+S just put the draft aside: one quiet line says where it went, until the person types again. */
  const [aside, setAside] = useState(false);
  /** Words put back into a draft or joined to it on adoption did not all fit (app/drafts.ts):
   *  one line says so, from the moment the person comes back until they change the draft. */
  const [leftOut, setLeftOut] = useState(() => draftLeftOut(bot.name, home));
  const leftOutRef = useCommittedRef(leftOut);
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const good = chips.filter((c) => !c.reason);
  /** Any chip that cannot be sent (unreadable, over-limit, unsupported type, PDF page limit, etc.) holds Send until removed,
   *  so a rejected red chip is never silently dropped from the outgoing message. */
  const blocked = chips.find((c) => c.broken) ?? chips.find((c) => !!c.reason);
  const validating = validatingIds.size > 0;
  const convertingPaste = pasteBusyCount > 0;
  const filesBusy = validating || convertingPaste;
  /** Files that cannot go to who the box names now (`filesWait`): the message waits, so none of them is left behind without a word. */
  const waitFiles = filesWait !== undefined && good.length > 0;
  const blockedLine = blocked
    ? blocked.broken
      ? t("att.stuck", { name: blocked.name })
      : (chipDetails.get(blocked.id) ?? t("att.blocked", { name: blocked.name, reason: blocked.reason ?? "" }))
    : null;
  /** The one red line over the box: a choice in the row that was not taken, which stands in front of an older failure until the person types,
   *  sends or chooses again; else what went wrong with the last send; else why the message waits for a file to be removed. */
  const redLine = refusedChoice ?? err ?? blockedLine ?? (waitFiles ? filesWait : null);
  // notes and other chats' context this chat's box carries (item 97); only the ones that may go here count as something to send
  const carried = useCarried(bot.name, home);
  const going = goes(carried, scope);
  // visible, removable reply destination carried from Find (UX U03, #1131), scoped by workspace and chat
  const replyDest = useReplyDestination(bot.name, home);
  const threadCmd = onNewThread ? threadCommand(text) : null;
  const activeReplyDest = threadCmd ? null : replyDest;
  const has = text.trim().length > 0 || good.length > 0 || folders.length > 0 || going.length > 0;
  /** What goes: the reply destination quote (when `./chat` does not supersede it), the carried chips that may, then the text with its folders on their own lines. */
  const full = () => withReplyDestination(withCarried(folders.length ? withFolders(text, folders) : text, carried, scope), activeReplyDest);
  /** A send or Cmd+S took the chips that may go here; refused ones stay, as red files do. The chat keeps every shop they
   *  passed through, so its own chips carry them on (item 121). Only the ones it took leave, read off the chat's list as it is
   *  now: a send that takes a while leaves the box open (item 248), and a chip brought in meanwhile is the next message's. */
  const sentCarried = () => {
    if (!going.length) return;
    tookIn(bot.name, going);
    const took = new Set(going.map((c) => c.id));
    setCarried(bot.name, getCarried(bot.name, home).filter((c) => !took.has(c.id)), home);
  };
  const store = useStore();
  // A switch of workspace keeps a coding chat's box mounted (`Composer` makes every other chat's box again), so it ends a pick still waiting
  // too, and the folders chosen in the last workspace do not go with the next message in this one. A workspace-scoped composer that resets
  // without remounting also clears in-flight validation/paste counters so Send can never lock.
  const shopNow = store.shops.current;
  const shopSeen = useRef(shopNow);
  useEffect(() => {
    if (shopSeen.current === shopNow) return;
    const hadShop = shopSeen.current !== null;
    shopSeen.current = shopNow;
    pickGen.current += 1;
    queuedSendRef.current = null;
    setRefused(null);
    setFolders([]);
    if (!isCodingChat && hadShop) {
      boxOpGenRef.current += 1;
      validatingIdsRef.current.clear();
      setValidatingIds(new Set());
      pastingIdsRef.current.clear();
      setPasteBusyCount(0);
    }
  }, [shopNow, isCodingChat]);
  // where an ArrowUp/ArrowDown walk through the prompts stands (promptHistory.ts), and the list it walks: read once, when
  // the walk begins, so a prompt sent meanwhile (in another window) never shifts the entry on show
  const recall = useRef<Recall>(null);
  const walked = useRef<string[]>([]);
  // The words in the box now, for a send that ends later than it began (its own `text` is from when it began) and for words handed to the
  // box (`takeWords`). A render sets it, and so does every text the box accepts, as it is accepted (`edit`): two changes in one task,
  // before the box has drawn, each build on the one before and not on the text of the last render, so the second never drops the first.
  const nowText = useRef(text);
  useLayoutEffect(() => {
    nowText.current = text;
  }, [text]);
  // Per-revision prefixes that survived each edit in this box (loaded from `draftLineage` so appends across multiple reopens
  // still carry an earlier send's prefix while clearing or retyping drops it). `pendingCut` records how an accepted `beforeinput`
  // touched any surviving prefix (an index cut for replacements, transposes, and inserts, or the pre-edit caret and length for
  // collapsed backward deletes) so native `input` trims `inheritedRevs` and advances the stored revision even when React suppresses
  // `onChange` on an identical replacement.
  const [initLineage] = useState(() => draftLineage(bot.name, home));
  const inheritedRevs = useRef(initLineage);
  const maxInheritedLen = () => {
    let max = 0;
    for (const p of inheritedRevs.current.values()) if (p.length > max) max = p.length;
    return max;
  };
  const cutInheritedAt = (at: number): boolean => {
    let changed = false;
    for (const [r, p] of [...inheritedRevs.current]) {
      if (p.length <= at) continue;
      changed = true;
      if (at === 0) inheritedRevs.current.delete(r);
      else inheritedRevs.current.set(r, p.slice(0, at));
    }
    return changed;
  };
  // Per-operation ownership tracker for pending sends and Set aside started in this box: tracks whether the box still owns
  // the submitted prefix across first-workspace adoption, invalidates ownership on replacement (including identical edits),
  // and pins the departure revision against `MAX_LINEAGE` eviction until the operation settles or finishes.
  interface PendingOp {
    readonly taken: string;
    owned: boolean;
    adoptedOwn: string | null;
    leftRev: number | null;
    unpin: () => void;
  }
  const pendingOps = useRef(new Set<PendingOp>());
  const ownedPrefixOf = (op: PendingOp): string => {
    if (!op.owned || !op.taken.trim()) return "";
    if (op.adoptedOwn !== null) return adoptedFit(op.adoptedOwn, op.taken)?.fit ?? "";
    return op.taken;
  };
  const maxOwnedOpLen = () => {
    let max = 0;
    for (const op of pendingOps.current) {
      const len = ownedPrefixOf(op).length;
      if (len > max) max = len;
    }
    return max;
  };
  const beginOp = (taken: string) => {
    const op: PendingOp = { taken, owned: true, adoptedOwn: null, leftRev: null, unpin: () => undefined };
    pendingOps.current.add(op);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      pendingOps.current.delete(op);
      op.unpin();
      op.unpin = () => undefined;
    };
    return { op, finish };
  };
  const pendingCut = useRef<{ kind: "at"; at: number } | { kind: "backward"; start: number; len: number } | null>(null);
  /** Every text change but a recall (typing, a pick, a plugin, Edit / Ask in chat, a send) goes through here: the
   *  text is the person's own again, so the walk ends and a later ArrowUp keeps this text as the draft. */
  const edit = (next: string) => {
    pendingCut.current = null;
    queuedSendRef.current = null;
    for (const [r, p] of [...inheritedRevs.current]) {
      if (!next.startsWith(p)) {
        let i = 0;
        while (i < next.length && next[i] === p[i]) i++;
        if (i === 0) inheritedRevs.current.delete(r);
        else inheritedRevs.current.set(r, next.slice(0, i));
      }
    }
    for (const op of pendingOps.current) {
      const owned = ownedPrefixOf(op);
      if (owned && !next.startsWith(owned)) op.owned = false;
    }
    recall.current = null;
    setForced(false);
    setAside(false);
    setRefusedChoice(null);
    // the draft is no longer the one that came back short (the store forgets it as the text is written)
    leftOutRef.current = false;
    setLeftOut(false);
    walkShort.current = false;
    setPastedKeyGuard(null);
    nowText.current = next;
    setText(next);
  };
  // The first workspace learnt adopts unfiled drafts without remounting an already-open box (draftScope.ts). Reconcile
  // its words and truncation notice once here so the box keeps any unflushed edits and never loses a pre-existing workspace draft.
  // Any pending send or Set aside already in flight records `info.own` on its `PendingOp` so it settles its submitted tail.
  const reconciledAdopt = useRef(false);
  const reconcileAdopted = useCommittedRef(() => {
    if (reconciledAdopt.current || home !== "" || isCodingKey(bot.name) || cleared() || draftShop() === "") return;
    reconciledAdopt.current = true;
    const info = adoptedDraft(bot.name);
    if (!info || !info.own) {
      if (!recall.current && nowText.current === getDraft(bot.name, home)) {
        const short = draftLeftOut(bot.name, home);
        leftOutRef.current = short;
        setLeftOut(short);
      }
      return;
    }
    for (const op of pendingOps.current) {
      if (!op.owned || op.adoptedOwn !== null) continue;
      op.adoptedOwn = info.own;
      if (op.taken.trim() && !adoptedFit(info.own, op.taken)) op.owned = false;
    }
    const held = recall.current ? recall.current.draft : nowText.current;
    const joined = held ? `${info.own}\n\n${held}` : info.own;
    const kept = cutDraft(joined);
    const wasShort = recall.current ? walkShort.current : held === info.unfiled ? info.unfiledLeftOut : leftOutRef.current;
    const short = info.ownLeftOut || wasShort || kept !== joined;
    if (held !== info.unfiled || recall.current) {
      setDraft(bot.name, kept, home);
      setDraftLeftOut(bot.name, short, home);
    }
    front.current = "";
    recall.current = null;
    walkShort.current = false;
    inheritedRevs.current.clear();
    pendingCut.current = null;
    nowText.current = kept;
    leftOutRef.current = short;
    setForced(false);
    setAside(false);
    setText(kept);
    setLeftOut(short);
  });
  useLayoutEffect(() => {
    if (home !== "" || isCodingKey(bot.name)) return;
    let live = true;
    if (draftShop() !== "") {
      reconcileAdopted.current();
      return;
    }
    const off = onDraftAdopt(() => {
      if (live) reconcileAdopted.current();
    });
    return () => {
      live = false;
      off();
    };
  }, [bot.name, home, reconcileAdopted]);
  /** A send went and `taken` is what it took from the box (item 248). A send can be slow (Home makes a thread first, a file is
   *  attached first) and the box stays open meanwhile, so words typed since are the next message's: they stay, and what went
   *  does not come back with them. When `prependedOwn` is set, adoption prepended a workspace draft after Send was pressed. */
  const spend = (taken: string, prependedOwn?: string) => {
    const left = prependedOwn ? leftOfAdopted(prependedOwn, taken, nowText.current) : leftOfDraft(taken, nowText.current);
    if (prependedOwn && left === nowText.current) return;
    edit(left);
    // Written now, and not as the box next draws: a send that ends in the task that leaves the page (Home's opens the chat it started) takes
    // the box away before it draws, and the draft must not be left holding the words that went, which Home's Drafts would then keep.
    keepDraft(left);
  };

  // the microphone's words land at the caret/selection with the caret right after them; voice mode sends what was said as typed text would
  const vc = useBoxVoice({
    on: voice && voiceOffered(),
    chatKey: bot.name,
    text,
    selection: () =>
      ref.current
        ? {
            start: ref.current.selectionStart ?? nowText.current.length,
            end: ref.current.selectionEnd ?? nowText.current.length,
          }
        : null,
    setText: (next, caret) => {
      placeCaret.current = caret ?? next.length;
      edit(next);
    },
    running,
    asking,
    offline,
    // voice only runs in a chat's own box, whose send answers nothing; Home's, which may answer with a promise, has none. What was said goes
    // alone, as typed words with nothing beside them do
    send: (said) => void onSend(said, undefined, undefined, undefined, undefined, true),
  });

  // The message's length against the box's limit (item 324, chat/parts/length.ts): null where the box has none. What is counted is what
  // goes (`full`): the words typed, and the folders named and the notes brought in, which go with them as lines of their own. Counting
  // the typed words alone let a message at the limit with a folder named pass the box and be turned away by the runtime as too long.
  const len = maxChars ? lengthOf(full(), maxChars) : null;
  // at the limit the box takes no more words one by one: typing is refused before it lands, unless it replaces a selection. Text that
  // comes in whole (a paste, a drop) is kept, and so is what is already there (past the limit it is offered as a file), so no word is
  // ever cut off or turned away without a sign (chat/parts/length.ts `refusesInsert`).
  const fullNow = useRef(false);
  useEffect(() => {
    fullNow.current = !!len?.full;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onBeforeInput = (e: InputEvent) => {
      pendingCut.current = null;
      if (maxChars && refusesInsert(fullNow.current, e, el.selectionStart === el.selectionEnd)) {
        e.preventDefault();
        return;
      }
      if (e.defaultPrevented) return;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      const pref = Math.max(maxInheritedLen(), maxOwnedOpLen());
      if (pref === 0) return;
      if (e.inputType === "insertReplacementText") {
        if (start <= pref) pendingCut.current = { kind: "at", at: 0 };
        return;
      }
      if (e.inputType === "insertTranspose") {
        if (start === end && start > 0 && start - 2 < pref) pendingCut.current = { kind: "at", at: Math.max(0, start - 2) };
        else if (start < pref) pendingCut.current = { kind: "at", at: start };
        return;
      }
      if (start === end && /^delete\w*Backward$/.test(e.inputType)) {
        if (start > 0) pendingCut.current = { kind: "backward", start, len: el.value.length };
        return;
      }
      if (start < pref) pendingCut.current = { kind: "at", at: start };
    };
    const onNativeInput = () => {
      const cut = pendingCut.current;
      if (!cut) return;
      pendingCut.current = null;
      if (draftGen() !== bornGen) return;
      let at: number;
      if (cut.kind === "at") {
        at = cut.at;
      } else {
        const removed = cut.len - el.value.length;
        if (removed <= 0) return;
        at = Math.max(0, cut.start - removed);
      }
      const cutInherited = cutInheritedAt(at);
      let cutOp = false;
      for (const op of pendingOps.current) {
        if (ownedPrefixOf(op).length > at) {
          op.owned = false;
          cutOp = true;
        }
      }
      if (cutInherited || cutOp) syncDraftLineage(bot.name, inheritedRevs.current, home, true);
    };
    el.addEventListener("beforeinput", onBeforeInput);
    el.addEventListener("input", onNativeInput);
    return () => {
      el.removeEventListener("beforeinput", onBeforeInput);
      el.removeEventListener("input", onNativeInput);
    };
  }, [maxChars, bot.name, home, bornGen]);
  const countId = useId();
  const errId = useId();
  const checkingId = useId();
  const tooLongId = useId();

  const listPlugins = store.pluginsList;
  const readPlugins = useCallback(() => listPlugins(bot.name), [listPlugins, bot.name]);
  /** A plugin picked in the + menu: its name goes at the start of the message, so the bot knows which to use. */
  const addPlugin = (p: PluginRow) => {
    const lead = t("att.usePlugin", { plugin: pluginName(p) });
    const next = text.startsWith(lead) ? text : lead + text;
    placeCaret.current = next.length;
    edit(next);
    ref.current?.focus();
  };

  // skills: read once, the first time the text has a `$` where a token can start, or is a single `/word` (the
  // hint below says which of the two a skill takes). The store keeps the list per bot.
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const placeCaret = useRef<number | null>(null);
  const wantSkills = skillsOn && (/(^|\s)\$/.test(text) || /^\/[\w-]*$/.test(text));
  const loadSkills = store.skills;
  useEffect(() => {
    if (!wantSkills || skills) return;
    let live = true;
    void loadSkills(bot.name).then((list) => live && setSkills(list));
    return () => {
      live = false;
    };
  }, [wantSkills, skills, loadSkills, bot.name]);
  const names = useMemo(() => (skills ?? []).map((s) => s.name), [skills]);
  // the + menu reads the same list when it opens, for its Skills row (item 324); the store asks once per member
  const readSkills = useCallback(() => loadSkills(bot.name), [loadSkills, bot.name]);
  const tokens = useMemo(() => {
    const found = findTokens(text, names);
    return threadCmd ? [{ name: "chat", start: threadCmd.start, end: threadCmd.end }, ...found.filter((k) => k.start >= threadCmd.end)] : found;
  }, [text, names, threadCmd?.start, threadCmd?.end]); // eslint-disable-line react-hooks/exhaustive-deps
  // `./` at the start: the built-in ./chat row and its old name ./thread (no skill list needed; skills are `$name`)
  const tFrag = onNewThread ? threadFragment(text) : null;
  const [tDismissed, setTDismissed] = useState<string | null>(null);
  const threadPicking = tFrag !== null && focused && tDismissed !== text;
  const tPop = useRef<HTMLDivElement>(null);
  const pickThread = (command: string = commandsFor(tFrag ?? "")[0] ?? CHAT_CMD) => {
    const next = `${command} `;
    placeCaret.current = next.length;
    edit(next);
    ref.current?.focus();
  };
  const frag = skills && caret !== null ? fragmentAt(text, caret) : null;
  const fragKey = frag ? `${frag.start}:${frag.query}` : null;
  const items = useMemo(() => (frag && skills ? matchSkills(skills, frag.query) : []), [skills, fragKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // a row is chosen from the start only when what is typed begins a skill's name. A name that merely contains it
  // (`$5` in `p5js`), or matches only in other letter case (`$HOME`), is listed with no row chosen: Enter sends.
  const at = active === null ? leadRow(items, frag?.query ?? "") : Math.min(active, items.length - 1);
  useEffect(() => setActive(null), [fragKey]);

  // a bot chat has no agent command list of its own: ask the bridge for what Hermes answers here, the first time
  // the box starts with `/` (a SESSIONS chat passes its own list instead, and keeps it)
  const [slash, setSlash] = useState<AgentCommand[] | null>(null);
  const wantSlashes = !commands && skillsOn && (/^\/[\w:-]*$/.test(text) || forced);
  const loadSlashes = store.slashCommands;
  useEffect(() => {
    if (!wantSlashes || slash) return;
    let live = true;
    void loadSlashes(bot.name).then((rows) => live && setSlash(parseCommands(rows)));
    return () => {
      live = false;
    };
  }, [wantSlashes, slash, loadSlashes, bot.name]);
  const menu = commands ?? (slash?.length ? slash : undefined);

  // an agent's own commands: `/` or `$` at the start of the box opens them; typing narrows the list
  const cq = menu?.length ? (forced ? { prefix: "/" as const, query: "" } : commandQuery(text)) : null;
  const cqKey = cq ? `${cq.prefix}${cq.query}` : null;
  const cmd = useMemo(() => (cq && menu ? matchCommands(menu, cq.prefix, cq.query) : null), [menu, cqKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [cmdActive, setCmdActive] = useState(0);
  const [cmdDismissed, setCmdDismissed] = useState<string | null>(null);
  const cmdOpen = !!cmd && cmd.total > 0 && focused && cqKey !== cmdDismissed;
  // no popup when no skill matches (`$20`, `$HOME` send on the first Enter); the agent's own menu wins
  const picking = !!frag && focused && fragKey !== dismissed && items.length > 0 && !cmdOpen;
  const cmdAt = cmd ? Math.min(cmdActive, Math.max(cmd.shown.length - 1, 0)) : 0;
  useEffect(() => setCmdActive(0), [cqKey]);
  const cmdPop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (cmdOpen) cmdPop.current?.querySelector(".sk-row.on")?.scrollIntoView({ block: "nearest" });
  }, [cmdOpen, cmdAt]);
  const pickCommand = (c: AgentCommand) => {
    const next = forced ? withAction(text, c) : pickText(c);
    placeCaret.current = pickText(c).length;
    edit(next);
    setCmdDismissed(`${c.prefix}${c.name} `);
  };
  /** Add context › Actions: the `/` menu, from an empty box as if `/` were typed, else over the text already there. */
  const openActions = () => {
    setCmdDismissed(null);
    if (!text.trim()) {
      placeCaret.current = 1;
      edit("/");
    } else setForced(true);
    ref.current?.focus();
  };

  // `@` at a word's start: the teammates this chat can mention, narrowed as the name is typed
  const mFrag = mentions && caret !== null ? mentionAt(text, caret) : null;
  const mKey = mFrag ? `${mFrag.start}:${mFrag.query}` : null;
  const mItems = useMemo(() => (mFrag && mentions ? matchMembers(mentions, mFrag.query) : []), [mentions, mKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mActive, setMActive] = useState(0);
  const [mDismissed, setMDismissed] = useState<string | null>(null);
  // A team with nobody else on it has one row to show, which says where to add a member: after a lone `@` only (typed, or put in by
  // the + menu's Teammate row). A name typed after it (`@alice`) is the person's own words, which Enter must send, not a member to add,
  // and so is one the caret sits inside (`@|alice`): the name is read on both sides of the caret, as `mentionAt` reads only before it.
  const addRow =
    !!mentions && mentions.length === 0 && !!onAddMember && mFrag?.query === "" && caret !== null && !/^[a-z0-9_-]/i.test(text.slice(caret));
  const mentioning = !!mFrag && focused && mKey !== mDismissed && (mItems.length > 0 || addRow) && !cmdOpen;
  const mAt = Math.min(mActive, Math.max(mItems.length - 1, 0));
  // a paused member that was picked: the list gives way to the offer to resume first; typing on, or moving the caret, drops it
  const [offer, setOffer] = useState<{ member: Member; busy: boolean; error: string | null; at: 0 | 1 } | null>(null);
  // The resume the offer is waiting on, one object for each press of Resume everyone. The offer going away (typing on, moving the
  // caret, Esc, Mention anyway) ends the wait: the team is resumed all the same, but the answer that comes after puts no name in, as
  // it would into whatever `@` is at the caret by then.
  const resuming = useRef<object | null>(null);
  useEffect(() => {
    setMActive(0);
    resuming.current = null;
    setOffer(null);
  }, [mKey]);
  const insertMention = (m: Member) => {
    if (!mFrag || caret === null) return;
    const r = putMention(text, mFrag.start, caret, m);
    placeCaret.current = r.caret;
    setCaret(r.caret);
    edit(r.text);
  };
  // the offer's answer comes after a call, when the box may have moved on: the newest render's insert is the one that runs, and an
  // answer for an offer that is gone never gets here (`resuming`, above)
  const insertLatest = useCommittedRef(insertMention);
  const pickMention = (m: Member) => {
    if (isPaused(m) && onResumeMember) setOffer({ member: m, busy: false, error: null, at: 0 });
    else insertMention(m);
  };
  const answerOffer = async (choice: "resume" | "anyway") => {
    if (!offer || offer.busy) return;
    const member = offer.member;
    if (choice === "anyway") {
      resuming.current = null;
      setOffer(null);
      insertMention(member);
      return;
    }
    const ticket = {};
    resuming.current = ticket;
    setOffer({ ...offer, busy: true, error: null });
    const why = await onResumeMember?.();
    if (resuming.current !== ticket) return;
    resuming.current = null;
    if (why) {
      setOffer((o) => (o ? { ...o, busy: false, error: why } : o));
      return;
    }
    setOffer(null);
    insertLatest.current(member);
  };
  /** The one row of a team with nobody else on it: the lone `@` goes from the box, and My team opens. */
  const addMember = () => {
    if (!mFrag || caret === null) return;
    placeCaret.current = mFrag.start;
    setCaret(mFrag.start);
    const next = text.slice(0, mFrag.start) + text.slice(caret);
    edit(next);
    // My team opens in the same task, and the box may be gone before it draws `next`, so its draft is still the text with the `@` in it:
    // the person would find the `@`, and this row, again on coming back. The draft is written now, as it is written when the text draws.
    keepDraft(next);
    onAddMember?.();
  };
  /** Add context › Mention: an `@` at the caret, which opens the menu as typing one does. */
  const addMention = () => {
    const el = ref.current;
    const r = addAt(text, el ? el.selectionStart : text.length);
    placeCaret.current = r.caret;
    setCaret(r.caret);
    setMDismissed(null);
    edit(r.text);
    el?.focus();
  };
  /** Add context › Skills (item 324): a `$` at the caret, as if typed, so the member's skills open under it. */
  const addSkill = () => {
    const el = ref.current;
    const r = addAt(text, el ? el.selectionStart : text.length, "$");
    placeCaret.current = r.caret;
    setCaret(r.caret);
    setDismissed(null);
    edit(r.text);
    el?.focus();
  };
  /** Add context › Folder: the folder the person picks is named in the message; the same one only once. */
  const addFolder = async () => {
    if (!onFolder) return;
    queuedSendRef.current = null;
    setErr(null);
    // A late answer changes nothing: a newer pick, a switch to another chat and unmount each bump this, and the read's result is
    // dropped unless it is still the latest.
    const pick = ++pickGen.current;
    try {
      const f = await onFolder();
      if (pick !== pickGen.current) return;
      if (f) {
        // Item 324c: the first read of the folder just chosen. macOS refusing it is its own outcome and shows the folder-permission
        // page, not a chip for a folder the agent could not open; every other outcome keeps the folder as it was before the probe.
        const read = await probeFolder(f);
        if (pick !== pickGen.current) return;
        if (read === "folderRefused") {
          // A folder added before and refused now (access taken back) leaves the chips: the next message must not name it.
          setFolders((cur) => (cur.includes(f) ? cur.filter((x) => x !== f) : cur));
          setRefused(f);
        } else {
          setRefused(null);
          setFolders((cur) => (cur.includes(f) ? cur : [...cur, f]));
        }
      }
    } catch (e) {
      setErr(t("box.folderFailed", { error: e instanceof Error ? e.message : String(e) }));
    }
    ref.current?.focus();
  };

  /** A recalled prompt (or the draft back) fills the box, caret at the end; a picker its text would open stays shut,
   *  so the next arrow keeps walking. */
  const showRecalled = (el: HTMLTextAreaElement, step: Step) => {
    queuedSendRef.current = null;
    // a walk begins: whether the draft it leaves had come back short, to mark it again when the walk returns to it
    if (!recall.current && step.recall) walkShort.current = draftLeftOut(bot.name, home);
    recall.current = step.recall;
    const next = step.text;
    const f = fragmentAt(next, next.length);
    setDismissed(f ? `${f.start}:${f.query}` : null);
    const q = commandQuery(next);
    setCmdDismissed(q ? `${q.prefix}${q.query}` : null);
    setTDismissed(next);
    setCaret(next.length);
    if (next === text) el.setSelectionRange(next.length, next.length);
    else {
      placeCaret.current = next.length; // the layout effect puts it there once the text renders
      setText(next);
    }
  };

  /** The mirror follows the textarea's box and scroll (its width leaves out a scrollbar). The width is the box's own,
   *  fractions kept: `clientWidth` rounds, and half a pixel less moves a line break when the row beside the field (the
   *  model's button in the box, item 85f) has a width that is not whole. */
  const syncMirror = useCallback(() => {
    const el = ref.current;
    const m = mirror.current;
    if (!el || !m) return;
    m.style.width = `${el.getBoundingClientRect().width - (el.offsetWidth - el.clientWidth)}px`;
    m.style.height = `${el.clientHeight}px`;
    m.scrollTop = el.scrollTop;
  }, []);

  /** The field is as tall as its words, up to `boxMaxHeight()`, and scrolls inside that. */
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = boxMaxHeight();
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? "auto" : "hidden";
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    fit();
    if (placeCaret.current !== null) {
      el.setSelectionRange(placeCaret.current, placeCaret.current);
      placeCaret.current = null;
    }
    syncMirror();
  }, [text, tokens, fit, syncMirror]);

  // The most the field may take is a share of the window's height (`boxMaxHeight`), and a window made shorter or taller changes it with no
  // change to the words, so the field is fitted again then: left alone it would stay as tall as it was drawn, past the new cap. The
  // observer below follows the field's own size, so it sees the result (the mirror moves with it) and needs no call from here.
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [fit]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncMirror);
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncMirror]);

  // the picker starts at the `/` being typed, kept inside the composer's width
  useLayoutEffect(() => {
    const p = pop.current;
    const a = anchor.current;
    const w = wrap.current;
    if (!picking || !p || !a || !w) return;
    const x = a.getBoundingClientRect().left - w.getBoundingClientRect().left - 11;
    p.style.left = `${Math.max(0, Math.min(x, w.clientWidth - p.offsetWidth))}px`;
  });
  useEffect(() => {
    if (picking) pop.current?.querySelector(".sk-row.on")?.scrollIntoView({ block: "nearest" });
  }, [picking, at]);

  const trackCaret = (el: HTMLTextAreaElement) => setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);

  /** Put `$name ` where the `$` fragment is (the rest of its word included) and the caret after it. */
  const pick = (s: Skill) => {
    if (!frag || caret === null) return;
    let end = caret;
    while (end < text.length && !/\s/.test(text[end])) end += 1;
    const put = `${SIGIL}${s.name} `;
    const next = text.slice(0, frag.start) + put + text.slice(end).replace(/^ /, "");
    placeCaret.current = frag.start + put.length;
    setCaret(frag.start + put.length);
    edit(next);
  };

  useLayoutEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus, bot.name, reply?.session_id]);

  // "Ask in chat" from the Runs drawer: the text lands here for the person to edit and send.
  const draft = store.ui.draft;
  useLayoutEffect(() => {
    if (!draft || draft.bot !== bot.name || takenDrafts.has(draft)) return;
    takenDrafts.add(draft);
    let hadOwned = false;
    for (const op of pendingOps.current) {
      if (op.owned) {
        op.owned = false;
        hadOwned = true;
      }
    }
    if (inheritedRevs.current.size > 0 || hadOwned) {
      inheritedRevs.current.clear();
      if (!cleared()) syncDraftLineage(bot.name, inheritedRevs.current, home, true);
    }
    edit(draft.text);
    // text the app put here (Edit's old message too) does not open the command menu; typing in it does
    const q = commandQuery(draft.text);
    setCmdDismissed(q ? `${q.prefix}${q.query}` : null);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(draft.text.length, draft.text.length);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.n]);

  // The chips as the last render drew them: what `add` checks a new file against, and what the cleanup below lets go of.
  const latest = useRef(chips);
  useLayoutEffect(() => {
    latest.current = chips;
  }, [chips]);
  // The words each Attach as file chip was made of, by the chip's id, in the order they were made (the effect below puts them back).
  const asWords = useRef(new Map<string, string>());

  // Files from the picker, a drop, a paste or a draft. One that is the same file as one already in the box (or earlier in the same
  // batch) is left out and the box says so, in a toast: the flow's "The same file twice: the second is ignored with a toast
  // 'Already attached'". `latest` is kept ahead of the render here, so two adds before it still see each other.
  const say = toasts.say;
  // What this chat's answers say in the shelf too: the Copy under an answer says "Copied" here for 4 seconds (boxNotes.ts).
  useEffect(() => listenInBox(bot.name, say), [bot.name, say]);
  // Words handed to this box by a send that failed after the box that began it had gone (boxWords.ts): what Attach as file put in the
  // file. This box read its draft before they were in it and does not read it again, and what it holds may be longer than a draft is (a
  // paste past the limit is kept whole here), so they are not written under it as the draft. They go in front of what it holds, whole,
  // as a paste past the limit does, and the counter and the offer of a file say what is left to do. What it holds is what the person
  // typed: mid-walk through earlier prompts that is the text typed before the walk, as leaving the chat keeps it. The box remembers
  // them (`front`), so that the draft it writes keeps what was typed first and whole while the box shows everything. Two sends that
  // fail together hand their words in one task, before the box has drawn: what it holds is then `nowText`, which `edit` keeps ahead of
  // the render, so the second goes in front of the first and neither is dropped.
  const takeWords = useCommittedRef((words: readonly string[]) => {
    const put = words.join("\n\n");
    if (!put.trim() || cleared()) return;
    const held = recall.current ? recall.current.draft : nowText.current;
    front.current = frontAfter(front.current, held, put);
    inheritedRevs.current.clear();
    for (const op of pendingOps.current) op.owned = false;
    edit([put, held].filter((w) => w.trim()).join("\n\n"));
  });
  // This box listens as the one opened in `home`, here and for the spent words below: boxWords.ts reaches only the boxes of the workspace
  // a hand-off names, so a send that ends in the other workspace cannot change what this one holds.
  useEffect(() => listenForWords(bot.name, (words) => takeWords.current(words), home), [bot.name, home, takeWords]);
  // Words a send took after the box that began it had gone (boxWords.ts `handSpent`): this box opened again meanwhile and read its draft
  // while they were still in it. They come out of what it holds as they would have from the box that sent them (`spend`), so its next
  // edit does not write them back as the draft and its next Enter does not send them twice; what was typed after them stays. Only as whole
  // words at the start (`leftOfReopened`): a message written over them that begins with the same letters is not cut. Mid-walk through
  // earlier prompts, what it holds is the text typed before the walk, as for `takeWords`.
  const takeSpent = useCommittedRef((taken: string, rev?: number, prependedOwn?: string) => {
    if (cleared()) return;
    const surviving = rev !== undefined ? (inheritedRevs.current.get(rev) ?? "") : (inheritedRevs.current.get(bornRev) ?? "");
    const held = recall.current ? recall.current.draft : nowText.current;
    let left: string;
    if (prependedOwn) {
      const match = adoptedFit(prependedOwn, taken);
      if (!match || !surviving.startsWith(match.fit)) return;
      left = leftOfAdopted(prependedOwn, taken, held, true);
    } else {
      const sent = cutDraft(taken);
      if (!surviving.startsWith(sent)) return;
      left = leftOfReopened(sent, held);
    }
    if (left !== held) edit(left);
  });
  useEffect(() => listenForSpent(bot.name, (taken, rev, prependedOwn) => takeSpent.current(taken, rev, prependedOwn), home), [bot.name, home, takeSpent]);
  /** A send, or a Set aside, went and took `op.taken`: out of this box if it is still open, else out of the box open for this chat now, if
   *  any, in the workspace this box was opened in (a box of the other workspace is not this send's to change), which takes them out by their
   *  surviving prefix for `op.leftRev` (`takeSpent`; item 324), else out of the draft this box left, which is then all that holds the words.
   *  That last only while the draft is still the write this box left (`draftRev`): one written since, even to the very words or to words that
   *  begin with them, is the person's own and is left as it is (`settleSent`; CodeRabbit on #1096). When `op.adoptedOwn` is set, adoption
   *  prepended that workspace's draft after the send or Set aside began. If the box replaced the submitted text before settling (`!op.owned`)
   *  or a deliberate sign-out ran, nothing changes. */
  const wentFrom = (op: PendingOp) => {
    if (cleared() || !op.owned) return;
    if (mounted.current) return spend(op.taken, op.adoptedOwn ?? undefined);
    const rev = op.leftRev;
    if (handSpent(bot.name, op.taken, home, rev ?? undefined, op.adoptedOwn ?? undefined)) return;
    if (rev !== null) settleSent(bot.name, op.taken, rev, home, op.adoptedOwn ?? undefined);
  };
  const runUpfrontInspection = useCallback(
    (items: readonly { chip: Chip; file: File; verifyRead?: boolean }[], onSettled?: () => void) => {
      const kind = effectiveRuntime();
      const inspect = needsUpfrontInspection(kind);
      const toRun = items.filter((item) => inspect || item.verifyRead);
      if (!toRun.length) {
        onSettled?.();
        return;
      }
      const gen = boxOpGenRef.current;
      const epoch = draftEpoch();
      let left = toRun.length;
      for (const item of toRun) validatingIdsRef.current.add(item.chip.id);
      setValidatingIds(new Set(validatingIdsRef.current));
      for (const { chip, file } of toRun) {
        const cantRead = (): AttachmentIssue => ({
          reason: t("att.cantRead"),
          detail: t("att.stuck", { name: chip.name }),
          broken: true,
        });
        const work: Promise<AttachmentIssue | null> = inspect
          ? inspectAttachment(file, kind)
          : readFileBytes(file).then(() => null, cantRead);
        void work
          .catch(cantRead)
          .then((issue) => {
            if (gen !== boxOpGenRef.current || !mounted.current || draftGen() !== bornGen || (!isCodingChat && draftEpoch() !== epoch)) return;
            const existing = latest.current.find((c) => c.id === chip.id);
            validatingIdsRef.current.delete(chip.id);
            setValidatingIds(new Set(validatingIdsRef.current));
            if (existing && issue) {
              // Cancel any queued Enter when a file turns out invalid so nothing sends while a red chip blocks the box.
              queuedSendRef.current = null;
              if (existing.url) URL.revokeObjectURL(existing.url);
              const rejectChip = (c: Chip): Chip =>
                c.id !== chip.id
                  ? c
                  : {
                      ...withoutSmaller(c),
                      url: null,
                      reason: issue.reason,
                      ...(issue.broken ? { broken: true } : {}),
                    };
              latest.current = latest.current.map(rejectChip);
              setChips((cur) => cur.map(rejectChip));
              setChipDetails((prev) => {
                const next = new Map(prev);
                next.set(chip.id, issue.detail);
                return next;
              });
            }
            left -= 1;
            if (left === 0) onSettled?.();
          });
      }
    },
    [bornGen, isCodingChat, effectiveRuntime],
  );

  const add = useCallback(
    (files: File[], focus = true) => {
      setErr(null);
      // A red chip does not count: a file turned away (could not be read, a twenty-first) may be chosen again once it can go, and the
      // new choice takes the red chip's place, which is counted afresh against the room left (attachFiles.ts `takeFiles`).
      const { fresh, same, stale } = takeFiles(latest.current, files);
      if (same) say(t("att.already"));
      if (fresh.length) {
        queuedSendRef.current = null;
        const gone = new Set(stale.map((c) => c.id));
        let droppedPasting = false;
        for (const c of stale) {
          if (c.url) URL.revokeObjectURL(c.url);
          asWords.current.delete(c.id);
          validatingIdsRef.current.delete(c.id);
          if (pastingIdsRef.current.delete(c.id)) droppedPasting = true;
        }
        const kept = latest.current.filter((c) => !gone.has(c.id));
        const kind = effectiveRuntime();
        let slot = kept.filter((c) => !c.reason).length;
        const details = new Map<string, string>();
        const toInspect: { chip: Chip; file: File }[] = [];
        const made = fresh.map((file): Chip => {
          const issue = upfrontFileIssue(file, slot, kind);
          // Passing MAX_FILES for an already-rejected file prevents `chipsFor` from allocating an unused preview URL or shrink badge.
          const [raw] = chipsFor([file], issue ? MAX_FILES : slot);
          if (issue) {
            details.set(raw.id, issue.detail);
            return {
              ...withoutSmaller(raw),
              url: null,
              reason: issue.reason,
              ...(issue.broken ? { broken: true } : {}),
            };
          }
          slot += 1;
          toInspect.push({ chip: raw, file });
          return raw;
        });
        if (gone.size > 0 || details.size > 0) {
          setChipDetails((prev) => {
            const next = new Map(prev);
            for (const id of gone) next.delete(id);
            for (const [id, detail] of details) next.set(id, detail);
            return next;
          });
        }
        if (gone.size > 0) setValidatingIds(new Set(validatingIdsRef.current));
        if (droppedPasting) setPasteBusyCount(pastingIdsRef.current.size);
        latest.current = [...kept, ...made];
        setChips((cur) => [...cur.filter((c) => !gone.has(c.id)), ...made]);
        runUpfrontInspection(toInspect);
        dropSmallerIfAnimated(made, fresh, (id) => {
          const drop = (c: Chip) => (c.id === id ? withoutSmaller(c) : c);
          latest.current = latest.current.map(drop);
          setChips((cur) => cur.map(drop));
        });
      }
      if (focus) ref.current?.focus();
    },
    [say, setErr, runUpfrontInspection, effectiveRuntime],
  );

  const remove = (id: string) => {
    queuedSendRef.current = null;
    if (validatingIdsRef.current.delete(id)) {
      setValidatingIds(new Set(validatingIdsRef.current));
    }
    if (pastingIdsRef.current.delete(id)) {
      setPasteBusyCount(pastingIdsRef.current.size);
    }
    setChipDetails((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    // Move focus to a neighbouring chip or back to the composer before unmounting the focused remove button.
    const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (active && wrap.current?.contains(active)) {
      const chipEl = active.closest<HTMLElement>(`[data-chip="${id}"]`);
      if (chipEl) {
        const nextChip = (chipEl.nextElementSibling ?? chipEl.previousElementSibling) as HTMLElement | null;
        const nextBtn = nextChip?.querySelector<HTMLElement>(".att-x");
        if (nextBtn) nextBtn.focus();
        else ref.current?.focus();
      }
    }
    // a file the person took out is not one whose words come back when they leave
    asWords.current.delete(id);
    const gone = latest.current.find((c) => c.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    latest.current = latest.current.filter((c) => c.id !== id);
    setChips((cur) => cur.filter((c) => c.id !== id));
  };
  const removeFolder = (f: string) => {
    queuedSendRef.current = null;
    // Move focus to a neighbouring folder chip or back to the composer before unmounting the focused remove button.
    const active = typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    if (active && wrap.current?.contains(active)) {
      const chipEl = active.closest<HTMLElement>('[data-testid="folder-chip"]');
      if (chipEl && chipEl.dataset.path === f) {
        const nextChip = (chipEl.nextElementSibling ?? chipEl.previousElementSibling) as HTMLElement | null;
        const nextBtn = nextChip?.querySelector<HTMLElement>('[data-testid="folder-remove"]');
        if (nextBtn) nextBtn.focus();
        else ref.current?.focus();
      }
    }
    setFolders((cur) => cur.filter((x) => x !== f));
  };

  // A draft taken from Home's Drafts into this chat (app/stash.ts): its files join the box, read back from their saved
  // copies. Its words came as the chat's draft.
  const takeDraftFiles = useCommittedRef((h: Stashed) => {
    // A draft that reaches a box a deliberate sign-out has cleared is not shown, read or handed on: its saved copies go (item 377).
    if (cleared()) return releaseFiles(h);
    void readFiles(h).then(({ files, missing }) => {
      // A deliberate sign-out ran while the files were read: the draft they came with is gone, so they join no box, wait for none, and their
      // saved copies go (item 377).
      if (cleared()) return releaseFiles(h);
      // The box may have gone while the files were read (the person left the chat or switched workspace), and what was read went with it.
      // The saved copies are still there, so the draft goes on to the box open for this chat now, which opened after this one took it and
      // found none, or waits for the next box to open, and either reads the files again. Nothing is lost with the box.
      if (!mounted.current) {
        // A draft handed to this chat since this one is newer, and its box took it: a second box that opened for the chat would be handed this
        // one too, and both would be sent. The newer keeps its place and this one's copies go (stash.ts `isNewestHandoff`).
        if (!isNewestHandoff(bot.name, h, home)) return releaseFiles(h);
        if (!handDraft(bot.name, h, home)) handBack(bot.name, h, home);
        return;
      }
      // the box holds the files now, so their saved copies go
      releaseFiles(h);
      if (files.length) add(files);
      if (missing.length) setErr(t("stash.missing", { names: missing.join(", ") }));
    });
  });
  useEffect(() => listenForDraft(bot.name, (h) => takeDraftFiles.current(h), home), [bot.name, home, takeDraftFiles]);
  // The files of a send that did not go, after a switch of workspace took the box that began it or when Try again restores a refused
  // message's files (boxWords.ts `handReturned`): they join the box as files that are chosen do.
  const takeReturned = useCommittedRef((files: readonly File[], focus: boolean) => {
    if (!cleared()) add([...files], focus);
  });
  useEffect(() => listenForReturned(bot.name, (files, focus) => takeReturned.current(files, focus), home), [bot.name, home, takeReturned]);
  const draftN = store.ui.draft?.n;
  useEffect(() => {
    // a box a deliberate sign-out has cleared takes nothing more: the one made in its place takes what is handed after the sign-out
    if (draftGen() !== bornGen) return;
    // a snapshot's picture of a window (item 104), handed as it is
    const own = takeLoose(bot.name, home);
    if (own.length) add(own, autoFocus);
    const h = takeHanded(bot.name, home);
    if (h) takeDraftFiles.current(h);
  }, [bot.name, home, draftN, add, autoFocus, bornGen, takeDraftFiles]);

  /** Cmd+S: the draft leaves the box for Drafts on Home, with its folders and files. Nothing is sent. A file that cannot
   *  be saved keeps the whole draft in the box, with the reason. The box stays open while a file is copied, so only what the save took
   *  leaves it, as a send's does (`spend`): words typed, a file pasted or dropped, or words made a file by Attach as file while it
   *  ran are the next draft's and stay, instead of being cleared with the chip that was never saved. */
  const putAside = async () => {
    if (!has || sending || offline || filesBusy) return;
    const body = full();
    // A Drafts row holds what a draft holds (app/draftCut.ts), and a box keeps a paste past that whole. Set aside empties the box, so
    // words the row would cut are not set aside: they stay where they are, and the line says why nothing was kept.
    if (cutDraft(body) !== body) {
      setErr(t("stash.tooLong"));
      return;
    }
    // what this save takes from the box, to tell it from what is put in meanwhile
    const taken = text;
    const saved = good;
    const savedDest = activeReplyDest;
    const { op, finish } = beginOp(taken);
    setSending(true);
    setErr(null);
    try {
      // kept for the workspace the box is in: a switch while its files are saved must not move the row to the other one's Drafts
      await stashDraft({ text: body, files: saved, from: bot.name, shop: home });
      // A deliberate sign-out while the files were saved kept nothing in Drafts (stash.ts `stashDraft`) and cleared the box: nothing of this
      // draft is left to take out or to say was set aside (item 377).
      if (cleared()) return;
      // the box may have gone while the files were saved: what the draft took then leaves the draft the box left, or the box open for the chat
      wentFrom(op);
      finish();
      setFolders([]);
      sentCarried();
      if (savedDest) consumeReplyDestination(bot.name, home, savedDest.id);
      // the saved files let go of their local copies with their chips; any other chip stays (a red one was never saved)
      for (const c of saved) if (c.url) URL.revokeObjectURL(c.url);
      const took = new Set(saved.map((c) => c.id));
      // the words behind a file made by Attach as file are in Drafts now, and no longer the box's to give back
      releaseWords(asWords.current, took);
      setChips((cur) => leftAfter(cur, took));
      setAside(true);
    } catch (e) {
      setErr(t("stash.failed", { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      finish();
      setSending(false);
    }
  };

  // Unsent chips let go of their local copies when the composer goes; sent ones live on in the bubble. A chip handed to a
  // send that has not ended counts as sent: a box that goes first (Home opens the chat it started) must not take the
  // picture out of the bubble. If the send fails, the chips return to the draft or are released if the box already left.
  const handedOver = useRef(new Set<string>());
  const mounted = useRef(false);
  /** Whether a switch of workspace is what took this box away (the leave below), and not the person leaving its chat: a send that ends after
   *  that and does not go gives its files back for this chat in this workspace (`send`), as a box that stayed open keeps its chips. */
  const leftBySwitch = useRef(false);
  /** How many times a workspace had been shown in place of another when this box was made: a box that is left after that was made again
   *  by a switch (`Composer`), and its unsent files are kept for its chat in this workspace (the leave below). */
  const [bornEpoch] = useState(draftEpoch);
  useEffect(() => {
    mounted.current = true;
    // The ref holds one Set for the composer's whole life (only what it holds changes), so the cleanup keeps this one.
    const handed = handedOver.current;
    const validatingSet = validatingIdsRef.current;
    const pastingSet = pastingIdsRef.current;
    return () => {
      mounted.current = false;
      boxOpGenRef.current += 1;
      queuedSendRef.current = null;
      validatingSet.clear();
      pastingSet.clear();
      latest.current.forEach((c) => c.url && !handed.has(c.id) && URL.revokeObjectURL(c.url));
    };
  }, []);
  // Words put in a file by Attach as file (item 324), while that file is in the box unsent: a box's files are not kept when the
  // person leaves its chat, so leaving puts the words of every such file back as the chat's draft, in the order they were made and
  // before anything typed after them, as much of them as is left of what a draft holds (app/drafts.ts `putWordsBack`, the same
  // 20,000 characters any long paste is kept to). What was typed after them is saved first and whole: the files' words give way, not
  // the person's. A file is past a whole draft by itself, so some of its words never fit, and the box says so when the person comes
  // back (`leftOut`). There can be several: each Attach as file makes its own, and one that is sent or taken out is not among them.
  useEffect(
    () => () => {
      // A deliberate sign-out cleared this chat's draft and everything kept for it, and is what made the box again (`Composer`): nothing the
      // box held is kept, not as the draft, not for a restart and not for the next box (item 377).
      if (draftGen() !== bornGen) {
        asWords.current.clear();
        return;
      }
      // A file a send has taken is the send's, not the box's: Home opens the chat it started, and so leaves, before the send ends, and
      // `latest` still holds the file then. If the send goes, none of its words may come back as a draft, and if it does not, `send`
      // gives them back (`releaseFailed`), since by then the box and its file are gone: their words as the draft, and, when a switch of
      // workspace is what took the box, their files for the box of this chat in this workspace.
      const kept = [...asWords.current]
        .filter(([id]) => latest.current.some((c) => c.id === id) && !handedOver.current.has(id))
        .map(([, words]) => words);
      // The words of files a send is still checking (taken by it, not yet given to it) are held by nothing but this entry: they stay kept
      // for a restart until the send is given the files, or puts them back if it fails (`send`). Every other file's words go into the
      // draft below, and the draft is kept for a restart.
      const checking = [...asWords.current].filter(([id]) => handedOver.current.has(id) && !given.current.has(id)).map(([, words]) => words);
      // A switch of workspace is what made this box again (the box of a chat that belongs to a workspace is keyed by it), and the files in it
      // unsent are kept for this chat in the workspace it was opened in, which hands them to its box when the person comes back, as a box
      // that stayed open kept them before. Not the file of a send, which is the send's (one that does not go gives it back, `releaseFailed`),
      // nor one that Attach as file made, whose words come back as the draft below, nor a red chip, which was never going to be sent. Leaving
      // the chat for another is not a switch: a box's files are not kept then, as ever. A file a Set aside is still saving is the box's until
      // the save ends, so it comes back here and is also in Drafts once saved, as the words of such a file are.
      const bySwitch = draftEpoch() !== bornEpoch && !isCodingKey(bot.name);
      leftBySwitch.current = bySwitch;
      if (bySwitch) {
        const carried: File[] = [];
        for (const c of latest.current) if (c.file && !c.reason && !asWords.current.has(c.id) && !handedOver.current.has(c.id)) carried.push(c.file);
        handLoose(bot.name, carried, home);
      }
      asWords.current.clear();
      setUnsentWords(bot.name, checking, owner, home);
      // leaving mid-walk through earlier prompts (promptHistory.ts) keeps the text typed before the walk as the draft, not the prompt on
      // show; the same one write puts the files' words in front of it, so neither source is written over by the other. Words a failed
      // send handed this box (`front`) are words too: they go before the files' and give way, as those do, to what was typed. The text is
      // what the box accepted last (`nowText`), not what it drew last, so words handed to it in the task it was left in come back too.
      const { words, typed } = leaveWords(front.current, recall.current ? recall.current.draft : nowText.current, kept);
      // by the workspace this box was opened in: when a switch is what left it, the open workspace is already the other one
      if (words.length) putWordsBack(bot.name, words, typed, home);
      else if (recall.current) {
        setDraft(bot.name, typed, home);
        syncDraftLineage(bot.name, inheritedRevs.current, home, false);
        if (walkShort.current) markLeftOut(bot.name, home);
      }
      // which write the draft is now, to tell a draft written later (by another box, or by the person typing it again) from this one (`wentFrom`)
      const rev = draftRev(bot.name, home);
      for (const op of pendingOps.current) {
        if (!op.owned) continue;
        op.leftRev = rev;
        if (op.taken.trim()) {
          op.unpin();
          op.unpin = pinDraftRev(rev);
        }
      }
    },
    [bot.name, owner, home, bornEpoch, bornGen],
  );

  const overlay = useDropZone(wrap, !offline && !!onSendFiles, add);
  /** Another chat's context as one chip above the box (item 97), from a row dropped on it or picked in Bring context from…; a
   *  refusal or a chat that could not be read is said where a file's problem is. Nothing is sent. */
  const bring = async (r: ThreadRef) => {
    queuedSendRef.current = null;
    setBringing(false);
    setErr(null);
    const epoch = draftEpoch();
    const line = await bringInto(bot.name, scope, r);
    if (cleared() || !mounted.current || draftEpoch() !== epoch) return;
    if (line) setErr(line);
    ref.current?.focus();
  };
  const listBring = useCallback(
    (query: string) => {
      const ss = getSessions();
      return bringRows(store, { list: ss.getState().list, agents: ss.getState().agents, chatKey: ss.chatKey }, query, bot.name);
    },
    [store, bot.name],
  );
  const follow = useFollowUp(boxKind);

  /** Send with Enter or Cmd+Enter (`key`): while an answer runs they choose between waiting for it and adding it now. */
  const send = async (key: "enter" | "cmd" = "enter") => {
    if (
      !has ||
      offline ||
      away ||
      sending ||
      waitNote ||
      !canSend ||
      len?.over ||
      blocked ||
      filesBusy ||
      waitFiles ||
      pastingIdsRef.current.size > 0 ||
      validatingIdsRef.current.size > 0 ||
      latest.current.some((c) => c.broken || Boolean(c.reason))
    ) {
      return;
    }
    setRefusedChoice(null);
    const how = running ? whileRunning(key, steers, follow) : undefined;
    vc.sending();
    if (threadCmd && onNewThread) {
      if (good.length) return setErr(t("thread.cmdFiles"));
      edit("");
      onNewThread(threadCmd.first);
      return;
    }
    // the carried chips go first, then the text, then the folders named on their own lines (none: the text as typed)
    const body = full();
    // what this send takes from the box, to tell it from words typed while a slow send is on its way (`spend`)
    const taken = text;
    const sentDest = activeReplyDest;
    const { op, finish } = beginOp(taken);
    // What the send took leaves the box once, at the moment the send has gone, whether the caller says so (`settle`, for one that must have it
    // done before the page can leave) or the box does when the send returns: a second settling would take a repeat of the same words that the
    // person typed since.
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      try {
        if (cleared()) return;
        wentFrom(op);
        setFolders([]);
        sentCarried();
        if (sentDest) consumeReplyDestination(bot.name, home, sentDest.id);
        // Home can fail to open the chat after reporting the send. Its files belong to the bubble
        // from this point, including their preview URLs. Files added since belong to the next message.
        if (good.length && onSendFiles) {
          const took = new Set(good.map((c) => c.id));
          releaseWords(asWords.current, took);
          latest.current = leftAfter(latest.current, took);
          setChips((cur) => leftAfter(cur, took));
          for (const id of took) {
            given.current.delete(id);
            handedOver.current.delete(id);
          }
        }
      } finally {
        finish();
      }
    };
    if (!good.length || !onSendFiles) {
      let took: void | boolean | Promise<boolean | void>;
      try {
        took = onSend(body, how, key, home, settle, onlyTyped(body, taken));
        if (took instanceof Promise) {
          // a send that takes a while (Home makes a thread first) holds the box until it says whether it went
          setSending(true);
          setErr(null);
          try {
            took = await took;
          } finally {
            setSending(false);
          }
        }
      } catch (e) {
        finish();
        setErr(e instanceof Error ? e.message : String(e));
        return;
      }
      // a deliberate sign-out while it was on its way cleared the box and its chips: nothing is left of them to take out (item 377)
      if (took === false || cleared()) {
        finish();
        return;
      }
      settle();
      return;
    }
    setSending(true);
    setErr(null);
    for (const c of good) handedOver.current.add(c.id);
    // The words of the files here that Attach as file made. A box that goes while this send is on its way does not put them back as the
    // draft (the send has them, and may go), so a send that then fails has to: nothing went, and the box and its files are gone.
    const made = [...asWords.current].filter(([id]) => good.some((c) => c.id === id));
    const madeWords = made.map(([, words]) => words);
    const madeIds = new Set(made.map(([id]) => id));
    /** A file that failed either read stays red in an open box and does not come back after a switch. */
    const releaseFailed = (unreadable: ReadonlySet<string> = new Set()) => {
      if (settled) return;
      for (const c of good) {
        handedOver.current.delete(c.id);
        given.current.delete(c.id);
        if (!mounted.current && c.url) URL.revokeObjectURL(c.url);
      }
      // A deliberate sign-out since Send was pressed cleared what the box held: the send gives nothing back, to this box, to the one open
      // for the chat now, to the next one or to the draft (item 377).
      if (cleared()) return;
      // the files are the box's again, and so are their words, kept for a restart
      if (mounted.current) {
        if (unreadable.size) {
          for (const c of good) if (unreadable.has(c.id) && c.url) URL.revokeObjectURL(c.url);
          const mark = (c: Chip): Chip => unreadable.has(c.id) ? { ...c, url: null, reason: t("att.cantRead"), broken: true } : c;
          latest.current = latest.current.map(mark);
          setChips((cur) => cur.map(mark));
        }
        return keepUnsent();
      }
      // the box has gone: its entry held only this send's words, which go back below as the draft or to the box open now
      setUnsentWords(bot.name, [], owner, home);
      // When a switch of workspace is what took the box, its leave handed on none of the files this send had, as they were the send's. They
      // come back as they stay in a box that is still open: to the box open for this chat in the workspace this one was opened in now, or to
      // wait for the next, by the rules the leave gives any unsent file: not one that Attach as file made, whose words come back below, and
      // not one that can no longer be read. A box left for another chat is not a switch, and keeps no files, as ever.
      if (leftBySwitch.current) {
        const back = good.flatMap((c) => (c.file && !madeIds.has(c.id) && !unreadable.has(c.id) ? [c.file] : []));
        if (back.length && !handReturned(bot.name, back, home)) handLoose(bot.name, back, home);
      }
      if (!madeWords.length) return;
      // A box for this chat that opened again while the send was on its way read its draft before these words were in it, and does not
      // read it again (its next edit would write what it holds over them), and what it holds may be longer than a draft: so it is
      // handed the words, to put in front of what it holds (`takeWords`). With no box open they are the draft, as a box left with the
      // file unsent would leave them: in front of what was typed, which is the draft already (it is written as it changes).
      if (!handWords(bot.name, madeWords, home)) putWordsBack(bot.name, madeWords, getDraft(bot.name, home), home);
    };
    const lost = new Set<string>();
    let notified = false;
    try {
      onSendingFiles?.(true);
      notified = true;
      // Each file is asked for one byte first, so one that can no longer be read (taken off the disk since it was chosen) turns its own
      // chip red and the message waits for it to be removed, as the flow says. Nothing is sent, and no file is held whole to find out.
      await Promise.all(
        good.map(async (c) => {
          if ((await c.probe?.()) === false) lost.add(c.id);
        }),
      );
      // A deliberate sign-out while the files were checked: the message was the signed-out person's, and it does not go after it (item 377).
      if (cleared()) {
        releaseFailed();
        return;
      }
      if (lost.size) {
        releaseFailed(lost);
        return;
      }
      // From here the send holds the files, so their words leave what is kept for a restart (`keepUnsent`); a send that fails gives
      // them back (`releaseFailed`).
      for (const c of good) given.current.add(c.id);
      // only this box's own entry changes: a box for the same chat opened meanwhile keeps its words. A box that has gone keeps nothing more.
      if (mounted.current) keepUnsent();
      else setUnsentWords(bot.name, [], owner, home);
      // `taken` is what the box held when Send was pressed, so a caller that clears its own copy of the draft clears only that, not words
      // typed while the files were checked, and `home` is the workspace it was held in, which another may have replaced as the shown one
      // The sender reads lazily and may wrap the error. Record the id where the read actually fails,
      // so an attachment refused by the server still comes back when its own read succeeded.
      const outgoing = good.map((chip) => ({
        ...chip,
        read: async () => {
          try {
            return await chip.read();
          } catch (error) {
            lost.add(chip.id);
            throw error;
          }
        },
      }));
      if ((await onSendFiles(body, outgoing, how, key, taken, home, settle)) === false) {
        releaseFailed(lost);
        return;
      }
      // a deliberate sign-out while it was on its way cleared the box, its chips and its files' words: nothing is left to settle (item 377)
      if (cleared()) return;
      settle();
    } catch (e) {
      releaseFailed(lost);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      finish();
      setSending(false);
      if (notified) onSendingFiles?.(false);
    }
  };
  sendRef.current = send;
  useEffect(() => {
    if (!sendMaskedPending.current) return;
    sendMaskedPending.current = false;
    void sendRef.current("enter");
  }, [text]);
  // Flush an Enter that arrived while a paste-to-chip conversion or upfront attachment check was in flight,
  // re-checking every gate (including synchronous refs) after the render commits so invalid chips, edits, Escape, switches or sign-out never send.
  useEffect(() => {
    if (pasteBusyCount > 0 || validatingIds.size > 0 || pastingIdsRef.current.size > 0 || validatingIdsRef.current.size > 0) return;
    const queued = queuedSendRef.current;
    if (!queued) return;
    queuedSendRef.current = null;
    if (
      queued.gen !== boxOpGenRef.current ||
      draftGen() !== bornGen ||
      offline ||
      away ||
      sending ||
      waitNote ||
      !canSend ||
      len?.over ||
      blocked ||
      waitFiles ||
      !has ||
      latest.current.some((c) => c.broken || Boolean(c.reason))
    ) {
      return;
    }
    void sendRef.current(queued.key);
  }, [pasteBusyCount, validatingIds, offline, away, sending, waitNote, canSend, len?.over, blocked, waitFiles, has, bornGen]);

  // one line above the box while it holds a single `/word` or `$word`. "sigil": a bot chat's `/` is a command, a
  // skill is `$name`. "none": there is no list to pick from (a bot without skills, a bridge without skills.list),
  // so the whole name goes at the start with a slash. A chat with its agent's own menu shows that instead; a bot
  // chat's `/` menu (Hermes' commands) shows instead only while it is open, so `/pl` with no command left still
  // says skills take `$`.
  const lead = commands || cmdOpen ? undefined : /^([/$])[\w-]*$/.exec(text)?.[1];
  const hint: "sigil" | "none" | null = !lead
    ? null
    : !skillsOn
      ? lead === "/" ? "none" : null
      : !skills
        ? null // the list is being read
        : !skills.length
          ? "none"
          : lead === "/" ? "sigil" : null;
  const showStop = running && !has;
  // the suggestion shows only in an empty box that is not waiting on anything else: no text, file, folder, reply or running turn
  const ghost = suggestion && !text && !has && !offline && !reply && !replyDest && !running && !sending ? suggestion : null;

  /** Clear the active reply destination chip, restoring the previous destination and keeping focus in the composer. */
  const clearReplyDest = () => {
    // Move focus to the textarea before removing the focused chip button so focus never drops to document.body.
    ref.current?.focus();
    const res = clearReplyDestination(bot.name, home);
    if (res?.cleared.previousReply && !res.restored && !reply && !cleared() && shopOf(home) === shopOf()) {
      store.setReplyTo(res.cleared.previousReply, bot.name);
    }
  };
  /** Clear a `./chat` / `./thread` destination chip: strip only the leading command prefix and at most one space without trimming user text. */
  const clearNewThreadDest = () => {
    if (!threadCmd) return;
    ref.current?.focus();
    const after = text.slice(threadCmd.end);
    const rest = after.startsWith(" ") ? after.slice(1) : after;
    placeCaret.current = rest.length;
    edit(rest);
  };

  // the parts of the row: the +, the text field and Send (or Stop); `rows` puts the field above the others
  const attachEl = (onSendFiles || onFolder || !!mentions || actions) && (
    <AttachButton
      disabled={offline || sending}
      onFiles={onSendFiles ? add : undefined}
      plugins={pluginsOn ? readPlugins : undefined}
      onPlugin={addPlugin}
      onManage={() => store.openPlugins(bot.name)}
      onFolder={onFolder ? () => void addFolder() : undefined}
      onMention={mentions ? addMention : undefined}
      onSkills={skillsOn ? addSkill : undefined}
      readSkills={skillsOn ? readSkills : undefined}
      onActions={actions ? openActions : undefined}
      onBring={offline ? undefined : () => setBringing(true)}
    />
  );
  const fieldEl = (
    <div className="cm-field">
      <div className="cm-mirror" ref={mirror} aria-hidden="true" data-testid="composer-mirror">
        {tokens.length || picking ? mirrorText(text, tokens, picking && frag ? frag.start : null, anchor) : null}
      </div>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        disabled={offline}
        placeholder={
          offline
            ? (offlineText ?? t("cmp.offline", { bot: bot.display_name }))
            : ghost
              ? ghost
              : threadCmd
                ? t("cmp.newThreadDest", { bot: bot.display_name })
                : replyDest
                  ? t("cmp.replyDestPlaceholder", { place: replyDest.destination })
                  : reply
                    ? t("cmp.replyThere", { bot: bot.display_name })
                    : asking
                      ? t("cmp.asking")
                      : (placeholderText ?? t("cmp.message", { bot: bot.display_name }))
        }
        aria-label={labelText ?? t("cmp.message", { bot: bot.display_name })}
        // near the limit the field is described by the count in words (the counter beside Send is drawn for the eye only)
        aria-describedby={len?.near ? countId : undefined}
        data-testid="composer"
        onChange={(e) => {
          vc.typed();
          edit(e.target.value);
          trackCaret(e.target);
        }}
        onSelect={(e) => {
          pendingCut.current = null;
          trackCaret(e.currentTarget);
        }}
        onScroll={syncMirror}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          pendingCut.current = null;
          setFocused(false);
        }}
        onPaste={(e) => {
          const { text: pastedText, fromHtml, emptyHtml } = extractPastePlainText(e.clipboardData);
          if (pastedText) {
            const match = detectPastedApiKey(pastedText);
            if (match.detected) {
              e.preventDefault();
              queuedSendRef.current = null;
              const start = e.currentTarget.selectionStart ?? text.length;
              const end = e.currentTarget.selectionEnd ?? start;
              setPastedKeyGuard({ masked: match.maskedText, start, end });
              return;
            }
          }
          const files = [...(e.clipboardData?.files ?? [])];
          if (files.length && onSendFiles) {
            e.preventDefault();
            add(files);
            return;
          }
          // Empty or whitespace-only rich HTML paste with no text/plain: ignore cleanly so no stray blank text or empty chip lands.
          if (emptyHtml) {
            e.preventDefault();
            return;
          }
          if (!pastedText) return;
          const start = e.currentTarget.selectionStart ?? nowText.current.length;
          const end = e.currentTarget.selectionEnd ?? start;
          const currentText = nowText.current;
          const projected = `${currentText.slice(0, start)}${pastedText}${currentText.slice(end)}`;
          const pastedChars = onSendFiles && !offline && !sending && pastedText.trim() ? fileChars(pastedText) : 0;
          if (onSendFiles && !offline && !sending && shouldAutoCollapsePaste(pastedText, projected, maxChars, pastedChars)) {
            const kind = effectiveRuntime();
            const goingCount = latest.current.filter((c) => !c.reason).length;
            const byteSize = new TextEncoder().encode(pastedText).byteLength;
            const refusal = pasteCollapseRefusal(kind, { going: goingCount, byteSize, chars: pastedChars });
            if (refusal) {
              // Keep all pasted characters inline when connection limits cannot hold another file chip, and show why.
              queuedSendRef.current = null;
              setErr(refusal);
              if (fromHtml) {
                e.preventDefault();
                placeCaret.current = start + pastedText.length;
                edit(projected);
              }
              return;
            }
            e.preventDefault();
            queuedSendRef.current = null;
            const chipName = nextPastedChipName(latest.current.map((c) => c.name));
            const file = new File([pastedText], chipName, { type: "text/plain", lastModified: Date.now() });
            const [chip] = chipsFor([file], goingCount);
            if (start !== end) {
              const keptText = `${currentText.slice(0, start)}${currentText.slice(end)}`;
              placeCaret.current = start;
              edit(keptText);
            }
            for (const id of asWords.current.keys()) if (!latest.current.some((c) => c.id === id)) asWords.current.delete(id);
            asWords.current.set(chip.id, pastedText);
            setErr(null);
            latest.current = [...latest.current, chip];
            setChips((cur) => [...cur, chip]);
            say(t("paste.collapsed", { name: chipName }));
            const gen = boxOpGenRef.current;
            const epoch = draftEpoch();
            pastingIdsRef.current.add(chip.id);
            setPasteBusyCount(pastingIdsRef.current.size);
            runUpfrontInspection([{ chip, file, verifyRead: true }], () => {
              if (gen !== boxOpGenRef.current || !mounted.current || draftGen() !== bornGen || (!isCodingChat && draftEpoch() !== epoch)) return;
              if (pastingIdsRef.current.delete(chip.id)) {
                setPasteBusyCount(pastingIdsRef.current.size);
              }
            });
            return;
          }
          // Rich HTML-only paste (empty text/plain): insert the safely stripped plain text at the caret/selection.
          if (fromHtml) {
            e.preventDefault();
            placeCaret.current = start + pastedText.length;
            edit(projected);
          }
        }}
        onDrop={(e) => {
          const droppedText = typeof e.dataTransfer?.getData === "function" ? e.dataTransfer.getData("text/plain") : "";
          if (droppedText) {
            const match = detectPastedApiKey(droppedText);
            if (match.detected) {
              e.preventDefault();
              e.stopPropagation();
              const start = e.currentTarget.selectionStart ?? text.length;
              const end = e.currentTarget.selectionEnd ?? start;
              setPastedKeyGuard({ masked: match.maskedText, start, end });
            }
          }
        }}
        onKeyDown={(e) => {
          const composing = imeComposing(e);
          // Cmd+S puts the draft aside (never the browser's Save, which would save the page)
          if (stashKey(e)) {
            e.preventDefault();
            void putAside();
            return;
          }
          // Tab takes the suggestion into the box, where it is the person's own text to edit and send; nothing is sent
          if (ghost && e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !composing) {
            e.preventDefault();
            placeCaret.current = ghost.length;
            edit(ghost);
            onSuggestionTaken?.();
            return;
          }
          if (threadPicking && !composing) {
            // Enter or Tab puts the first fitting name in (`./chat `); Enter on a finished `./chat` or `./thread` sends (a new empty chat)
            if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !isWholeCommand(tFrag ?? ""))) && !e.shiftKey) {
              e.preventDefault();
              pickThread();
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setTDismissed(text);
              return;
            }
          }
          if (mentioning && !composing) {
            const n = mItems.length;
            if (offer) {
              // Resume everyone first, then Mention anyway; Esc goes back to the list
              if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Tab") {
                e.preventDefault();
                setOffer({ ...offer, at: offer.at === 0 ? 1 : 0 });
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void answerOffer(offer.at === 0 ? "resume" : "anyway");
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                resuming.current = null;
                setOffer(null);
                return;
              }
            }
            if (n === 0) {
              // only the add row is shown
              if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
                e.preventDefault();
                addMember();
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMDismissed(mKey);
                return;
              }
            }
            if (n > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setMActive((mAt + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              return;
            }
            if (n > 0 && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
              e.preventDefault();
              pickMention(mItems[mAt]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setMDismissed(mKey);
              return;
            }
          }
          if (cmdOpen && cmd && !composing) {
            const n = cmd.shown.length;
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
              e.preventDefault();
              setCmdActive((cmdAt + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
              return;
            }
            if (e.key === "Tab" && n) {
              e.preventDefault();
              pickCommand(cmd.shown[cmdAt]);
              return;
            }
            // Enter takes the highlighted command unless the text already names it exactly, or (a bot chat, whose
            // menu lists Hermes' commands only) names one of the bot's skills the Hermes way: then it is sent
            const named = text === `${cmd.shown[cmdAt].prefix}${cmd.shown[cmdAt].name}` || (!commands && names.includes(text.slice(1)));
            if (e.key === "Enter" && !e.shiftKey && n && !named) {
              e.preventDefault();
              pickCommand(cmd.shown[cmdAt]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setCmdDismissed(cqKey);
              setForced(false);
              return;
            }
          }
          if (picking && !composing) {
            const n = items.length;
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
              e.preventDefault();
              setActive(e.key === "ArrowDown" ? (at + 1) % n : at <= 0 ? n - 1 : at - 1);
              return;
            }
            // with no row chosen Enter is not for the list (it sends); Tab still completes to the first row
            const row = at >= 0 ? at : e.key === "Tab" ? 0 : -1;
            if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && row >= 0 && items[row]) {
              e.preventDefault();
              pick(items[row]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault(); // the picker takes Esc, not the running answer
              setDismissed(fragKey);
              return;
            }
          }
          // shell-like history: an arrow with no line left to move to recalls what the person sent before, in this chat
          // or any other (chat/box/promptLog.ts); Alt+arrow recalls from any line, so a multi-line draft need not be
          // walked to its edge first
          const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
          const alt = e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey;
          if ((e.key === "ArrowUp" || e.key === "ArrowDown") && (plain || alt) && !composing && !threadPicking && !cmdOpen && !picking) {
            const el = e.currentTarget;
            // a walk keeps the list it began with; with nothing sent anywhere the list is empty and the arrow moves the caret as usual
            const list = recall.current ? walked.current : (walked.current = walkable(history, promptLog()));
            const step =
              e.key === "ArrowUp"
                ? alt || onFirstLine(text, el.selectionStart) ? older(list, recall.current, text) : null
                : alt || onLastLine(text, el.selectionEnd) ? newer(list, recall.current) : null;
            if (step) {
              e.preventDefault();
              showRecalled(el, step);
              return;
            }
          }
          if (e.key === "Escape" && queuedSendRef.current && !composing) {
            e.preventDefault();
            queuedSendRef.current = null;
            return;
          }
          if (e.key === "Enter" && !e.shiftKey && !composing) {
            e.preventDefault();
            const key = sendKey(e) ?? "enter";
            // Queue Enter cleanly while paste collapse or upfront attachment inspection is running so nothing sends empty or partial.
            if (pastingIdsRef.current.size > 0 || validatingIdsRef.current.size > 0) {
              queuedSendRef.current = { key, gen: boxOpGenRef.current };
              return;
            }
            // Cmd+Enter does the other of wait and add now while an answer runs; any other Enter is a plain send
            void send(key);
          } else if (e.key === "Backspace" && !text && (replyDest || reply)) {
            e.preventDefault();
            if (replyDest) clearReplyDest();
            else onClearReply?.();
          }
        }}
      />
    </div>
  );
  const num = (n: number) => n.toLocaleString(locale());
  const overConnectedFileCap = Boolean(len?.over && attachRuntime === "http" && fileChars(text) > CONNECTED_MAX_TEXT_CHARS);
  const showTooLongMax = len?.over && maxChars && !(overConnectedFileCap && redLine) ? maxChars : null;
  const sendDisabled = !has || offline || !!away || sending || !!waitNote || !canSend || !!len?.over || !!blocked || filesBusy || waitFiles;
  const sendDescribedBy = [
    filesBusy && !sending ? checkingId : null,
    redLine ? errId : null,
    showTooLongMax !== null ? tooLongId : null,
  ]
    .filter(Boolean)
    .join(" ");
  const sendBlockedTitle =
    filesBusy && !sending
      ? t("att.checking")
      : redLine ??
        (len?.over && maxChars
          ? overConnectedFileCap
            ? t("cmp.asFileLong", { max: num(CONNECTED_MAX_TEXT_CHARS) })
            : t("cmp.tooLong", { max: num(maxChars) })
          : waitNote ?? null);
  const buttonEl = action ? (
    action
  ) : showStop ? (
    <button type="button" className="send stop" aria-label={t("cmp.stop")} title={t("cmp.stop")} onClick={onStop} data-testid="stop">
      <StopIcon />
    </button>
  ) : (
    <button
      type="button"
      className="send"
      aria-label={t("cmp.send")}
      aria-describedby={sendDisabled && sendDescribedBy ? sendDescribedBy : undefined}
      title={sendDisabled && sendBlockedTitle ? sendBlockedTitle : (sendTitle ?? t("cmp.send"))}
      disabled={sendDisabled}
      onClick={() => void send()}
      data-testid="send"
    >
      <ArrowUp />
    </button>
  );
  // the flow's counter, from 90% of the limit: "18,000 / 20,000" beside Send, red past the limit; a screen reader hears the
  // same count in words with the field (its aria-describedby)
  const countEl = len?.near && maxChars && (
    <>
      <span className={`bx-count${len.over ? " over" : ""}`} aria-hidden="true" data-testid="composer-count">
        {t("cmp.count", { n: num(len.n), max: num(maxChars) })}
      </span>
      <span id={countId} className="vh">
        {t("cmp.countSay", { n: num(len.n), max: num(maxChars) })}
      </span>
    </>
  );
  /** Attach as file: the words past the limit go as a text file among the box's chips, and the box is empty for a line about
   *  it. Until that file is sent its words are still this chat's: leaving the chat puts them back as its draft (above). */
  const asFile = () => {
    // A send on its way owns the words in the box (it took them when it was pressed), so they are not made into a file: the file would
    // hold the sent words again and the next send would carry them twice (CodeRabbit, 5 Dec 2026). Typing and pasting stay open.
    if (sending || filesBusy) return;
    // The files already in the box are counted from `latest`, which `add` keeps ahead of the render: a file added in the task before this
    // press has not drawn yet, and counted from the last draw the box would make a twenty-first.
    const going = latest.current.filter((c) => !c.reason).length;
    const fileName = nextManualTextFileName(latest.current.map((c) => c.name));
    const [chip] = chipsFor([new File([text], fileName, { type: "text/plain" })], going);
    // A refusal is said in a sentence that says why and what to do (item 324b), not in the chip's two words. On Connected a message takes
    // one file of at most 20,000 characters, so a box that holds a file already, or words longer than that, makes nothing there either.
    // The file holds the box's text whole, so its length is counted whole, as the runtime counts a file (chat.ts `attach`).
    const tooMany = going >= MAX_FILES;
    const refusal = asFileRefusal(effectiveRuntime(), { tooMany, tooBig: !!chip.reason && !tooMany, others: going, chars: fileChars(text) }, MAX_FILES);
    if (refusal) {
      const vars =
        typeof refusal.vars.max === "number" && refusal.vars.max >= 1_000
          ? { ...refusal.vars, max: num(refusal.vars.max) }
          : refusal.vars;
      setErr(t(refusal.key, vars));
      ref.current?.focus();
      return;
    }
    // a file that was sent since is no longer in the box, and its words need no keeping
    for (const id of asWords.current.keys()) if (!latest.current.some((c) => c.id === id)) asWords.current.delete(id);
    asWords.current.set(chip.id, text);
    setErr(null);
    // ahead of the render, as `add` does, so a file added or made in this same task counts this one
    latest.current = [...latest.current, chip];
    setChips((cur) => [...cur, chip]);
    edit("");
    ref.current?.focus();
  };
  // the flow's Offline and Server trouble chips, once there is something to keep: the box's words stay as this chat's draft,
  // and Send waits until the connection or server recovers. Omit role="status" for server trouble so the screen's top Banner
  // remains the single polite live announcement when a draft is present.
  const awayEl = (away === "offline" || away === "trouble") && has && (
    <span className="bx-away" role={away === "offline" ? "status" : undefined} data-testid="composer-away">
      {t(away === "trouble" ? "cmp.trouble" : "cmp.away")}
    </span>
  );

  // the controls in the box's row read and write the draft through this (chat/box/boxDraft.ts): the effort card's
  // Ultrathink row puts its visible line into the text, as a person's own edit would
  // A new object each render is fine here: the controls that read it re-render with this box in any case, and `edit` is a new function each render too.
  const row = (part: ReactNode) =>
    // oxlint-disable-next-line react/jsx-no-constructed-context-values
    part ? <BoxDraftContext.Provider value={{ text, set: edit, refused: setRefusedChoice }}>{part}</BoxDraftContext.Provider> : null;
  const toolsEl = row(tools);
  const toolsEndEl = row(toolsEnd);

  const composer = (
    <div
      className="cw"
      ref={wrap}
      // Esc stops the microphone or voice mode before it stops a running answer (app/shortcuts.ts skips a key taken here)
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !imeComposing(e) && vc.escape()) e.preventDefault();
      }}
    >
      {overlay}
      {/* The toasts rise just above the box, centred on the column: the kit's shelf is fixed at the window's bottom centre, which is
          on the box's own buttons here. The shelf stays mounted so a screen reader hears each note as it is added. */}
      <div className="cmp-toasts">
        <ToastShelf notes={toasts.notes} onGone={toasts.gone} inline testId="composer-toasts" />
      </div>
      <SelectionNote chatKey={bot.name} scope={scope} box={wrap} onDone={() => ref.current?.focus()} />
      {threadPicking && <ThreadPicker bot={bot.display_name} commands={commandsFor(tFrag ?? "")} onPick={pickThread} popRef={tPop} />}
      {picking && <SkillPicker items={items} active={at} onPick={pick} onHover={setActive} popRef={pop} />}
      {cmdOpen && cmd && <CommandPicker items={cmd.shown} more={cmd.total - cmd.shown.length} active={cmdAt} onPick={pickCommand} onHover={setCmdActive} popRef={cmdPop} />}
      {bringing && <BringPicker rows={listBring} onPick={(r) => void bring(r)} onClose={() => (setBringing(false), ref.current?.focus())} />}
      {mentioning && <MentionPicker items={mItems} active={mAt} onPick={pickMention} onHover={setMActive} onAdd={addRow ? addMember : undefined} offer={offer} onOffer={(c) => void answerOffer(c)} />}
      {hint && (
        <div className="hint" role="note" data-testid="skill-hint" data-kind={hint}>
          <span className="hint-k">{hint === "sigil" ? "$skill" : "/skill"}</span>{" "}
          {hint === "sigil"
            ? tx("cmp.skillSigil", { example: <code>$plan</code>, bot: bot.display_name })
            : tx("cmp.skillHint", { example: <code>/plan</code>, bot: bot.display_name })}
        </div>
      )}
      {vc.above}
      <div
        className={`composer${has ? " has" : ""}${rows ? " bx-rows" : ""}${dropOn ? " drop-ctx" : ""}`}
        data-testid="composer-box"
        // a side-menu, History or lane row dragged onto the box brings that chat's context (item 97)
        onDragOver={(e) => {
          if (offline || ![...e.dataTransfer.types].includes(THREAD_DRAG)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setDropOn(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(false);
        }}
        onDrop={(e) => {
          const r = readRef(e.dataTransfer.getData(THREAD_DRAG));
          setDropOn(false);
          if (!r) return;
          e.preventDefault();
          void bring(r);
        }}
      >
        {dropOn && (
          <div className="bx-drop-ctx" aria-hidden="true">
            {t("carry.drop")}
          </div>
        )}
        <Chips chips={chips} onRemove={remove} onEmpty={() => ref.current?.focus()} reading={sending || filesBusy} />
        {filesBusy && !sending && (
          <div id={checkingId} className="att-note" role="status" data-testid="attach-checking">
            {t("att.checking")}
          </div>
        )}
        <FolderChips folders={folders} onRemove={removeFolder} />
        {refused && <FolderPermission folder={folderLabel(refused)} />}
        <CarriedChips chatKey={bot.name} list={carried} scope={scope} onRemoved={() => ref.current?.focus()} />
        {attachRuntime === "http" && holdsPictureOrPdf(chips) && (
          // Buddy's one masker reads text: a key or a card number written in a picture or a PDF is not hidden (docs/buddy-files.md)
          <div className="att-note" data-testid="attach-note">
            {t("att.maskNote")}
          </div>
        )}
        {redLine && (
          <div id={errId} className="att-err" role="alert" data-testid="attach-error">
            {redLine}
          </div>
        )}
        {reply && (
          <span className="reply-chip" data-testid="reply-chip" data-session={reply.session_id}>
            <SourceIcon source={reply.source} size={12} />
            <span className="rc-t">
              {reply.place} <span className="rc-k">· {reply.kind}</span>
            </span>
            <button
              type="button"
              className="rc-x"
              aria-label={t("cmp.removeReply")}
              title={t("cmp.remove")}
              onClick={() => {
                // Move focus to the textarea before removing the chip so focus never drops to document.body.
                ref.current?.focus();
                onClearReply?.();
              }}
              data-testid="reply-chip-remove"
            >
              <CloseIcon />
            </button>
          </span>
        )}
        {threadCmd ? (
          <span
            className="reply-dest-chip"
            data-testid="reply-dest-chip"
            data-kind="new-thread"
            data-target={bot.name}
          >
            <NewThreadIcon />
            <span className="rc-t">
              <span className="rc-place">{t("cmp.newThreadDest", { bot: bot.display_name })}</span>
            </span>
            <button
              type="button"
              className="rc-x"
              aria-label={t("cmp.removeDest", { place: t("cmp.newThreadDest", { bot: bot.display_name }) })}
              title={t("cmp.remove")}
              onClick={clearNewThreadDest}
              data-testid="reply-dest-remove"
            >
              <CloseIcon />
            </button>
          </span>
        ) : replyDest ? (
          <span
            className="reply-dest-chip"
            data-testid="reply-dest-chip"
            data-kind={replyDest.kind}
            data-target={replyDest.targetChat}
          >
            <Icon name="message" />
            <span className="rc-t">
              <span className="rc-place">{t("cmp.replyDest", { place: replyDest.destination })}</span>
              {replyDest.excerpt && (
                <span className="rc-excerpt" title={replyDest.excerpt} data-testid="reply-dest-excerpt">
                  · “{replyDest.excerpt}”
                </span>
              )}
            </span>
            <button
              type="button"
              className="rc-x"
              aria-label={t("cmp.removeDest", { place: replyDest.destination })}
              title={t("cmp.remove")}
              onClick={clearReplyDest}
              data-testid="reply-dest-remove"
            >
              <CloseIcon />
            </button>
          </span>
        ) : null}
        {rows ? (
          <>
            {fieldEl}
            <div className="composer-row bx-row">
              {attachEl}
              {toolsEl}
              {awayEl}
              <span className="bx-gap" />
              {/* before the controls at the row's end, so a count that comes and goes moves nothing under the pointer */}
              {countEl}
              {toolsEndEl}
              {vc.buttons}
              {buttonEl}
            </div>
          </>
        ) : (
          <div className="composer-row">
            {attachEl}
            {fieldEl}
            {toolsEl}
            {awayEl}
            {countEl}
            {toolsEndEl}
            {vc.buttons}
            {buttonEl}
          </div>
        )}
      </div>
      {ghost && (
        <div className="cmp-sugg" role="note" data-testid="suggest-hint">
          {t("suggest.hint")}
        </div>
      )}
      {heldNote && has && (
        <div className="cmp-held" role="note" data-testid="composer-held">
          {heldNote}
        </div>
      )}
      {/* The account is at its limit: Enter still sends now, and one button keeps the words to send at the reset. A
          message with files cannot wait (its copies are the session's), so the line only says when the limit lifts. */}
      {limit && has && !running && !offline && !action && (
        <div className="cmp-keys cmp-later" role="note" data-testid="composer-limit">
          <span>{t(good.length ? "later.limitFiles" : "later.limit", { when: limit.until })}</span>
          {!good.length && (
            <button
              type="button"
              className="card-btn"
              onClick={() => {
                const queuedDest = activeReplyDest;
                if (!limit.onWait(full())) return;
                edit("");
                setFolders([]);
                sentCarried();
                if (queuedDest) consumeReplyDestination(bot.name, home, queuedDest.id);
              }}
              data-testid="composer-wait"
            >
              {t("later.sendAt", { when: limit.until })}
            </button>
          )}
        </div>
      )}
      {/* Past the limit (a paste): Send waits, and the words can go as a file where the chat takes files (item 324). */}
      {showTooLongMax !== null && (
        <div id={tooLongId} className="cmp-keys cmp-later cmp-long" role={redLine ? undefined : "alert"} data-testid="composer-too-long">
          <span>
            {overConnectedFileCap
              ? t("cmp.asFileLong", { max: num(CONNECTED_MAX_TEXT_CHARS) })
              : t("cmp.tooLong", { max: num(showTooLongMax) })}
          </span>
          {onSendFiles && wordsAsFile() && !overConnectedFileCap && (
            <button type="button" className="card-btn" onClick={asFile} disabled={sending || filesBusy} data-testid="composer-as-file">
              {t("cmp.asFile")}
            </button>
          )}
        </div>
      )}
      {pastedKeyGuard !== null && (
        <KeyPasteGuard
          maskedText={pastedKeyGuard.masked}
          onOpenKeyBox={() => store.openSettings("ai")}
          onInsertHidden={(masked) => {
            const { start, end } = pastedKeyGuard;
            const s = Math.max(0, Math.min(start, text.length));
            const e = Math.max(s, Math.min(end, text.length));
            const next = `${text.slice(0, s)}${masked}${text.slice(e)}`;
            const sendNow =
              !offline &&
              !away &&
              !sending &&
              !waitNote &&
              canSend &&
              !blocked &&
              !filesBusy &&
              !waitFiles &&
              next.trim().length > 0 &&
              (!maxChars || next.length <= maxChars);
            if (sendNow) sendMaskedPending.current = true;
            edit(next);
            requestAnimationFrame(() => ref.current?.focus());
          }}
          onDismiss={() => {
            setPastedKeyGuard(null);
            requestAnimationFrame(() => ref.current?.focus());
          }}
        />
      )}
      {waitNote && (
        <div className="cmp-keys" role="note" data-testid="composer-lane-wait">
          {waitNote}
        </div>
      )}
      {aside && (
        <div className="cmp-keys" role="status" data-testid="composer-stashed">
          {t("stash.put")}
        </div>
      )}
      {/* Some words did not fit when this draft was put back or adopted. Say so as the person comes back, in an
          alert so a screen reader hears it with the box it opens in, and kept until they change the draft. */}
      {leftOut && (
        <div className="cmp-keys" role="alert" data-testid="composer-left-out">
          {t("cmp.leftOut")}
        </div>
      )}
      {/* While an answer runs, name target/option + non-interrupting effect and show configured Enter / Cmd+Enter keys (item 95, UX E08 #1122). */}
      {running && has && !action && !offline && (() => {
        const plan = followUpPlan({ target: bot.display_name, compareOption, steers, pref: follow });
        return (
          <>
            <div
              className="cmp-keys cmp-followup-target"
              role="note"
              data-testid="composer-followup-target"
              data-target={bot.display_name}
              data-compare-option={plan.compareOption ?? undefined}
              data-enter-mode={plan.enterMode}
            >
              {plan.caption}
            </div>
            <div className="cmp-keys" role="note" data-testid="composer-keys" data-steers={steers ? "true" : "false"}>
              {keysCaption(steers, bot.display_name, follow)}
            </div>
          </>
        );
      })()}
      {foot}
    </div>
  );
  return (
    <>
      {routeStatus?.(good.length > 0 || folders.length > 0)}
      {composer}
    </>
  );
}
