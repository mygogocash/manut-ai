import { beginMachineInput, clearMachineInputs, inputKey, machineUpdateHeld } from "../remote/updateGate";
// The store: the state, its actions and the bridge, as one object a view subscribes to. Split out of store.ts
// (item 125d), which keeps the app's one store and re-exports every name here.
import { recordError } from "../report/errors";
import { changes } from "../lib/changes";
import { memberName } from "../lib/lead";
import { errText } from "../lib/errText";
import { bareText } from "../chat/box/carry";
import { SESSIONS_ENTRY } from "../sessions/entry";
import { teamKey, teamLasts, type RuntimeAdapter } from "../runtime";
import { factTextRefusal, type MemoryFact } from "../runtime/memory";
import { isUnsentError, OpError, UNCONFIRMED } from "../runtime/opError";
import { remainingJobsText } from "../chat/remainingJobsCopy";
import {
  clearPendingRemainingJobs,
  getPendingRemainingJobs,
  pinUnconfirmedRemainingJob,
  remainingItemKey,
  removeRemainingJobItem,
  setPendingRemainingJobs,
} from "../chat/remainingJobs";
import { workspaceNameOf } from "../runtime/workspace";
import type { ActivityEvent, Job, JobNextAct, JobRow, OlderState, TeamState } from "../runtime/mission";
import type { NewRoutine, RoutineLastRun, RoutineProposal, RoutineRow } from "../runtime/routines";
import { heldFiles, promptText } from "../chat/parts/attachFiles";
import { dropRetryFilesForChat, dropRetryFilesForWorkspace, forgetRetryFiles, keepRetryFiles } from "../chat/parts/retryFiles";
import { findTokens, toWire } from "../chat/parts/skillTokens";
import { forBots, type ResumeSnap } from "../app/resume";
import { cutDraft } from "../app/draftCut";
import { getDraft, moveDraft, putWordsBack, setDraft, unsentWordsOf } from "../app/drafts";
import { requestNewChat } from "../app/newChat";
import { draftGen, draftShop, setDraftShop, shopOf } from "../app/draftScope";
import { durableThreadId, isPreparedThreadId, recordDurableThread } from "../app/durableThreads";
import { isThreadPendingDelete, notifyBeforeShopSwitch, notifyThreadGone } from "../threads/pendingDelete";
import {
  armChatgptOffer,
  clearChatgptAutoOfferOnScopeChange,
  clearLocalPendingExplicitDismissal,
  computePendingAnchor,
  confirmLocalSendDelivered,
  demotePendingExplicitToHeld,
  discardLatestPendingAttempt,
  hasCompletedChatResult,
  isEphemeralMessageId,
  isLocalPendingMatchedOrBound,
  promoteHeldExplicitDismissalToPending,
  reconcileExplicitChatgptOfferId,
  reconcilePendingExplicitChatgptOffers,
  recordLiveChatResult,
} from "../chatgpt/offer";
import { followUp as savedFollowUp, type FollowUp } from "../chat/box/keys";
import { mayPick } from "../chat/box/buddySkip";
import { moveInSidebar } from "./order";
import { LANG_KEY, switchLang, t as tr, type Lang } from "../i18n";
import { FIRST_RUN_ASK_KEY, FIRST_RUN_RESUME_KEY, flowReduce, ONBOARDED_KEY, problemsOf, startFlow, unanswered, type FlowEvent } from "../onboarding/flow";
import { cleanShop, SHOP_KEY, type Channel, type Does, type ShopProfile } from "../onboarding/shop";
import { helpedShop } from "../lib/shops";
import { firstRunAskFact } from "../pages/firstHello";
import { isBridgeError } from "../lib/protocol";
import type {
  LinkPlaces,
  ApprovalChoice,
  Bot,
  BotReady,
  BridgeEvent,
  ChatOpenResult,
  ClarifyAnswers,
  FolderOpenResult,
  FolderResumeResult,
  ModelCurrent,
  BotInfo,
  TerminalRun,
  Worktree,
  UsageProvider,
  WorktreeDiff,
  MediaFile,
  AttachResult,
  AccountCli,
  AccountGroup,
  Skill,
  SlashCommand,
  CatalogResult,
  InspectResult,
  OpMap,
  PluginRow,
  Msg,
} from "../lib/protocol";
import { answersSummary, givenRow, hydratedLocalPairs } from "./helpers";
import type { AgentRunSummary, CliAgent, NodePr, RunDetail } from "../lib/runs";
import { firstWords, threadEvent, threadKey, type ThreadOps, type ThreadRow } from "../threads/types";
import {
  isMenuPage,
  type PanelTabId,
  type MessageItem,
  type SentFile,
  type OutFile,
  type ThreadRouteItem,
  type Chat,
  type ReplyChip,
  type Theme,
  type Look,
  type MenuPage,
  type AppState,
  type CanvasRef,
  type Ui,
} from "./types";
import { PENDING_TURN_MS, STEER_REFUSED } from "./activity";
import { savedLook, ROSTER_KEY, seedRoster, saveList, writeStored, readStored, removeStored, initialState, FACES_KEY } from "./prefs";
import type { FacePick } from "@manut/faces";
import { isCodingKey } from "./chatKeys";
import { setChatRoute, chatRoute, folderKey, isSessionChat, chatTarget } from "./chatRoutes";
import { editBack, isChatActiveForFollowUp, queueReady, mustHold } from "./queue";
import { selectSidebarBots, selectUnlisted, shopName } from "./selectors";
import { homeBot } from "../sidebar/menu";
import { reduce, type Action } from "./reducer";
import { AddRaced, AddUnsure, settledAdd, settledAddWithId } from "./teamAdd";
import { createNavigation } from "./navigation";
import { askDisplay } from "../windows/askDisplay";
import { bringChatForward, bringSessionForward, returnBeforeScopeChange, sessionAwayAnywhere } from "../windows/holder";

// ---- store ----------------------------------------------------------------------------------

/** What an answer to an ask came to at the runtime: taken, or not, with the runtime's own word for why when it gave one. */
export type AnswerRun = { readonly ok: true } | { readonly ok: false; readonly code?: string };
/** What a Change came to at the runtime: the ask waits at `revision` in the runtime's words, or why not (`unknown` when no reply came). */
export type ReviseRun = { readonly ok: true; readonly revision: number } | { readonly ok: false; readonly code?: string };
/** What an Ask again came to: the new ask's id, or why not (`unknown` when no reply came). */
export type AskAgainRun = { readonly ok: true; readonly requestId: string } | { readonly ok: false; readonly code?: string };

/** The runtime's refusals that are known to have changed nothing: a Change or an Ask again refused with one of these was not made. */
const REFUSED_UNCHANGED = new Set(["changed", "already_decided", "not_found", "bad_request", "busy", "not_offered", "not_yet", "unknown_op", "offline", "paused", "expired", "superseded", "withdrawn"]);

/** A failed Change or Ask again's code: the runtime's word when it is a refusal that changed nothing, and `unknown` for anything
 *  else (no reply, a dropped connection, an error with no code), since the change may have been made. */
const runCode = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && REFUSED_UNCHANGED.has(code) ? code : "unknown";
};

/** Result of answering Manut's one-time in-chat follow-up for skipped first-run questions (item 329b). */
export type FirstRunAskResult =
  | { readonly ok: true; readonly shop: ShopProfile; readonly remembered: boolean }
  | { readonly ok: false; readonly error: "empty" | "busy" | "storage" };

/** A change to the choices in a chat's box (item 80): the model, the effort and the approval level, each as the agent listed it. */
export type BoxChange = { model?: string; effort?: string; approval?: string };

/** What became of a message handed to the runtime: null when it went, or waits its turn in its chat, else what went wrong (`error`), in the
 *  runtime's own words. `unsure`: its answer was lost or could not be read, so it may have been taken all the same (item 383c3b); `error` says
 *  that whole, and nobody says before it that the message did not go. The words stand in that chat either way, with their own way to go again
 *  there (chat/parts/Bubble.tsx), so whoever sent it must not keep them to be sent a second time. */
export type Refusal = { readonly error: string; readonly unsure?: true } | null;

export interface Actions {
  init(): Promise<void>;
  /** Revisit a place opened in this run. Only the view moves; no bridge operation or queued message runs. */
  navigateHistory(step: -1 | 1): void;
  selectBot(bot: string, behind?: boolean): Promise<void>;
  /** Sends to the main chat; a "Reply there" chip goes along as `reply_to` and is then cleared. Skill tokens
   *  (`$name`) go out hoisted to the front as `/name`; the bubble keeps the text as typed. While a turn runs, `how`
   *  says whether it waits for the turn or is steered in (chat/box/keys.ts; absent: Settings' choice). `mayGive`: a person typed these words
   *  for Manut and sent them, so Manut may give what they ask for to a member of the team (`chat.send`'s `may_give`, item 383c3c). A box that
   *  sends a person's words says so. Words of the app's own, words sent a second time and words with a file never do. */
  send(text: string, how?: FollowUp, mayGive?: boolean): Promise<void>;
  /** Why words alone from a box opened in workspace `shop` (app/draftScope.ts; absent: the one shown) must not go now, or null when they may
   *  (item 375): a switch is on its way, or another workspace is shown. `chat.send` names no workspace, so the runtime would take them for
   *  the one it shows when they arrive. Sends nothing; a box shows the refusal and keeps its words (chat/box/sendWords.ts). */
  sendRefusal(shop?: string): Error | null;
  /** Sends to `bot`'s main chat without opening it (Home's Cmd+Enter): the person stays where they are. The chat box's
   *  "Reply there" chip stays where it is, for that box's own next message. With `files`, they are attached first, as
   *  `sendWithFiles` does (a file that cannot be sends nothing and rejects). `shop`: the workspace the box was opened in, as for `sendWithFiles`.
   *  It answers what became of the message (`Refusal`), which the person, who is not in that chat, cannot see there. `mayGive` as `send`'s. */
  sendAway(bot: string, text: string, files?: OutFile[], shop?: string, mayGive?: boolean): Promise<Refusal>;
  /** Put (or clear, with null) the composer's "Reply there" chip for a bot. Sends nothing. */
  setReplyTo(chip: ReplyChip | null, bot?: string): void;
  /** Attach each file in order (`chat.attach`), then send. Rejects, sending nothing, if any attach fails. `shop`: the workspace the box was
   *  opened in (app/draftScope.ts), else the one shown as it begins; it rejects in words, with nothing more sent, once that workspace is not
   *  the one shown or a switch is on its way, however far it had got (item 375). */
  sendWithFiles(text: string, files: OutFile[], how?: FollowUp, bot?: string, shop?: string): Promise<void>;
  /** A message with files in `bot`'s thread `thread`, as `sendWithFiles` sends one in a main chat, `shop` included. With no files and a
   *  `shop`, the words alone are looked at the same way before they go. */
  threadSendWithFiles(bot: string, thread: string, text: string, files: OutFile[], how?: FollowUp, shop?: string): Promise<void>;
  /** Stops the running turn of `bot`'s chat (the selected bot's by default), as the chat's Stop does. */
  interrupt(bot?: string): Promise<void>;
  /** Steer queue, on a held row of `bot`'s main chat (the selected bot's by default). Send now: stop the running
   *  turn (one `chat.interrupt`) and send this one first when it ends. */
  queueSendNow(id: string, bot?: string): Promise<void>;
  /** Steer it into the running turn (`chat.steer`); when Hermes refuses or no turn runs, it goes out next instead. */
  queueSteer(id: string, bot?: string): Promise<void>;
  /** A steer that got no answer (it may be in the answer already): send it anyway, as the next normal message. */
  queueResend(id: string, bot?: string): void;
  /** Take it out of the queue and put its text back into the composer. */
  queueEdit(id: string, bot?: string): void;
  queueDelete(id: string, bot?: string): void;
  /** `by`: who decided, when it is not the person at this Mac (a paired phone's device id); kept on the card. It never throws: what
   *  it came to is what it answers, so the one entry that reports a settlement (chat/cards/respond.ts) can tell a taken answer from a
   *  refused one and from one whose reply never came. */
  respondApproval(requestId: string, choice: ApprovalChoice, bot?: string, by?: string, askGen?: number, revision?: number): Promise<AnswerRun>;
  /** Change (item 237n): the waiting ask's words become `words` at the runtime (`approval.revise`, approval-core's revise rule),
   *  from `revision`, the one the person saw. Sends nothing. Never throws: a refusal says its code, and a call that failed after it
   *  began says `unknown`, since the change may have been made. */
  reviseApproval(requestId: string, words: string, revision: number, bot?: string, askGen?: number): Promise<ReviseRun>;
  /** Ask again (item 237n): the member prepares the timed-out ask `requestId` again as a new ask, whose id it answers. Never throws. */
  askAgain(requestId: string, bot?: string): Promise<AskAgainRun>;
  /** A helper passes an ask of their shop on to its owner with a note (`approval.pass_on`); the card shows the note once
   *  the runtime took it. */
  passOnApproval(requestId: string, note: string, bot?: string): Promise<void>;
  /** Shows another of the person's shops on every page (`shops.switch`); its pages are read again. */
  switchShop(shop: string): Promise<void>;
  /** Hides the notice about a shop the person's place in ended. */
  dismissShopNotice(id: string): void;
  /** A text answer for one question, or every answer of an interview at once (one `clarify.respond`). */
  respondClarify(requestId: string, answer: string | ClarifyAnswers, bot?: string, askGen?: number): Promise<void>;
  loadElsewhere(bot?: string): Promise<void>;
  loadRoutines(bot?: string): Promise<void>;
  /** Re-read every bot's automations (files only; no gateway). */
  loadAutomations(): Promise<void>;
  /** Open the Automations page, on one job (`<bot>:<id>`) when given. */
  openAutomations(job?: string | null): void;
  /** Open the Plugins page, scoped to `bot` when given (else the last one, else the selected bot). */
  openPlugins(bot?: string | null): void;
  /** Open the Tasks page (src/tasks: issues and pull requests, read-only). */
  openTasks(): void;
  /** Open one of the side menu's pages; `find` (the palette's "Search History for ...") also focuses History's search box, with `query` in it. */
  /** Manut's row: the lead's chat, Home when the list was read and has no lead, and when the list is not yet read the press waits for it
   *  (dropped if the person goes elsewhere first, the shop changes, or the read fails). */
  openManut(): void;
  openPage(page: MenuPage, opts?: { find?: boolean; query?: string; tab?: "memory" | "connections"; night?: { shop: string | null; routine: string } }): void;
  clearCustomizeTab(): void;
  clearCustomizeNight(): void;
  /** Open one job (`jobs.list`'s id) as the canvas beside the place shown (item 325), with its steps; `openDraft` opens the
   *  same job leading with the draft it wrote; `closeCanvas` closes either. The shop's activity log is a page, and returns to
   *  where it was opened from. */
  openJob(job: string): void;
  openDraft(job: string): void;
  openCanvas(canvas: CanvasRef | null): void;
  closeCanvas(): void;
  openActivity(): void;
  /** Mission Control's reads and Pause everyone, straight from the runtime (never cached in the store: a page keeps its
   *  own copy). They reject with the runtime's own error, as the connected runtime's "not yet" for a team it is not told of
   *  (the signed-in tenant's) and "only the owner" for a shop the person helps at. */
  missionJobs(): Promise<{ jobs: JobRow[]; older?: OlderState }>;
  missionJob(job: string): Promise<Job>;
  /** Stops one running job at its next safe point (`jobs.stop`). Rejects with the runtime's own error (`owner_only`, `offline`, `not_yet`). */
  missionStop(job: string): Promise<{ job: string; already: boolean }>;
  /** Replay as a test (`jobs.replay`): the job done again as a new one that drafts and sends nothing, which it answers. */
  missionReplay(job: string): Promise<Job>;
  missionActivity(): Promise<{ events: ActivityEvent[]; keptMonths: number | null; older?: OlderState }>;
  /** Show older: the runtime reads the next page of the shop's older work, and the lists above, read again, hold it. Rejects with
   *  the runtime's own error: `offline` while it cannot be reached, `unavailable` for a page it could not read. */
  missionOlder(): Promise<{ older: OlderState }>;
  /** Do it again with a note (`jobs.redo`): answers once the run ended. Rejects with the runtime's own error, in words. */
  missionRedo(job: string, note: string): Promise<{ outcome: "drafted" } | { outcome: "failed"; reason: string }>;
  /** The owner's next step for a job that ended badly (`jobs.next`, item 237o): try the failed step again, skip it, or start a
   *  stopped job again. `id` is the press's own and `at` the job's latest move as the screen read it. Rejects with the runtime's
   *  own error (`not_yet` where it has no road, `moved`, `not_offered`, `paused`). */
  missionNext(job: string, act: JobNextAct, id: string, at: number): Promise<{ job: string; already: boolean }>;
  teamState(): Promise<TeamState>;
  /** Stops every member but the lead at the next safe point; unsends nothing. The members' rows learn of it through
   *  `bots.update`. */
  teamPause(): Promise<TeamState>;
  teamResume(): Promise<TeamState>;
  /** Pauses one member (never the lead), or resumes it: Pause everyone's hold for that member alone, held as the team's writes are.
   *  Its asks stay in Needs you, answerable. */
  teamPauseMember(member: string): Promise<TeamState>;
  teamResumeMember(member: string): Promise<TeamState>;
  /** Adds a member to the viewed shop's team from its template (items 237e, 327b), with an optional idempotent `addId`. */
  teamAdd(member: string, addId?: string): Promise<TeamState>;
  /** Opens My team with AddMember pre-filled on a role from chat (item 327b); never adds a member silently. */
  openAddMember(template?: string | null): void;
  clearAddMemberDraft(): void;
  /** Shows My team of the viewed shop with Pause everyone's own question open (item 359, Settings › Security). It only asks: nothing is
   *  paused until Pause is pressed in the question there, which is the one way the team is paused. */
  openPauseAsk(): void;
  clearPauseAsk(): void;
  /** Shows My team of the viewed shop with `bot`'s own page open (item 359, the command menu's member rows). The page is a view inside My
   *  team, not a route, so this is an ask My team reads once; a member My team does not list opens nothing. */
  openMemberPage(bot: string): void;
  clearMemberOpen(): void;
  /** Gives a member just added the name the owner chose (`bots.rename`), held as the team's writes are: refused while a switch of shops is on
   *  its way, and waited for by one. */
  teamRename(member: string, name: string): Promise<void>;
  /** Removing a member: the shared removal approval opened for exactly it, settled once, then consumed by the removal. */
  teamRemoval(member: string): Promise<OpMap["team.removal"]["result"]>;
  teamRemovalDecision(approval: OpMap["team.removal"]["result"], approve: boolean): Promise<Record<string, never>>;
  teamRemove(member: string, approval: string): Promise<TeamState>;
  /** Customize: what the team knows and its routines, straight from the runtime and never cached in the store (the page keeps
   *  its own copy). A list says the shop it was read for, and each change names that shop, so it never lands on another one
   *  because the switcher moved meanwhile. They reject with the runtime's own error: a refusal from the rules (`already_known`,
   *  `must_ask_first`), `owner_only` for a shop the person only helps at, or "not yet" for what the connected runtime cannot do. */
  memoryList(): Promise<{ shop: string | null; facts: MemoryFact[] }>;
  memoryRemember(shop: string | null, text: string): Promise<{ fact: MemoryFact }>;
  memoryConfirm(shop: string | null, fact: string): Promise<{ fact: MemoryFact }>;
  memoryPick(shop: string | null, fact: string): Promise<{ fact: MemoryFact; overruled: MemoryFact }>;
  memoryCorrect(shop: string | null, fact: string, text: string): Promise<{ fact: MemoryFact }>;
  memoryRemoval(shop: string | null, fact: string, text: string): Promise<OpMap["memory.removal"]["result"]>;
  memoryRemovalDecision(shop: string | null, approval: OpMap["memory.removal"]["result"], approve: boolean): Promise<Record<string, never>>;
  memoryForget(shop: string | null, fact: string, approval?: string): Promise<{ fact: string }>;
  routineList(opts?: { fresh?: boolean }): Promise<{ shop: string | null; routines: RoutineRow[] }>;
  routineCreate(shop: string | null, params: NewRoutine): Promise<{ routine: RoutineRow }>;
  routinePause(shop: string | null, routine: string): Promise<{ routine: RoutineRow }>;
  routineResume(shop: string | null, routine: string): Promise<{ routine: RoutineRow }>;
  routineRemoval(shop: string | null, routine: string, name: string): Promise<OpMap["routine.removal"]["result"]>;
  routineRemovalDecision(shop: string | null, approval: OpMap["routine.removal"]["result"], approve: boolean): Promise<Record<string, never>>;
  routineRemove(shop: string | null, routine: string, approval?: string): Promise<{ routine: string }>;
  routineAllowNightReplies(shop: string | null, routine: string): Promise<{ routine: RoutineRow }>;
  routineStopNightReplies(shop: string | null, routine: string): Promise<{ routine: RoutineRow }>;
  /** the owner's words read as a routine to confirm; nothing is kept (item 237t) */
  routinePropose(shop: string | null, words: string, request: string): Promise<{ proposal: RoutineProposal }>;
  /** Run it again: one run per press (item 237t) */
  routineRun(shop: string | null, routine: string, press: string, pressedAt: number): Promise<{ run: RoutineLastRun }>;
  /** The owner's Not now on the night replies offered for a routine (item 237p): grants nothing. */
  routineDeclineOffer(shop: string | null, routine: string): Promise<{ routine: RoutineRow }>;
  /** The Artifacts page (item 83): the shop's public links, and a publish or a removal of one by the id of the ask the person
   *  settled with a yes (src/runtime/artifactAsks.ts). Nothing else can publish or remove a link. */
  artifactsList(): Promise<OpMap["artifacts.list"]["result"]>;
  /** What the team made (item 237q, runtime/made.ts): a page of the viewed workspace's posts, pages, sheets and files, newest
   *  first, after the item `after` names. */
  madeList(after: string | null): Promise<OpMap["made.list"]["result"]>;
  /** Rename and the removal's three steps of something the team made (item 237q2), each naming its workspace. */
  madeRename(p: OpMap["made.rename"]["params"]): Promise<OpMap["made.rename"]["result"]>;
  madeRemoval(p: OpMap["made.removal"]["params"]): Promise<OpMap["made.removal"]["result"]>;
  madeRemovalDecision(approval: OpMap["made.removal"]["result"], approve: boolean): Promise<Record<string, never>>;
  madeRemove(ask: string): Promise<OpMap["made.remove"]["result"]>;
  /** Manut's update feed (item 333a): a page of the posts of the shop the switcher shows, newest first, older than `before`. */
  updatesList(before?: string): Promise<OpMap["updates.list"]["result"]>;
  /** Manut's daily summary switch (item 333b), the owner's alone: `summary` is null for a helper. */
  updatesSummary(): Promise<OpMap["updates.summary"]["result"]>;
  /** The owner turns the daily summary on or off, or moves its hour. */
  updatesSetSummary(p: OpMap["updates.setSummary"]["params"]): Promise<OpMap["updates.setSummary"]["result"]>;
  /** Opens Manut's updates (pages/UpdatesPage.tsx), which returns to where it was opened from. */
  openUpdates(): void;
  artifactsPublish(ask: string): Promise<OpMap["artifacts.publish"]["result"]>;
  /** A bundle of skills (item 84), by the id of the ask the person settled with a yes after looking at every file. */
  artifactsPublishSkills(ask: string): Promise<OpMap["artifacts.publishSkills"]["result"]>;
  artifactsRemoval(plan: OpMap["artifacts.removal"]["params"]["plan"]): Promise<OpMap["artifacts.removal"]["result"]>;
  artifactsRemovalDecision(approval: OpMap["artifacts.removal"]["result"], approve: boolean): Promise<Record<string, never>>;
  artifactsRemove(ask: string): Promise<OpMap["artifacts.remove"]["result"]>;
  /** Chat links (gap-share-chat, src/runtime/chatLinks.ts). */
  chatLinkTarget(bot: string, thread: string): Promise<OpMap["chatLinks.target"]["result"]>;
  chatLinksList(): Promise<OpMap["chatLinks.list"]["result"]>;
  chatLinksCreate(ask: string): Promise<OpMap["chatLinks.create"]["result"]>;
  chatLinksStop(shop: string, id: string): Promise<OpMap["chatLinks.stop"]["result"]>;
  /** Tasks › Linear: whether `bot`'s config names a Linear MCP server (bridge `tasks.linear`, config only). */
  tasksLinear(bot: string): Promise<{ configured: boolean; server: string }>;
  /** Tasks › Start in thread: a new thread under `bot` titled `title`, opened, whose first message is `text`. */
  startTaskThread(bot: string, title: string, text: string): Promise<string | null>;
  /** Open `bot`'s main chat and send `text` there (the pages' "say it in words" box, Run now, and what Home sends to Manut where a chat of its
   *  own takes no file): to `bot` even when another member is pressed while the chat loads, and without the chat box's "Reply there" chip. With
   *  `files`, they are attached first, as `sendWithFiles` does (Home's box), and `shop` is as for `sendWithFiles`. It answers as `sendAway`
   *  does. `mayGive` as `send`'s: Home's box says so, and a page whose button writes the words does not. */
  sendTo(bot: string, text: string, files?: OutFile[], shop?: string, mayGive?: boolean): Promise<Refusal>;
  /** The bot's own `cron.manage` through the bridge: pause, resume or remove one job, or add one. Rejects with
   *  the bridge's error (Hermes' own text when it refused). */
  automationDo(bot: string, job: string, action: "pause" | "resume" | "remove", approval?: string): Promise<void>;
  addAutomation(p: OpMap["automations.add"]["params"]): Promise<{ job: string; name: string }>;
  /** Plugins: reads and the bot's own `plugins.manage` (the page keeps its own copy). */
  pluginsList(bot: string): Promise<PluginRow[]>;
  pluginsCatalog(bot: string, query?: string, category?: string): Promise<CatalogResult>;
  pluginsInspect(bot: string, catalogName: string): Promise<InspectResult>;
  pluginsInstall(bot: string, catalogName: string, sha: string): Promise<OpMap["plugins.install"]["result"]>;
  pluginsToggle(bot: string, key: string, enable: boolean): Promise<OpMap["plugins.toggle"]["result"]>;
  pluginsUpdate(bot: string, name: string): Promise<OpMap["plugins.update"]["result"]>;
  pluginsRemove(bot: string, name: string): Promise<void>;
  /** Settings › General › Language: saved on this computer, applied at once (no restart). */
  /** Loads the language's dictionary, then switches and saves the choice. A dictionary that cannot be read keeps the
   *  current language and saves nothing; a newer pick that lands first wins. Resolves true when it switched. */
  setLanguage(lang: Lang): Promise<boolean>;
  /** First-run setup (src/onboarding/flow.ts): one move. The name's Continue keeps what was typed so far on this
   *  computer, so quitting halfway loses nothing; Back and typing write nothing. */
  firstRunDo(e: FlowEvent): void;
  /** Continue or Skip on the setup's last page: makes the workspace (keeps the profile and marks the setup done, so it
   *  never opens on its own again) and opens Home with Manut's hello. If this computer cannot keep it, the page says so and
   *  keeps what was typed. */
  firstRunMake(): Promise<void>;
  /** Ends the setup as it stands, with no hello: keeps what was typed, marks it done and opens Home. Nothing in the setup's
   *  own pages calls it (Continue and Skip make the workspace); the app's specs use it to get past a first run. */
  firstRunEnd(): void;
  /** The first chat's hello is over (a message went, or the person left Home). */
  endHello(): void;
  /** Answers Manut's one-time in-chat follow-up for skipped first-run questions (item 329b): saves the picks on this
   *  computer, marks the follow-up done, and asks the active owned workspace to remember them (`memory.remember`). */
  answerFirstRunAsk(answer: { does: readonly Does[]; places: readonly Channel[] }): Promise<FirstRunAskResult>;
  /** Dismisses Manut's one-time in-chat follow-up without answering, so it is not asked again on later starts. Returns
   *  true only once `"done"` reads back from storage; false leaves the ask pending so the caller can show a retryable error. */
  dismissFirstRunAsk(): boolean;
  /** Settings › General: open the setup again on the name, holding what was saved. */
  openFirstRun(): void;
  /** `quiet`: a failed read leaves no error banner (the chat box reads the team's menu as it shows, before anyone asked for it). */
  loadModels(bot?: string, quiet?: boolean): Promise<void>;
  /** Read the chat box's own choices of `bot`'s main chat, or of its thread `thread` (`agent.box`). */
  loadAgentBox(bot: string, thread?: string): Promise<void>;
  /** A choice in that box; resolves to the runtime's reason when it refused, else null (the box then shows it). An answer that comes once a
   *  switch of workspace began, or while one is on its way, is not put on the box shown (item 375). */
  setAgentBox(change: BoxChange, bot: string, thread?: string): Promise<string | null>;
  peek(sessionId: string, limit?: number, bot?: string): Promise<void>;
  /** Change the main chat's model (the selected bot's, or `bot`'s). */
  setModel(change: { model?: string; provider?: string; reasoning?: string }, bot?: string): Promise<void>;
  /** Hermes' own readiness probe for a bot (`bots.ready`); never cached in the store (chat/connect/ready.ts keeps it). */
  botReady(bot: string, provider?: string): Promise<BotReady>;
  togglePanel(open?: boolean): void;
  /** Open the side panel on one tab (Details, Terminal, Schedule, Worktrees, Diff). */
  setPanelTab(tab: PanelTabId): void;
  /** Open the Runs tab on one run (null: the first in the list). */
  openRun(run: string | null): void;
  /** Maximise the side panel in place (every pixel right of the sidebar) or restore it to its own width; `tab`
   *  also picks the tab it opens on. */
  setPanelMax(open: boolean, tab?: PanelTabId): void;
  /** Put text in the selected bot's composer and focus it. Never sends. */
  prefill(text: string): void;
  /** Change the app's theme (System, Light or Dark) and write it to this computer for the next start. The choice is in force for this run
   *  whether or not the write went through, so this says whether it did (false: no storage, a full one, or one that refuses), for a
   *  caller that tells the person it was saved (Settings > Appearance: CodeRabbit on #478). A caller that says nothing of the kind may
   *  ignore it, as every caller did before. */
  setTheme(theme: Theme): boolean;
  /** Change part of the look (bubbles, text size, chat width, faces, colours) and write it to this computer; says whether it was written,
   *  as `setTheme` does. */
  setLook(look: Partial<Look>): boolean;
  openSettings(page?: string): void;
  /** `keepCovered`: the Settings window's own close, which returns to the page it covered (Updates, Tasks) rather than to where that
   *  page itself goes back. */
  closeSettings(keepCovered?: boolean): void;
  /** Sidebar row menu: pin to top (saved on this computer). */
  pinBot(bot: string, on: boolean): void;
  /** A member's look from the look editor (item 322), or null for its own default look again: every face of the member
   *  draws it at once. Kept for `team` (runtime/index.ts `teamKey`), since every team has a Nam: the team being viewed
   *  unless the caller names one, as the editor names the team it opened on, so a shop switched in the meantime never
   *  takes the look. Saved on this computer (`manut.faces`), but for a shop made in Practice, whose looks last the run. */
  setFaceLook(bot: string, pick: FacePick | null, team?: string): void;
  /** Put a bot in the roster (the sidebar list) or take it out ("Remove from list"; the profile stays). The last
   *  listed bot is never taken out; taking out the open bot opens the first one left. Saved on this computer. */
  listBot(bot: string, on: boolean): void;
  /** Move a sidebar row to index `to` (held and dragged, or ⌥↑/⌥↓), inside its own group: pinned bots among the
   *  pinned, the rest below them. Saved on this computer; ⌘1…⌘9 follow the new order. */
  moveBot(bot: string, to: number): void;
  /** Open the bot's chat and scroll to / focus one of its ask cards. */
  jumpToAsk(bot: string, id: string, options?: { readonly button?: boolean }): Promise<void>;
  /** Needs you's Try again (item 362): reads again what the page could not read, so the asks waiting in it reach the page. The team list when it
   *  never was read; then each online listed member whose chat was never read or whose read failed; then the profiles outside the list.
   *  Settles when those reads have. Resolves true when the team list is read and the workspace did not change meanwhile. A read that fails
   *  fails as it always did (`botsRead`, a chat's `openError`), and nothing is answered or sent. */
  rereadAsks(): Promise<boolean>;
  /** Show terminal session `id` in the main column; null goes back to the selected bot's chat. */
  /** Shows session `id` (null: none). A lane that is in the second window is taken to by bringing that window forward, and main stays where it
   *  is, unless `automatic`: main's own change of view after something it did (the next session once one closes) is no person's request
   *  for that lane, so it moves no window and main shows the lane's placeholder (item 163l). */
  openSession(id: string | null, options?: { readonly automatic?: boolean }): void;
  /** A new Hermes chat for `bot` in folder `cwd` (SESSIONS > oh-my-hermes). */
  folderOpen(bot: string, cwd: string): Promise<FolderOpenResult>;
  /** Attach again folder chat `stored` (Hermes' stored id `folderOpen` returned) after a restart. */
  folderResume(bot: string, cwd: string, stored: string): Promise<FolderResumeResult>;
  folderClose(bot: string, session: string): Promise<void>;
  /** Change the model of folder chat `session`. */
  folderSetModel(bot: string, session: string, change: { model: string; provider?: string }): Promise<ModelCurrent>;
  folderSend(bot: string, session: string, text: string): Promise<void>;
  folderInterrupt(bot: string, session: string): Promise<void>;
  folderApprove(bot: string, session: string, requestId: string, choice: ApprovalChoice): Promise<void>;
  folderClarify(bot: string, session: string, requestId: string, answer: string | ClarifyAnswers): Promise<void>;
  /** Re-read bots.list (names, status, picture revisions). */
  reloadBots(): Promise<void>;
  renameBot(bot: string, name: string): Promise<void>;
  /** `at` is `shopMark()` read before the picture was prepared: a change of shops since then refuses the upload, so it never goes to a member of the same id in the shop now shown. */
  setAvatar(bot: string, data: string | null, at?: number): Promise<void>;
  /** The count of moves of the shop in view so far, to be kept across an await and given back to `setAvatar`. */
  shopMark(): number;
  botInfo(bot: string): Promise<BotInfo>;
  /** The bot's skills for the composer's `$` picker, read once per bot (`fresh`: read again, e.g. right after an
   *  install); [] when the bridge cannot list them. */
  skills(bot: string, fresh?: boolean): Promise<Skill[]>;
  /** The slash commands Hermes answers for this bot (its own registry), for the composer's `/` menu; read once
   *  per bot, [] when the bridge cannot list them. */
  slashCommands(bot: string, fresh?: boolean): Promise<SlashCommand[]>;
  /** Channel names for Slack / Discord link chips, read once per bot; empty when the bridge cannot say. */
  linkPlaces(bot: string): Promise<LinkPlaces>;
  avatarOf(bot: string): Promise<{ rev: number | null; data: string | null }>;
  /** Side panel reads (never cached in the store; the panel keeps its own copy). */
  panelTerminal(bot: string): Promise<{ runs: TerminalRun[] }>;
  panelWorktrees(bot: string): Promise<{ worktrees: Worktree[] }>;
  panelDiff(bot: string, path: string): Promise<WorktreeDiff>;
  /** A file the bot sent (`MEDIA:` line); never cached in the store. */
  readMedia(bot: string, path: string, info?: boolean): Promise<MediaFile>;
  /** Runs tab reads (read-only: nothing here retries or cancels a run). */
  runsList(bot: string): Promise<{ runs: AgentRunSummary[] }>;
  runsGet(bot: string, run: string): Promise<RunDetail>;
  /** The GitHub state of the PRs a run's nodes name (the bridge asks `gh`, apart from `runsGet`). */
  runsPrs(bot: string, run: string): Promise<{ prs: Record<string, NodePr> }>;
  runsCli(params?: { agent?: CliAgent; cwd?: string; since?: number }): Promise<{ runs: AgentRunSummary[] }>;
  /** A SESSIONS chat's title from the agent's own session files (`cli.title`). */
  cliTitle(agent: "claude" | "codex", session: string, cwd?: string): Promise<{ title: string }>;
  /** Subscription usage meters (sidebar); the meter keeps its own copy. */
  usage(): Promise<{ providers: UsageProvider[] }>;
  /** Settings › Accounts (the page keeps its own copy). */
  accounts(): Promise<{ groups: AccountGroup[] }>;
  addAccount(cli: AccountCli, label: string): Promise<{ id: string; dir: string }>;
  setActiveAccount(cli: AccountCli, id: string): Promise<void>;
  removeAccount(cli: AccountCli, id: string): Promise<void>;
  labelAccount(cli: AccountCli, id: string, label: string): Promise<void>;
  /** A cancelled sign-in: the new, still empty folder goes. */
  discardAccount(cli: AccountCli, id: string): Promise<void>;
  /** A quiet manut line in a bot's main chat (the selected bot when none is given). */
  systemNote(text: string, bot?: string): void;
  /** Every bridge event, for views that keep their own copy (Accounts listens for `accounts.update`). */
  onBridgeEvent(fn: (ev: BridgeEvent) => void): () => void;
  /** Hermes' own restart of the gateway that serves `bot`, only on the person's press (`interrupt` only for "Restart anyway"). */
  restartBot(bot: string, interrupt?: boolean): Promise<OpMap["bots.restart"]["result"]>;
  /** The gateway that serves `bot` and every bot that goes down with its restart. */
  restartScope(bot: string): Promise<OpMap["bots.restart_scope"]["result"]>;
  /** Hermes' own `reload-plugins` on the bot's gateway (restarts nothing). */
  reloadPlugins(bot: string, name?: string): Promise<OpMap["plugins.reload"]["result"]>;
  /** Re-read a bot's threads (`thread.list`). */
  loadThreads(bot: string): Promise<void>;
  /** A new, empty thread under `bot`, opened in the main column (the composer takes focus). `away`: made and listed, but
   *  not opened, so the person stays where they are (Home's Cmd+Enter). `title`: optional starting title for a helper chat. */
  newThread(bot: string, away?: boolean, title?: string): Promise<string | null>;
  /** `./chat <text>` (or `./thread <text>`): a new thread under `bot`, opened, with `first` sent as its first message (it names the
   *  thread); an empty `first` is the same as newThread. Nothing goes to the bot's main chat. `away`: the thread is not
   *  opened (Home's Cmd+Enter). `files`: attached first, so a file that cannot be sends nothing and makes no thread.
   *  `choice`: the model, effort and approval level the new thread starts with, set before its first message goes (Home's
   *  box, where they were picked before the thread existed); one the agent no longer offers is said in the thread. `shop`: as for
   *  `sendWithFiles`, and no thread is made once it is refused. A thread made, or picks set, while another workspace was shown or may have
   *  been is neither shown, opened nor sent to, and it rejects. Once the first message has gone it resolves to the thread, as the message may
   *  have reached it, and nothing more of it is said in a workspace shown since. A thread whose first message the runtime did not take is still
   *  there, with the words in it, so it resolves to that thread with the reason (`refused`), and never to null, which would have the words sent
   *  a second time. Null when no thread was made. `mayGive`: as `send`'s, for `first`. */
  newThreadWith(bot: string, first: string, away?: boolean, extra?: { files?: OutFile[]; choice?: BoxChange; shop?: string; mayGive?: boolean }): Promise<{ thread: string; refused: Refusal } | null>;
  /** Show thread `thread` of `bot` (reads its messages the first time); null = the bot's main chat. */
  openThread(bot: string, thread: string | null): Promise<boolean>;
  /** A thread's messages as the runtime keeps them, read and nothing more: no chat opens, nothing in the store changes (item 97,
   *  another chat's context brought into a box). */
  readThread(bot: string, thread: string): Promise<{ id?: string; role: "user" | "assistant"; text: string }[]>;
  /** Send in a thread; the first message names it. `how` and `mayGive` as `send`'s. `opts.noRehold`: never hold in the
   *  steer queue or re-hold on 401 session expiry (used for explicit user-triggered one-off summarize calls). */
  threadSend(bot: string, thread: string, text: string, how?: FollowUp, mayGive?: boolean, opts?: { noRehold?: boolean }): Promise<Refusal>;
  /** What one of Buddy's reach cards posts once the person pressed it (item 102l-3, src/jobs/buddyReach.ts): `wire` sent once to chat
   *  `key` (a bot's main chat, or a thread's `fold:` key), its bubble showing `shown`. `wire.text` is the message's words alone and is
   *  what names a conversation it starts; `wire.sentOnFrom`, when the words came from another conversation, is that conversation's
   *  title, sent as `chat.send`'s `sent_on_from` for the API to give the model as the mark (item 102l-5). It is never held, steered or
   *  sent again: a refusal, or a request that got no answer, marks the bubble not sent and is the reason this resolves with; null when
   *  it went. */
  postFromCard(key: string, shown: string, wire: { text: string; sentOnFrom?: string }): Promise<Refusal>;
  threadInterrupt(bot: string, thread: string): Promise<void>;
  /** Stops a thread's running turn before deleting the chat, rejecting on bridge failure so deletion does not proceed blindly (item 368). */
  stopThread(bot: string, thread: string): Promise<void>;
  /** Temporarily hides a thread locally while its 8-second delete Undo toast is open (item 368). */
  hideThread(bot: string, thread: string): void;
  /** Restores a pending-delete thread to its original position after Undo or a failed delete commit (item 368). */
  restoreThread(bot: string, thread: string): void;
  /** Show older, in a bot's main chat when its runtime pages messages (local chats on this computer, item 400): reads
   *  the page before the oldest message the chat shows, from `Chat.older`, and puts it above. */
  chatOlder(bot: string): Promise<void>;
  /** Show older, in a conversation of a runtime that pages its messages (the connected runtime, item 102l-6): reads the page before the
   *  oldest message the chat shows, from the cursor the chat holds (`Chat.older`), and puts it above. Nothing happens when the chat holds
   *  no cursor. Rejects with the runtime's refusal in its own words, and the chat is as it was. */
  threadOlder(bot: string, thread: string): Promise<void>;
  /** Stop the thread when it runs, then archive it in Hermes (hidden, kept, restorable); on the connected runtime a conversation with
   *  Buddy is deleted for good with every message in it (item 102l-6), so a screen asks the person first (src/threads/removeAsk.ts).
   *  Rejects on refusal. */
  askThreadRemoval(bot: string, thread: string, title: string): Promise<ThreadOps["thread.removal.ask"]["result"]>;
  decideThreadRemoval(bot: string, thread: string, approval: ThreadOps["thread.removal.decide"]["params"]["approval"], approve: boolean): Promise<void>;
  removeThread(bot: string, thread: string, approval?: string): Promise<void>;
  /** Renames a chat thread by hand (item 366): returns the saved title (masked) or rejects on refusal. */
  renameThread(bot: string, thread: string, title: string): Promise<string>;
  /** A route card's answer: `send` sends the person's message to the card's thread (and adds a link line); `keep`
   *  only closes the card. */
  answerRoute(bot: string, id: string, choice: "send" | "keep"): Promise<void>;
  /** Starts one waiting remaining part from a multi-job chat message on the owner's explicit click (item 383k). */
  startRemainingJob(chatKey: string, item: { kind: string; to?: string }): Promise<void>;
}

