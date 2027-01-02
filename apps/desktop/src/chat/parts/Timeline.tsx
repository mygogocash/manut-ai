import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Banner } from "@manut/ui-kit";
import { Icon } from "../../ui/icons";
import { RestartAction, RestartLine } from "../../sidebar/RestartLine";
import type { Bot } from "../../lib/protocol";
import { answerSlot, answerSoFar, askOpen, getStore, liveLabel, selectTimeline, turnHasActivity, useStore, type ApprovalItem, type TimelineItem } from "../../state/store";
import { getDraft } from "../../app/drafts";
import { editBack } from "../../state/queue";
import { slots } from "../../features";
import { dayLabel, hhmm, sameDay } from "../../app/time";
import { Bubble } from "./Bubble";
import { Greeting } from "./Greeting";
import type { QueueChoice, QueueOffReasons } from "./QueueMark";
import type { MessageItem } from "../../state/store";

/** steer queue sessions: a SESSIONS chat's own ↵ ↓ × buttons. `off` says which items are off and why for a user row, or
 *  null for a row with no menu; `pick` runs the choice. */
export interface SessionQueue {
  off(it: MessageItem): QueueOffReasons | null;
  pick(id: string, c: QueueChoice): void;
}
import { quoteFor } from "./answers";
import { lastAnswerOf, startWatch, watchAnswers } from "./answered";
import { sayWorking, startWorkingSay } from "./workingSay";
import { drawnItems, flipTo, handoverTo, lastUserShown, noteRegen, previousShown, recallChat, rememberChat, sentMark, shownVersion, versionsOf, withSentMark, jumpTarget, type ChatMemory } from "./answerVersions";
import { TurnEndLine } from "./TurnEndLine";
import { endWords, hearEnds, lostFromView, replayTarget, startHeard, turnEnds } from "./turnEnd";
import { silentSince } from "./slow";
import { askModelMenu, useModelMenuOffered } from "../box/askModel";
import { takeJump } from "./jump";
import { SystemDetail } from "./SystemDetail";
import { ErrorBoundary } from "../../ui/ErrorBoundary";
import { capsuleOf } from "../../ui/capsule";
import { LiveFace, TypingRow, answeringOnSend, awaitingFirstToken } from "./Typing";
import { liveFaceRow, turnWaits } from "./liveFace";
import { ActivityFallback, CardFallback, RoutineFallback } from "./fallbacks";
import { PluginAddedCard, RoutineAddedCard } from "../../pages/ChatCards";
import { ThreadLinkLine, ThreadRouteCard } from "../cards/ThreadNotes";
import { GroupedReplyCard } from "../cards/GroupedReplyCard";
import { isEditingAsk, useEditingAsksRev } from "../cards/AskChange";
import { useReplyGroups } from "../cards/useReplyGroups";
import { HelpersAskCard } from "../../jobs/HelpersCard";
import { HelpersRestartCard } from "../../jobs/HelpersRestartCard";
import { ReachAskCard } from "../../jobs/ReachCards";
import { ShareAskCard } from "../../jobs/ShareCards";
import { BriefNotice, WatchLine } from "../../routines/WatchLine";
import { t } from "../../i18n";
import { useBotReady } from "../connect/ready";
import { can, runtimeKind } from "../../runtime";
import { aiChoice, isOwnKeyProvider, lastRoute, onAiChoice, onRouteUsed, ownKeyWindowCutoffId, routeScope, type AiChoice, type OwnKeyWindowLine } from "../../runtime/ownKey";
import { DeskWorkingNotice } from "../../canvas/DeskPage";
import { chatWorkingNotice } from "../../canvas/deskState";
import { isMac } from "../../app/shortcuts";
import { JumpPill, PinnedOwn, useTimelineNav } from "./TimelineJump";
import { canScroll, distanceFromBottom, hasNestedScrollUp, isUpwardTouchIntent, isUpwardWheelIntent, maxScrollTop, nextPinnedOnScroll } from "./timelineScroll";
import { useArrivals } from "./arrival";
import { ChatFind } from "../find/ChatFind";
import { GivenLine } from "../given/GivenLine";
import { useGiven } from "../given/useGiven";
import { handReturned } from "./boxWords";
import { retryFilesOf, useRetryFilesRev } from "./retryFiles";

/** A time label goes in when the day changes, or after a quiet gap within the same day. */
const GAP = 30 * 60;

function divider(prev: TimelineItem | undefined, cur: TimelineItem): string | null {
  if (!prev || !sameDay(prev.ts, cur.ts)) return dayLabel(cur.ts);
  if (cur.ts - prev.ts > GAP) return hhmm(new Date(cur.ts * 1000));
  return null;
}

/** A bot bubble right above: the next bot bubble keeps the indent but not the face (one face per run). */
const botSpoke = (it?: TimelineItem) => it?.kind === "assistant";

/** Where `row`'s top is in the scrolling column's content: the same wherever the column is scrolled to. */
const contentTop = (scroller: HTMLElement, row: HTMLElement) => row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

/** True only for Practice Manut chats routed through a person's own key (never Connected hosted chats,
 *  local WebSocket bridge chats, coding sessions, Practice sample mode, or coding-agent Buddy routes). */