/** What the store needs of a runtime adapter (`src/runtime`); tests hand in a fake with just these. One that says nothing of what it can do
 *  (`capabilities`) is asked for nothing beyond the protocol every runtime speaks. */
export type BridgeLike = Pick<RuntimeAdapter, "connect" | "request" | "onAny" | "onStatus"> & Partial<Pick<RuntimeAdapter, "capabilities" | "account">>;

export interface PendingThreadRestore {
  bot: string;
  shop?: string;
  thread: string;
}

export interface Store {
  /** Settles once init has put back what was saved before a restart (or found nothing to put back). */
  resumed: Promise<void>;
  /** Saved own chat held when startup could not verify workspace/thread availability because of a transient read failure (item 383c4e). */
  pendingThreadRestore(): PendingThreadRestore | null;
  getState(): AppState;
  /** State plus actions, one stable object per state version (for useSyncExternalStore). */
  getSnapshot(): AppState & Actions;
  subscribe(fn: () => void): () => void;
  dispatch(a: Action): void;
  actions: Actions;
}

function lastUserReplied(state: AppState, bot: string): boolean {
  const items = state.chats[bot]?.items ?? [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const it = items[i];
    if (it.kind === "user") return !!it.reply;
  }
  return false;
}

export interface StoreOptions {
  now?: () => number;
  /** Called for every bridge event after it is applied; the app uses it for system notifications. */
  onEvent?: (ev: BridgeEvent, state: AppState) => void;
  /** Called for every action after it is applied, and once the first state (or a reconnect's re-read) has
   *  loaded; the app uses them for sounds. */
  /** After each action that changed the state: the state it made, and `prev`, the one before it. */
  onAction?: (a: Action, state: AppState, prev: AppState) => void;
  onSettled?: () => void;
  /** The snapshot saved before manut last closed (resume.ts), read once the bot list is known. */
  resume?: () => ResumeSnap | null;
  /** Bots hidden from the sidebar before the roster (`manut.hidden`): read once, when the first roster is chosen. */
  hiddenBots?: () => string[];
  /** Who the sidebar lists on a first run with nothing saved. `default` (Oh My Hermes' rule, and the store's own):
   *  the default bot alone, the others joining from a + menu. `all`: every bot the runtime reports, which is what
   *  the app passes, because Manut AI's team is the runtime's to name and there is no + menu to add one from. */
  firstRoster?: "default" | "all";
  /** When the person last saw each bot's automation answers (unix s; null: never recorded). Default: localStorage. */
  watchSeen?: { get(bot: string): number | null; set(bot: string, ts: number): void };
  /** What a message typed during a turn does when its sender did not say (Settings › General › Chat box; default the
   *  saved choice, chat/box/keys.ts). */
  followUp?: () => FollowUp;
  /** Automation answers found on (re)opening a chat that the person has not seen: the app shows one note per bot. */
  onWatchMissed?: (bot: string, rows: Msg[], state: AppState) => void;
}

/** The automation answers in `msgs` the person has not seen: newer than `seen` and not already in `chat`. A bot with
 *  no record yet (`seen` null) has none, so a first start never floods with old answers. */
export function newWatchRows(chat: Chat | undefined, msgs: readonly Msg[], seen: number | null): Msg[] {
  if (seen === null) return [];
  const have = new Set((chat?.items ?? []).map((i) => i.id));
  return msgs.filter((m) => m.role === "assistant" && m.watch && m.ts > seen && !have.has(m.id));
}

/** How long a switch of shops waits for the team writes on their way before it goes on without them: the second window's `SWITCH_HOLD_MS`
 *  (windows/display.ts), the one wait a switch already has, which this file does not import, as it would bring the window shell with it. */
export const TEAM_WRITE_WAIT_MS = 30_000;

const WATCH_SEEN_KEY = "manut.watchSeen";
const localWatchSeen = {
  get(bot: string): number | null {
    try {
      const v = (JSON.parse((typeof localStorage !== "undefined" && localStorage.getItem(WATCH_SEEN_KEY)) || "{}") as Record<string, unknown>)[bot];
      return typeof v === "number" ? v : null;
    } catch {
      return null;
    }
  },
  set(bot: string, ts: number): void {
    try {
      if (typeof localStorage === "undefined") return;
      const all = JSON.parse(localStorage.getItem(WATCH_SEEN_KEY) || "{}") as Record<string, number>;
      localStorage.setItem(WATCH_SEEN_KEY, JSON.stringify({ ...all, [bot]: ts }));
    } catch {
      /* no storage */
    }
  },
};

/** Every bridge event, after the store applied it (SESSIONS listens for `folder.closed`). */
const bridgeListeners = new Set<(ev: BridgeEvent) => void>();
export function onBridgeEvent(fn: (ev: BridgeEvent) => void): () => void {
  bridgeListeners.add(fn);
  return () => bridgeListeners.delete(fn);
}