function isOwnKeyTimeline(
  botName: string,
  botProvider: string,
  chatProvider: string | undefined,
  boxAgent: string | undefined,
  buddyBoxAgent: string | undefined,
  recentRoute: string | undefined,
  choice: AiChoice,
  kind: ReturnType<typeof runtimeKind>,
): boolean {
  if (kind !== "mock") return false;
  if (botName !== "buddy" && !botName.startsWith("fold:buddy:")) return false;
  if (choice.runtime === "sample" || choice.runtime === "agent" || choice.runtime === "hosted") return false;
  if (choice.runtime === "own") {
    return (
      isOwnKeyProvider(choice.provider) ||
      isOwnKeyProvider(choice.connectionId, undefined, choice.connectionId)
    );
  }
  const resolved = boxAgent || buddyBoxAgent || botProvider || chatProvider || recentRoute || "";
  return isOwnKeyProvider(resolved, undefined, choice.connectionId);
}

/** `face` stands in for the bot's picture beside its bubbles and the typing bubble (a SESSIONS chat: its
 *  agent's mark). Pass a stable element (useMemo): the bubbles are memoized on it. */
export function Timeline({
  bot,
  face,
  onEditLast,
  onRegenerate,
  onContinue,
  continueDisabled,
  onStop,
  connectionNotice = true,
  queue,
  emptyHint,
  hideOpenAsks = false,
  answersOnSend = false,
  before,
  after,
}: {
  bot: Bot;
  face?: ReactNode;
  onEditLast?: () => void;
  /** Sends the words of the person's last message again (regenerate.ts); the last answer carries Regenerate when it is given. The very
   *  function that sends a typed message, so an approval it leads to is asked as ever. */
  onRegenerate?: (text: string) => void;
  /** Sends an explicit continuation prompt after a stopped answer (never auto-sent). */
  onContinue?: () => void | Promise<unknown>;
  /** Accessible reason disabling Continue while another turn runs or the chat is offline. */
  continueDisabled?: string;
  /** Stops the turn: the last answer's control is Stop while one runs. */
  onStop?: () => void;
  connectionNotice?: boolean;
  queue?: SessionQueue;
  /** what an empty chat says instead of "Say hi to <bot>" (a new thread asks what it is about): one line, not two */
  emptyHint?: ReactNode;
  /** A card that still waits is left out: the side-by-side view (item 102b) draws it under the chat, as the same card, so it is never
   *  lost in a long scroll. Once decided it is the one grey line it is everywhere. */
  hideOpenAsks?: boolean;
  /** The runtime answers a message before its request ends (Connected's chat, `answersOnSend` in src/runtime): the typing bubble
   *  shows while the person's message is on its way, as no turn says the member works until the answer came. */
  answersOnSend?: boolean;
  /** What the column starts with, above its first row: a conversation's Show older (item 102l-6). Its height must not change while
   *  older rows come in, since the view is kept where it was by the first row's place. */
  before?: ReactNode;
  /** Optional row rendered at the bottom of a loaded chat, such as Manut's one-time skipped-question follow-up (item 329b). */
  after?: ReactNode;
}) {
  const s = useStore();
  // Subscribe so Try again updates immediately when kept retry files are stored, dropped or cleared.
  useRetryFilesRev();
  const items = selectTimeline(s, bot.name);
  const chat = s.chats[bot.name];
  const notReady = useBotReady(bot.name).status === "not";
  const continuingRef = useRef(false);
  const [continuing, setContinuing] = useState(false);
  useEffect(() => {
    continuingRef.current = false;
    setContinuing(false);
  }, [bot.name]);
  const handleContinue = useCallback(() => {
    if (!onContinue || continuingRef.current) return;
    continuingRef.current = true;
    setContinuing(true);
    let settled = false;
    const release = () => {
      if (settled) return;
      settled = true;
      continuingRef.current = false;
      setContinuing(false);
    };
    try {
      const res = onContinue();
      if (res && typeof (res as PromiseLike<unknown>).then === "function") {
        void Promise.resolve(res).finally(release);
      } else {
        queueMicrotask(release);
      }
    } catch (e) {
      release();
      throw e;
    }
  }, [onContinue]);
  // the answer being written, in whole lines: never word by word, never the commentary beside a tool call
  const writing = chat?.turn ? answerSoFar(chat.turn) : "";
  const typing = awaitingFirstToken(chat) || (answersOnSend && answeringOnSend(chat));
  // the typing bubble's "Try a faster model" (after a minute of silence) opens the box's own model menu, when this chat's box has one
  const modelMenu = useModelMenuOffered(bot.name);
  // rows that arrived while this chat was open Rise once; the answer that was already on screen as it streamed, an
  // error and a note do not (docs/motion.md)
  const wasWriting = useRef(false);
  const fresh = useArrivals(
    bot.name,
    items.map((i) => i.id),
    !!chat?.loaded,
    (id) => {
      const it = items.find((i) => i.id === id);
      return !it || it.kind === "system" || (it.kind === "assistant" && wasWriting.current) || ("error" in it && !!it.error);
    },
  );
  wasWriting.current = !!writing;
  // the one row of the live run that carries the bot's ringed face
  const faceRow = liveFaceRow(items, chat?.turn, typing);
  // the turn waits on a card of its own: nothing is being worked on, so no ring turns and the face wears its waiting look (item 167b)
  const waits = turnWaits(chat);
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const lastTouch = useRef<{ x: number; y: number } | null>(null);
  const lastBot = useRef<string | null>(null);
  // The answers a regenerated answer replaced, one flip away ("1 / 2", answerVersions.ts). Each press of Regenerate is remembered, for this
  // window: in a store outside this component, by chat, so that another chat and back keeps them, and only a reload clears them. `picks`
  // is the version the person flipped to, by the shown answer's id; a flip is a look and sends nothing.
  const [, redraw] = useState(0);
  const mem = recallChat(bot.name);
  const flips = mem.picks;
  const versions = useMemo(() => versionsOf(items, mem.marks, !!chat?.turn), [items, mem, chat?.turn]);
  const remember = (next: ChatMemory) => {
    rememberChat(bot.name, next);
    redraw((n) => n + 1);
  };
  // the person's last message, when the chat can take it back (a SESSIONS agent's own rewind): the last one drawn, since a message sent
  // again for a regeneration is hidden
  const lastUser = onEditLast ? lastUserShown(items, versions.hidden) : undefined;
  // The row the focus is in, kept so that a row the column stops drawing (a replaced answer) hands its focus on instead of dropping it to
  // the page: React cannot move focus before a derived removal, so the handover happens right after it, while the page still holds none.
  const focusRow = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusRow.current;
    if (!id || !versions.hidden.has(id)) return;
    focusRow.current = null;
    const active = document.activeElement;
    // the person already moved elsewhere (the box, another row): leave the focus where they put it
    if (active && active !== document.body) return;
    const shown = handoverTo(versions, id);
    if (shown) ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(shown)}"] button:not(:disabled)`)?.focus();
  }, [versions]);
  // the one press of Regenerate: remembered for the flip, then the very send a typed message takes (the handler given by the chat)
  const regenerateAnswer = (r: { answer: string; text: string }) => {
    const cur = recallChat(bot.name);
    remember({ ...cur, marks: noteRegen(cur.marks, { from: r.answer, text: r.text }) });
    onRegenerate?.(r.text);
  };
  // the answer that carries Regenerate, or Try again when it was cut short (regenerate.ts); not one whose turn was lost from view
  const regen = onRegenerate ? replayTarget(items) : null;
  // the chat's last answer: its row of Copy, Regenerate and the cost stays shown (item 324), the cost only under an answer to
  // something the person sent whose cost was not already reported by this turn's activity, usage, or given-work line (item 383o)
  const { id: lastAnswer, cost: costShown } = lastAnswerOf(items, {
    lastTurn: chat?.lastTurn ? { id: chat.lastTurn.id, usage: chat.lastTurn.usage } : undefined,
    hasRunningTurn: Boolean(chat?.turn),
  });
  // the turns that ended stopped or failed, each with the line that goes after its last row (turnEnd.ts)
  const ends = useMemo(() => turnEnds(items), [items]);
  // a member's chat can say "Nothing was sent"; a coding chat's agent has modes that never ask, so its line says only what the asks show
  const member = !bot.name.startsWith("agent:");
  // A screen reader hears once that the member answered, when the turn is over (answered.ts). A runtime that answers on send
  // has no turn while its answer is on its way, so its typing counts as the member working. Words kept from a turn that was stopped
  // or failed are no answer: the line after them is what is said then.
  const working = !!chat?.turn || typing;
  const sayable = lastAnswerOf(items.filter((i) => !(i.kind === "assistant" && i.partial))).id;
  const watch = useRef(startWatch(bot.name, sayable, working));
  const [said, setSaid] = useState<ReactNode>("");
  useEffect(() => {
    const next = watchAnswers(watch.current, bot.name, sayable, working);
    watch.current = next.watch;
    if (next.say === "answered") setSaid(t("ans.answered", { name: bot.display_name }));
    else if (next.say === "quiet") setSaid("");
  }, [bot.name, bot.display_name, sayable, working]);
  // The working line is said politely too, at most every 5 seconds (workingSay.ts): the line changes with each tool, and a screen reader
  // that spoke every change would talk over the person. The line is the one the screen shows (`liveLabel`), and only once the turn has
  // an activity line at all, since before that the typing dots stand alone. The timer is cleared with the effect, so a late tick of a
  // turn that ended or a chat left says nothing.
  const turn = chat?.turn;
  const live = turn && turnHasActivity(turn) ? liveLabel(turn) : null;
  const workLine = live ? [live.verb.replace(/…$/, ""), live.code].filter(Boolean).join(" ") : "";
  const saidWork = useRef(startWorkingSay(bot.name));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const next = sayWorking(saidWork.current, bot.name, workLine, Date.now());
      saidWork.current = next.state;
      if (next.say !== null) setSaid(t("ans.working", { name: bot.display_name, line: next.say }));
      if (next.wait > 0) timer = setTimeout(run, next.wait);
    };
    run();
    return () => clearTimeout(timer);
  }, [bot.name, bot.display_name, workLine]);
  // a turn that ends stopped or failed while the person is here is said once, politely, in the same region: what the line says. A
  // turn already ended when the chat opened is history and is never said, and neither is one in the history that arrives after it
  // opened (`chat.loaded`): the endings there when it arrives are marked as heard, not said, and nothing is said while it is read.
  const loaded = !!chat?.loaded;
  const heard = useRef(startHeard(bot.name, loaded, ends));
  useEffect(() => {
    const next = hearEnds(heard.current, bot.name, loaded, ends);
    heard.current = next.heard;
    for (const end of next.say) setSaid(endWords(end, member));
  }, [bot.name, ends, member, loaded]);
  // the lines where a request was given to a member of the team: one read of the jobs for all of them, and what changes in them is said here
  const { viewOf: given, workingWho } = useGiven(bot.name, items, setSaid);
  // taking it back rewinds the conversation only: when its turn changed files, the Edit control says they stay
  const lastUserAt = lastUser ? items.indexOf(lastUser) : -1;
  // the person's last message that went out: it carries the messenger-style "Read" mark
  const sent = sentMark(items, versions.hidden);
  const lastSent = sent.id;
  // the way back: the Jump to latest pill and the pinned own message (TimelineJump.tsx)
  // It is handed the rows that are drawn: a message sent again for a regeneration is hidden, and as the "latest own message" it would
  // have no row to measure, so the pinned prompt and its way back would vanish while the regenerated answer is read.
  const drawn = useMemo(() => drawnItems(items, versions.hidden), [items, versions.hidden]);
  const syncLastTop = useCallback((top: number) => {
    lastTop.current = top;
  }, []);
  const nav = useTimelineNav(ref, drawn, bot.name, pinned, syncLastTop);
  const { letGo, measure } = nav;
  const detach = useCallback(() => {
    const was = pinned.current;
    pinned.current = false;
    if (was) letGo(true);
    measure();
  }, [letGo, measure]);
  const detachRef = useRef(detach);
  detachRef.current = detach;
  const choice = useSyncExternalStore(onAiChoice, aiChoice, aiChoice);
  const ownKeyScope = routeScope(s.shops.current, bot.name);
  const recentRoute = useSyncExternalStore(
    onRouteUsed,
    () => lastRoute(ownKeyScope),
    () => undefined,
  );
  const ownKeyActive = isOwnKeyTimeline(
    bot.name,
    bot.provider,
    chat?.provider,
    s.agentBox[bot.name]?.agent,
    s.agentBox.buddy?.agent,
    recentRoute,
    choice,
    runtimeKind(),
  );
  const windowCutoffId = useMemo(() => {
    if (!ownKeyActive) return null;
    const lines: OwnKeyWindowLine[] = [];
    let turnFailed = false;
    for (const it of drawn) {
      if (it.kind === "user") {
        if (it.error || it.held || it.wait || it.id.startsWith("seed-")) continue;
        turnFailed = false;
        lines.push({ id: it.id, role: "user", text: it.text });
      } else if (it.kind === "activity") {
        if (it.turn.outcome === "error" || (it.turn.outcome === "interrupted" && !!it.turn.error?.trim())) {
          turnFailed = true;
        } else if (it.turn.outcome === "done") {
          turnFailed = false;
        }
      } else if (it.kind === "assistant" && !it.id.startsWith("clarify-note-") && !it.id.startsWith("seed-")) {
        const end = ends.get(it.id);
        const failed = turnFailed || it.partial === "failed" || end?.kind === "failed";
        lines.push({ id: it.id, role: "assistant", text: it.text, ...(failed ? { excluded: true } : {}) });
      }
    }
    return ownKeyWindowCutoffId(lines);
  }, [ownKeyActive, drawn, ends]);
  // Subscribe so ChangeEditor mount/unmount updates reply grouping without unmounting an open editor.
  useEditingAsksRev();
  // Up to three replies prepared together by one member for different customers share one approval card (item 383d).
  const replyPlan = useReplyGroups(`${bot.name}\0${s.shops.current ?? ""}`, items, (it) =>
    !hideOpenAsks && it.kind === "approval"
      ? { key: it.id, bot: bot.name, item: it, open: askOpen(chat?.items ?? [], it), editing: isEditingAsk(bot.name, it.id) }
      : null,
  );
  const { groupByFirst, groupedRest, dividerHidden } = useMemo(() => {
    const firstMap = new Map<string, { batchKey: string; items: ApprovalItem[] }>();
    const rest = new Set<string>();
    for (const slot of replyPlan.slots) {
      if (slot.kind !== "group") continue;
      const list = slot.entries as ApprovalItem[];
      firstMap.set(list[0].id, { batchKey: slot.batchKey, items: list });
      for (let j = 1; j < list.length; j += 1) rest.add(list[j].id);
    }
    const hidden = rest.size ? new Set([...versions.hidden, ...rest]) : versions.hidden;
    return { groupByFirst: firstMap, groupedRest: rest, dividerHidden: hidden };
  }, [replyPlan.slots, versions.hidden]);
  const keptFiles =
    lastUserAt >= 0 && items.slice(lastUserAt + 1).some((i) => i.kind === "activity" && i.turn.steps.some((st) => st.diff?.length));

  // The first row drawn, and where it was in the column: what the view is kept by when older rows come in above it.
  const anchor = useRef<{ id: string; top: number } | null>(null);
  // Stick to the bottom unless the person scrolled up; jump to the bottom on bot switch.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Rows put above the first one drawn (Show older, item 102l-6) push it down by their height. The person pressed it to read them,
    // from a place that is not the bottom, so the view moves down by as much and what they were looking at stays where it was: the
    // first row is found again by its id. A column at its bottom, and another chat, do what they always did.
    const top = el.querySelector<HTMLElement>("[data-row]");
    const was = anchor.current;
    // Only compensate scrollTop when older rows were actually prepended above `was.id` (`top.dataset.row !== was.id`),
    // never when new rows or streaming tokens append at the bottom while the person is detached.
    const first =
      was && lastBot.current === bot.name && !pinned.current && top && top.dataset.row !== was.id
        ? el.querySelector<HTMLElement>(`[data-row="${CSS.escape(was.id)}"]`)
        : null;
    const moved = first && was ? contentTop(el, first) - was.top : 0;
    if (lastBot.current !== bot.name) {
      pinned.current = true;
      lastTouch.current = null;
      el.scrollTop = el.scrollHeight;
      lastTop.current = Math.min(el.scrollTop, maxScrollTop(el));
    } else if (first) {
      if (moved) {
        el.scrollTop += moved;
        lastTop.current = Math.min(el.scrollTop, maxScrollTop(el));
      }
    } else if (pinned.current) {
      el.scrollTop = el.scrollHeight;
      lastTop.current = Math.min(el.scrollTop, maxScrollTop(el));
    }
    lastBot.current = bot.name;
    anchor.current = top?.dataset.row ? { id: top.dataset.row, top: contentTop(el, top) } : null;
    measure();
  }, [bot.name, items, writing, typing, measure]);

  // Files the bot sent, streaming rows, and activity cards grow after the row is drawn: stay at the bottom only if pinned.
  const hasWriting = !!writing;
  const hasTyping = !!typing;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (pinned.current) {
        el.scrollTop = el.scrollHeight;
        lastTop.current = Math.min(el.scrollTop, maxScrollTop(el));
      }
      measure();
    });
    // The column itself too: it gets shorter when the box under it grows with a long message, the terminal opens below it (⌃`)
    // or the window does. Its scrollTop stays as it was then, so without this the newest lines of a column at its bottom went
    // under the box, and no scroll event came to say so.
    ro.observe(el);
    // Observe message/activity/given rows and the live streaming/typing rows so streaming growth stays smoothly at the
    // bottom while pinned and never yanks back down while detached.
    for (const row of el.querySelectorAll('.row-assistant, .row-activity, .row-given, [data-kind="streaming"], [data-kind="typing"]')) ro.observe(row);
    return () => ro.disconnect();
  }, [bot.name, items, hasWriting, hasTyping, measure]);

  // steer queue: the ↵ ↓ × buttons of a held message (↓ = Edit puts it back in this chat's box)
  const queuePick = (id: string) => (c: QueueChoice) => {
    if (c === "now") void s.queueSendNow(id, bot.name);
    else if (c === "steer") void s.queueSteer(id, bot.name);
    else if (c === "edit") s.queueEdit(id, bot.name);
    else if (c === "send") s.queueResend(id, bot.name);
    else s.queueDelete(id, bot.name);
  };

  // a quote's click: the message it answers, brought into view and lit for a moment. One function for the timeline's life (it
  // reads only the ref), so the memoized bubbles it is handed to are not drawn again on every store change, a streamed token
  // included (Bubble.tsx).
  const showMessage = useCallback((id: string) => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);
    if (!el) return;
    detachRef.current();
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("lit");
    el.getBoundingClientRect();
    el.classList.add("lit");
    window.setTimeout(() => el.classList.remove("lit"), 1400);
  }, []);

  // History opened this chat at a message (item 302, jump.ts): bring that row into view and light it, once its row is drawn. The view
  // is unpinned from the bottom first, or the next arrival would take it back down.
  useEffect(() => {
    // A message the column does not draw (a replaced answer) is looked for at the answer that stands for it, with the flip opened on it.
    const drawnRow = (m: string) => jumpTarget(versions, m).row;
    const asked = takeJump(bot.name, (m) => !!ref.current?.querySelector(`[data-row="${CSS.escape(drawnRow(m))}"]`));
    if (!asked) return;
    const target = jumpTarget(versions, asked);
    const el = ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(target.row)}"]`);
    if (!el) return;
    if (target.version !== undefined) {
      const cur = recallChat(bot.name);
      remember({ ...cur, picks: { ...cur.picks, [target.row]: target.version } });
    }
    detach();
    el.scrollIntoView({ block: "center" });
    el.classList.remove("lit");
    el.getBoundingClientRect();
    el.classList.add("lit");
    window.setTimeout(() => el.classList.remove("lit"), 1400);
    // `remember` only stores and redraws, so it is left out of the dependencies on purpose
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.name, items, versions]);

  const render = (it: TimelineItem, prev?: TimelineItem, at = -1): ReactNode => {
    switch (it.kind) {
      case "user": {
        const off = queue ? queue.off(it) : (it.held && !it.autoSteer) || it.steerUnknown ? {} : null;
        const shop = s.shops.current ?? "";
        const retryFiles = it.error && !it.unsure ? retryFilesOf(bot.name, it.id, shop) : [];
        const hasText = !!it.text.trim();
        const canRetry = !!it.error && (hasText || retryFiles.length > 0);
        return (
          <Bubble
            item={withSentMark(it, sent)}
            onEdit={it === lastUser && !it.error && !it.wait && !it.held ? onEditLast : undefined}
            editKeepsFiles={it === lastUser && keptFiles}
            onQueue={off ? (queue ? (c: QueueChoice) => queue.pick(it.id, c) : queuePick(it.id)) : undefined}
            queueBusy={it.held && chat?.steering === it.id}
            queueOff={off ?? undefined}
            queuedFor={bot.display_name}
            last={it.id === lastSent}
            // Didn't send · Try again (item 324, 383c4a): restore the words and any kept files from a confirmed refusal into this chat's box
            onRetry={
              canRetry
                ? () => {
                    if (hasText) getStore().dispatch({ type: "ui.draft", bot: bot.name, text: editBack(it.text, getDraft(bot.name)) });
                    if (retryFiles.length) handReturned(bot.name, retryFiles, shop, !hasText);
                  }
                : undefined
            }
          />
        );
      }
      case "assistant": {
        // the face shows on the first bot bubble after something else (the user, a day line, a card); an automation's
        // answer has its "Watch · <name>" line above it
        if (it.watch)
          return (
            <>
              <WatchLine name={it.watch.name} ts={it.watch.ts} text={it.text} />
              <Bubble item={it} bot={bot.name} face faceEl={face} drawingsBy={bot.display_name} who={bot.display_name} last={it.id === lastAnswer} cost={it.id === lastAnswer && costShown} />
            </>
          );
        // a finished answer's html and svg blocks offer a drawing by this chat's member or agent (src/chat/drawing/)
        const chain = versions.byAnswer.get(it.id);
        const at1 = chain ? shownVersion(chain.length, flips[it.id]) : 0;
        // an answer that replaced others shows the version the person flipped to (the newest at first), in the same bubble
        const body = chain ? (items.find((x) => x.id === chain[at1]) as MessageItem | undefined) ?? it : it;
        const flip = chain && chain.length > 1 ? { n: at1 + 1, m: chain.length, onPrev: () => { const cur = recallChat(bot.name); remember({ ...cur, picks: { ...cur.picks, [it.id]: flipTo(chain.length, at1, -1) } }); }, onNext: () => { const cur = recallChat(bot.name); remember({ ...cur, picks: { ...cur.picks, [it.id]: flipTo(chain.length, at1, 1) } }); } } : undefined;
        const hasLaterUser = items.slice(at + 1).some((x) => x.kind === "user");
        const canContinue =
          Boolean(onContinue) &&
          body.id === it.id &&
          it.partial === "stopped" &&
          body.partial === "stopped" &&
          (regen?.answer === it.id || it.id === lastAnswer) &&
          !hasLaterUser &&
          !lostFromView(items, it.id);
        const effectiveContinueDisabled =
          continueDisabled ||
          (continuing || working ? t("ans.continueBusy") : bot.status === "offline" ? t("ans.continueOffline") : undefined);
        return (
          <Bubble
            item={body}
            flip={flip}
            bot={bot.name}
            face={!botSpoke(prev)}
            faceEl={face}
            quote={quoteFor(items, at)}
            onQuote={showMessage}
            drawingsBy={bot.display_name}
            who={bot.display_name}
            last={it.id === lastAnswer}
            cost={it.id === lastAnswer && costShown}
            onRegenerate={regen?.answer === it.id ? () => regenerateAnswer(regen) : undefined}
            onContinue={canContinue ? handleContinue : undefined}
            continueDisabled={canContinue ? effectiveContinueDisabled : undefined}
            onStop={regen?.answer === it.id && chat?.turn ? onStop : undefined}
          />
        );
      }
      case "given":
        return <GivenLine item={it} chat={bot.name} view={given(it)} />;
      case "activity": {
        const C = slots.activity ?? ActivityFallback;
        return <C bot={bot.name} item={it} live={chat?.turn?.id === it.turn.id} waiting={waits && chat?.turn?.id === it.turn.id} />;
      }
      case "approval":
      case "clarify": {
        const C = slots.cards ?? CardFallback;
        return <C bot={bot.name} item={it} />;
      }
      case "routine": {
        const C = slots.routineLine ?? RoutineFallback;
        return <C bot={bot.name} item={it} />;
      }
      case "routineAdded":
        return <RoutineAddedCard bot={bot.name} item={it} />;
      case "pluginAdded":
        return <PluginAddedCard bot={bot.name} item={it} />;
      case "threadLink":
        return <ThreadLinkLine item={it} />;
      case "threadRoute":
        return <ThreadRouteCard item={it} />;
      case "helpersAsk":
        // a lead lane's Start helpers card (item 102e)
        return <HelpersAskCard item={it} />;
      case "helpersRestart":
        // a lead's helper rounds put back after a restart, with Land what they did and Report to Kit (item 102j-2)
        return <HelpersRestartCard lead={it.lead} />;
      case "reachAsk":
        // a coding chat's read, send or open card (item 102k)
        return <ReachAskCard item={it} />;
      case "shareAsk":
        // a coding chat's agent asking to share a file of its lane as a public link (item 246)
        return <ShareAskCard item={it} />;
      case "briefNotice":
        return <BriefNotice bot={bot} />;
      case "system":
        return it.detail ? (
          <SystemDetail text={it.text} detail={it.detail} />
        ) : (
          <div className="line sys" data-testid="system-line">
            <span className="line-t">{it.text}</span>
          </div>
        );
    }
  };

  // the answer as it is written, a whole line or paragraph at a time (answerSoFar), in the one bubble the whole answer
  // then takes: never word by word, never the bot's commentary beside its tool calls. It sits where the answer will
  // land (answerSlot): above a message the person sent while it was being written, which is answered next.
  const slotId = chat?.turn ? chat.items[answerSlot(chat)]?.id : undefined;
  const writingRow = writing ? (
    <div className="row row-assistant" data-kind="streaming">
      <Bubble
        item={{ kind: "assistant", text: writing }}
        streaming
        bot={bot.name}
        who={bot.display_name}
        face={!botSpoke(slotId ? items[items.findIndex((i) => i.id === slotId) - 1] : items[items.length - 1])}
        faceEl={face}
        live={faceRow === "streaming"}
        waiting={waits}
        quote={quoteFor(items, slotId ? items.findIndex((i) => i.id === slotId) : items.length)}
        onQuote={showMessage}
      />
    </div>
  ) : null;
  // the typing dots with the ringed face until the answer starts: where the answer will land, or, once the live
  // activity line shows ("OMH — recalled 2 memories", "Running cd …"), directly above it, the line under the dots in
  // the text column (owner 2026-11-19: the dots stay put and the lines come under them)
  const liveId = chat?.turn && turnHasActivity(chat.turn) ? chat.turn.id : undefined;
  const aboveLine = !!liveId && items.some((i) => i.kind === "activity" && i.id === liveId);
  const typingRow = typing ? (
    <div className={`row row-assistant row-typing${aboveLine ? " above-line" : ""}`} data-kind="typing">
      <TypingRow
        bot={bot.name}
        name={bot.display_name}
        face={face}
        capsule={capsuleOf(chat?.turn) ?? "thinking"}
        since={silentSince(chat)}
        onStop={onStop}
        onFaster={modelMenu ? () => void askModelMenu(bot.name) : undefined}
      />
    </div>
  ) : null;

  return (
    <>
    <div
      className={`thread${nav.pin ? " pin-on" : ""}`}
      ref={ref}
      data-testid="timeline"
      // focusable by a click, so End / ⌘↓ (Ctrl+End off macOS) can take the view back to the bottom
      tabIndex={-1}
      onFocus={(e) => {
        focusRow.current = (e.target as HTMLElement).closest<HTMLElement>("[data-row]")?.dataset.row ?? null;
      }}
      // focus that went to another control is not lost; a null destination is a removal or the window's own blur, which the effect tells apart
      onBlur={(e) => {
        if (e.relatedTarget) focusRow.current = null;
      }}
      onKeyDown={(e) => {
        const tgt = e.target as HTMLElement;
        if (tgt.closest("input, textarea, select, [contenteditable]")) return;
        const plainEnd = e.key === "End" && !e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey;
        const modEnd = isMac() ? e.key === "ArrowDown" && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey : e.key === "End" && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
        if (!plainEnd && !modEnd) return;
        e.preventDefault();
        nav.jump();
      }}
      onWheel={(e) => {
        const el = e.currentTarget;
        if (isUpwardWheelIntent(e) && canScroll(el) && !hasNestedScrollUp(e.target, el)) {
          detach();
        }
      }}
      onTouchStart={(e) => {
        lastTouch.current = e.touches.length === 1 ? { x: e.touches[0].clientX ?? 0, y: e.touches[0].clientY ?? 0 } : null;
      }}
      onTouchMove={(e) => {
        if (e.touches.length !== 1) {
          lastTouch.current = null;
          return;
        }
        const cur = { x: e.touches[0].clientX ?? 0, y: e.touches[0].clientY ?? 0 };
        const prev = lastTouch.current;
        lastTouch.current = cur;
        const el = e.currentTarget;
        // Dragging a finger downward (increasing clientY) scrolls the viewport upward toward earlier messages.
        if (prev !== null && isUpwardTouchIntent(cur.x - prev.x, cur.y - prev.y, e.defaultPrevented) && canScroll(el) && !hasNestedScrollUp(e.target, el)) {
          detach();
        }
      }}
      onTouchEnd={() => {
        lastTouch.current = null;
      }}
      onTouchCancel={() => {
        lastTouch.current = null;
      }}
      onScroll={(e) => {
        const el = e.currentTarget;
        const was = pinned.current;
        const dist = distanceFromBottom(el);
        pinned.current = nextPinnedOnScroll({
          pinned: was,
          scrollTop: el.scrollTop,
          lastTop: lastTop.current,
          dist,
        });
        lastTop.current = Math.min(el.scrollTop, maxScrollTop(el));
        if (was !== pinned.current) nav.letGo(!pinned.current);
        nav.measure();
      }}
    >
      <PinnedOwn nav={nav} />
      {before}
      {!chat?.loaded && items.length === 0 && <div className="day">{t("tl.loading")}</div>}
      {chat?.openError && (
        <div className="day note" data-testid="chat-error">
          {t("tl.unreachable", { bot: bot.display_name, error: chat.openError })}
        </div>
      )}
      {chat?.unreadable && (
        <div className="chat-banner">
          <Banner tone="warn" icon={<Icon name="circle-alert" />} testId="chat-unreadable">
            {t("chat.localUnreadable")}
          </Banner>
        </div>
      )}
      {connectionNotice && bot.status === "offline" && (
        <div className="day note rs-note" data-testid="chat-offline">
          <span>{t("tl.offline", { bot: bot.display_name })}</span> <RestartAction bot={bot} start testId="chat-start" />
          <RestartLine bot={bot} testId="chat-restart-line" />
        </div>
      )}
      {/* A Hermes installed from the setup screen has no model yet: the first chat screen says where to pick one,
          never a terminal command. Only on a runtime with a model menu to pick from: Connected answers with the API's
          model, so no model named there is nothing missing. */}
      {can("models") && chat?.loaded && !chat.openError && !(chat.model || bot.model) && !(connectionNotice && notReady) && (
        <div className="day note" data-testid="chat-no-model">
          {t("tl.noModel", { bot: bot.display_name })}
        </div>
      )}
      {chat?.loaded && !chat.openError && !chat.unreadable && items.length === 0 && (emptyHint ?? <Greeting bot={bot} />)}
      {items.map((it, i) => {
        // how the turn that ended on this row ended, when it was stopped or failed: its line goes after the row, and stays when the
        // row itself is not drawn
        const end = ends.get(it.id);
        const endLine = end && (
          <div className="row row-turnend" data-kind="turnend" data-row={`${it.id}-end`}>
            <TurnEndLine end={end} member={member} onRetry={end.retry !== undefined && onRegenerate ? () => onRegenerate(end.retry as string) : undefined} />
          </div>
        );
        // A persisted chat reopened with an unanswered message or a cut answer shows "This answer was cut short" and manual Try again (item 400).
        const cutRetryText =
          !end && !chat?.turn && (it.kind === "user" || it.kind === "assistant") && it.cutShort && !(it.kind === "assistant" && it.partial)
            ? it.kind === "user"
              ? it.text
              : [...items.slice(0, i)].reverse().find((x): x is MessageItem => x.kind === "user" && !!x.text.trim())?.text
            : undefined;
        const cutLine =
          !end && !chat?.turn && (it.kind === "user" || it.kind === "assistant") && it.cutShort && !(it.kind === "assistant" && it.partial) ? (
            <div className="row row-turnend" data-kind="turnend" data-row={`${it.id}-cut`}>
              <div className="turn-failed" data-testid="answer-cut-short" role="status">
                <span>{t("chat.cutShort")}</span>
                {cutRetryText?.trim() && onRegenerate && (
                  <button
                    type="button"
                    className="turn-retry"
                    onClick={() => onRegenerate(cutRetryText)}
                    data-testid="cut-short-retry"
                  >
                    {t("ans.tryAgain")}
                  </button>
                )}
              </div>
            </div>
          ) : null;
        // a replaced answer and the message sent again for it are not drawn: the answer that replaced it carries both (answerVersions.ts)
        if (versions.hidden.has(it.id)) return endLine ? <Fragment key={it.id}>{endLine}</Fragment> : null;
        // subsequent replies in a grouped reply card are drawn inside the first reply's card (item 383d)
        if (groupedRest.has(it.id)) return endLine ? <Fragment key={it.id}>{endLine}</Fragment> : null;
        // the live activity line with nothing to say yet: the typing bubble below stands in for it
        if (it.kind === "activity" && chat?.turn?.id === it.turn.id && !turnHasActivity(it.turn)) return endLine ? <Fragment key={it.id}>{endLine}</Fragment> : null;
        if (hideOpenAsks && (it.kind === "approval" || it.kind === "clarify") && askOpen(chat?.items ?? [], it)) return endLine ? <Fragment key={it.id}>{endLine}</Fragment> : null;
        const grouped = groupByFirst.get(it.id);
        const label = divider(previousShown(items, i, dividerHidden), it);
        // the live activity line holds the face between the typing bubble and the answer, and keeps the typing
        // bubble's height until the turn ends, so neither hand-over moves it
        const liveLine = it.kind === "activity" && chat?.turn?.id === it.turn.id && (faceRow === "activity" || faceRow === "streaming");
        const liveFace = liveLine && faceRow === "activity";
        const isFresh = grouped ? grouped.items.some((g) => fresh.has(g.id)) : fresh.has(it.id);
        return (
          <Fragment key={grouped ? grouped.batchKey : it.id}>
            {it.id === slotId && writingRow}
            {it.id === slotId && !aboveLine && typingRow}
            {label && <div className="day">{label}</div>}
            {it.id === windowCutoffId && (
              <div
                className="line sys"
                role="separator"
                aria-label={t("tl.readFromHere")}
                data-testid="own-key-window-line"
                data-find-skip
              >
                <span className="line-t" title={t("tl.readFromHere")}>
                  {t("tl.readFromHere")}
                </span>
              </div>
            )}
            {aboveLine && it.id === liveId && typingRow}
            <div
              className={`row row-${it.kind}${liveLine ? " live-line" : ""}${isFresh && !liveLine ? (it.kind === "approval" || it.kind === "clarify" ? " arrived-ask" : " mo-rise") : ""}`} data-kind={it.kind} data-row={it.id} {...(it.kind === "user" ? { "data-item": it.id } : {})}>
              {liveFace && <LiveFace bot={bot.name} face={face} waiting={waits} />}
              {/* one row that cannot be drawn says so in its place; the rest of the chat, and the app, stay */}
              <ErrorBoundary source="chat" fallback={(_e, retry) => <RowFailed retry={retry} />}>
                {grouped ? <GroupedReplyCard bot={bot.name} items={grouped.items} /> : render(it, label ? undefined : items[i - 1], i)}
              </ErrorBoundary>
            </div>
            {endLine}
            {cutLine}
          </Fragment>
        );
      })}
      {!slotId && writingRow}
      {!slotId && !aboveLine && typingRow}
      {chat?.loaded && !chat.openError && after}
      <JumpPill nav={nav} />
    </div>
    {/* True words above the box while a member works on a job in this chat (item 384d). */}
    {workingWho && (
      <div className="dk-chat-working">
        <DeskWorkingNotice
          text={chatWorkingNotice({ who: workingWho, liveService: runtimeKind() === "http" })}
          testId="chat-working-notice"
          role="note"
        />
      </div>
    )}
    {/* ⌘F in this chat (src/chat/find): a bar at the column's top right while it is open. Looking at a match is the person's own
        move off the bottom, so the column stops following new messages until they scroll back down. */}
    <ChatFind chat={bot.name} scroller={ref} hold={detach} />
    {/* the finished answer, said politely and once (the flow's "Manut answered"); outside the column, so it never scrolls */}
    <div className="vh" role="status" data-testid="answer-said">
      {said}
    </div>
    </>
  );
}

/** A chat row whose drawing threw: one quiet line in its place, with Try again for once what it read has changed. */
function RowFailed({ retry }: { retry: () => void }) {
  return (
    <div className="line sys" data-testid="row-failed" role="alert">
      <span className="line-t">{t("tl.rowFailed")}</span>
      <button type="button" className="sys-detail-toggle" onClick={retry}>
        {t("failed.retry")}
      </button>
    </div>
  );
}