export function createStore(bridge: BridgeLike, opts: StoreOptions = {}): Store {
  const now = opts.now ?? (() => Date.now());
  /** What is on its way in chat `key`, for the updater: in the chat of that name in the workspace shown. The same name in another workspace is
   *  another chat, whose turns begin with nothing that was sent here. A coding chat belongs to no workspace. */
  const inputsOf = (key: string) => (isCodingKey(key) ? key : inputKey(key, shopSwitches));
  // Every bot, folder and thread send, including a held message's later drain, meets the same admission reservation.
  const guardedSend = async (params: OpMap["chat.send"]["params"]) => {
    if (machineUpdateHeld()) throw new Error(tr("rm.work.notStarted"));
    const switches = shopSwitches;
    const release = beginMachineInput(actions, inputsOf(params.session ? folderKey(params.bot, params.session) : params.bot));
    try {
      const sent = await bridge.request("chat.send", params);
      // The turn it starts takes the reservation, which may be a while after this. Once another workspace was shown, its chat has gone from every
      // page and no turn there takes it (Connected tells none of a late answer, runtime/http/chat.ts `placeOf`), so it ends with the request. So
      // does one that a member has the work of now, or a multi-job message whose blocked parts are explained inline (item 383k).
      if (sent.given || sent.remaining_jobs || shopSwitches !== switches) release();
      return sent;
    } catch (error) { release(); throw error; }
  };
  let state = initialState();
  const navigation = createNavigation();
  const listeners = changes();
  let localSeq = 0;
  let snapshot: (AppState & Actions) | null = null;
  let started = false;
  let markResumed: () => void = () => {};
  const resumed = new Promise<void>((r) => (markResumed = r));
  const eventFns = new Set<(ev: BridgeEvent) => void>();
  // skills.list per bot: the promise (asked once) and the names, for hoisting tokens when a message is sent
  const skillLists = new Map<string, Promise<Skill[]>>();
  const skillNames = new Map<string, string[]>();
  // commands.list per bot: the composer's `/` menu, asked once (empty rows mean: keep the hint, no menu)
  const slashLists = new Map<string, Promise<SlashCommand[]>>();
  const tokenNames = (text: string, bot: string) => [...new Set(findTokens(text, skillNames.get(bot) ?? []).map((k) => k.name))];

  // Steer queue: what each held row sends (the wire text, a Reply there target, its files, whether Manut may give it out), kept out of the
  // state, with the number of deliberate sign-outs it was held under (app/draftScope.ts `draftGen`), the workspace it was held in (`shopLeft`),
  // the switches there had been then (`shopSwitches`), and the verified opaque account id (`account`), which its send compares after every wait (`sendHeld`).
  type HeldEntry = { bot: string; text: string; wire: string; reply_to?: string; files?: OutFile[]; mayGive?: boolean; gen: number; shop: string; sw: number; account: string | null };
  const held = new Map<string, HeldEntry>();
  /** Process-local opaque account id from the latest verified `shops.list` response (null for runtimes without account scoping). */
  let currentAccount: string | null = null;
  /** True only while a Connected session ended unexpectedly (`ended: "expired"`), never on deliberate sign-out. */
  let sessionExpired = false;
  /** Set when `loadShops()` proves the same account & workspace signed back in after an unexpected expiry where
   *  `HttpRuntime` cleared its in-memory prepared conversation map (`forget()`). Consumed once by `resync()` so
   *  ordinary reconnects (Wi-Fi drops, wake, 503 list polls) NEVER rekey an open prepared chat that the runtime still knows. */
  let rekeyPreparedAfterExpiry = false;
  let resyncSeq = 0;
  /** Verified (account, shop, draftGen) active right before an unexpected session expiry, held until re-sign-in confirms identity. */
  let expiredScope: { shop: string | null; account: string | null; gen: number } | null = null;
  // The drain under way in each chat (`sendHeld`), by its own token, so an older drain's end never releases a newer one's reservation, and
  // whether it has handed its message over yet.
  const flushing = new Map<string, { handed: boolean; id: string; entry: HeldEntry | null; rekeyed: boolean }>();
  /** How many times every page was made to show another workspace (`shop.switched`), for a held message to tell that its chat's rows went
   *  with the workspace it was held in, even when that workspace is shown again by the time its files are read (item 375). A switch the
   *  runtime refused shows no other workspace, and counts nothing. */
  let shopSwitches = 0;
  // Saved own-chat restore target held while startup workspace/thread lookups were inconclusive due to transient read failure.
  let deferredRestore: { bot: string; shop?: string; thread: string; ui: Ui; moves: number } | null = null;
  // Per-bot sequence for `models.options` reads, so a late answer never overwrites a newer read in the same workspace.
  const modelReq = new Map<string, number>();
  // Per-chat send sequence: drops older refused retry files once a newer send begins or completes in the same chat.
  const chatSendSeq = new Map<string, number>();
  // Synchronous in-flight guard for `startRemainingJob` so concurrent clicks never start two parts at once.
  const startingRemainingJob = new Set<string>();
  const interrupting = new Set<string>();
  // Keyed by workspace + bot + thread (Rule 5): tracks chats the user renamed by hand and chats already auto-titled once.
  const customTitleThreads = new Set<string>();
  const autoTitledThreads = new Set<string>();
  const titleScopeKey = (shop: string, bot: string, thread: string) => `${shop}\u0000${bot}\u0000${thread}`;
  const maybeAutoTitle = async (bot: string, thread: string) => {
    const shop = shopOf();
    const key = titleScopeKey(shop, bot, thread);
    if (customTitleThreads.has(key) || autoTitledThreads.has(key)) return;
    autoTitledThreads.add(key);
    try {
      const res = await threadReq("thread.auto_title", { bot, thread, ...(shop ? { shop } : {}) });
      if (shopOf() !== shop || customTitleThreads.has(key)) return;
      if (res.generated && res.title) dispatch({ type: "thread.renamed", bot, thread, title: res.title });
    } catch {
      // Automatic titling fails quietly and keeps the initial first-words title.
    }
  };
  const MAX_LOCAL_CREATED_AT = 200;
  const MAX_DROPPED_UNKNOWN_LOCALS = 200;
  const MAX_CHAT_SNAPSHOT_SINCE = 200;
  const localMetaById = new Map<string, { createdMs: number; shop: string | null }>();
  const droppedUnknownLocalIds = new Map<string, { shop: string | null; bot: string; createdMs: number }>();
  const chatSnapshotSinceMs = new Map<string, number>();
  const recordChatSnapshotSince = (chatKey: string, sinceMs: number) => {
    if (chatSnapshotSinceMs.has(chatKey)) chatSnapshotSinceMs.delete(chatKey);
    chatSnapshotSinceMs.set(chatKey, sinceMs);
    while (chatSnapshotSinceMs.size > MAX_CHAT_SNAPSHOT_SINCE) {
      const oldest = chatSnapshotSinceMs.keys().next().value;
      if (oldest === undefined) break;
      chatSnapshotSinceMs.delete(oldest);
    }
  };
  const recordLocalMeta = (id: string, createdMs: number, shop?: string | null) => {
    const existing = localMetaById.get(id);
    const origShop = existing ? existing.shop : shop !== undefined ? shop : state.shops.current;
    if (existing) localMetaById.delete(id);
    localMetaById.set(id, { createdMs, shop: origShop });
    while (localMetaById.size > MAX_LOCAL_CREATED_AT) {
      const oldest = localMetaById.keys().next().value;
      if (oldest === undefined) break;
      localMetaById.delete(oldest);
    }
  };
  const recordDroppedUnknown = (id: string, shop: string | null, bot: string, createdMs: number) => {
    if (droppedUnknownLocalIds.has(id)) droppedUnknownLocalIds.delete(id);
    droppedUnknownLocalIds.set(id, { shop, bot, createdMs });
    while (droppedUnknownLocalIds.size > MAX_DROPPED_UNKNOWN_LOCALS) {
      const oldest = droppedUnknownLocalIds.keys().next().value;
      if (oldest === undefined) break;
      droppedUnknownLocalIds.delete(oldest);
    }
  };
  const dispatch = (a: Action, remember = true) => {
    // what Settings › Report a problem lists (kept in memory only, one masked line each)
    if (a.type === "error" && a.message) recordError("chat", a.message);
    else if (a.type === "send.failed") recordError("chat", a.error);
    else if (a.type === "chat.failed") recordError("chat", a.message);
    // A deliberate sign-out: what each held row would send goes with the rows, whether or not any is left (reducer.ts `drafts.cleared`, item 377).
    // Every reader of `held` goes through a row in the queue or an unknown steer, which that action drops, and ids are never used twice, so
    // nothing could send these after it. They are let go here so the words and the readers of their files do not stay in memory after it.
    // A drain that has not handed its message over sends nothing after it either (`sendHeld` compares `draftGen` after every wait), so its
    // reservation goes too: the next person's held message does not wait on a read of the signed-out person's files, which may take long or
    // never end. One that handed its message over keeps its chat's reservation until its send answers (CodeRabbit on #1180).
    // A switch of workspace is the same for the rows it takes (reducer.ts `shop.switched`, item 375): a drain of the workspace left sends
    // nothing after it (`sendHeld` compares `shopSwitches`), so the same member's held message in the workspace shown now does not wait on it.
    if (a.type === "drafts.cleared" || a.type === "shop.switched") {
      pendingFirstRunRename = null;
      deferredRestore = null;
      expiredScope = null;
      rekeyPreparedAfterExpiry = false;
      if (a.type === "drafts.cleared") sessionExpired = false;
      if (a.type === "shop.switched") {
        shopSwitches += 1;
        dropRetryFilesForWorkspace();
      } else {
        forgetRetryFiles();
      }
      held.clear();
      clearPendingRemainingJobs();
      chatSnapshotSinceMs.clear();
      for (const [bot, drain] of flushing) if (!drain.handed) flushing.delete(bot);
    } else if (a.type === "chat.forget") {
      clearPendingRemainingJobs(a.bot);
      dropRetryFilesForChat(a.bot);
    } else if (a.type === "thread.gone") {
      clearPendingRemainingJobs(threadKey(a.bot, a.thread));
      dropRetryFilesForChat(threadKey(a.bot, a.thread));
    } else if (a.type === "local.user") {
      if (!a.held) {
        chatSendSeq.set(a.bot, (chatSendSeq.get(a.bot) ?? 0) + 1);
        clearPendingRemainingJobs(a.bot);
      }
      dropRetryFilesForChat(a.bot);
    } else if (a.type === "local.handoff") {
      chatSendSeq.set(a.bot, (chatSendSeq.get(a.bot) ?? 0) + 1);
      clearPendingRemainingJobs(a.bot);
      dropRetryFilesForChat(a.bot);
    }
    const next = reduce(state, a);
    if (next === state) return;
    if (a.type === "shop.switched") navigation.clear();
    else if (remember && a.type !== "ui.navigate") navigation.record(state, next);
    const prev = state;
    state = next;
    // Before any reader is told: a draft is kept under the workspace the pages show (app/draftScope.ts), so a render this change causes
    // must already read the new workspace's. A null (signed out, no list) leaves the workspace that was open.
    if (a.type === "shops") {
      setDraftShop(state.shops.current);
      clearChatgptAutoOfferOnScopeChange(state.shops.current);
      if (state.shops.current !== prev.shops.current) clearPendingRemainingJobs();
      if (state.shops.current !== null && (!prev.shops.loaded || prev.shops.current === state.shops.current)) {
        // Reconcile any pre-hydration explicit ChatGPT dismissals for chats that hydrated before shops.list resolved on startup
        // (or on a same-workspace refresh). On an actual workspace switch, state.chats still holds the previous workspace's chats
        // until showShop() clears and hydrates the new workspace; wait for the new workspace's chat.opened instead.
        for (const [chatKey, chat] of Object.entries(state.chats)) {
          if (!chat.loaded) continue;
          const msgs = chat.items
            .filter((i): i is MessageItem => i.kind === "user" && !isEphemeralMessageId(i.id))
            .map((i) => ({ id: i.id, role: "user" as const, text: i.sent ?? i.text, ts: i.ts }));
          if (msgs.length) {
            reconcilePendingExplicitChatgptOffers(state.shops.current, chatKey, msgs, {
              snapshotSinceMs: chatSnapshotSinceMs.get(chatKey),
            });
          }
        }
      }
    }
    if (a.type === "chat.opened") {
      const pending = getPendingRemainingJobs(state.shops.current, a.bot);
      const prevSession = prev.chats[a.bot]?.sessionId;
      const nextSession = state.chats[a.bot]?.sessionId;
      if (
        pending &&
        ((prevSession !== undefined && nextSession !== prevSession) ||
          (prevSession === undefined && nextSession !== undefined && pending.started === null) ||
          !state.chats[a.bot]?.items.some((i) => i.kind === "user" && i.id === pending.localMsgId))
      ) {
        clearPendingRemainingJobs(a.bot);
      }
    }
    // Track local send metadata, promote held explicit dismissals into `pendingExplicit` at handoff/steer start (when chat
    // history is loaded), and clear confirmed unsent/dropped rows immediately. `send.failed`, `steerUnknown`, and in-flight
    // steers wait for delivery outcome.
    if (a.type === "local.user" && !a.replay) {
      recordLocalMeta(a.id, a.now, state.shops.current);
    } else if ((a.type === "local.handoff" || a.type === "queue.steering") && a.id) {
      const handoffId = a.id;
      const chat = state.chats[a.bot];
      const item = chat?.items.find((i): i is MessageItem => i.kind === "user" && i.id === handoffId);
      if (chat && item) {
        const handoffAtMs = a.type === "local.handoff" ? (a.now ?? now()) : now();
        const isSteering = a.type === "queue.steering";
        const handoffAtSec = handoffAtMs / 1000;
        const wireText = item.sent ?? item.text;
        recordLocalMeta(handoffId, handoffAtMs);
        const droppedRec = droppedUnknownLocalIds.get(handoffId);
        const isResendOfUnknown = droppedRec !== undefined;
        if (droppedRec) recordDroppedUnknown(handoffId, droppedRec.shop, droppedRec.bot, handoffAtMs);
        const anchor = computePendingAnchor(
          chat.items,
          handoffId,
          Boolean(chat.loaded),
          isSteering ? { asAppended: true } : undefined,
        );
        if (anchor) {
          promoteHeldExplicitDismissalToPending(
            handoffId,
            {
              afterDurableId: anchor.afterDurableId,
              occurrenceAfter: anchor.occurrenceAfter,
              uncertainBefore: anchor.uncertainBefore,
              at: handoffAtSec,
              text: wireText,
            },
            { preserveExisting: isResendOfUnknown },
          );
        }
      }
    } else if (a.type === "queue.steered") {
      const stillInChat = Boolean(state.chats[a.bot]?.items.some((i) => i.kind === "user" && i.id === a.id));
      if (!a.ok && !a.unknown) {
        if (droppedUnknownLocalIds.has(a.id)) {
          discardLatestPendingAttempt(a.id, { demoteIfHeld: stillInChat });
        } else if (stillInChat) {
          demotePendingExplicitToHeld(a.id);
        } else {
          clearLocalPendingExplicitDismissal(a.id);
          localMetaById.delete(a.id);
        }
      } else if (!a.ok && a.unknown && !stillInChat) {
        if (isEphemeralMessageId(a.id)) {
          const meta = localMetaById.get(a.id);
          recordDroppedUnknown(a.id, meta ? meta.shop : prev.shops.current, a.bot, meta ? meta.createdMs : a.now);
        }
      }
    } else if (a.type === "queue.resend") {
      const prevRow = prev.chats[a.bot]?.items.find((i): i is MessageItem => i.kind === "user" && i.id === a.id);
      if (prevRow?.steerUnknown && isEphemeralMessageId(a.id)) {
        const meta = localMetaById.get(a.id);
        recordDroppedUnknown(a.id, meta ? meta.shop : prev.shops.current, a.bot, meta ? meta.createdMs : prevRow.ts * 1000);
      }
    } else if (a.type === "queue.drop") {
      const prevChat = prev.chats[a.bot];
      const dropped = prevChat?.items.find((i): i is MessageItem => i.kind === "user" && i.id === a.id);
      const isUnknownSteer = Boolean(dropped?.steerUnknown) || droppedUnknownLocalIds.has(a.id);
      if (isUnknownSteer && prevChat?.steering !== a.id) {
        if (isEphemeralMessageId(a.id)) {
          const meta = localMetaById.get(a.id);
          recordDroppedUnknown(a.id, meta ? meta.shop : prev.shops.current, a.bot, meta ? meta.createdMs : (dropped?.ts ?? 0) * 1000);
        }
      } else if (!isUnknownSteer && prevChat?.steering !== a.id) {
        clearLocalPendingExplicitDismissal(a.id);
        localMetaById.delete(a.id);
      }
    } else if (a.type === "queue.unsent") {
      if (!droppedUnknownLocalIds.has(a.id)) {
        clearLocalPendingExplicitDismissal(a.id);
        localMetaById.delete(a.id);
      }
    } else if (a.type === "drafts.cleared" || a.type === "shop.switched") {
      for (const [botKey, chat] of Object.entries(prev.chats)) {
        for (const item of chat.items) {
          if (item.kind !== "user" || chat.steering === item.id) continue;
          const isUnknownSteer = Boolean(item.steerUnknown) || droppedUnknownLocalIds.has(item.id);
          if (isUnknownSteer) {
            if (isEphemeralMessageId(item.id)) {
              const meta = localMetaById.get(item.id);
              recordDroppedUnknown(item.id, meta ? meta.shop : prev.shops.current, botKey, meta ? meta.createdMs : item.ts * 1000);
            }
          } else if (item.held || item.leaving) {
            clearLocalPendingExplicitDismissal(item.id);
            localMetaById.delete(item.id);
          }
        }
      }
    }
    // Reconcile any dismissed unhydrated local-N explicit ChatGPT offer onto its durable runtime id when history hydrates
    // (both same-run local rows and pre-hydration dismissals persisted across a reload before chat.opened). Always pass
    // every `hydratedLocalPairs` match to `reconcileExplicitChatgptOfferId` so dismissals stay in sync with `applyOpened`,
    // while passing `{ snapshotSinceMs: a.since, preserveNewerAttempts: droppedUnknownLocalIds.has(localId) }` so a stale
    // snapshot still promotes the paired durable copy while retaining any newer resend attempt (`at * 1000 >= a.since`)
    // and keeping its tracking maps intact until resolved. Errored local rows with no server twin (when the snapshot
    // postdates the send) are confirmed non-delivered so their pending fingerprints are cleared here while keeping their
    // in-memory dismissal so the errored bubble stays suppressed on screen. Unmatched `steerUnknown` rows (visible or
    // dropped) are cleaned up AFTER `reconcilePendingExplicitChatgptOffers` has had a chance to promote or bind any
    // delivered copy in `a.res.messages`.
    if (a.type === "chat.opened") {
      if (a.since !== undefined) recordChatSnapshotSince(a.bot, a.since);
      else chatSnapshotSinceMs.delete(a.bot);
      const prevItems = prev.chats[a.bot]?.items;
      const matchedLocalIds = new Set<string>();
      if (prevItems?.length) {
        const pairs = hydratedLocalPairs(prevItems, a.res.messages);
        for (const [localId, durableId] of pairs) {
          matchedLocalIds.add(localId);
          const resolved = reconcileExplicitChatgptOfferId(state.shops.current, a.bot, localId, durableId, {
            snapshotSinceMs: a.since,
            preserveNewerAttempts: droppedUnknownLocalIds.has(localId),
          });
          if (resolved) {
            localMetaById.delete(localId);
            droppedUnknownLocalIds.delete(localId);
          }
        }
        for (const item of prevItems) {
          if (item.kind === "user" && isEphemeralMessageId(item.id) && Boolean(item.error) && !matchedLocalIds.has(item.id)) {
            const createdMs = localMetaById.get(item.id)?.createdMs ?? item.ts * 1000;
            if (a.since !== undefined && createdMs >= a.since) continue;
            if (droppedUnknownLocalIds.has(item.id)) {
              // Keep any unknown earlier steer entry intact until reconcilePendingExplicitChatgptOffers runs below.
              discardLatestPendingAttempt(item.id, { keepInMemoryDismissal: true });
            } else {
              clearLocalPendingExplicitDismissal(item.id, { keepInMemoryDismissal: true });
              localMetaById.delete(item.id);
            }
          }
        }
      }
      const matchedPendingKeys = reconcilePendingExplicitChatgptOffers(state.shops.current, a.bot, a.res.messages, {
        snapshotSinceMs: a.since,
      });
      if (prevItems?.length) {
        for (const item of prevItems) {
          if (item.kind !== "user") continue;
          const isVisibleUnknown = Boolean(item.steerUnknown) || (Boolean(item.error) && droppedUnknownLocalIds.has(item.id));
          if (isEphemeralMessageId(item.id) && isVisibleUnknown && !matchedLocalIds.has(item.id)) {
            if (isLocalPendingMatchedOrBound(item.id, matchedPendingKeys)) {
              if (confirmLocalSendDelivered(item.id, matchedPendingKeys, { snapshotSinceMs: a.since })) {
                droppedUnknownLocalIds.delete(item.id);
                localMetaById.delete(item.id);
              }
              continue;
            }
            const createdMs = localMetaById.get(item.id)?.createdMs ?? item.ts * 1000;
            if (a.since !== undefined && createdMs >= a.since) continue;
            clearLocalPendingExplicitDismissal(item.id, { keepInMemoryDismissal: true });
            droppedUnknownLocalIds.delete(item.id);
            localMetaById.delete(item.id);
          }
        }
      }
      for (const [id, rec] of [...droppedUnknownLocalIds.entries()]) {
        if (rec.bot !== a.bot || rec.shop !== state.shops.current) continue;
        if (prevItems?.some((i) => i.kind === "user" && i.id === id)) continue;
        if (isLocalPendingMatchedOrBound(id, matchedPendingKeys)) {
          if (confirmLocalSendDelivered(id, matchedPendingKeys, { snapshotSinceMs: a.since })) {
            droppedUnknownLocalIds.delete(id);
            localMetaById.delete(id);
          }
          continue;
        }
        if (a.since !== undefined && rec.createdMs >= a.since) continue;
        clearLocalPendingExplicitDismissal(id);
        droppedUnknownLocalIds.delete(id);
        localMetaById.delete(id);
      }
    }
    // Record completed live (non-hydrated, non-replay) assistant results so restored history or replayed events never burn the pending ChatGPT offer.
    if (a.type === "event" && a.ev.replay !== true && ((a.ev.event === "message" && !a.ev.watch) || (a.ev.event === "turn.end" && a.ev.outcome === "done"))) {
      const key = a.ev.session ? folderKey(a.ev.bot, a.ev.session) : a.ev.bot;
      const chat = state.chats[key];
      if (chat && hasCompletedChatResult(chat.items, !!chat.turn)) {
        recordLiveChatResult(state.shops.current, key);
      }
    }
    if (a.type === "event" && a.ev.event === "turn.start") {
      clearMachineInputs(actions, inputsOf(a.ev.session ? folderKey(a.ev.bot, a.ev.session) : a.ev.bot));
    }
    if (a.type === "event" && (a.ev.event === "message.taken" || a.ev.event === "message.dropped")) {
      const key = a.ev.session ? folderKey(a.ev.bot, a.ev.session) : a.ev.bot;
      // A queued input is taken just before its next turn starts. Only an input joining an existing turn can be
      // released here; otherwise that following turn.start would accidentally consume a second queued message.
      if (a.ev.event === "message.dropped" || state.chats[key]?.turn) clearMachineInputs(actions, inputsOf(key), a.ev.id);
    }
    snapshot = null;
    listeners.emitSnapshot();
    opts.onAction?.(a, state, prev);
    // Moving through history is a view change only, including when a message is waiting in the queue.
    if (a.type !== "ui.navigate") flushQueues();
  };
  // Prevents concurrent double-submits of the in-chat skipped-question card while `memory.remember` is in flight.
  let savingFirstRunAsk = false;
  // The first-run setup's profile as it is kept: cleaned (no stray spaces, known places only), in the state for the
  // account row and Home, and on this computer for the next start.
  const keepShop = (draft: ShopProfile) => {
    const shop = cleanShop(draft);
    dispatch({ type: "ui.shop", shop });
    writeStored(SHOP_KEY, JSON.stringify(shop));
  };
  // Thread chats (`fold:<bot>:<thread>` keys threadRoute made) and the ones removed here: a removed thread's held
  // rows never go out, not even when the archive itself ends its turn
  const threadKeys = new Set<string>();
  const goneThreads = new Set<string>();
  /** A thread chat whose thread is removed, archived or no longer listed: nothing of it is sent. */
  const threadGone = (key: string) => {
    if (goneThreads.has(key)) return true;
    if (!threadKeys.has(key)) return false;
    const { bot, session } = chatTarget(key);
    return !(state.threads[bot] ?? []).some((r) => r.thread === session);
  };
  /** Why a message made in workspace `shop` (app/draftScope.ts, "" for none) must not go now, or null when it may (item 375). `chat.attach`
   *  and `chat.send` name no workspace: the runtime takes each for the one it shows when it arrives, so a message made in one and sent once
   *  another is shown would reach the member of the same name there (Manut's own chat is "buddy" in every workspace). "switching": a switch is
   *  on its way, and the runtime shows the other workspace from the moment it takes `shops.switch`, before the app knows. "moved": another
   *  workspace is shown. A switch there and back leaves the message in its own workspace again, and it may go. */
  const shopLeft = (shop: string): "switching" | "moved" | null =>
    state.shops.switching !== null ? "switching" : shopOf(shop) !== shopOf() ? "moved" : null;
  /** Verified identity scope for an unexpected session expiry: non-null account + non-empty workspace + unchanged draftGen.
   *  Fail closed: returns null whenever account or workspace identity cannot be proven. */
  const verifiedExpiredScope = (): { shop: string; account: string; gen: number } | null =>
    sessionExpired &&
    expiredScope !== null &&
    expiredScope.shop !== null &&
    expiredScope.shop !== "" &&
    expiredScope.account !== null &&
    expiredScope.account !== "" &&
    expiredScope.gen === draftGen()
      ? { shop: expiredScope.shop, account: expiredScope.account, gen: expiredScope.gen }
      : null;
  /** Fail-closed cleanup of all held/queued messages belonging to chat `key` (e.g. deleted server thread or failed re-create). */
  const dropChatHeld = (key: string) => {
    const ids = new Set<string>(state.chats[key]?.queue ?? []);
    for (const [id, p] of held) {
      if (p.bot === key) {
        ids.add(id);
        held.delete(id);
      }
    }
    for (const id of ids) dispatch({ type: "queue.unsent", bot: key, id });
  };
  /** Every chat whose held head can go out now sends it (exactly once: it leaves the queue before the request). None goes while a switch is on
   *  its way, nor one held in a workspace no longer shown (`shopLeft`): the switch's `shop.switched` takes those rows, and a switch that did not
   *  happen lets them go once it has ended (item 375). */
  const flushQueues = () => {
    // Fail closed: never flush waiting messages while a workspace switch is in flight or while an expired session's returning account/workspace is unverified.
    if (state.shops.switching !== null || expiredScope !== null || sessionExpired) return;
    const hasAccount = typeof bridge.account === "function";
    for (const bot of Object.keys(state.chats)) {
      if (threadGone(bot)) continue;
      const id = queueReady(state, bot);
      const p = id ? held.get(id) : undefined;
      if (
        id &&
        p &&
        hasAccount &&
        (p.account === null || currentAccount === null || p.account !== currentAccount)
      ) {
        held.delete(id);
        dispatch({ type: "queue.unsent", bot, id });
        continue;
      }
      if (id && !flushing.has(bot) && !(p && shopLeft(p.shop))) void sendHeld(bot, id);
    }
  };
  /** What went wrong with a send that failed with `e`, as its row and whoever sent it are told. A mid-POST `signed_out`
   *  that is NOT proven unsent (`!isUnsentError(e)`) may already have been taken by the server, so mark it `unsure`. */
  const wrongWith = (e: unknown): NonNullable<Refusal> => ({
    error: errText(e),
    ...(isBridgeError(e) && (e.code === UNCONFIRMED || (e.code === "signed_out" && !isUnsentError(e)))
      ? { unsure: true as const }
      : {}),
  });
  const sendHeld = async (bot: string, id: string) => {
    const p = held.get(id);
    const mine = { handed: false, id, entry: p ?? null, rekeyed: false };
    flushing.set(bot, mine);
    try {
      // `leaving` until the hand-over below: a deliberate sign-out while its files are read and attached takes the row at once
      dispatch({ type: "queue.take", bot, id, now: now(), ...(p ? { leaving: true } : {}) });
      if (!p) return;
      held.delete(id);
      // A deliberate sign-out while this message's files are read and attached (item 377): its row has left the queue, and its words and
      // files are the signed-out person's. The cleanup's `drafts.cleared` takes the row at once (`leaving`), and after every wait the number
      // it was held under is compared: once it moved nothing more goes, no file is attached and the message is not sent (`queue.unsent`, which
      // finds no row left), never offered to send again (CodeRabbit on #1180). A file attached before the sign-out stays where Hermes keeps
      // attachments, with no message that names it.
      const ended = () => draftGen() !== p.gen;
      // A switch of workspace while its files are read and attached (item 375): the runtime would take what follows for the workspace it shows
      // by then, so nothing more goes, as after a sign-out. Its row was the other workspace's chat's, which the switch's `shop.switched` takes
      // with every row still held there (`shopSwitches`), so it stops even when that workspace is shown again by the time a file is read, and a
      // switch still on its way stops it too, as the runtime may show the other workspace already. Once a file is attached, any move at all
      // stops it (`writeAt`): the runtime lets go of a file held for the next message whenever it shows another workspace, there and back
      // included (runtime/http/host.ts `switchTo`), and the message would name a file that is gone.
      let writeAt: number | null = null;
      const hasAccount = typeof bridge.account === "function";
      const accountMismatch = () =>
        hasAccount
          ? p.account === null || currentAccount === null || p.account !== currentAccount
          : p.account !== null && p.account !== currentAccount;
      const stop = () => ended() || accountMismatch() || shopLeft(p.shop) !== null || shopSwitches !== p.sw || (writeAt !== null && shopMoves !== writeAt);
      let seq = (chatSendSeq.get(bot) ?? 0) + 1;
      chatSendSeq.set(bot, seq);
      dropRetryFilesForChat(bot);
      const to = chatTarget(bot);
      try {
        let wire = p.wire;
        let files: { files?: string[] } = {};
        if (p.files?.length) {
          const results: AttachResult[] = [];
          for (const f of p.files) {
            if (stop()) {
              dispatch({ type: "queue.unsent", bot, id });
              return;
            }
            const data = await f.read();
            if (mine.rekeyed) return;
            if (sessionExpired || expiredScope !== null) break;
            if (stop()) {
              dispatch({ type: "queue.unsent", bot, id });
              return;
            }
            writeAt ??= shopMoves;
            results.push(await bridge.request("chat.attach", { bot: to.bot, kind: f.attach, name: f.name, data_base64: data }));
            if (mine.rekeyed) return;
            if (stop()) {
              dispatch({ type: "queue.unsent", bot, id });
              return;
            }
          }
          wire = toWire(promptText(p.text, results), skillNames.get(bot) ?? []);
          files = heldFiles(results);
        }
        if (mine.rekeyed) return;
        if (sessionExpired || expiredScope !== null) {
          const scope = verifiedExpiredScope();
          if (scope && p.account === scope.account && p.shop === scope.shop && !ended() && shopSwitches === p.sw) {
            held.set(id, p);
            dispatch({ type: "queue.rehold", bot, id, front: true });
          } else {
            dispatch({ type: "queue.unsent", bot, id });
          }
          return;
        }
        if (stop()) {
          dispatch({ type: "queue.unsent", bot, id });
          return;
        }
        // Nothing is awaited between this look and the request: from here the message is the bot's, and a sign-out leaves its row and this
        // drain's reservation (`mine.handed`, whether the hand-over began: from then on the message may have reached Hermes).
        mine.handed = true;
        dispatch({ type: "local.handoff", bot, id, now: now(), sent: wire });
        seq = chatSendSeq.get(bot) ?? 0;
        // queued: when Hermes is still busy (its own next turn: a steer it took during the final answer, or one held
        // through a compression), this waits behind it in Hermes' FIFO instead of steering or interrupting it
        const sent = await guardedSend({ ...to, text: wire, ...(p.reply_to ? { reply_to: p.reply_to } : {}), queued: true, ...files, ...giving(p.mayGive) });
        sentOk(bot, id, sent, { gen: p.gen, sw: p.sw, shop: p.shop, seq });
        idleLater(bot, id);
      } catch (e) {
        if (mine.rekeyed) return;
        // Re-hold ONLY errors explicitly proven unsent before server execution (`isUnsentError(e)`: pre-POST abort or
        // direct 401 on the POST itself). Never re-hold a `signed_out` thrown after a POST left and may have succeeded.
        const scope = verifiedExpiredScope();
        if (
          isBridgeError(e) &&
          e.code === "signed_out" &&
          isUnsentError(e) &&
          scope !== null &&
          p.account === scope.account &&
          p.shop === scope.shop &&
          !ended() &&
          shopSwitches === p.sw &&
          !goneThreads.has(bot) &&
          state.chats[bot]?.items.some((i) => i.kind === "user" && i.id === id)
        ) {
          held.set(id, p);
          dispatch({ type: "queue.rehold", bot, id, front: true });
        } else if (stop() && !mine.handed) dispatch({ type: "queue.unsent", bot, id });
        else {
          const wrong = wrongWith(e);
          dispatch({ type: "send.failed", bot, id, ...wrong });
          if (
            p.files?.length &&
            !wrong.unsure &&
            !ended() &&
            shopSwitches === p.sw &&
            shopLeft(p.shop) !== "moved" &&
            !goneThreads.has(bot) &&
            (chatSendSeq.get(bot) ?? 0) === seq &&
            state.chats[bot]?.items.some((i) => i.kind === "user" && i.id === id)
          ) {
            keepRetryFiles(bot, id, p.files, p.shop);
          }
        }
      }
    } finally {
      // only its own: a sign-out may have retired this drain's reservation, and the next person's drain may hold the chat now
      if (flushing.get(bot) === mine) flushing.delete(bot);
      flushQueues();
    }
  };
  /** A send Hermes ran no turn for (a command it answered at once) must not hold the queue forever. */
  const idleLater = (bot: string, id: string) => {
    setTimeout(() => dispatch({ type: "queue.idle", bot, id }), PENDING_TURN_MS);
  };
  /** A held row of `bot`: the text it carries, or null when it is not waiting. */
  const heldRow = (bot: string, id: string) =>
    state.chats[bot]?.queue?.includes(id) ? (held.get(id) ?? null) : null;
  /** After a turn: drop the texts kept for rows that can no longer go out (steered in and read, or gone). */
  const pruneHeld = (bot: string) => {
    const c = state.chats[bot];
    for (const [id, p] of held) {
      if (p.bot !== bot) continue;
      const row = c?.items.find((i) => i.kind === "user" && i.id === id);
      if (!row || (row.kind === "user" && !row.held && !row.steerUnknown)) held.delete(id);
    }
  };
  /** A row of `bot` whose steer got no answer (it waits for Send or Delete): the text it carries, or null. */
  const unknownRow = (bot: string, id: string) =>
    state.chats[bot]?.items.some((i) => i.kind === "user" && i.id === id && i.steerUnknown) ? (held.get(id) ?? null) : null;
  /** Typed in chat `key` (a bot's main chat or a thread) while its turn runs. `how` (the sender's key, else Settings'
   *  choice, chat/box/keys.ts) says what it does: `steer` hands it to that turn at once (messenger style: the bot keeps
   *  working and takes it in, no interrupt); `queue` holds it (steer queue, the ↵ ↓ × buttons) and sends it when the
   *  turn ends. Where it cannot be steered (files, a Reply there target, a `/` command Hermes runs itself, no turn yet,
   *  the bridge coming back, a refused steer ahead of it) it is held whatever `how` says. False when nothing runs
   *  there: send it now. `shop`: the workspace it is held in (`sendScope`), the one shown now unless its sender names another. */
  const followUpOf = opts.followUp ?? (() => savedFollowUp("member"));
  const holdIfBusy = (key: string, id: string, p: { text: string; wire: string; reply_to?: string; files?: OutFile[]; mayGive?: boolean }, row: Extract<Action, { type: "local.user" }>, how?: FollowUp, shop = draftShop()) => {
    if (!mustHold(state, key)) return false;
    const hasAccount = typeof bridge.account === "function";
    const scope = verifiedExpiredScope();
    const liveAccount = currentAccount ?? (typeof bridge.account?.() === "string" ? bridge.account() : null);
    const account = scope ? scope.account : liveAccount;
    const heldShop = scope ? scope.shop : shop;
    // Fail closed on account-scoped runtimes: never hold a waiting message while disconnected/expired without a verified
    // non-null account and workspace scope (so an unknown-identity queue entry can never leak to a different account).
    if (hasAccount && (sessionExpired || state.conn !== "open") && (!account || !heldShop)) return false;
    held.set(id, { bot: key, ...p, gen: draftGen(), shop: heldShop, sw: shopSwitches, account });
    const c = state.chats[key];
    // only behind rows that are themselves being steered in: never ahead of one that waits
    const ahead = (c?.queue ?? []).every((q) => c?.items.some((i) => i.kind === "user" && i.id === q && i.autoSteer));
    const wanted = (how ?? followUpOf()) === "steer";
    const steer = wanted && !!c?.turn && !c.stale && !p.files?.length && !p.reply_to && !p.wire.trimStart().startsWith("/") && ahead;
    dispatch({ ...row, held: true, ...(steer ? { steer } : {}) });
    steerNext(key);
    return true;
  };
  /** The queue head of `key`, when it is a message being steered in and nothing is steering: steer it now. */
  const steerNext = (key: string) => {
    const c = state.chats[key];
    const head = c?.queue?.[0];
    if (!head || !c.turn || c.steering) return;
    if (c.items.some((i) => i.kind === "user" && i.id === head && i.autoSteer)) void actions.queueSteer(head, key);
  };
  /** What a message says when a person typed it for Manut (`mayGive`), on a runtime whose Manut can give work out; nothing on any other. */
  const giving = (mayGive: boolean | undefined): { may_give?: true } => (mayGive && bridge.capabilities?.chatJobs ? { may_give: true } : {});
  /** Row `id` of chat `key` was taken. When a member of the team has the work it asked for, no turn follows whose events would move the chat up
   *  in the list, so that is done here. When a multi-job message leaves remaining parts (item 383k), hold them in memory scoped strictly to
   *  the current workspace, chat, and send sequence. */
  const sentOk = (
    key: string,
    id: string,
    { given, remaining_jobs }: OpMap["chat.send"]["result"],
    scope?: { gen: number; sw: number; shop: string; seq: number; followUp?: true },
  ) => {
    const remainingOnly = !given && remaining_jobs !== undefined;
    dispatch({
      type: "send.ok",
      bot: key,
      id,
      now: now(),
      ...(given ? { given } : {}),
      ...(remainingOnly ? { remainingOnly: true as const } : {}),
      ...(scope?.followUp ? { followUp: true as const } : {}),
    });
    const { bot, session } = chatTarget(key);
    if (remaining_jobs) {
      const currentShop = state.shops.current;
      const scopeOk =
        currentShop !== null &&
        remaining_jobs.shop === currentShop &&
        (!scope ||
          (draftGen() === scope.gen &&
            shopSwitches === scope.sw &&
            (!scope.shop || currentShop === scope.shop) &&
            (chatSendSeq.get(key) ?? 0) === scope.seq)) &&
        !goneThreads.has(key) &&
        Boolean(state.chats[key]?.items.some((i) => i.kind === "user" && i.id === id));
      if (scopeOk) {
        setPendingRemainingJobs(currentShop, key, {
          localMsgId: id,
          bot,
          ...(session ? { session } : {}),
          started: remaining_jobs.started,
          words: remaining_jobs.words,
          items: remaining_jobs.items,
          ...(remaining_jobs.with_before === true ? { withBefore: true as const } : {}),
          ...(remaining_jobs.before_task_id !== undefined ? { beforeTaskId: remaining_jobs.before_task_id } : {}),
          ...(remaining_jobs.cost_satang !== undefined ? { costSatang: remaining_jobs.cost_satang } : {}),
        });
      }
    }
    const row = given && session ? (state.threads[bot] ?? []).find((r) => r.thread === session) : undefined;
    if (row) dispatch({ type: "thread.upsert", bot, row: { ...row, last: now() / 1000 } });
  };
  /** Hands `message`, which row `id` of chat `key` shows already, to the runtime, and marks that row with what became of it. The answer says it
   *  too (`Refusal`), for a sender who is not in that chat. When `files` went with it and the refusal is confirmed (never when `unsure` is
   *  set), keep them in memory for Try again while the same session, workspace, chat and send remain current. */
  const handOver = async (
    key: string,
    id: string,
    message: OpMap["chat.send"]["params"],
    files?: readonly OutFile[],
    shop?: string,
    rehold?: { text: string; wire: string; reply_to?: string; files?: OutFile[]; mayGive?: boolean },
  ): Promise<Refusal> => {
    const gen = draftGen();
    const sw = shopSwitches;
    const atShop = shop ?? draftShop();
    const liveAccount = currentAccount ?? (typeof bridge.account?.() === "string" ? bridge.account() : null);
    const account = verifiedExpiredScope()?.account ?? liveAccount;
    const seq = chatSendSeq.get(key) ?? 0;
    try {
      sentOk(key, id, await guardedSend(message), { gen, sw, shop: atShop, seq });
      return null;
    } catch (e) {
      // Re-hold ONLY errors explicitly proven unsent before server execution (`isUnsentError(e)`: pre-POST abort or
      // direct 401 on the first write). Never re-hold a `signed_out` after a POST left and may have been billed/started.
      const scope = verifiedExpiredScope();
      if (
        rehold &&
        isBridgeError(e) &&
        e.code === "signed_out" &&
        isUnsentError(e) &&
        scope !== null &&
        account === scope.account &&
        (!atShop || atShop === scope.shop) &&
        draftGen() === gen &&
        shopSwitches === sw &&
        !goneThreads.has(key) &&
        state.chats[key]?.items.some((i) => i.kind === "user" && i.id === id)
      ) {
        held.set(id, {
          bot: key,
          ...rehold,
          gen,
          shop: scope.shop,
          sw,
          account: scope.account,
        });
        dispatch({ type: "queue.rehold", bot: key, id });
        return null;
      }
      const wrong = wrongWith(e);
      dispatch({ type: "send.failed", bot: key, id, ...wrong });
      if (
        files?.length &&
        !wrong.unsure &&
        draftGen() === gen &&
        shopSwitches === sw &&
        shopLeft(atShop) !== "moved" &&
        !goneThreads.has(key) &&
        (chatSendSeq.get(key) ?? 0) === seq &&
        state.chats[key]?.items.some((i) => i.kind === "user" && i.id === id)
      ) {
        keepRetryFiles(key, id, files, atShop);
      }
      return wrong;
    }
  };
  /** A message in `bot`'s main chat, open or not (the open one's Send, and Home's Cmd+Enter, which leaves it closed).
   *  `withChip`: whether the chat box's "Reply there" chip goes along (and is then cleared). Only the chat box's own Send
   *  takes it. A send from elsewhere (Home's ask box, a page's "say it in words" box) cannot show the chip, so it neither
   *  carries another conversation along unseen nor uses up the chip the person set for their next message there. `mayGive`: `send`'s. */
  const sendIn = async (bot: string | null, text: string, how?: FollowUp, withChip = true, mayGive?: boolean): Promise<Refusal> => {
    const t = text.trim();
    if (!bot || !t) return null;
    const id = `local-${++localSeq}`;
    const chip = withChip ? (state.replyTo[bot] ?? null) : null;
    const reply = chip ? { source: chip.source, label: chip.place } : undefined;
    const wire = toWire(t, skillNames.get(bot) ?? []);
    // a turn runs: manut holds it (steer queue) and sends it when the turn ends, or steers it in (`how`)
    if (holdIfBusy(bot, id, { text: t, wire, ...(chip ? { reply_to: chip.session_id } : {}), mayGive }, { type: "local.user", bot, id, text: t, now: now(), reply, sent: wire, skills: tokenNames(t, bot) }, how)) {
      if (chip) dispatch({ type: "reply.set", bot, chip: null });
      return null;
    }
    dispatch({ type: "local.user", bot, id, text: t, now: now(), reply, sent: wire, skills: tokenNames(t, bot) });
    if (chip) dispatch({ type: "reply.set", bot, chip: null });
    return handOver(
      bot,
      id,
      { bot, text: wire, ...(chip ? { reply_to: chip.session_id } : {}), ...giving(mayGive) },
      undefined,
      undefined,
      { text: t, wire, ...(chip ? { reply_to: chip.session_id } : {}), mayGive },
    );
  };
  const fail = (e: unknown) => dispatch({ type: "error", message: errText(e) });
  const botArg = (bot?: string) => bot ?? state.selectedBot;

  /** The workspace a send is made in, and the look each of its writes makes first (item 375). A message with files goes out after its files are
   *  checked, read and attached, which is later than Send was pressed, and the runtime takes each write for the workspace it shows when it
   *  arrives (`shopLeft`). So a send takes the workspace its box was opened in (`shop`, app/draftScope.ts), else the one shown as it begins, and
   *  `look` throws, in words and with nothing more sent, once that workspace is not the one shown or may not be. A box that sent it gives the
   *  words and the files back to its own workspace's box (Composer.tsx `releaseFailed`), and nothing of it shows in the other workspace.
   *  Once the send has written something (`wrote`: a file attached, a thread made), any move at all stops it, a switch there and back
   *  included: the runtime lets go of a file held for the next message whenever it shows another workspace (runtime/http/host.ts `switchTo`),
   *  and the message would name a file that is gone. `gone` asks the same without throwing, for what follows a send that went. */
  type SendScope = { shop: string; look: () => void; wrote: () => void; gone: () => boolean };
  /** The refusal a send made in workspace `shop` meets now, or null when it may go: `shopLeft`'s, or, for a send that wrote something when the
   *  moves counted were `since` (`shopMoves`), any move since. That last is said as a switch that began, not as another workspace shown: a
   *  switch the runtime refused counts as a move too, as its reply may have been lost after it moved. A refusal while a switch was answered and
   *  the list that was to say where the runtime is failed asks for that list again, as `whileShown` does, so a later press can go through. */
  const refusal = (shop: string, since: number | null = null): Error | null => {
    const left = shopLeft(shop) ?? (since !== null && shopMoves !== since ? "began" : null);
    if (!left) return null;
    if (left === "switching" && switching?.answered) void loadShops();
    const words = left === "switching" ? "chat.notSentSwitching" : left === "moved" ? "chat.notSentMoved" : "chat.notSentSwitchBegan";
    return Object.assign(new Error(tr(words)), { code: left === "switching" ? "shop_switching" : "shop_moved" });
  };
  const sendScope = (shop: string = draftShop()): SendScope => {
    let writeAt: number | null = null;
    const look = () => {
      const refused = refusal(shop, writeAt);
      if (refused) throw refused;
    };
    // a send pressed while a switch is on its way, or one whose box was opened in a workspace no longer shown, sends nothing at all
    look();
    return {
      shop,
      look,
      // the first write only: the moves are counted from the first thing the runtime holds for this send
      wrote: () => {
        writeAt ??= shopMoves;
      },
      gone: () => shopLeft(shop) !== null || (writeAt !== null && shopMoves !== writeAt),
    };
  };
  /** The scope of `sendTo` and `sendAway`: a send with files, or one from a box that names its workspace (Home's), is looked at as above. Words
   *  alone from a page that names none (Run now, a page's own box, which do not wait for the answer) are sent as they always were, in the
   *  workspace shown, with nothing looked at (`docs/decisions/375-send-workspace-switch.md`). */
  const scopeOf = (files: OutFile[] | undefined, shop: string | undefined): SendScope =>
    files?.length || shop !== undefined ? sendScope(shop) : { shop: draftShop(), look: () => undefined, wrote: () => undefined, gone: () => false };

  /** Attach each file to `bot`'s next message, in order (`chat.attach`). One that cannot be read or attached rejects, so
   *  nothing is sent (and, for a new thread, none is made). Its send's `look` comes before each read and each attach, which each take a while
   *  (item 375), and before a failure is said, so a read or an attach that failed because the workspace moved says that, not that the file
   *  could not be attached. */
  const attachAll = async (bot: string, files: OutFile[], scope: SendScope): Promise<AttachResult[]> => {
    const results: AttachResult[] = [];
    for (const f of files) {
      scope.look();
      let data: string;
      try {
        data = await f.read();
      } catch (e) {
        scope.look();
        throw new Error(tr("att.failed", { name: f.name, error: errText(e) }), { cause: e });
      }
      scope.look();
      scope.wrote();
      try {
        results.push(await bridge.request("chat.attach", { bot, kind: f.attach, name: f.name, data_base64: data }));
      } catch (e) {
        scope.look();
        throw new Error(tr("att.failed", { name: f.name, error: errText(e) }), { cause: e });
      }
    }
    return results;
  };
  /** A message with files to `bot`'s main chat (the open one, or one Home sends to without opening it). `attached` is what
   *  attaching them already gave, for a caller that did it first (`sendTo`); without it they are attached here. A message
   *  that must wait attaches its own files when it goes out, whatever was passed. `scope`: the workspace it is made in (`sendScope`), looked
   *  at again here, as its caller may have waited since it began, and after the last file is attached. */
  const sendFilesIn = async (bot: string, text: string, files: OutFile[], how: FollowUp | undefined, attached: AttachResult[] | undefined, scope: SendScope): Promise<Refusal> => {
    scope.look();
    if (!files.length) return sendIn(bot, text, how);
    if (mustHold(state, bot)) {
      // held with its files: they are attached when it goes out (an attach stages for the very next send), in the workspace it was held in
      const id = `local-${++localSeq}`;
      const t = text.trim();
      const shown: SentFile[] = files.map(({ name, size, kind, url }) => ({ name, size, kind, url }));
      holdIfBusy(bot, id, { text, wire: toWire(t, skillNames.get(bot) ?? []), files }, { type: "local.user", bot, id, text: t, now: now(), files: shown, skills: tokenNames(t, bot) }, undefined, scope.shop);
      return null;
    }
    const results = attached ?? (await attachAll(bot, files, scope));
    // Nothing is awaited from this look to the request, so the bubble and the message are both of the workspace the send was made in.
    scope.look();
    const sent = toWire(promptText(text, results), skillNames.get(bot) ?? []);
    const id = `local-${++localSeq}`;
    const shown: SentFile[] = files.map(({ name, size, kind, url }) => ({ name, size, kind, url }));
    dispatch({ type: "local.user", bot, id, text: text.trim(), now: now(), files: shown, sent, skills: tokenNames(text.trim(), bot) });
    return handOver(bot, id, { bot, text: sent, ...heldFiles(results) }, files, scope.shop, { text, wire: toWire(text.trim(), skillNames.get(bot) ?? []), files });
  };
  /** The rest of a message with files to a thread, once its files are attached: the bubble, the thread's first words as
   *  its title, the send. `scope` is its send's (`sendScope`), as attaching took a while, and nothing is awaited from it to the request. */
  const sendThreadFiles = async (bot: string, thread: string, text: string, files: OutFile[], results: AttachResult[], scope: SendScope): Promise<Refusal> => {
    scope.look();
    const key = threadRoute(bot, thread);
    const id = `local-${++localSeq}`;
    const t = text.trim();
    const shown: SentFile[] = files.map(({ name, size, kind, url }) => ({ name, size, kind, url }));
    const sent = promptText(text, results);
    dispatch({ type: "local.user", bot: key, id, text: t, now: now(), files: shown, sent });
    const row = (state.threads[bot] ?? []).find((r) => r.thread === thread);
    if (row && !row.title) dispatch({ type: "thread.upsert", bot, row: { ...row, title: firstWords(bareText(t) || files[0].name), last: now() / 1000 } });
    return handOver(key, id, { bot, session: thread, text: sent, ...heldFiles(results) }, files, scope.shop, { text: t, wire: t, files });
  };

  const watchSeen = opts.watchSeen ?? localWatchSeen;
  /** The person saw `bot`'s automation answers up to now. */
  const markWatchSeen = (bot: string) => watchSeen.set(bot, now() / 1000);
  /** Answers in a (re)opened chat the person has not seen: unread, and one note for the bot. */
  const counted = new Map<string, number>(); // per bot: the newest missed answer already counted (a re-peek adds none)
  const catchUpWatch = (bot: string, msgs: readonly Msg[]) => {
    const seen = watchSeen.get(bot);
    if (seen === null || bot === state.selectedBot) return markWatchSeen(bot);
    const rows = newWatchRows(state.chats[bot], msgs, Math.max(seen, counted.get(bot) ?? -Infinity));
    if (!rows.length) return;
    counted.set(bot, Math.max(...rows.map((m) => m.ts)));
    dispatch({ type: "watch.missed", bot, count: rows.length });
    opts.onWatchMissed?.(bot, rows, state);
  };
  const shopChangedSince = (movesAtSend: number, shopAtSend: string | null) =>
    shopMoves !== movesAtSend || (shopAtSend !== null && state.shops.current !== shopAtSend);
  const loadChat = async (bot: string) => {
    let res: ChatOpenResult;
    const since = now();
    const movesAtSend = shopMoves;
    const shopAtSend = state.shops.current;
    try {
      res = await bridge.request("chat.open", { bot });
    } catch (e) {
      // A read from an earlier workspace or superseded switch never writes its failure into the workspace shown now (CodeRabbit rules 1 and 5).
      if (shopChangedSince(movesAtSend, shopAtSend)) return;
      // Without this the chat stays unloaded and the timeline shows "Loading…" forever (bot offline).
      dispatch({ type: "chat.failed", bot, message: errText(e) });
      throw e;
    }
    if (shopChangedSince(movesAtSend, shopAtSend)) return;
    catchUpWatch(bot, res.messages);
    dispatch({ type: "chat.opened", bot, res, now: now(), since });
  };
  /** A bot outside the sidebar list: ask its existing Bot Chat for the prompts waiting on the person. The bridge
   *  replays them as approval/clarify events, which reach Needs you; the chat itself is not kept, the bot is not
   *  listed, and a bot with no Bot Chat yet gets none (`existing_only`; it answers not_found, which is fine).
   *  One peek per bot per shop move (`shopMoves`): a peek sent after a move does not wait on one sent before it, while a
   *  held peek still counts missed watch rows if a refused switch settled back on the same displayed workspace (`shownShopEpoch`). */
  const peeking = new Map<string, number>();
  const peekAsks = async (bot: string) => {
    const at = shownShopEpoch;
    const movesAtSend = shopMoves;
    if (peeking.get(bot) === movesAtSend) return;
    peeking.set(bot, movesAtSend);
    const shopAtSend = state.shops.current;
    try {
      const res = await bridge.request("chat.open", { bot, existing_only: true });
      if (shownShopEpoch !== at || (shopAtSend !== null && state.shops.current !== shopAtSend) || switching !== null) return;
      catchUpWatch(bot, res.messages ?? []);
    } catch {
      /* no Bot Chat, or it cannot start: nothing can be waiting in it */
    } finally {
      if (peeking.get(bot) === movesAtSend) peeking.delete(bot);
    }
  };
  /** Every bot outside the list whose chat is not loaded: asked at start, after a reconnect (events were missed),
   *  and when the bot list changes (a new profile). bots.list reads offline for any profile not attached yet, so
   *  this does not filter by status. */
  const peekUnlisted = () => selectUnlisted(state).filter((b) => !state.chats[b.name]?.loaded).map((b) => peekAsks(b.name));
  const loadElsewhere = async (bot?: string) => {
    const b = botArg(bot);
    if (!b) return;
    try {
      const r = await bridge.request("elsewhere.list", { bot: b });
      dispatch({ type: "elsewhere", bot: b, sessions: r.sessions });
    } catch (e) {
      fail(e);
    }
  };
  const loadRoutines = async (bot?: string) => {
    const b = botArg(bot);
    if (!b) return;
    try {
      const r = await bridge.request("routines.list", { bot: b });
      dispatch({ type: "routines", bot: b, routines: r.routines });
    } catch (e) {
      fail(e);
    }
  };
  const loadAutomations = async () => {
    try {
      dispatch({ type: "automations", automations: (await bridge.request("automations.list", {})).automations });
    } catch {
      /* an older bridge without the op, or a failed read: the page shows what it last had */
    }
  };
  const loadModels = async (bot?: string, quiet = false) => {
    const b = botArg(bot);
    if (!b) return;
    // Capture workspace state and request sequence before waiting so a late answer or error from another workspace or an older read is dropped.
    const movesAtSend = shopMoves;
    const switchesAtSend = shopSwitches;
    const shopAtSend = state.shops.current;
    const req = (modelReq.get(b) ?? 0) + 1;
    modelReq.set(b, req);
    const stale = () =>
      modelReq.get(b) !== req || shopChangedSince(movesAtSend, shopAtSend) || shopSwitches !== switchesAtSend || switching !== null;
    try {
      const options = await bridge.request("models.options", { bot: b });
      if (stale()) return;
      dispatch({ type: "models", bot: b, options });
    } catch (e) {
      if (!quiet && !stale()) fail(e);
    }
  };

  const loadAgentBox = async (bot: string, thread?: string) => {
    const key = thread ? folderKey(bot, thread) : bot;
    // the WebSocket bridge is Hermes', whose bots answer through no agent of the person's: it is not asked
    if ((bridge as Partial<RuntimeAdapter>).kind === "websocket") {
      if (state.agentBox[key] !== null) dispatch({ type: "agentBox", key, box: null });
      return;
    }
    try {
      const { box } = await bridge.request("agent.box", thread ? { bot, session: thread } : { bot });
      dispatch({ type: "agentBox", key, box });
    } catch {
      // a runtime without the op (the WebSocket bridge, an older one) has no box of its own: the chat shows none
      dispatch({ type: "agentBox", key, box: null });
    }
  };
  const setAgentBox = async (change: BoxChange, bot: string, thread?: string): Promise<string | null> => {
    // Bypass goes only after its card was confirmed for this very chat in this workspace (item 356, chat/box/buddySkip.ts): a new
    // thread handed Home's picks, or any other caller, is refused here and the chat stays as it was
    if (!mayPick(state.shops?.current ?? null, thread ? folderKey(bot, thread) : bot, change.approval)) return tr("box.skip.refused");
    // `agent.set` names the chat and not the workspace (item 375): an answer that comes once a switch began, or while one is on its way, may
    // be the box of the chat of that name in the other workspace, and is not put on the box of the one shown.
    const at = shopMoves;
    try {
      const { box } = await bridge.request("agent.set", { ...(thread ? { bot, session: thread } : { bot }), ...change });
      if (shopMoves === at && state.shops.switching === null) dispatch({ type: "agentBox", key: thread ? folderKey(bot, thread) : bot, box });
      return null;
    } catch (e) {
      return errText(e);
    }
  };

  const online = (b: Bot) => b.status !== "offline";

  const setRoster = (roster: string[]) => {
    dispatch({ type: "ui.roster", roster });
    saveList(ROSTER_KEY, roster);
  };
  const listBot = (bot: string, on: boolean) => {
    const roster = state.ui.roster ?? [];
    if (on) {
      if (!roster.includes(bot)) setRoster([...roster, bot]);
      return;
    }
    const shown = selectSidebarBots(state).map((b) => b.name);
    if (!shown.includes(bot) || shown.length <= 1) return;
    setRoster(roster.filter((b) => b !== bot));
    if (state.ui.pinned.includes(bot)) {
      dispatch({ type: "ui.pin", bot, on: false });
      saveList("manut.pinned", state.ui.pinned);
    }
    if (state.selectedBot === bot) void selectBot(selectSidebarBots(state)[0].name);
  };

  /** The roster is chosen once, on the first run of this build that sees a bot (seedRoster); when none of its
   *  bots is on this computer any more, it gets one again the same way. */
  const ensureRoster = (resumeBot: string | null = null) => {
    const { bots } = state;
    const { roster } = state.ui;
    if (!bots.length || (roster !== null && selectSidebarBots(state).length > 0)) return;
    const seed = seedRoster(bots, resumeBot, state.ui.pinned, roster === null ? (opts.hiddenBots?.() ?? []) : [], opts.firstRoster === "all");
    // Choosing the roster replaces `state.ui`, which is not the person going anywhere: a press on Manut that was waiting on this very
    // page keeps waiting, on the page as the roster left it. Only a navigation makes the press stale.
    const waiting = manutWait !== null && manutWait.ui === state.ui;
    setRoster([...(roster ?? []), ...seed.filter((n) => !roster?.includes(n))]);
    if (waiting && manutWait) manutWait = { ...manutWait, ui: state.ui };
  };

  const selectBot = async (bot: string, behind = false, remember = true) => {
    // the open chat always has its row: a bot opened from Needs you, an @mention or Settings joins the list
    if (state.ui.roster && state.bots.some((b) => b.name === bot)) listBot(bot, true);
    dispatch({ type: "select", bot, ...(behind ? { behind: true } : {}) }, remember);
    if (!behind) markWatchSeen(bot);
    const jobs: Promise<unknown>[] = [loadElsewhere(bot), loadRoutines(bot), loadModels(bot)];
    if (!state.threads[bot]) jobs.push(loadThreads(bot));
    if (!state.chats[bot]?.loaded) jobs.push(loadChat(bot).catch(fail));
    await Promise.all(jobs);
  };

  // A press on Manut made before `bots.list` answered: the page it was made on and the shop, so a later answer drops it when the person
  // moved on (any page change replaces `state.ui`) or the shop changed (docs/decisions/offer-race.md).
  let manutWait: { ui: Ui; moves: number } | null = null;
  const manutPress = (): void => {
    const lead = homeBot(state.bots, selectSidebarBots(state).map((b) => b.name));
    if (lead) void selectBot(lead).catch(fail);
    else dispatch({ type: "ui.page", page: "home" });
  };
  /** Settles a waiting press once a list answer is in: it does what the person meant unless they have gone elsewhere since. */
  const settleManut = (): void => {
    const wait = manutWait;
    manutWait = null;
    if (wait && wait.moves === shopMoves && wait.ui === state.ui) manutPress();
  };
  /** A list read that failed: the press waiting on it is dropped, and "the read failed" is its own state, not "no team". */
  const listFailed = (e: unknown): void => {
    manutWait = null;
    dispatch({ type: "bots.failed" });
    fail(e);
  };

  const reloadBots = async () => {
    const at = shopMoves;
    try {
      const before = new Set(state.bots.map((b) => b.name));
      const r = await bridge.request("bots.list", {});
      // Drop a slow bots.list from an earlier workspace so it never overwrites the newly viewed workspace's roster.
      if (shopMoves !== at) return;
      dispatch({ type: "bots", bots: r.bots });
      ensureRoster();
      settleManut();
      // a reconnect whose bots.list failed left chats unread (stale): read them now, so their held rows go out
      const names = new Set(state.bots.map((b) => b.name));
      const stale = Object.entries(state.chats).filter(([n, c]) => c.stale && c.loaded && names.has(n)).map(([n]) => n);
      await Promise.allSettled(stale.map(loadChat));
      if (shopMoves !== at) return;
      // a profile that appeared since: ask it too (only new names, so a bots.update storm asks nobody twice)
      await Promise.allSettled(
        selectUnlisted(state).filter((b) => !before.has(b.name) && !state.chats[b.name]?.loaded).map((b) => peekAsks(b.name)),
      );
    } catch (e) {
      // A failure of a read made in the workspace left behind says nothing about the one shown now: its press and its read state stay.
      if (shopMoves !== at) return;
      listFailed(e);
    }
  };

  /** After a reconnect: events were missed, so re-read the lists and every loaded chat, and ask the bots outside
   *  the list again for the prompts that may have arrived meanwhile. */
  const resync = async () => {
    // Verify workspace & account identity BEFORE reloading chats or flushing any waiting messages (fail closed).
    const myResync = ++resyncSeq;
    const swBefore = shopSwitches;
    const genBefore = draftGen();
    const aborted = () => resyncSeq !== myResync || shopSwitches !== swBefore || draftGen() !== genBefore || sessionExpired || expiredScope !== null;
    await loadShops();
    if (aborted()) return;
    try {
      const r = await bridge.request("bots.list", {});
      if (aborted()) return;
      dispatch({ type: "bots", bots: r.bots });
      ensureRoster();
      settleManut();
    } catch (e) {
      return listFailed(e);
    }
    const names = new Set(state.bots.map((b) => b.name));
    const loaded = Object.entries(state.chats)
      .filter(([n, c]) => (c.loaded || !!c.queue?.length) && names.has(n))
      .map(([n]) => n);
    const threadKeysToReload = Object.entries(state.chats)
      .filter(([k, c]) => (c.loaded || !!c.queue?.length || flushing.has(k)) && threadKeys.has(k) && !goneThreads.has(k))
      .map(([k]) => ({ key: k, ...chatTarget(k) }))
      .filter((t): t is { key: string; bot: string; session: string } => Boolean(t.session) && names.has(t.bot));
    const threaded = [...new Set([...Object.keys(state.threads).filter((n) => names.has(n)), ...threadKeysToReload.map((t) => t.bot)])];
    // Snapshot prior rows before `loadThreads` runs so that if `thread.list` transiently fails (e.g. 503) and drops
    // a row that was already listed, a successful `loadThread` below restores ONLY that exact prior row (preserving
    // original `kind`, `title`, and `link`) without ever fabricating rows or hiding unread thread lists for other callers.
    const priorRows = new Map<string, Map<string, ThreadRow>>();
    for (const bot of threaded) {
      const list = state.threads[bot];
      if (!list?.length) continue;
      priorRows.set(bot, new Map(list.map((row) => [row.thread, row])));
    }
    // Reload thread lists first so Connected repopulates its conversation map before thread.open reads each thread.
    // Never treat absence from `thread.list` as deletion (a 5xx/timeout on the list route looks like `[]`): only a
    // direct `404 thread_not_found` from `loadThread` proves a saved chat was deleted and drops its held messages.
    await Promise.allSettled(threaded.map(loadThreads));
    if (aborted()) return;
    const afterExpiry = rekeyPreparedAfterExpiry;
    const reholdActiveDrain = (fromKey: string) => {
      const active = flushing.get(fromKey);
      if (!active || active.handed || !active.entry) return;
      active.rekeyed = true;
      held.set(active.id, active.entry);
      dispatch({ type: "queue.rehold", bot: fromKey, id: active.id, front: true });
      flushing.delete(fromKey);
    };
    const threadsToOpen: { bot: string; session: string; prior?: ThreadRow }[] = [];
    let hadTransientCreateFailure = false;
    for (const entry of threadKeysToReload) {
      const listedHasSession = (state.threads[entry.bot] ?? []).some((r) => r.thread === entry.session);
      const durable = durableThreadId(state.shops.current, entry.bot, entry.session);
      if (afterExpiry && !listedHasSession && durable && durable !== entry.session) {
        // Post-expiry re-sign-in where runtime forgot the prepared id: rekey to its durable server id.
        const nextKey = threadRoute(entry.bot, durable);
        reholdActiveDrain(entry.key);
        for (const [, p] of held) if (p.bot === entry.key) p.bot = nextKey;
        moveDraft(entry.key, nextKey, state.shops.current ?? undefined, { foldUnsent: true });
        clearPendingRemainingJobs(entry.key);
        dispatch({ type: "chat.rekey", from: entry.key, to: nextKey, bot: entry.bot, fromThread: entry.session, toThread: durable });
        const prior = priorRows.get(entry.bot)?.get(durable) ?? priorRows.get(entry.bot)?.get(entry.session);
        threadsToOpen.push({ bot: entry.bot, session: durable, ...(prior ? { prior } : {}) });
      } else if (afterExpiry && !listedHasSession && isPreparedThreadId(entry.session)) {
        const activeDrain = flushing.get(entry.key);
        const hasQueued = (state.chats[entry.key]?.queue?.length ?? 0) > 0 || Boolean(activeDrain && !activeDrain.handed);
        const shop = state.shops.current ?? undefined;
        const hasTypedWords = Boolean(
          getDraft(entry.key, shop).trim() ||
            unsentWordsOf(entry.key, shop).trim() ||
            state.ui.draft?.bot === entry.key,
        );
        if (!hasQueued && !hasTypedWords) {
          dispatch({ type: "thread.gone", bot: entry.bot, thread: entry.session });
          continue;
        }
        // Unlinked prepared `chat-new-...` thread with waiting messages or typed/unsent draft words after expiry:
        // re-register locally via `thread.create` (never calling `thread.open` which would 404), move drafts, rekey,
        // and mark open so typed words remain in the open box and waiting messages drain in FIFO order.
        try {
          const key = `t${Date.now().toString(36)}${(threadSeq += 1)}`;
          const made = await threadReq("thread.create", { bot: entry.bot, key });
          if (aborted()) return;
          const { model, provider, reasoning, ...row } = made;
          dispatch({ type: "thread.upsert", bot: entry.bot, row: { ...row, last: now() / 1000 } });
          const nextKey = threadRoute(entry.bot, row.thread);
          reholdActiveDrain(entry.key);
          for (const [, p] of held) if (p.bot === entry.key) p.bot = nextKey;
          moveDraft(entry.key, nextKey, shop, { foldUnsent: true });
          clearPendingRemainingJobs(entry.key);
          dispatch({ type: "chat.rekey", from: entry.key, to: nextKey, bot: entry.bot, fromThread: entry.session, toThread: row.thread });
          dispatch({
            type: "chat.opened",
            bot: nextKey,
            res: { session_id: row.thread, messages: [], running: false, model, provider, reasoning },
            now: now(),
          });
        } catch (e) {
          if (aborted()) return;
          const definitive =
            isBridgeError(e) &&
            (e.code === "not_found" ||
              e.code === "thread_not_found" ||
              e.code === "forbidden" ||
              e.code === "owner_only" ||
              e.code === "bad_request");
          if (!definitive) {
            hadTransientCreateFailure = true;
            continue;
          }
          dropChatHeld(entry.key);
          goneThreads.add(entry.key);
          dispatch({ type: "thread.gone", bot: entry.bot, thread: entry.session });
        }
      } else {
        // Ordinary reconnect (runtime still knows any prepared id, even if `thread.list` returned 503) or durable thread.
        const prior = priorRows.get(entry.bot)?.get(entry.session);
        threadsToOpen.push({ bot: entry.bot, session: entry.session, ...(prior ? { prior } : {}) });
      }
    }
    if (aborted()) return;
    if (afterExpiry && !hadTransientCreateFailure) rekeyPreparedAfterExpiry = false;
    const reopenThread = async (t: { bot: string; session: string; prior?: ThreadRow }) => {
      const movesAtOpen = shopMoves;
      const shopAtOpen = state.shops.current;
      const ok = await loadThread(t.bot, t.session);
      if (!ok || aborted() || shopChangedSince(movesAtOpen, shopAtOpen) || !t.prior) return;
      const key = threadRoute(t.bot, t.session);
      if (goneThreads.has(key) || state.hiddenThreads?.[key] || !state.chats[key]?.loaded || state.chats[key]?.openError) return;
      if (!(state.threads[t.bot] ?? []).some((r) => r.thread === t.session)) {
        dispatch({ type: "thread.upsert", bot: t.bot, row: { ...t.prior, thread: t.session } });
      }
    };
    await Promise.allSettled([
      ...loaded.map(loadChat),
      ...threadsToOpen.map(reopenThread),
      ...peekUnlisted(),
      loadElsewhere(),
      loadRoutines(),
      loadAutomations(),
    ]);
  };

  /** A switch of shops whose end the app has not seen: from the press until a `shops.list` read after the runtime answered the switch says
   *  which shop it shows. The runtime shows the new shop as soon as it takes `shops.switch`, and
   *  the app only once `shops.list` has said so, and the team ops name no shop (they act on the one the runtime shows), so in that gap a team
   *  write pressed in the shop still on the screen would act on the other one, and a team read would answer with the other one's team. Both are
   *  refused meanwhile (`whileShown`), with the words for it. A list that fails leaves the end unseen, since the shop on the screen may not be
   *  the runtime's: the hold stays, the next refused press asks for the list again, a reconnect reads it, and the switcher can be pressed for
   *  the shop on the screen to put the runtime there (CodeRabbit, 5 Dec 2026).
   *
   *  Each switch holds a marker of its own, and only a list read after it was answered lets it go: an older switch that fails or ends cannot lift
   *  the hold of a newer one. Nor can a list asked before the switch was answered, even one that names the switch's shop: it may be the answer
   *  of a moment the runtime showed that shop before, from a list that was slow (CodeRabbit, 5 Dec 2026). The pages see the shop it is for (`shops.switching`) and
   *  wait to read the team until the hold is gone. */
  type Switch = { to: string; answered: boolean };
  let switching: Switch | null = null;
  const holdSwitch = (next: Switch | null): void => {
    switching = next;
    dispatch({ type: "shops.switching", to: next?.to ?? null });
  };
  /** `shopMoves` counts the times the shop in view moved or began to: a switch sent, and a shop shown that was not the one before. A team op
   *  answered after a move was made in the shop that was shown when it went out, and the runtime answers for the one it shows by then, so its
   *  answer is not taken for this one's (`whileShown`, `teamAdd`). A count, not a comparison of shops, so a switch to another shop and back
   *  while the op was out is a move too. */
  let shopMoves = 0;
  /** Workspace name typed during first-run setup when shops.list had not yet settled (item 371). */
  let pendingFirstRunRename: string | null = null;
  // A refused switch still invalidates team writes, but the visible chats keep their pending reads until the shop actually changes.
  let shownShopEpoch = 0;
  /** The lists of shops asked for (`loadShops`), counted, and the count of the newest one whose shop was put on the screen: an older list
   *  that answers after it is dropped. */
  let listsAsked = 0;
  let listShown = 0;
  /** The members just added, each with the count of moves (`shopMoves`) its add was answered at: the custom name that follows goes out only
   *  while the shop shown is still that one (`teamRename`). */
  const addedAt = new Map<string, number>();
  /** The team writes on their way. A switch waits for them before it sends `shops.switch` (`writesDone`), so each is answered for the shop it
   *  was pressed in, which is the shop its caller keeps the answer for: a Resume pressed and then a switch is the banner's Resume of the shop it
   *  was pressed in, whatever the runtime shows by the time it answers (CodeRabbit, 5 Dec 2026). */
  const writes = new Set<Promise<unknown>>();
  const writesDone = (): Promise<void> =>
    writes.size === 0
      ? Promise.resolve()
      : new Promise((resolve) => {
          // A write that never answers must not hold the switcher for ever: after `TEAM_WRITE_WAIT_MS` the switch goes on, and the write's late
          // answer is refused by `whileShown`, since the shop has moved by then.
          const timer = setTimeout(resolve, TEAM_WRITE_WAIT_MS);
          void Promise.allSettled([...writes]).then(() => {
            clearTimeout(timer);
            resolve();
          });
        });
  /** One member's own hold, paused or resumed, asked once. A reply that did not come may be a hold that was made (the API can commit it and lose
   *  the answer), and under Pause everyone the member's menu cannot show it, since the effective flags do not change. So after a refusal that
   *  may have gone through the team is read once, never sent again, still inside `whileShown`'s own shop check and with the shop's moves counted
   *  as the add's are: a member that is still on the team and holds as asked is the answer, and any other result is the refusal (CodeRabbit on #546). */
  const teamShopParam = (): { shop?: string } => (state.shops.current ? { shop: state.shops.current } : {});
  const memberHold = async (member: string, paused: boolean): Promise<TeamState> => {
    const at = shopMoves;
    const expected = teamShopParam();
    try {
      return await bridge.request(paused ? "team.pauseMember" : "team.resumeMember", { member, ...expected });
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      if (code !== "unavailable" && code !== "offline" && code !== "disconnected") throw e;
      if (shopMoves !== at) throw e;
      let read: TeamState;
      try {
        read = await bridge.request("team.state", { ...expected });
      } catch {
        throw e;
      }
      // A read answered for another shop (the shop moved while it was out) says nothing of this one's member.
      if (shopMoves !== at) throw e;
      if (read.members.includes(member) && (read.pausedMembers?.[member] !== undefined) === paused) return read;
      throw e;
    }
  };
  /** Numbers each rename or face change of a member as it is sent, so a late answer can tell whether a newer one went out. */
  const looksSent = new Map<string, number>();
  const lookSeq = (kind: "name" | "face", bot: string): number => {
    const n = (looksSent.get(`${kind}\n${bot}`) ?? 0) + 1;
    looksSent.set(`${kind}\n${bot}`, n);
    return n;
  };
  const lookNewest = (kind: "name" | "face", bot: string, n: number): boolean => looksSent.get(`${kind}\n${bot}`) === n;
  const teamRefusal = (words: "team.shopSwitching" | "team.shopMoved", code: "shop_switching" | "shop_moved") => Object.assign(new Error(tr(words)), { code });
  /** A team op for the shop shown. It is refused while a switch's end is unseen, and its answer is refused too when the shop moved while it was
   *  out, as the answer is then the team of the shop the runtime shows by now. A write (any op but a read) is counted while it is out, for a
   *  switch to wait for. */
  const whileShown = <T>(op: () => Promise<T>, write = true): Promise<T> => {
    if (switching !== null) {
      // The runtime answered the switch and the list that was to say where it is failed: it is asked for again, so a later press can go through.
      if (switching.answered) void loadShops();
      return Promise.reject(teamRefusal("team.shopSwitching", "shop_switching"));
    }
    const at = shopMoves;
    const out = op().then((answer) => {
      if (shopMoves !== at) throw teamRefusal("team.shopMoved", "shop_moved");
      return answer;
    });
    if (write) {
      writes.add(out);
      const done = () => void writes.delete(out);
      void out.then(done, done);
    }
    return out;
  };

  /** The person's shops (`shops.list`), for the switcher in the account row. A runtime with no shops to show (or one
   *  that does not know the op) lists none. When the shop every page shows is not the one it was, every page is read
   *  again for it (`shop.switched`), whoever moved it: the switcher, or a runtime whose viewed shop left. */
  const loadShops = async (): Promise<void> => {
    // The switch this list is read after, once the runtime has answered it: whatever shop the list names is then the one the runtime shows.
    const asked = switching?.answered ? switching : null;
    const seq = ++listsAsked;
    let r: OpMap["shops.list"]["result"];
    try {
      r = await bridge.request("shops.list", {});
    } catch (e) {
      if (seq < listShown) return;
      // A runtime that says the person is signed out holds no shop of theirs: the account row and the switcher stop naming
      // them (a deleted account's shop above all, item 124). Confirmed signed-out or `unknown_op` workspace-less runtimes also
      // mark shops.loaded = true so UI waiting on workspace discovery settles. Any other refusal keeps the list and loaded state as-is.
      const code = (e as { code?: unknown } | null)?.code;
      // A signed-out answer is the newest word on the runtime, so an older list answering after it is dropped (seq < listShown below).
      if (code === "signed_out") {
        listShown = seq;
        if (sessionExpired && !expiredScope) {
          if (state.shops.current !== null && currentAccount !== null) {
            expiredScope = { shop: state.shops.current, account: currentAccount, gen: draftGen() };
          } else {
            // Fail closed when identity cannot be proven at expiry.
            sessionExpired = false;
            expiredScope = null;
            currentAccount = null;
            dispatch({ type: "drafts.cleared" });
          }
        } else if (!sessionExpired) {
          expiredScope = null;
          currentAccount = null;
          if (held.size > 0) dispatch({ type: "drafts.cleared" });
        }
        if (state.shops.list.length > 0 || !state.shops.loaded || state.shops.current !== null) {
          dispatch({ type: "shops", list: [], current: null, left: state.shops.left });
        }
        return;
      }
      if (code === "unknown_op" && !state.shops.loaded) {
        dispatch({ type: "shops", list: [], current: null, left: state.shops.left });
      }
      return;
    }
    // A list asked before one that has already said where the runtime is says nothing newer: the runtime may have moved between the two (a
    // switch away and back), and the older shop it names would go back on the screen while the team ops act on the one the runtime shows.
    if (seq < listShown) return;
    // While a switch's end is unseen, only a list read after its answer says which shop the runtime shows; one asked before that is taken for
    // its shops and not for the shop it names, which keeps the one on the screen until the switch is over (CodeRabbit, 5 Dec 2026).
    const sure = switching === null || switching === asked;
    if (sure) listShown = seq;
    const before = state.shops;
    const nextCurrent = sure ? (r.current ?? null) : before.current;
    const rawAccount = bridge.account?.();
    const nextAccount = typeof rawAccount === "string" ? rawAccount : null;
    const returning = expiredScope;
    const prevAccount = currentAccount;
    const sameExpiredIdentity =
      returning !== null &&
      returning.gen === draftGen() &&
      returning.shop !== null &&
      nextCurrent === returning.shop &&
      returning.account !== null &&
      nextAccount === returning.account;
    const identityChanged =
      (returning !== null && !sameExpiredIdentity) ||
      (prevAccount !== null && nextAccount !== null && nextAccount !== prevAccount);
    expiredScope = null;
    sessionExpired = false;
    if (sameExpiredIdentity) rekeyPreparedAfterExpiry = true;
    else if (identityChanged) rekeyPreparedAfterExpiry = false;
    const nextShops = Array.isArray(r.shops) ? r.shops : [];
    if (nextAccount !== null || nextShops.length === 0) currentAccount = nextAccount;
    dispatch({ type: "shops", list: nextShops, current: nextCurrent, left: Array.isArray(r.left) ? r.left : [] });
    // The app now shows the shop the runtime shows, if the list was read after the switch on its way was answered: that switch is over,
    // whichever shop the list names (the runtime refused it, or kept to where it was). A list asked before then lifts nothing, whatever it names.
    const lifted = switching !== null && switching === asked;
    if (lifted) holdSwitch(null);
    // If first-run onboarding finished before shops.list first arrived, push the typed name once to the owned workspace (item 371).
    if (pendingFirstRunRename && state.conn === "open" && state.shops.switching === null) {
      const target = state.shops.list.find((row) => row.id === state.shops.current && row.role === "owner") ?? null;
      const desired = pendingFirstRunRename;
      pendingFirstRunRename = null;
      if (target && target.name !== desired) {
        const movesAtRename = shopMoves;
        const targetId = target.id;
        void bridge
          .request("workspace.rename", { shop: targetId, name: desired })
          .then((done) => {
            if (!shopChangedSince(movesAtRename, targetId)) {
              dispatch({ type: "shops.renamed", shop: done.shop, name: done.name });
              void loadShops();
            }
          })
          .catch(() => undefined);
      }
    }
    if (identityChanged || (!sameExpiredIdentity && before.loaded && before.current !== state.shops.current)) {
      await showShop();
    } else if (lifted) {
      // Restore any hidden pending-delete threads cancelled by notifyBeforeShopSwitch() that are no longer pending,
      // so a refused workspace switch never orphans undeleted chats (item 368).
      for (const entry of Object.values(state.hiddenThreads ?? {})) {
        if (!isThreadPendingDelete(entry.bot, entry.row.thread)) {
          dispatch({ type: "thread.restore", bot: entry.bot, thread: entry.row.thread });
        }
      }
      // If the switch settled back on the same workspace (`showShop()` did not run), re-read any online listed or selected
      // chat, open thread, and unlisted watch peeks whose in-flight reads were dropped by `shopMoves += 1`.
      const needsRead = (c: Chat | undefined) => (!c?.loaded || Boolean(c.stale)) && !c?.openError;
      const rereadBots = new Set<string>();
      for (const b of selectSidebarBots(state)) {
        if (online(b) && needsRead(state.chats[b.name])) {
          rereadBots.add(b.name);
          void loadChat(b.name).catch(b.name === state.selectedBot ? fail : () => {});
        }
      }
      if (state.selectedBot && !rereadBots.has(state.selectedBot) && needsRead(state.chats[state.selectedBot])) {
        void loadChat(state.selectedBot).catch(fail);
      }
      if (state.ui.thread && state.selectedBot) {
        const tKey = threadKey(state.selectedBot, state.ui.thread);
        if (needsRead(state.chats[tKey])) void loadThread(state.selectedBot, state.ui.thread);
      }
      if (state.selectedBot) void loadModels(state.selectedBot, true);
      void Promise.allSettled(peekUnlisted());
    }
  };

  /** Reads every page again for the shop now shown, as the start reads them: the team, the chat open with its asks, the
   *  other members' chats and threads, and the lists. */
  const showShop = async (): Promise<void> => {
    shopMoves += 1;
    shownShopEpoch += 1;
    dispatch({ type: "shop.switched" });
    // the lists went with the shop: the sidebar's quiet bars stand in for them until the reads below end, however they end
    dispatch({ type: "threads.loading", on: true });
    await readShop().finally(() => dispatch({ type: "threads.loading", on: false }));
  };
  const readShop = async (): Promise<void> => {
    try {
      const { bots } = await bridge.request("bots.list", {});
      dispatch({ type: "bots", bots });
      ensureRoster();
      settleManut();
    } catch (e) {
      return listFailed(e);
    }
    const listed = selectSidebarBots(state).map((b) => b.name);
    const first = state.selectedBot && state.bots.some((b) => b.name === state.selectedBot) ? state.selectedBot : listed[0];
    if (first) await selectBot(first).catch(fail);
    await Promise.allSettled([
      ...selectSidebarBots(state).filter((b) => b.name !== first && online(b)).map((b) => loadChat(b.name)),
      loadOtherThreads(first),
      ...peekUnlisted(),
      loadAutomations(),
    ]);
  };

  // ---- threads under a bot (bridge `thread.*`) ----
  const threadReq = <K extends keyof ThreadOps>(op: K, params: ThreadOps[K]["params"]): Promise<ThreadOps[K]["result"]> =>
    (bridge.request as unknown as (op: string, p: unknown) => Promise<ThreadOps[K]["result"]>)(op, params);
  const threadRoute = (bot: string, thread: string) => {
    const key = threadKey(bot, thread);
    threadKeys.add(key);
    setChatRoute(key, {
      label: `${(state.threads[bot] ?? []).find((r) => r.thread === thread)?.title || tr("thread.untitled")} · ${memberName(state.bots, bot)}`,
      open: () => void actions.openThread(bot, thread),
      send: async (text) => {
        await actions.threadSend(bot, thread, text);
      },
      interrupt: () => actions.threadInterrupt(bot, thread),
      approve: async (request_id, choice) => {
        await bridge.request("approval.respond", { bot, session: thread, request_id, choice });
      },
      clarify: async (request_id, answer) => {
        await bridge.request(
          "clarify.respond",
          typeof answer === "string" ? { bot, session: thread, request_id, answer } : { bot, session: thread, request_id, answers: answer },
        );
      },
    });
    return key;
  };
  const loadThreads = async (bot: string) => {
    try {
      const r = await threadReq("thread.list", { bot });
      dispatch({ type: "threads", bot, threads: r.threads });
      for (const row of r.threads) {
        if (row.link && row.link.chat !== row.thread) {
          recordDurableThread(row.link.workspace, bot, row.thread, row.link.chat);
        }
        threadRoute(bot, row.thread);
      }
    } catch {
      /* an offline bot, or a bridge without threads: the bot row shows none */
    }
  };
  /** Reads the lists of the online members but `first`, and ends the sidebar's quiet bars (`threadsLoading`) with them, not with the
   *  slower reads that go beside them (the members' chats, the profiles outside the list): the bars stand in for the lists alone. */
  const loadOtherThreads = (first: string | undefined) =>
    Promise.allSettled(selectSidebarBots(state).filter((b) => b.name !== first && online(b)).map((b) => loadThreads(b.name))).then(() =>
      dispatch({ type: "threads.loading", on: false }),
    );
  /** Chats the runtime reported missing. Their failed read marks them `loaded`, so without this a repeat open would take the shortcut
   *  and say it succeeded, and a followed link would never reach its browser fallback. */
  const missingThreads = new Set<string>();
  /** False only when the runtime says the thread is gone; any other failure is shown in the chat and still returns true. */
  const loadThread = async (bot: string, thread: string): Promise<boolean> => {
    const key = threadRoute(bot, thread);
    const since = now();
    const movesAtSend = shopMoves;
    const shopAtSend = state.shops.current;
    try {
      const res = await threadReq("thread.open", { bot, thread });
      if (shopChangedSince(movesAtSend, shopAtSend)) return true;
      if (goneThreads.has(key)) return false;
      missingThreads.delete(key);
      dispatch({ type: "chat.opened", bot: key, res: { ...res, session_id: res.thread }, now: now(), since });
      // the folder the open thread runs in (a restored row may have listed none): the terminal's next tab starts there
      const row = (state.threads[bot] ?? []).find((r) => r.thread === thread);
      if (row && res.cwd && res.cwd !== row.cwd) dispatch({ type: "thread.upsert", bot, row: { ...row, cwd: res.cwd } });
    } catch (e) {
      if (shopChangedSince(movesAtSend, shopAtSend)) return true;
      if (goneThreads.has(key)) return false;
      dispatch({ type: "chat.failed", bot: key, message: errText(e) });
      const gone = (e as { code?: unknown }).code === "thread_not_found";
      if (gone) {
        missingThreads.add(key);
        dropChatHeld(key);
      }
      return !gone;
    }
    return true;
  };
  /** The thread a `session`-tagged event belongs to, when it is one of the bot's threads. */
  const threadOf = (ev: BridgeEvent) => (ev.session ? (state.threads[ev.bot] ?? []).find((r) => r.thread === ev.session) : undefined);
  let threadSeq = 0;
  /** A new, empty thread of `bot` (`thread.create`), listed, and opened unless `away`; null, with the failure said, when it was not made.
   *  `scope`: the send that makes it (`newThreadWith`, item 375). The runtime makes the thread in the workspace it shows when the request
   *  arrives, so once a switch began while it was out nothing of it is listed, opened or shown in the workspace shown by then: the look after
   *  the answer rejects instead, outside the failure's catch, so the box that sent it says why and no banner is put up in the other workspace.
   *  A failure that came because the workspace moved is said as that move. It is the store's `newThread`, which `newThreadWith` calls through
   *  `actions` with its scope, as the store calls itself; a scope is looked at before the request too, since a caller may have waited. */
  const makeThread = async (bot: string, away = false, title?: string, scope?: SendScope): Promise<string | null> => {
    scope?.look();
    let made: ThreadOps["thread.create"]["result"];
    try {
      const key = `t${Date.now().toString(36)}${(threadSeq += 1)}`;
      scope?.wrote();
      made = await threadReq("thread.create", { bot, key, ...(title ? { title } : {}) });
    } catch (e) {
      scope?.look();
      fail(e);
      return null;
    }
    scope?.look();
    try {
      const { model, provider, reasoning, ...row } = made;
      dispatch({ type: "thread.upsert", bot, row: { ...row, last: now() / 1000 } });
      const ck = threadRoute(bot, row.thread);
      dispatch({ type: "chat.opened", bot: ck, res: { session_id: row.thread, messages: [], running: false, model, provider, reasoning }, now: now() });
      if (!away) dispatch({ type: "ui.thread", bot, thread: row.thread });
      return row.thread;
    } catch (e) {
      fail(e);
      return null;
    }
  };

  const actions: Actions = {
    async init() {
      if (started) return;
      started = true;
      let opened = false;
      bridge.onStatus((status) => {
        dispatch({ type: "conn", status, now: now() });
        if (status === "open") {
          if (opened) void resync().then(() => opts.onSettled?.());
          opened = true;
        }
      });
      bridge.onAny((ev) => {
        dispatch({ type: "event", ev, now: now() });
        // a removed thread's late events (its turn's end) leave no blank chat behind
        if (ev.session && goneThreads.has(folderKey(ev.bot, ev.session))) dispatch({ type: "chat.forget", bot: folderKey(ev.bot, ev.session) });
        for (const l of [...bridgeListeners]) l(ev);
        opts.onEvent?.(ev.session ? { ...ev, bot: folderKey(ev.bot, ev.session) } : ev, state);
        for (const fn of [...eventFns]) fn(ev);
        if (ev.event === "elsewhere.update") void loadElsewhere(ev.bot);
        if (ev.event === "turn.end") {
          const chatKey = ev.session ? folderKey(ev.bot, ev.session) : ev.bot;
          pruneHeld(chatKey);
          if (ev.outcome === "error" && typeof ev.unsent_text === "string" && ev.unsent_text.trim() && !goneThreads.has(chatKey)) {
            const currentShop = shopOf();
            const targetShop = typeof ev.shop === "string" ? ev.shop : currentShop;
            const typed = getDraft(chatKey, targetShop).trim();
            const back = typed ? `${ev.unsent_text}\n${typed}` : ev.unsent_text;
            if (cutDraft(back) === back) setDraft(chatKey, back, targetShop);
            else putWordsBack(chatKey, [ev.unsent_text], typed, targetShop);
            if (targetShop === currentShop) {
              dispatch({ type: "ui.draft", bot: chatKey, text: cutDraft(back) === back ? back : getDraft(chatKey, targetShop) });
            }
            if (ev.error) dispatch({ type: "error", message: ev.error });
          }
        }
        // After a turn the person pointed at a thread, re-read the places so the bot's new reply shows there.
        if (ev.event === "turn.end" && lastUserReplied(state, ev.bot)) void loadElsewhere(ev.bot);
        if (ev.event === "routine.ran") void loadRoutines(ev.bot);
        if (ev.event === "message" && ev.watch && !ev.session && ev.bot === state.selectedBot) markWatchSeen(ev.bot);
        if (ev.event === "routine.ran" || ev.event === "routines.update" || ev.event === "routine.added" || ev.event === "brief.ready")
          void loadAutomations();
        if (ev.event === "bots.update") void reloadBots();
        // a bot's chat boxes changed: each one this page has read is read again
        if (ev.event === "agent.box")
          for (const key of Object.keys(state.agentBox)) {
            if (key === ev.bot) void loadAgentBox(ev.bot);
            else if (key.startsWith(folderKey(ev.bot, ""))) void loadAgentBox(ev.bot, key.slice(folderKey(ev.bot, "").length));
          }
        if (ev.event === "shops.update") {
          if (ev.signedOut === "manual") {
            sessionExpired = false;
            expiredScope = null;
            currentAccount = null;
            dispatch({ type: "drafts.cleared" });
          } else if (ev.signedOut === "expired") {
            if (expiredScope) {
              sessionExpired = true;
            } else if (state.shops.current !== null && currentAccount !== null) {
              sessionExpired = true;
              expiredScope = { shop: state.shops.current, account: currentAccount, gen: draftGen() };
            } else {
              // Fail closed: without a verified (account, shop) scope we cannot safely preserve waiting messages.
              sessionExpired = false;
              expiredScope = null;
              currentAccount = null;
              dispatch({ type: "drafts.cleared" });
            }
          }
          void loadShops();
        }
        const tev = threadEvent(ev);
        if (tev) {
          if (tev.event === "thread.removed") {
            // removed elsewhere (another window, the bot): its held rows go with it, as for the x here
            const key = threadKey(tev.bot, tev.thread);
            goneThreads.add(key);
            for (const [id, p] of held) if (p.bot === key) held.delete(id);
            notifyThreadGone(tev.bot, tev.thread);
            dispatch({ type: "thread.gone", bot: tev.bot, thread: tev.thread });
          } else if (tev.event === "thread.renamed") {
            if (tev.error) customTitleThreads.delete(titleScopeKey(shopOf(), tev.bot, tev.thread));
            dispatch({ type: "thread.renamed", bot: tev.bot, thread: tev.thread, title: tev.title });
            if (tev.error) dispatch({ type: "error", message: tev.error });
          }
          else if (tev.event === "thread.split") {
            // the bot opened a thread from its answer: the row at once (the list re-read confirms it), a link line
            const known = (state.threads[tev.bot] ?? []).find((r) => r.thread === tev.thread);
            const row: ThreadRow = known
              ? { ...known, title: known.title || tev.title, last: now() / 1000 }
              : { thread: tev.thread, title: tev.title, cwd: "", started_at: now() / 1000, running: false, needs: false, message_count: 0, last: now() / 1000 };
            dispatch({ type: "thread.upsert", bot: tev.bot, row });
            threadRoute(tev.bot, tev.thread);
            dispatch({ type: "thread.note", bot: tev.bot, message: tev.message, item: { kind: "threadLink", id: `split-${tev.thread}`, ts: now() / 1000, bot: tev.bot, thread: tev.thread, title: tev.title } });
          } else if (tev.event === "thread.route") {
            // the bot thinks the person's last message belongs in an open thread: ask, move nothing
            const items = state.chats[tev.bot]?.items ?? [];
            const at = items.findIndex((i) => i.kind === "assistant" && i.id === tev.message);
            const upTo = at < 0 ? items : items.slice(0, at);
            const said = [...upTo].reverse().find((i): i is MessageItem => i.kind === "user");
            if (said && (state.threads[tev.bot] ?? []).some((r) => r.thread === tev.thread))
              dispatch({ type: "thread.note", bot: tev.bot, message: tev.message, item: { kind: "threadRoute", id: `route-${tev.message}`, ts: now() / 1000, bot: tev.bot, thread: tev.thread, title: tev.title, text: said.text } });
          }
          // a thread the bot opened itself (or another window made): the list re-reads; so does a row held without its link, a
          // prepared chat whose first message just gave it an id to be linked by (item 331b)
          else {
            const hadLink = (state.threads[tev.bot] ?? []).some((r) => r.thread === tev.thread && r.link);
            if (tev.event === "thread.added" && tev.link) {
              if (tev.link.chat !== tev.thread) recordDurableThread(tev.link.workspace, tev.bot, tev.thread, tev.link.chat);
              const known = (state.threads[tev.bot] ?? []).find((r) => r.thread === tev.thread);
              if (known && (!known.link || known.link.workspace !== tev.link.workspace || known.link.chat !== tev.link.chat)) {
                dispatch({ type: "thread.upsert", bot: tev.bot, row: { ...known, link: tev.link } });
              }
            }
            if (!hadLink) void loadThreads(tev.bot);
            // A new conversation gets a name. The end of its first turn asks for one as well, and one is asked for once; a conversation whose
            // answer came after its main chat was left is told of here alone (runtime/http/chat.ts `placeOf`).
            if (tev.event === "thread.added" && tev.title) void maybeAutoTitle(tev.bot, tev.thread);
          }
        } else {
          const row = threadOf(ev);
          if (row && (ev.event === "turn.start" || ev.event === "turn.end" || ev.event === "message" || ev.event === "session.title")) {
            const title = ev.event === "session.title" ? ev.title.trim() : row.title;
            const last = ev.event === "session.title" ? row.last : now() / 1000;
            dispatch({ type: "thread.upsert", bot: ev.bot, row: { ...row, title, last, running: ev.event === "turn.start" || (ev.event !== "turn.end" && row.running) } });
            if (ev.event === "turn.end" && ev.outcome === "done" && ev.session && row.message_count <= 2) {
              const items = state.chats[threadKey(ev.bot, ev.session)]?.items ?? [];
              const exchanges = items.filter((i) => i.kind === "user" || i.kind === "assistant").length;
              if (exchanges <= 2) void maybeAutoTitle(ev.bot, ev.session);
            }
          }
        }
        // a restarted bot is attached again: its chat re-reads itself, as after a reconnect; a bot outside the list
        // is asked again, because the restart dropped the bridge's link to its Bot Chat
        if (ev.event === "bot.restarted" && ev.ok) {
          if (state.chats[ev.bot]?.loaded) void loadChat(ev.bot).catch(() => {});
          else if (selectUnlisted(state).some((b) => b.name === ev.bot)) void peekAsks(ev.bot);
        }
      });
      await bridge.connect();
      try {
        dispatch({ type: "hello", hello: await bridge.request("hello", {}) });
        const { bots } = await bridge.request("bots.list", {});
        dispatch({ type: "bots", bots });
        // A press on Manut made while the list was coming (the person's first moments): it opens the lead's chat now, and the start
        // below must neither undo it with Home nor take the person to another member's chat. Dropped if the person went elsewhere.
        const pressed = !!manutWait && manutWait.moves === shopMoves && manutWait.ui === state.ui;
        manutWait = null;
        // the members are known: until their lists are read the sidebar draws its quiet bars where the chats will be
        dispatch({ type: "threads.loading", on: true });
        // pick up where the person left off: the bot, panel and Plans view saved before a restart (a bot that
        // is gone takes them with it)
        const saved = opts.resume?.();
        const back = saved ? forBots(saved, bots.map((b) => b.name)) : null;
        ensureRoster(back?.bot ?? null);
        const listed = selectSidebarBots(state).map((b) => b.name);
        const lead = pressed ? homeBot(bots, listed) : null;
        const first =
          lead ??
          (state.selectedBot && bots.some((b) => b.name === state.selectedBot)
            ? state.selectedBot
            : back?.bot && listed.includes(back.bot)
              ? back.bot
              : listed[0]);
        void loadAutomations();
        // The person may already have opened a page while the app was connecting (the side menu answers at once): the
        // first member is then chosen behind that page, and nothing below takes the person away from it. Before this, the
        // start chose the member's chat and then Home, and undid the click.
        const moved = state.ui.view !== "chat" || state.ui.thread !== null || !!state.ui.session || !!lead;
        // A chat of its own saved before the restart (item 383c4e): wait for `first`'s thread list and the active
        // workspace before opening it so another workspace's id is never opened and Practice (where own chats are gone
        // after a restart) lands directly on Home without flashing the main chat.
        const wantThread =
          !moved && !pressed && back?.view === "chat" && back.bot && back.bot === first && back.thread ? back.thread : null;
        // the panel and view come back as the bot is selected, before its chat and lists load: put back only once
        // those reads ended, a click on the panel in the meantime (the places chip, ⌘.) was undone by it
        const loading = first ? selectBot(first, (moved && !lead) || wantThread !== null, false) : Promise.resolve();
        const shopsLoading = loadShops();
        if (moved) {
          // the page the person opened stays; what was saved before the restart is not put back over it
        } else if (back?.bot && back.bot === first) {
          const { panelOpen, panelTab, runsFull, runId } = back;
          // a TERMINALS session comes back open (sessions/entry.ts)
          const session = SESSIONS_ENTRY ? back.session : null;
          dispatch({ type: "ui.restore", ui: { panelOpen, panelTab, runsFull, runId, session } }, false);
        } else if (back?.session && SESSIONS_ENTRY) dispatch({ type: "ui.session", id: back.session }, false);
        // Home is where the app starts: on a first run, after a restart that left Home open, when the member saved
        // before the restart is gone, or while checking whether a saved chat of its own still exists in this workspace.
        // The first member is still chosen above, so its chat, lists and drafts load behind Home. A chat or a terminal
        // session the person left open comes back instead (resume.ts).
        // A press that waited and found no lead goes to Home, even from a page the person had opened before it (the press was the last thing
        // they did there, and `lead` null is "no team", not "go nowhere").
        if (pressed && !lead) dispatch({ type: "ui.page", page: "home" }, false);
        else if (!moved && state.ui.view === "chat" && (!back?.bot || back.view === "home" || wantThread !== null)) {
          dispatch({ type: "ui.page", page: "home" }, false);
        }
        const bootUi = state.ui;
        const bootMoves = shopMoves;
        await Promise.allSettled([loading, shopsLoading]);
        if (wantThread && first) {
          const stillWaiting = state.ui === bootUi && shopMoves === bootMoves;
          const sameShop = state.shops.loaded && (back?.shop ?? null) === state.shops.current;
          const threadsLoaded = first in state.threads;
          const hasThread = threadsLoaded && (state.threads[first] ?? []).some((r) => r.thread === wantThread);
          if (stillWaiting && sameShop && hasThread) {
            const opened = await loadThread(first, wantThread);
            const stillListed =
              !goneThreads.has(threadKey(first, wantThread)) &&
              (state.threads[first] ?? []).some((r) => r.thread === wantThread);
            if (!opened) {
              dispatch({ type: "thread.gone", bot: first, thread: wantThread }, false);
            } else if (stillListed && state.ui === bootUi && shopMoves === bootMoves) {
              dispatch({ type: "ui.thread", bot: first, thread: wantThread }, false);
            }
          } else if (stillWaiting && (!state.shops.loaded || (sameShop && !threadsLoaded))) {
            // Transient shops.list or thread.list failure: stay on Home in UI, but keep the saved thread for the
            // restart snapshot until the person navigates, switches workspaces, signs out, or a later read confirms absence.
            deferredRestore = {
              bot: first,
              ...(back?.shop ? { shop: back.shop } : {}),
              thread: wantThread,
              ui: bootUi,
              moves: bootMoves,
            };
          }
        }
        // Load the other listed chats too, so the sidebar can show previews and unread counts. A profile outside
        // the list is not opened as a chat (that would make its Bot Chat, and list it): it is only asked for the
        // prompts its existing Bot Chat holds, so an approval or question it is waiting on still reaches Needs you.
        await Promise.allSettled([
          ...selectSidebarBots(state).filter((b) => b.name !== first && online(b)).map((b) => loadChat(b.name)),
          loadOtherThreads(first),
          // every bot outside the list, not only `online` ones: bots.list reads offline for any profile the bridge
          // has not attached yet, which is every one of these at start; chat.open attaches on demand, and one that
          // cannot start just fails and is skipped
          ...selectUnlisted(state).map((b) => peekAsks(b.name)),
        ]);
      } catch (e) {
        listFailed(e);
      }
      // a start that failed, or had no other member to read, ends the bars too
      dispatch({ type: "threads.loading", on: false });
      markResumed();
      opts.onSettled?.();
    },
    selectBot,
    navigateHistory(step) {
      const place = navigation.move(step);
      if (place) dispatch({ type: "ui.navigate", place });
    },
    async send(text, how, mayGive) {
      await sendIn(state.selectedBot, text, how, true, mayGive);
    },
    sendRefusal: (shop) => refusal(shop ?? draftShop()),
    async sendAway(bot, text, files, shop, mayGive) {
      if (!text.trim() && !files?.length) return null;
      // the workspace it is sent in, looked at again after each wait (item 375)
      const scope = scopeOf(files, shop);
      // the chat is read first when it never was, so its answer lands in a chat that knows its history
      if (!state.chats[bot]?.loaded) await loadChat(bot).catch(fail);
      scope.look();
      // without the chat box's chip either way: a message with files never carries one (sendFilesIn)
      return files?.length ? sendFilesIn(bot, text, files, undefined, undefined, scope) : sendIn(bot, text, undefined, false, mayGive);
    },
    setReplyTo(chip, bot) {
      const b = botArg(bot);
      if (b) dispatch({ type: "reply.set", bot: b, chip });
    },
    async sendWithFiles(text, files, how, to, shop) {
      // A box names its own chat: its send checks the files first, and the person may pick another member meanwhile, so the selection
      // read now would send this chat's words and files to the wrong one (CodeRabbit, 5 Dec 2026). It names the workspace it was opened in
      // too, for the same reason: a switch meanwhile must not send them to the member of the same name in the workspace shown by now (item 375).
      const bot = to ?? state.selectedBot;
      if (!bot) return;
      await sendFilesIn(bot, text, files, how, undefined, sendScope(shop));
    },
    async queueSendNow(id, which) {
      const bot = botArg(which);
      const p = bot ? heldRow(bot, id) : null;
      if (!bot || !p) return;
      // Account/sign-out changed mid-click: refuse silently without sending or interrupting.
      if (draftGen() !== p.gen) return;
      // Active turn already ended with nothing pending: preserve the text in the composer for a deliberate decision (UX E08, #1122).
      if (!isChatActiveForFollowUp(state.chats[bot])) {
        held.delete(id);
        dispatch({ type: "queue.drop", bot, id });
        dispatch({ type: "ui.draft", bot, text: editBack(p.text, getDraft(bot)) });
        return;
      }
      dispatch({ type: "queue.front", bot, id });
      // one interrupt, however often it is pressed; the turn's end sends this one first
      if (!state.chats[bot]?.turn || interrupting.has(bot)) return;
      interrupting.add(bot);
      try {
        await bridge.request("chat.interrupt", chatTarget(bot));
      } catch (e) {
        fail(e);
      } finally {
        interrupting.delete(bot);
      }
    },
    async queueSteer(id, which) {
      const bot = botArg(which);
      const p = bot ? heldRow(bot, id) : null;
      if (!bot || !p || state.chats[bot]?.steering) return;
      // Account/sign-out changed mid-click: refuse silently without steering or sending.
      if (draftGen() !== p.gen) return;
      // Active turn already ended with nothing pending: preserve the text in the composer for a deliberate decision (UX E08, #1122).
      if (!isChatActiveForFollowUp(state.chats[bot])) {
        held.delete(id);
        dispatch({ type: "queue.drop", bot, id });
        dispatch({ type: "ui.draft", bot, text: editBack(p.text, getDraft(bot)) });
        return;
      }
      // pending turn starting or a message Hermes cannot take as a steer (files, a Reply there target):
      // it goes out next as a normal message
      if (!state.chats[bot]?.turn || p.files?.length || p.reply_to) {
        dispatch({ type: "queue.front", bot, id });
        return;
      }
      const steerShop = localMetaById.get(id)?.shop ?? state.shops.current;
      dispatch({ type: "queue.steering", bot, id });
      let ok = false;
      let unknown = false;
      try {
        const status = (await bridge.request("chat.steer", { ...chatTarget(bot), text: p.wire })).status;
        ok = status === "queued";
        // Hermes could not say whether the agent saw it: the same as no answer, the person decides
        unknown = status === "uncertain";
      } catch (e) {
        // a clear refusal is sent normally after the turn; no answer at all (the bridge dropped, the bot went
        // offline, a timeout) may mean Hermes took it: never sent again on its own, the person decides
        unknown = !STEER_REFUSED.has((e as { code?: string } | null)?.code ?? "");
      }
      // A deliberate sign-out while Hermes answered (item 377): the cleanup took this row and ended its steering, and a steer of the next
      // person's may be on its way now. This answer is about words that are gone, so it changes nothing: it would end that other steer's
      // mark and steer its message a second time (CodeRabbit on #1180). If the steer was confirmed rejected, still clear any pending
      // explicit ChatGPT dismissal that `drafts.cleared` preserved while steering was in flight; if delivery is unknown, record it under
      // the originating workspace so a later post-send `chat.opened` retires any unmatched entry.
      if (draftGen() !== p.gen) {
        if (!ok && !unknown) {
          if (droppedUnknownLocalIds.has(id)) {
            discardLatestPendingAttempt(id);
          } else {
            clearLocalPendingExplicitDismissal(id);
            localMetaById.delete(id);
          }
        } else if (!ok && unknown && isEphemeralMessageId(id)) {
          const createdMs = localMetaById.get(id)?.createdMs ?? now();
          recordDroppedUnknown(id, steerShop, bot, createdMs);
        }
        return;
      }
      if (!state.chats[bot]) {
        if (!ok && !unknown) {
          if (droppedUnknownLocalIds.has(id)) {
            discardLatestPendingAttempt(id);
          } else {
            clearLocalPendingExplicitDismissal(id);
            localMetaById.delete(id);
          }
        } else if (!ok && unknown && isEphemeralMessageId(id)) {
          const createdMs = localMetaById.get(id)?.createdMs ?? now();
          recordDroppedUnknown(id, steerShop, bot, createdMs);
        }
        return;
      }
      dispatch({ type: "queue.steered", bot, id, ok, now: now(), ...(unknown ? { unknown } : {}) });
      // a message typed while this one was steering: steered next, in order
      if (ok) steerNext(bot);
    },
    queueResend(id, which) {
      const bot = botArg(which);
      if (!bot || !unknownRow(bot, id)) return;
      dispatch({ type: "queue.resend", bot, id });
    },
    queueEdit(id, which) {
      const bot = botArg(which);
      const p = bot ? heldRow(bot, id) : null;
      if (!bot || !p) return;
      held.delete(id);
      dispatch({ type: "queue.drop", bot, id });
      dispatch({ type: "ui.draft", bot, text: editBack(p.text, getDraft(bot)) });
    },
    queueDelete(id, which) {
      const bot = botArg(which);
      if (!bot || !(heldRow(bot, id) || unknownRow(bot, id))) return;
      held.delete(id);
      dispatch({ type: "queue.drop", bot, id });
    },
    async interrupt(which) {
      const bot = botArg(which);
      if (!bot) return;
      try {
        await bridge.request("chat.interrupt", { bot });
      } catch (e) {
        fail(e);
      }
    },
    async respondApproval(requestId, choice, bot, by, askGen, revision) {
      const b = botArg(bot);
      if (!b) return { ok: false };
      try {
        const route = chatRoute(b);
        let outcome: OpMap["approval.respond"]["result"] | undefined;
        if (route) await (askGen !== undefined ? route.approve(requestId, choice, by, askGen) : by ? route.approve(requestId, choice, by) : route.approve(requestId, choice));
        else if (isSessionChat(b)) throw new Error(tr("ask.sessionEnded"));
        // the revision goes only for an ask that has one, so every other ask's request keeps the exact shape it always had
        else outcome = await bridge.request("approval.respond", { bot: b, request_id: requestId, choice, ...(revision !== undefined ? { revision } : {}) });
        const resolvedAt = typeof outcome?.resolved_at === "number" && Number.isFinite(outcome.resolved_at) && outcome.resolved_at > 0 ? outcome.resolved_at : now();
        dispatch({
          type: "approval.resolved",
          bot: b,
          request_id: requestId,
          choice,
          resolvedAt,
          ...(by ? { by, via: "phone" as const } : {}),
          ...(outcome?.delivery ? { delivery: outcome.delivery } : {}),
          ...(outcome?.send_failed ? { sendFailed: outcome.send_failed } : {}),
          ...(askGen !== undefined ? { ask_gen: askGen } : {}),
        });
        return { ok: true };
      } catch (e) {
        fail(e);
        // the runtime's own word for a refusal (`already_decided`, `not_found`, `unknown` for a reply that never came), when it gave one
        const code = (e as { code?: unknown } | null)?.code;
        return typeof code === "string" ? { ok: false, code } : { ok: false };
      }
    },
    // Change and Ask again go only to a runtime that offered them on the ask's own event (`words` and `revision`, `ask_again`); a
    // coding session's chat has neither, so it is refused here with nothing sent. Neither writes the app's error line: the card
    // says what became of its own press.
    async reviseApproval(requestId, words, revision, bot, askGen) {
      const b = botArg(bot);
      if (!b || chatRoute(b) || isSessionChat(b)) return { ok: false, code: "not_offered" };
      try {
        const r = await bridge.request("approval.revise", { bot: b, request_id: requestId, revision, words });
        dispatch({ type: "approval.revised", bot: b, request_id: requestId, ...(askGen !== undefined ? { ask_gen: askGen } : {}), revision: r.revision, words: r.words, command: r.command });
        return { ok: true, revision: r.revision };
      } catch (e) {
        return { ok: false, code: runCode(e) };
      }
    },
    async askAgain(requestId, bot) {
      const b = botArg(bot);
      if (!b || chatRoute(b) || isSessionChat(b)) return { ok: false, code: "not_offered" };
      try {
        const r = await bridge.request("approval.ask_again", { bot: b, request_id: requestId });
        return { ok: true, requestId: r.request_id };
      } catch (e) {
        return { ok: false, code: runCode(e) };
      }
    },
    async passOnApproval(requestId, note, bot) {
      const b = botArg(bot);
      if (!b) return;
      try {
        const { passed_on } = await bridge.request("approval.pass_on", { bot: b, request_id: requestId, note });
        dispatch({ type: "approval.passed", bot: b, request_id: requestId, passed: passed_on });
      } catch (e) {
        fail(e);
      }
    },
    async switchShop(shop) {
      // The shop on the screen is pressed again only while the end of a switch is unseen: the runtime may be at the other one, and a switch
      // puts it here, which is the way back the person has when the list keeps failing.
      if (shop === state.shops.current && switching === null) return;
      // A lane in the second window was moved under the shop shown now: it comes back to main first, with the words its window passed on,
      // and the switch goes on only once nothing the window asked for is still running, so nothing it started is carried across to
      // another shop (item 163m, docs/second-window.md "Runtime changes, sign-out or shop switch"). Every press waits for an operation a
      // return gave up while it runs, for at most `SWITCH_HOLD_MS` (display.ts, item 163n). With no second window it is true at once.
      if (!(await returnBeforeScopeChange())) return dispatch({ type: "error", message: tr("second.switchWait") });
      // From here no team op goes out. The writes already on their way are waited for first, so each is answered for the shop it was pressed
      // in; a newer press of the switcher made while this one waits takes its place.
      const mine: Switch = { to: shop, answered: false };
      holdSwitch(mine);
      await writesDone();
      if (switching !== mine) return;
      shopMoves += 1;
      // The shop moves here, so every write still out is one `whileShown` will refuse the answer of, and none is this shop's to wait for: a
      // write that never answers would otherwise hold every later switch for `TEAM_WRITE_WAIT_MS` again (CodeRabbit, 5 Dec 2026).
      writes.clear();
      // Cancel outgoing pending-delete timers and withdraw Undo toasts while the outgoing shop's session is still active (item 368).
      notifyBeforeShopSwitch();
      const targetRow = state.shops.list.find((r) => r.id === shop) ?? null;
      const targetName = targetRow ? shopName(state, targetRow).trim() : "";
      try {
        await bridge.request("shops.switch", { shop });
        // Clear any active inline ChatGPT auto offer from the previous workspace only if this switch is still current.
        if (switching === mine) clearChatgptAutoOfferOnScopeChange(shop);
      } catch {
        // Show the flow's plain error ("Couldn't open <name>.") instead of raw transport errors (item 371, flows/account.md).
        dispatch({
          type: "error",
          message: targetName ? tr("shops.switchFailed", { name: targetName }) : tr("shops.switchFailedUnknown"),
        });
      }
      // Answered or refused, the runtime has had its say, and the list read now says where it is and lets the hold go (`loadShops`). A refusal
      // does not lift it alone: a switch whose reply was lost may have moved the runtime all the same.
      mine.answered = true;
      await loadShops();
      clearChatgptAutoOfferOnScopeChange(state.shops.current);
    },
    dismissShopNotice(id) {
      dispatch({ type: "shops.dismiss", id });
    },
    async respondClarify(requestId, answer, bot, askGen) {
      const b = botArg(bot);
      if (!b) return;
      try {
        const route = chatRoute(b);
        const say = (x: string | ClarifyAnswers) =>
          route
            ? (askGen !== undefined ? route.clarify(requestId, x, askGen) : route.clarify(requestId, x))
            : isSessionChat(b)
              ? Promise.reject(new Error(tr("ask.sessionEnded")))
              : bridge.request("clarify.respond", typeof x === "string" ? { bot: b, request_id: requestId, answer: x } : { bot: b, request_id: requestId, answers: x });
        await say(answer);
        if (typeof answer === "string") {
          dispatch({ type: "clarify.resolved", bot: b, request_id: requestId, answer, ...(askGen !== undefined ? { ask_gen: askGen } : {}) });
          return;
        }
        // the same words a lane's own window draws of it (item 221f)
        const summary = answersSummary(answer);
        dispatch({ type: "clarify.resolved", bot: b, request_id: requestId, answer: summary, answers: answer, ...(askGen !== undefined ? { ask_gen: askGen } : {}) });
      } catch (e) {
        fail(e);
      }
    },
    loadElsewhere,
    loadRoutines,
    loadAutomations,
    loadModels,
    loadAgentBox,
    setAgentBox,
    openAutomations: (job) => {
      dispatch({ type: "ui.automations", job });
      void loadAutomations();
    },
    openTasks: () => dispatch({ type: "ui.tasks" }),
    openManut: () => {
      // Read already: the lead's chat, or Home when the list has no lead. Not read yet (or its read failed): the press waits for the answer
      // instead of opening Home and being lost; after a failed read it asks again, which is the person's retry.
      if (state.botsRead === "read") return manutPress();
      manutWait = { ui: state.ui, moves: shopMoves };
      if (state.botsRead === "failed") void reloadBots();
    },
    openPage: (page, opts) => dispatch({ type: "ui.page", page, find: opts?.find, query: opts?.query, tab: opts?.tab, night: opts?.night }),
    clearCustomizeTab: () => dispatch({ type: "ui.customizeTab.clear" }),
    clearCustomizeNight: () => dispatch({ type: "ui.customizeNight.clear" }),
    openJob: (job) => dispatch({ type: "ui.canvas", canvas: { kind: "job", job } }),
    openDraft: (job) => dispatch({ type: "ui.canvas", canvas: { kind: "draft", job } }),
    openCanvas: (canvas) => dispatch({ type: "ui.canvas", canvas }),
    closeCanvas: () => dispatch({ type: "ui.canvas", canvas: null }),
    openActivity: () => dispatch({ type: "ui.activity" }),
    missionJobs: () => bridge.request("jobs.list", {}),
    missionJob: (job) => bridge.request("jobs.get", { job }),
    missionStop: (job) => bridge.request("jobs.stop", { job }),
    missionReplay: (job) => bridge.request("jobs.replay", { job }),
    missionActivity: () => bridge.request("activity.list", {}),
    missionOlder: () => bridge.request("jobs.older", {}),
    missionRedo: (job, note) => bridge.request("jobs.redo", { job, note }),
    missionNext: (job, act, id, at) => bridge.request("jobs.next", { job, act, id, at }),
    // Every team op names the workspace the screen expects (`shop`, item 327b) whenever a workspace is active, so neither a
    // read nor a write can silently act on another workspace if the switcher moved.
    teamState: () => whileShown(() => bridge.request("team.state", teamShopParam()), false),
    teamPause: () => whileShown(() => bridge.request("team.pause", teamShopParam())),
    teamResume: () => whileShown(() => bridge.request("team.resume", teamShopParam())),
    teamPauseMember: (member) => whileShown(() => memberHold(member, true)),
    teamResumeMember: (member) => whileShown(() => memberHold(member, false)),
    openAddMember: (template = null) => dispatch({ type: "ui.addMemberDraft", template, shop: state.shops.current }),
    clearAddMemberDraft: () => dispatch({ type: "ui.addMemberDraft.clear" }),
    openPauseAsk: () => dispatch({ type: "ui.pauseAsk", shop: state.shops.current }),
    clearPauseAsk: () => dispatch({ type: "ui.pauseAsk.clear" }),
    openMemberPage: (bot) => dispatch({ type: "ui.memberOpen", shop: state.shops.current, bot }),
    clearMemberOpen: () => dispatch({ type: "ui.memberOpen.clear" }),
    teamAdd: (member, addId) =>
      whileShown(async () => {
        // the shop the add is made in, to know it again when the add is answered or the team is read after it was not
        const at = shopMoves;
        const expected = teamShopParam();
        const rereadSameShop = async () => {
          if (shopMoves !== at) throw new Error("shop moved");
          const read = await bridge.request("team.state", { ...expected });
          if (shopMoves !== at) throw new Error("shop moved");
          return read;
        };
        let team: TeamState;
        try {
          team = await bridge.request("team.add", { member, ...expected, ...(addId !== undefined ? { addId } : {}) });
        } catch (e) {
          if (addId !== undefined) {
            try {
              team = await settledAddWithId(
                member,
                e,
                async () => {
                  if (shopMoves !== at) throw teamRefusal("team.shopMoved", "shop_moved");
                  return await bridge.request("team.add", { member, ...expected, addId });
                },
                rereadSameShop,
              );
            } catch (settledErr) {
              // Even when another device won the race (`AddRaced`), refresh the roster so the member shows up, then
              // rethrow `AddRaced` so the dialog never overwrites the other device's custom name.
              if (settledErr instanceof AddRaced && shopMoves === at) {
                await reloadBots().catch(() => undefined);
                if (shopMoves === at) listBot(member, true);
              }
              throw settledErr;
            }
          } else {
            // Legacy caller without `addId`: check whether the member landed on the same shop's team before saying refused.
            team = await settledAdd(member, e, async () => {
              if (shopMoves !== at) throw new Error("shop moved", { cause: e });
              const read = await bridge.request("team.state", { ...expected });
              if (shopMoves !== at) throw new Error("shop moved", { cause: e });
              return read;
            });
          }
        }
        // The sidebar and the Team page both read the roster the person lists, and the later `bots.update` only seeds an EMPTY one
        // (`ensureRoster`), so a member the owner just added is listed here, not left to that event (CodeRabbit, 4 Dec 2026).
        if (shopMoves === at) await reloadBots().catch(() => undefined);
        if (shopMoves === at) {
          listBot(member, true);
          addedAt.set(member, at);
        }
        return team;
      }).catch((e: unknown) => {
        // An add answered after the shop moved (a switch gave up waiting for it) was made in the shop that was left, and may have made the
        // member there: whether it did is not known for the shop shown, which is what `AddUnsure` says, with the add's own words.
        throw (e as { code?: unknown } | null)?.code === "shop_moved" ? new AddUnsure(e) : e;
      }),
    // The name a member just added goes by. `bots.rename` names the active workspace (`shop`) and goes through the same hold as the add.
    teamRename: async (member, name) => {
      const at = addedAt.get(member);
      addedAt.delete(member);
      if (at !== undefined && at !== shopMoves) throw teamRefusal("team.shopMoved", "shop_moved");
      const r = await whileShown(() => bridge.request("bots.rename", { bot: member, name, ...teamShopParam() }));
      dispatch({ type: "bots", bots: state.bots.map((b) => (b.name === member ? { ...b, display_name: r.display_name } : b)) });
    },
    teamRemoval: (member) => whileShown(() => bridge.request("team.removal", { member, ...teamShopParam() })),
    teamRemovalDecision: (approval, approve) => whileShown(() => bridge.request("team.removalDecision", { approval, approve, ...teamShopParam() })),
    teamRemove: (member, approval) => whileShown(() => bridge.request("team.remove", { member, approval, ...teamShopParam() })),
    memoryList: () => bridge.request("memory.list", {}),
    memoryRemember: (shop, text) => bridge.request("memory.remember", { shop, text }),
    memoryConfirm: (shop, fact) => bridge.request("memory.confirm", { shop, fact }),
    memoryPick: (shop, fact) => bridge.request("memory.pick", { shop, fact }),
    memoryCorrect: (shop, fact, text) => bridge.request("memory.correct", { shop, fact, text }),
    memoryRemoval: (shop, fact, text) => bridge.request("memory.removal", { shop, fact, text }),
    memoryRemovalDecision: (shop, approval, approve) => bridge.request("memory.removalDecision", { shop, approval, approve }),
    memoryForget: (shop, fact, approval) => bridge.request("memory.forget", { shop, fact, approval }),
    routineList: (opts) => bridge.request("routine.list", opts?.fresh ? { fresh: true } : {}),
    routineCreate: (shop, params) => bridge.request("routine.create", { shop, ...params }),
    routinePause: (shop, routine) => bridge.request("routine.pause", { shop, routine }),
    routineResume: (shop, routine) => bridge.request("routine.resume", { shop, routine }),
    routineRemoval: (shop, routine, name) => bridge.request("routine.removal", { shop, routine, name }),
    routineRemovalDecision: (shop, approval, approve) => bridge.request("routine.removalDecision", { shop, approval, approve }),
    routineRemove: (shop, routine, approval) => bridge.request("routine.remove", { shop, routine, approval }),
    routineAllowNightReplies: (shop, routine) => bridge.request("routine.allowNightReplies", { shop, routine }),
    routineStopNightReplies: (shop, routine) => bridge.request("routine.stopNightReplies", { shop, routine }),
    routinePropose: (shop, words, request) => bridge.request("routine.propose", { shop, words, request }),
    routineRun: (shop, routine, press, pressedAt) => bridge.request("routine.run", { shop, routine, press, pressedAt }),
    routineDeclineOffer: (shop, routine) => bridge.request("routine.declineOffer", { shop, routine }),
    artifactsList: () => bridge.request("artifacts.list", {}),
    madeList: (after) => bridge.request("made.list", after ? { after } : {}),
    madeRename: (p) => bridge.request("made.rename", p),
    madeRemoval: (p) => bridge.request("made.removal", p),
    madeRemovalDecision: (approval, approve) => bridge.request("made.removalDecision", { approval, approve }),
    madeRemove: (ask) => bridge.request("made.remove", { ask }),
    updatesList: (before) => bridge.request("updates.list", before === undefined ? {} : { before }),
    updatesSummary: () => bridge.request("updates.summary", {}),
    updatesSetSummary: (p) => bridge.request("updates.setSummary", p),
    openUpdates: () => dispatch({ type: "ui.updates" }),
    artifactsPublish: (ask) => bridge.request("artifacts.publish", { ask }),
    artifactsPublishSkills: (ask) => bridge.request("artifacts.publishSkills", { ask }),
    artifactsRemoval: (plan) => bridge.request("artifacts.removal", { plan }),
    artifactsRemovalDecision: (approval, approve) => bridge.request("artifacts.removalDecision", { approval, approve }),
    artifactsRemove: (ask) => bridge.request("artifacts.remove", { ask }),
    chatLinkTarget: (bot, thread) => bridge.request("chatLinks.target", { bot, thread }),
    chatLinksList: () => bridge.request("chatLinks.list", {}),
    chatLinksCreate: (ask) => bridge.request("chatLinks.create", { ask }),
    chatLinksStop: (shop, id) => bridge.request("chatLinks.stop", { shop, id }),
    tasksLinear: (bot) => (bridge.request as unknown as (op: string, p: unknown) => Promise<{ configured: boolean; server: string }>)("tasks.linear", { bot }),
    async startTaskThread(bot, title, text) {
      try {
        const key = `t${Date.now().toString(36)}${(threadSeq += 1)}`;
        const r = await threadReq("thread.create", { bot, key, title });
        const { model, provider, reasoning, ...row } = r;
        dispatch({ type: "thread.upsert", bot, row: { ...row, title: row.title || title, last: now() / 1000 } });
        const ck = threadRoute(bot, row.thread);
        dispatch({ type: "chat.opened", bot: ck, res: { session_id: row.thread, messages: [], running: false, model, provider, reasoning }, now: now() });
        dispatch({ type: "ui.thread", bot, thread: row.thread });
        await actions.threadSend(bot, row.thread, text);
        return row.thread;
      } catch (e) {
        fail(e);
        return null;
      }
    },
    openPlugins: (bot) => dispatch({ type: "ui.plugins", bot: bot ?? state.ui.pluginsBot ?? state.selectedBot ?? state.bots[0]?.name ?? null }),
    async sendTo(bot, text, files, shop, mayGive) {
      if (!text.trim() && !files?.length) return null;
      // The workspace it is sent in, looked at again after each wait (item 375): a switch while the chat loads, a file is read or the chat
      // opens sends nothing, and opens nothing of the workspace shown by then.
      const scope = scopeOf(files, shop);
      // The files are attached before the chat opens (item 248): one that cannot be sends nothing and opens nothing, so Home,
      // which still holds the words and the pictures, says why. The chat is read first when it never was, because whether an
      // answer runs there decides if the message goes now or waits. One that waits is queued at once, before the chat opens:
      // opening takes time, and a turn that ended meanwhile would have the files attached after Home has gone, with nowhere
      // to say that one could not be. Queued, it attaches them when it goes out, and a failure shows on its own row.
      let attached: AttachResult[] | undefined;
      let queued = false;
      if (files?.length) {
        if (!state.chats[bot]?.loaded) await loadChat(bot).catch(fail);
        // a switch while the chat was read: no file of it is read, and nothing is held in a chat of the workspace shown by then
        scope.look();
        if (mustHold(state, bot)) {
          // holds it in this same step: sendFilesIn looks at the workspace and reads the chat's state again before anything is awaited
          await sendFilesIn(bot, text, files, undefined, undefined, scope);
          queued = true;
        } else attached = await attachAll(bot, files, scope);
      }
      if (queued) {
        // Held in its workspace's chat, it is the queue's from here, which sends it only in that workspace (`flushQueues`): the chat opens
        // while that workspace is still the one shown, and nothing is said to the box, which must not give back what the queue holds.
        if (!shopLeft(scope.shop) && (state.selectedBot !== bot || state.ui.view !== "chat")) await selectBot(bot);
        return null;
      }
      scope.look();
      if (state.selectedBot !== bot || state.ui.view !== "chat") await selectBot(bot);
      scope.look();
      // To `bot` itself, not to whoever is selected once the chat has loaded: the person may press another member while
      // it loads, and the words were meant for this one (what Home sends to Manut, a page's box, Run now).
      return files?.length ? sendFilesIn(bot, text, files, undefined, attached, scope) : sendIn(bot, text, undefined, false, mayGive);
    },
    async automationDo(bot, job, action, approval) {
      await bridge.request(`automations.${action}` as "automations.remove", approval ? { bot, job, approval } : { bot, job });
      await loadAutomations();
    },
    async addAutomation(p) {
      const r = await bridge.request("automations.add", p);
      await loadAutomations();
      return r;
    },
    pluginsList: async (bot) => (await bridge.request("plugins.list", { bot })).plugins,
    pluginsCatalog: (bot, query, category) =>
      bridge.request("plugins.catalog", { bot, ...(query ? { query } : {}), ...(category ? { category } : {}) }),
    pluginsInspect: (bot, catalogName) => bridge.request("plugins.inspect", { bot, catalog_name: catalogName }),
    pluginsInstall: (bot, catalogName, sha) => bridge.request("plugins.install", { bot, catalog_name: catalogName, inspected_sha: sha }),
    pluginsToggle: (bot, key, enable) => bridge.request("plugins.toggle", { bot, key, enable }),
    pluginsUpdate: (bot, name) => bridge.request("plugins.update", { bot, name }),
    async pluginsRemove(bot, name) {
      await bridge.request("plugins.remove", { bot, name });
    },
    async setLanguage(lang) {
      if (!(await switchLang(lang))) return false;
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(LANG_KEY, lang);
      } catch {
        /* no storage */
      }
      dispatch({ type: "ui.lang", lang });
      return true;
    },
    firstRunDo(e) {
      const cur = state.ui.firstRun;
      if (!cur) return;
      const next = flowReduce(cur, e);
      if (next === cur) return;
      dispatch({ type: "ui.firstRun", flow: next });
      // During an unfinished first run, record the current step and draft so closing the window midway reopens on the
      // same question instead of Welcome (item 329b). Returning to Welcome clears the snapshot. Re-running setup from
      // Settings never writes the first-run resume key.
      if (readStored(ONBOARDED_KEY) !== "1") {
        if (next.screen === "welcome") removeStored(FIRST_RUN_RESUME_KEY);
        else writeStored(FIRST_RUN_RESUME_KEY, JSON.stringify({ screen: next.screen, draft: next.draft }));
      }
      // Welcome holds nothing typed, so only the name's own Continue keeps the profile in SHOP_KEY.
      if (e.type === "next" && cur.screen === "name" && next.screen === "about") keepShop(next.draft);
    },
    async firstRunMake() {
      const cur = state.ui.firstRun;
      if (!cur || cur.screen !== "about" || cur.making === "making" || problemsOf("name", cur.draft).length) return;
      const first = readStored(ONBOARDED_KEY) !== "1";
      dispatch({ type: "ui.firstRun", flow: { ...cur, making: "making" } });
      // One turn of the event loop, so the ring on Continue is drawn before the work, which on this computer is a single write.
      await new Promise((r) => setTimeout(r, 0));
      const shop = cleanShop(cur.draft);
      const shopJson = JSON.stringify(shop);
      const prevShopRaw = readStored(SHOP_KEY);
      const prevAskRaw = readStored(FIRST_RUN_ASK_KEY);
      const restoreRaw = (key: string, prev: string | null) => {
        if (prev === null) removeStored(key);
        else writeStored(key, prev);
      };
      writeStored(SHOP_KEY, shopJson);
      // Verify every required key before writing ONBOARDED_KEY: a store that takes the small marker but drops the larger
      // profile or the skipped-setup completion marker would otherwise skip setup or immediately re-prompt after Skip.
      let ready = readStored(SHOP_KEY) === shopJson;
      if (ready) {
        // Completing or skipping optional setup suppresses the immediate repeated follow-up prompt on Home, on reload,
        // and across workspace switches; optional setup remains reachable from Settings › General (UX G01, #1110).
        writeStored(FIRST_RUN_ASK_KEY, "done");
        ready = readStored(FIRST_RUN_ASK_KEY) === "done";
      }
      if (ready) writeStored(ONBOARDED_KEY, "1");
      // The workspace exists once this computer holds every required key. A computer that cannot keep it (no storage, or
      // full) restores partial writes, says so, and keeps what was typed, rather than claiming it was made.
      if (!ready || readStored(SHOP_KEY) !== shopJson || readStored(ONBOARDED_KEY) !== "1") {
        restoreRaw(SHOP_KEY, prevShopRaw);
        restoreRaw(FIRST_RUN_ASK_KEY, prevAskRaw);
        const now = state.ui.firstRun;
        if (now) dispatch({ type: "ui.firstRun", flow: { ...now, making: "failed" } });
        return;
      }
      removeStored(FIRST_RUN_RESUME_KEY);
      // Push the workspace name typed during setup to the active owned workspace so the switcher does not keep a default name (item 371).
      const renameName = workspaceNameOf(shop.shop);
      const ownedTarget = state.shops.list.find((r) => r.id === state.shops.current && r.role === "owner") ?? null;
      const movesAtRename = shopMoves;
      dispatch({ type: "ui.shop", shop });
      dispatch({ type: "ui.firstRun", flow: null });
      dispatch({ type: "ui.firstRunAsk", ask: null });
      // Arm the one-time inline ChatGPT import offer for after the user's first result (never a blocking modal on Home).
      if (first) armChatgptOffer();
      // The first chat says hello once, after a first run only, without repeating the skipped optional setup prompt.
      dispatch({ type: "ui.hello", hello: first ? { asks: false } : null });
      // The setup ends on Home with the composer focused so the person can start their first conversation immediately.
      navigation.clear();
      dispatch({ type: "ui.page", page: "home" }, false);
      requestNewChat();
      if (renameName) {
        if (ownedTarget && ownedTarget.name !== renameName && state.conn === "open" && state.shops.switching === null) {
          pendingFirstRunRename = null;
          try {
            const done = await bridge.request("workspace.rename", { shop: ownedTarget.id, name: renameName });
            if (!shopChangedSince(movesAtRename, ownedTarget.id)) {
              dispatch({ type: "shops.renamed", shop: done.shop, name: done.name });
              void loadShops();
            }
          } catch {
            // Keep local setup completed even if the runtime does not support workspace.rename or is offline.
          }
        } else if (!state.shops.loaded) {
          pendingFirstRunRename = renameName;
        }
      }
    },
    firstRunEnd() {
      const cur = state.ui.firstRun;
      if (!cur) return;
      pendingFirstRunRename = null;
      keepShop(cur.draft);
      writeStored(FIRST_RUN_ASK_KEY, "done");
      writeStored(ONBOARDED_KEY, "1");
      removeStored(FIRST_RUN_RESUME_KEY);
      dispatch({ type: "ui.firstRun", flow: null });
      dispatch({ type: "ui.firstRunAsk", ask: null });
      navigation.clear();
      dispatch({ type: "ui.page", page: "home" }, false);
      requestNewChat();
    },
    endHello: () => dispatch({ type: "ui.hello", hello: null }),
    async answerFirstRunAsk(answer) {
      if (savingFirstRunAsk) return { ok: false, error: "busy" };
      const nextShop = cleanShop({ ...state.ui.shop, does: [...answer.does], places: [...answer.places] });
      if (unanswered(nextShop)) return { ok: false, error: "empty" };
      savingFirstRunAsk = true;
      try {
        const prevShopRaw = readStored(SHOP_KEY);
        const prevAskRaw = readStored(FIRST_RUN_ASK_KEY);
        const nextShopJson = JSON.stringify(nextShop);
        writeStored(SHOP_KEY, nextShopJson);
        if (readStored(SHOP_KEY) !== nextShopJson) return { ok: false, error: "storage" };
        writeStored(FIRST_RUN_ASK_KEY, "done");
        if (readStored(FIRST_RUN_ASK_KEY) !== "done") {
          // Restore both keys if the second write failed so localStorage never drifts from UI state.
          if (prevShopRaw === null) removeStored(SHOP_KEY);
          else writeStored(SHOP_KEY, prevShopRaw);
          if (prevAskRaw === null) removeStored(FIRST_RUN_ASK_KEY);
          else writeStored(FIRST_RUN_ASK_KEY, prevAskRaw);
          return { ok: false, error: "storage" };
        }
        // Capture the target workspace before any await so a shop switch in flight never writes to another shop.
        const targetShopId = state.shops.current;
        const isHelped = helpedShop(state.shops) !== null;
        const canRemember = state.conn === "open" && state.shops.switching === null && targetShopId !== null && !isHelped;
        dispatch({ type: "ui.shop", shop: nextShop });
        dispatch({ type: "ui.firstRunAsk", ask: null });
        if (state.ui.hello?.asks) dispatch({ type: "ui.hello", hello: { asks: false } });
        let remembered = false;
        if (canRemember) {
          const fact = firstRunAskFact(nextShop);
          if (fact && !factTextRefusal(fact)) {
            try {
              await bridge.request("memory.remember", { shop: targetShopId, text: fact });
              remembered = true;
            } catch (e) {
              // If the team already holds the same fact (or confirms a waiting one), the answer is already remembered.
              if ((e as { code?: unknown } | null)?.code === "already_known") remembered = true;
            }
          }
        }
        return { ok: true, shop: nextShop, remembered };
      } finally {
        savingFirstRunAsk = false;
      }
    },
    dismissFirstRunAsk() {
      writeStored(FIRST_RUN_ASK_KEY, "done");
      if (readStored(FIRST_RUN_ASK_KEY) !== "done") return false;
      dispatch({ type: "ui.firstRunAsk", ask: null });
      if (state.ui.hello?.asks) dispatch({ type: "ui.hello", hello: { asks: false } });
      return true;
    },
    openFirstRun: () => dispatch({ type: "ui.firstRun", flow: startFlow("name", state.ui.shop) }),
    async peek(sessionId, limit, bot) {
      const b =
        bot ?? Object.keys(state.elsewhere).find((n) => state.elsewhere[n].some((a) => a.id === sessionId)) ?? state.selectedBot;
      if (!b) return;
      dispatch({ type: "peek.loading", id: sessionId });
      try {
        const r = await bridge.request("elsewhere.peek", { bot: b, session_id: sessionId, ...(limit ? { limit } : {}) });
        dispatch({ type: "peek.loaded", id: sessionId, messages: r.messages, total: r.total });
      } catch (e) {
        dispatch({ type: "peek.failed", id: sessionId, error: errText(e) });
      }
    },
    async setModel(change, which) {
      const bot = which ?? state.selectedBot;
      if (!bot) return;
      const movesAtSend = shopMoves;
      const switchesAtSend = shopSwitches;
      const shopAtSend = state.shops.current;
      const stale = () => shopChangedSince(movesAtSend, shopAtSend) || shopSwitches !== switchesAtSend || switching !== null;
      try {
        const current = await bridge.request("chat.set_model", { bot, ...change });
        if (stale()) return;
        dispatch({ type: "model.set", bot, current, change });
      } catch (e) {
        if (!stale()) fail(e);
      }
    },
    botReady: (bot, provider) => bridge.request("bots.ready", provider ? { bot, provider } : { bot }),
    togglePanel: (open) => dispatch({ type: "ui.panel", open }),
    setPanelTab: (tab) => dispatch({ type: "ui.panelTab", tab }),
    openRun: (run) => dispatch({ type: "ui.run", run }),
    setPanelMax: (open, tab) => dispatch({ type: "ui.panelMax", open, tab }),
    prefill(text) {
      const bot = state.selectedBot;
      if (!bot) return;
      if (state.ui.view !== "chat") dispatch({ type: "ui.closeSettings" });
      // The draft goes into the chat's composer, so a menu page that the closed page returned to gives way to the chat.
      if (isMenuPage(state.ui.view)) dispatch({ type: "ui.thread", bot, thread: state.ui.thread });
      dispatch({ type: "ui.draft", bot, text });
    },
    setTheme(theme) {
      let kept = false;
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem("manut.theme", theme);
          kept = true;
        }
      } catch {
        /* no storage, or full: the choice holds for this run */
      }
      dispatch({ type: "ui.theme", theme });
      return kept;
    },
    setLook(look) {
      dispatch({ type: "ui.look", look });
      let kept = false;
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem("manut.look", savedLook(state.ui.look));
          kept = true;
        }
      } catch {
        /* no storage, or full: the choice holds for this run */
      }
      return kept;
    },
    openSettings: (page) => dispatch({ type: "ui.settings", page }),
    closeSettings: (keepCovered) => dispatch({ type: "ui.closeSettings", keep: keepCovered === true }),
    pinBot(bot, on) {
      dispatch({ type: "ui.pin", bot, on });
      saveList("manut.pinned", state.ui.pinned);
    },
    setFaceLook(bot, pick, team = teamKey(state.shops.current)) {
      dispatch({ type: "ui.face", team, bot, pick });
      try {
        // Every team's looks but those of a team that lasts this run only (a shop made in Practice: runtime/index.ts
        // `teamLasts`), which stay in memory and go with it.
        const lasting = Object.fromEntries(Object.entries(state.ui.faces).filter(([t]) => teamLasts(t)));
        if (typeof localStorage !== "undefined") localStorage.setItem(FACES_KEY, JSON.stringify(lasting));
      } catch {
        /* no storage: the look holds for this run */
      }
    },
    listBot,
    moveBot(bot, to) {
      const order = selectSidebarBots(state).map((b) => b.name);
      const next = moveInSidebar(order, state.ui.pinned, state.ui.roster ?? [], bot, to);
      if (!next) return;
      dispatch({ type: "ui.order", ...next });
      saveList("manut.pinned", next.pinned);
      saveList(ROSTER_KEY, next.roster);
    },
    async jumpToAsk(bot, id, options) {
      // A lane shown in the second window has its ask card there: that window comes forward, and main is neither moved nor marked to focus
      // an ask its chat does not show. When that window cannot come forward the lane is given back first and the card is shown in main
      // (item 163l, windows/holder.ts). Checked before anything awaits, so a lane main shows is jumped to as it always was.
      if (askDisplay(bot) === "elsewhere" && (await bringChatForward(bot))) return;
      dispatch({ type: "ui.focusAsk", bot, id, button: options?.button });
      // a SESSIONS chat's ask opens that session; a bot's opens the bot's chat
      const route = isSessionChat(bot) ? chatRoute(bot) : undefined;
      if (route) route.open();
      // the ask is in the bot's main chat, so a thread of the same bot that is open gives way to it too
      else if (state.selectedBot !== bot || state.ui.view !== "chat" || state.ui.thread !== null) await selectBot(bot);
    },
    async rereadAsks() {
      // The workspace the reads were asked in: one that changed meanwhile has its own start, and this one's answers are not its asks.
      const at = shownShopEpoch;
      if (state.botsRead !== "read") await reloadBots();
      if (shownShopEpoch !== at || state.botsRead !== "read") return false;
      // The start reads only the online members' chats, and a failed read marks its chat loaded, so what is read again is the chat with no
      // read yet or an error left by one (a string, even an empty one: an error that carried no words is still a failed read).
      const unread = (name: string) => !state.chats[name]?.loaded || typeof state.chats[name]?.openError === "string";
      await Promise.allSettled([
        ...selectSidebarBots(state).filter((b) => online(b) && unread(b.name)).map((b) => loadChat(b.name)),
        ...selectUnlisted(state).filter((b) => !state.chats[b.name]?.loaded).map((b) => peekAsks(b.name)),
      ]);
      return shownShopEpoch === at;
    },
    openSession(id, options) {
      // Opening a lane or a terminal that is in the second window takes the person to that window, and main stays where it is; main goes to the lane
      // only when the window cannot come forward (item 163l, windows/holder.ts). Any other session opens as it always did, and so does
      // one main opens by itself (`automatic`): that is not a person asking for the lane, and brings no window forward.
      if (id && !options?.automatic && sessionAwayAnywhere(id)) {
        // the person may open something else while the window is asked, so a late refusal must not replace what they chose since
        const { view: viewThen, session: sessionThen } = state.ui;
        void bringSessionForward(id).then((forward) => {
          if (!forward && state.ui.view === viewThen && state.ui.session === sessionThen) dispatch({ type: "ui.session", id });
        });
        return;
      }
      dispatch({ type: "ui.session", id });
    },
    folderOpen: (bot, cwd) => bridge.request("folder.open", { bot, cwd }),
    folderResume: (bot, cwd, stored) => bridge.request("folder.resume", { bot, cwd, stored }),
    async folderClose(bot, session) {
      await bridge.request("folder.close", { bot, session });
    },
    folderSetModel: (bot, session, change) => bridge.request("chat.set_model", { bot, session, ...change }),
    async folderSend(bot, session, text) {
      await guardedSend({ bot, session, text });
    },
    async folderInterrupt(bot, session) {
      await bridge.request("chat.interrupt", { bot, session });
    },
    async folderApprove(bot, session, requestId, choice) {
      await bridge.request("approval.respond", { bot, session, request_id: requestId, choice });
    },
    async folderClarify(bot, session, requestId, answer) {
      await bridge.request(
        "clarify.respond",
        typeof answer === "string" ? { bot, session, request_id: requestId, answer } : { bot, session, request_id: requestId, answers: answer },
      );
    },
    reloadBots,
    // Held as the team's writes are (`whileShown`): the ops name no shop, so an answer that comes after the shop on the screen moved is
    // refused and never applied to the member of the same id in the shop now shown, and a switch waits for the write (CodeRabbit, 6 Dec 2026).
    renameBot: async (bot, name) => {
      const mine = lookSeq("name", bot);
      const r = await whileShown(() => bridge.request("bots.rename", { bot, name }));
      // Two changes of one member can be out at once and answer in either order: only the newest sent may change what is shown.
      if (!lookNewest("name", bot, mine)) return;
      dispatch({ type: "bots", bots: state.bots.map((b) => (b.name === bot ? { ...b, display_name: r.display_name } : b)) });
    },
    shopMark: () => shopMoves,
    setAvatar: async (bot, data, at) => {
      // The picture was prepared after the person chose it, and the shop may have changed in that time (CodeRabbit, 6 Dec 2026).
      if (at !== undefined && at !== shopMoves) throw teamRefusal("team.shopMoved", "shop_moved");
      const mine = lookSeq("face", bot);
      const r = await whileShown(() => bridge.request("bots.set_avatar", data === null ? { bot, clear: true } : { bot, data }));
      if (!lookNewest("face", bot, mine)) return;
      dispatch({ type: "bots", bots: state.bots.map((b) => (b.name === bot ? { ...b, avatar_rev: r.avatar_rev } : b)) });
    },
    botInfo: (bot) => bridge.request("bots.info", { bot }),
    skills(bot, fresh) {
      if (fresh) skillLists.delete(bot);
      let list = skillLists.get(bot);
      if (!list) {
        list = bridge
          .request("skills.list", { bot })
          .then((r) => {
            skillNames.set(bot, r.skills.map((x) => x.name));
            return r.skills;
          })
          .catch(() => {
            skillLists.delete(bot); // an older bridge without the op, or a failed read: no picker, no toast
            return [];
          });
        skillLists.set(bot, list);
      }
      return list;
    },
    slashCommands(bot, fresh) {
      if (fresh) slashLists.delete(bot);
      let list = slashLists.get(bot);
      if (!list) {
        list = bridge
          .request("commands.list", { bot })
          .then((r) => r.commands)
          .catch(() => {
            slashLists.delete(bot); // an older bridge without the op, or a failed read: no menu, no toast
            return [];
          });
        slashLists.set(bot, list);
      }
      return list;
    },
    linkPlaces: (bot) =>
      bridge
        .request("links.places", { bot })
        .then((r) => r.places)
        .catch(() => ({ slack: {}, discord: {} })), // an older bridge without the op: chips keep their fallback
    avatarOf: (bot) => bridge.request("bots.avatar", { bot }),
    panelTerminal: (bot) => bridge.request("panel.terminal", { bot }),
    panelWorktrees: (bot) => bridge.request("panel.worktrees", { bot }),
    panelDiff: (bot, path) => bridge.request("panel.diff", { bot, path }),
    readMedia: (bot, path, info) => bridge.request("media.read", info ? { bot, path, info } : { bot, path }),
    runsList: (bot) => bridge.request("runs.list", { bot }),
    runsGet: (bot, run) => bridge.request("runs.get", { bot, run }),
    runsPrs: (bot, run) => bridge.request("runs.prs", { bot, run }),
    runsCli: (params = {}) => bridge.request("runs.cli", params),
    cliTitle: (agent, session, cwd) => bridge.request("cli.title", { agent, session, ...(cwd ? { cwd } : {}) }),
    usage: () => bridge.request("usage.read", {}),
    accounts: () => bridge.request("accounts.list", {}),
    addAccount: (cli, label) => bridge.request("accounts.add", { cli, label }),
    async setActiveAccount(cli, id) {
      await bridge.request("accounts.set_active", { cli, account: id });
    },
    async removeAccount(cli, id) {
      await bridge.request("accounts.remove", { cli, account: id });
    },
    async labelAccount(cli, id, label) {
      await bridge.request("accounts.label", { cli, account: id, label });
    },
    async discardAccount(cli, id) {
      await bridge.request("accounts.discard", { cli, account: id });
    },
    systemNote(text, bot) {
      const b = bot ?? state.selectedBot ?? state.bots[0]?.name;
      if (b) dispatch({ type: "system.note", bot: b, text, now: now() });
    },
    onBridgeEvent(fn) {
      eventFns.add(fn);
      return () => eventFns.delete(fn);
    },
    restartBot: (bot, interrupt) => bridge.request("bots.restart", interrupt ? { bot, interrupt: true } : { bot }),
    restartScope: (bot) => bridge.request("bots.restart_scope", { bot }),
    reloadPlugins: (bot, name) => bridge.request("plugins.reload", name ? { bot, name } : { bot }),
    loadThreads,
    newThread: makeThread,
    async newThreadWith(bot, first, away = false, extra) {
      const files = extra?.files ?? [];
      const choice = extra?.choice && Object.keys(extra.choice).length ? extra.choice : null;
      // The workspace the thread and its first message are for (item 375), looked at again after each wait: no thread is made, set or
      // shown, and nothing is sent, in a workspace shown since, and once a file is attached or the thread made, a switch there and back stops
      // it too (`sendScope`). As for `sendTo`, words alone from anywhere that names no workspace go as they always did.
      const scope = scopeOf(files, extra?.shop);
      // the files are attached first: one that cannot be sends nothing and makes no thread, so the box that holds them
      // keeps them and shows why
      const attached = files.length ? await attachAll(bot, files, scope) : [];
      scope.look();
      // Through `actions`, as the store calls itself, so whatever stands in for `newThread` there (the browser tests hold it open, or make it
      // fail, e2e/home-box.spec.ts) makes this thread too. The scope goes with it, and is looked at once it answers, whatever answered.
      const createThread: typeof makeThread = actions.newThread;
      const thread = await createThread(bot, away, undefined, scope);
      scope.look();
      if (!thread) return null;
      // What was picked before the thread existed is set before its first message goes, so that message is answered as picked. `agent.set`
      // names the thread and not the workspace, so it goes only while the thread's workspace is shown, and the message only if it still is.
      let why: string | null = null;
      if (choice) {
        scope.look();
        why = await setAgentBox(choice, bot, thread);
        scope.look();
      }
      let refused: Refusal = null;
      if (files.length) refused = await sendThreadFiles(bot, thread, first, files, attached, scope);
      else if (first.trim()) {
        scope.look();
        refused = await actions.threadSend(bot, thread, first, undefined, extra?.mayGive);
      }
      // The first message has gone, so this resolves to the thread whatever happened since: a refusal now would give the words back to be sent
      // twice. A pick the agent refused is said in the thread only while its workspace is the one shown, never in another's chat of that name.
      if (why && !scope.gone()) dispatch({ type: "system.note", bot: threadRoute(bot, thread), text: tr("box.notChanged", { error: why }), now: now() });
      return { thread, refused };
    },
    async readThread(bot, thread) {
      const res = await threadReq("thread.open", { bot, thread });
      // thread.open gives only the newest page of a long thread: the older pages are read too, so a caller (History's search) never
      // takes the newest fifty for the whole conversation. A cursor that repeats ends the walk, so a faulty runtime cannot loop it.
      const pages = [res.messages ?? []];
      let before = res.older;
      const seen = new Set<string>();
      while (before && !seen.has(before)) {
        seen.add(before);
        const page = await threadReq("thread.older", { bot, thread, before });
        pages.push(page.messages ?? []);
        before = page.older ?? undefined;
      }
      // each page read is older than the last, so the oldest goes first. A line that says who a message was given to has no words to look
      // through or to copy, so it is no message of the conversation read whole.
      return pages.reverse().flat().flatMap((m) => ((m.role === "user" || m.role === "assistant") && !givenRow(m) ? [{ id: m.id, role: m.role, text: m.text }] : []));
    },
    async openThread(bot, thread) {
      if (state.ui.roster && state.bots.some((b) => b.name === bot)) listBot(bot, true);
      if (!thread) {
        await selectBot(bot);
        return true;
      }
      dispatch({ type: "ui.thread", bot, thread });
      return state.chats[threadKey(bot, thread)]?.loaded && !missingThreads.has(threadKey(bot, thread)) ? true : await loadThread(bot, thread);
    },
    async threadSend(bot, thread, text, how, mayGive, sendOpts) {
      const key = threadRoute(bot, thread);
      const id = `local-${++localSeq}`;
      const t = text.trim();
      const noRehold = sendOpts?.noRehold === true;
      // typed while the thread's turn runs: the same steer queue as the main chat (held, ↵ ↓ × buttons, sent in order)
      if (!noRehold && holdIfBusy(key, id, { text: t, wire: t, mayGive }, { type: "local.user", bot: key, id, text: t, now: now() }, how)) return null;
      dispatch({ type: "local.user", bot: key, id, text: t, now: now() });
      const row = (state.threads[bot] ?? []).find((r) => r.thread === thread);
      // the row reads the first words at once; Hermes' own title replaces them when it lands
      if (row && !row.title) dispatch({ type: "thread.upsert", bot, row: { ...row, title: firstWords(bareText(text)), last: now() / 1000 } });
      return handOver(
        key,
        id,
        { bot, session: thread, text: text.trim(), ...giving(mayGive) },
        undefined,
        undefined,
        noRehold ? undefined : { text: t, wire: t, mayGive },
      );
    },
    async postFromCard(key, shown, wire) {
      const to = chatTarget(key);
      if (to.session) threadRoute(to.bot, to.session);
      const id = `local-${++localSeq}`;
      // posted: the words are another conversation's content or Buddy's own, so the prompt history never keeps them
      dispatch({ type: "local.user", bot: key, id, text: shown, now: now(), posted: true });
      const row = to.session ? (state.threads[to.bot] ?? []).find((r) => r.thread === to.session) : undefined;
      // a conversation the card started reads its first words at once, as the API names it by them: the words alone, since the mark
      // and the note are fields of their own and never part of the text
      if (row && !row.title) dispatch({ type: "thread.upsert", bot: to.bot, row: { ...row, title: firstWords(bareText(wire.text)), last: now() / 1000 } });
      return handOver(key, id, { ...to, text: wire.text, ...(wire.sentOnFrom !== undefined ? { sent_on_from: wire.sentOnFrom } : {}) });
    },
    async threadSendWithFiles(bot, thread, text, files, how, shop) {
      // the workspace the thread's box was opened in, looked at before anything goes, and again before and after each file is read and
      // attached (item 375); words alone from a caller that names none go as they always did (`scopeOf`)
      const scope = scopeOf(files, shop);
      if (!files.length) {
        await actions.threadSend(bot, thread, text, how);
        return;
      }
      const key = threadRoute(bot, thread);
      const id = `local-${++localSeq}`;
      const t = text.trim();
      const shown: SentFile[] = files.map(({ name, size, kind, url }) => ({ name, size, kind, url }));
      // held with its files while the thread's turn runs: they are attached when it goes out (sendHeld)
      if (holdIfBusy(key, id, { text: t, wire: t, files }, { type: "local.user", bot: key, id, text: t, now: now(), files: shown }, undefined, scope.shop)) return;
      await sendThreadFiles(bot, thread, text, files, await attachAll(bot, files, scope), scope);
    },
    async threadInterrupt(bot, thread) {
      try {
        await bridge.request("chat.interrupt", { bot, session: thread });
      } catch (e) {
        fail(e);
      }
    },
    async stopThread(bot, thread) {
      await bridge.request("chat.interrupt", { bot, session: thread });
    },
    hideThread(bot, thread) {
      dispatch({ type: "thread.hide", bot, thread });
    },
    restoreThread(bot, thread) {
      dispatch({ type: "thread.restore", bot, thread });
    },
    async chatOlder(bot) {
      const chat = state.chats[bot];
      const before = chat?.older;
      if (!before) return;
      const chatId = chat.sessionId || `main-${bot}`;
      const shop = shopOf();
      const gen = draftGen();
      const res = await threadReq("thread.older", { bot, thread: chatId, before });
      const nowChat = state.chats[bot];
      if (
        !nowChat ||
        nowChat.older !== before ||
        (nowChat.sessionId || `main-${bot}`) !== chatId ||
        shopOf() !== shop ||
        draftGen() !== gen
      ) {
        return;
      }
      dispatch({ type: "chat.older", bot, messages: res.messages, older: res.older });
    },
    async threadOlder(bot, thread) {
      const key = threadKey(bot, thread);
      const before = state.chats[key]?.older;
      if (!before) return;
      const res = await threadReq("thread.older", { bot, thread, before });
      // read again or removed while the page was on its way: then the cursor it was read from is not the chat's any more, and a
      // page put above would not meet the messages below it. The person presses again.
      if (state.chats[key]?.older !== before) return;
      dispatch({ type: "chat.older", bot: key, messages: res.messages, older: res.older });
    },
    askThreadRemoval: (bot, thread, title) => threadReq("thread.removal.ask", { bot, thread, title }),
    async decideThreadRemoval(bot, thread, approval, approve) {
      await threadReq("thread.removal.decide", { bot, thread, approval, approve });
    },
    async removeThread(bot, thread, approval) {
      const key = threadKey(bot, thread);
      // The workspace the thread is in: a switch while the removal is on its way must not hand what the thread held to another workspace's box
      // (item 361).
      const shop = shopOf();
      // And the session: a deliberate sign-out while the removal is on its way clears what the thread held, which must not come back after it
      // (item 377, app/draftScope.ts `draftGen`).
      const gen = draftGen();
      // its held rows (and its chat) go first: the archive ends the thread's turn, and that turn's end must not
      // drain them to the archived session
      goneThreads.add(key);
      const texts = (state.chats[key]?.queue ?? []).map((id) => held.get(id)?.text).filter((t): t is string => !!t);
      for (const [id, p] of held) if (p.bot === key) held.delete(id);
      dispatch({ type: "chat.forget", bot: key });
      try {
        await threadReq("thread.remove", { bot, thread, ...(approval ? { approval } : {}) });
      } catch (e) {
        // not removed: the thread reads again, and what it held is back in its box, unsent
        goneThreads.delete(key);
        const typed = getDraft(key, shop).trim();
        if (texts.length && draftGen() === gen) {
          const back = [...texts, ...(typed ? [typed] : [])].join("\n");
          // The words are the thread's draft in its own workspace first, whichever is shown. The removal ran in the background, so no box may
          // be open for the thread to take them, and a switch before one opens lets go of what waits for a box (`ui.draft`, reducer.ts
          // `shop.switched`): the draft is where they are found when the person is back in that workspace. A box that is open takes the same
          // words from the event, which only the workspace shown is sent: no box of another has this thread's key.
          // A draft holds DRAFT_CAP characters. What the thread held and what was typed since can be more than that together: then what was
          // typed keeps its room, whole, the held words give way at their end, and the draft is marked as put back short, so the box says so
          // (`putWordsBack`), where `setDraft` would cut the person's own words off the end in silence.
          if (cutDraft(back) === back) setDraft(key, back, shop);
          else putWordsBack(key, [texts.join("\n")], typed, shop);
          if (shopOf(shop) === shopOf()) dispatch({ type: "ui.draft", bot: key, text: back });
        }
        if (state.ui.thread === thread) void loadThread(bot, thread);
        throw e;
      }
      setChatRoute(key, null);
      dispatch({ type: "thread.gone", bot, thread });
    },
    async renameThread(bot, thread, title) {
      const shop = shopOf();
      const key = titleScopeKey(shop, bot, thread);
      const wasCustom = customTitleThreads.has(key);
      customTitleThreads.add(key);
      try {
        const res = await threadReq("thread.rename", { bot, thread, title, ...(shop ? { shop } : {}) });
        if (shopOf() === shop) dispatch({ type: "thread.renamed", bot, thread, title: res.title });
        return res.title;
      } catch (e) {
        if (!wasCustom) customTitleThreads.delete(key);
        throw e;
      }
    },
    async answerRoute(bot, id, choice) {
      const card = state.chats[bot]?.items.find((i): i is ThreadRouteItem => i.kind === "threadRoute" && i.id === id);
      if (!card || card.done) return;
      if (choice === "keep") return dispatch({ type: "thread.routed", bot, id, done: "kept" });
      const key = threadRoute(bot, card.thread);
      const local = `local-${++localSeq}`;
      try {
        await guardedSend({ bot, session: card.thread, text: card.text });
      } catch (e) {
        return dispatch({ type: "thread.routed", bot, id, error: errText(e) });
      }
      dispatch({ type: "local.user", bot: key, id: local, text: card.text, now: now() });
      dispatch({ type: "thread.routed", bot, id, done: "sent" });
      dispatch({ type: "thread.note", bot, message: id, item: { kind: "threadLink", id: `${id}-link`, ts: now() / 1000, bot, thread: card.thread, title: card.title } });
    },
    async startRemainingJob(chatKey, item) {
      const shop = state.shops.current;
      const gen = draftGen();
      const sw = shopSwitches;
      const seq = chatSendSeq.get(chatKey) ?? 0;
      const pending = getPendingRemainingJobs(shop, chatKey);
      const targetKey = remainingItemKey(item);
      const matched = pending?.items.find((i) => remainingItemKey(i) === targetKey && i.status === "waiting");
      if (!shop || !pending || !matched) {
        throw new OpError("not_found", remainingJobsText("rj.startError"));
      }
      if (pending.unconfirmedKey !== undefined && pending.unconfirmedKey !== targetKey) {
        throw new OpError(UNCONFIRMED, tr("rt.chat.askUnknown"));
      }
      const lockKey = `${shop}\0${chatKey}\0${pending.localMsgId}`;
      if (startingRemainingJob.has(lockKey)) {
        throw new OpError("busy", remainingJobsText("rj.starting"));
      }
      startingRemainingJob.add(lockKey);
      try {
        const sent = await guardedSend({
          bot: pending.bot,
          ...(pending.session ? { session: pending.session } : {}),
          text: pending.words,
          may_give: true,
          only_job: { kind: matched.kind, ...(matched.to ? { to: matched.to } : {}) },
          ...(pending.withBefore === true ? { with_before: true as const } : {}),
          ...(pending.withBefore === true && pending.beforeTaskId !== undefined ? { before_task_id: pending.beforeTaskId } : {}),
        });
        if (draftGen() !== gen || shopSwitches !== sw || state.shops.current !== shop || goneThreads.has(chatKey)) {
          removeRemainingJobItem(shop, chatKey, pending.localMsgId, matched);
          return;
        }
        if (!sent.given) throw new OpError("unavailable", remainingJobsText("rj.startError"));
        removeRemainingJobItem(shop, chatKey, pending.localMsgId, matched);
        sentOk(chatKey, pending.localMsgId, { input_id: sent.input_id, given: sent.given }, {
          gen,
          sw,
          shop,
          seq,
          followUp: true,
        });
      } catch (err) {
        if (
          isBridgeError(err) &&
          err.code === UNCONFIRMED &&
          draftGen() === gen &&
          shopSwitches === sw &&
          state.shops.current === shop
        ) {
          pinUnconfirmedRemainingJob(shop, chatKey, pending.localMsgId, matched);
        }
        throw err;
      } finally {
        startingRemainingJob.delete(lockKey);
      }
    },
  };

  const pendingThreadRestore = (): PendingThreadRestore | null => {
    const current = deferredRestore;
    if (!current) return null;
    if (state.ui !== current.ui || shopMoves !== current.moves) {
      deferredRestore = null;
      return null;
    }
    if (state.shops.loaded && (current.shop ?? null) !== state.shops.current) {
      deferredRestore = null;
      return null;
    }
    if (
      current.bot in state.threads &&
      !(state.threads[current.bot] ?? []).some((r) => r.thread === current.thread)
    ) {
      deferredRestore = null;
      return null;
    }
    const { bot, shop, thread } = current;
    return { bot, ...(shop ? { shop } : {}), thread };
  };

  return {
    resumed,
    pendingThreadRestore,
    getState: () => state,
    getSnapshot: () => (snapshot ??= { ...state, ...actions }),
    subscribe(fn) {
      return listeners.subscribe(fn);
    },
    dispatch,
    actions,
  };
}
