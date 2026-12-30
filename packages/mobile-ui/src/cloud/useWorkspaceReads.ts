// The workspace's reads for the phone's screens (item 341e): the conversations, the lifelong conversation with Manut, the
// update feed and the requests that wait, read once when the session is known and again only when the person presses
// Retry. Nothing here retries by itself: a failed read stays failed and says so until someone asks again.
//
// Every read that succeeds is handed to the offline copy (item 345's `keepRead`), with only the fields the offline page
// draws, under the person and workspace it was read for; `keepRead` keeps nothing while the switch is off. A read that
// finds the session over (reads.ts `endsSession`) asks the account to check it, once, as item 341c's card does at launch:
// signed out, it goes to the signed-out card and the copy is deleted with its key.
import { isUnknown, mayDecide, type OptionEffect } from "@manut/approval-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { keepRead, offlineErasures, type OfflineFeedItem, type OfflineMessage, type OfflineRead, type OfflineStore, type OfflineThread } from "../offline/model";
import { answerable, detailOf, isAsk, optionFor, readDecision, readListing, type Outcome, type ShopApproval } from "./asks";
import type { CloudClient, CloudWorkspace } from "./client";
import { openCompanion, readOlder, sendToCompanion, type CompanionMessage, type CompanionRefusal, type Pager } from "./companion";
import { givenMemberName, isGivenMessage } from "./given";
import {
  companionApi,
  endsSession,
  feedOf,
  feedSentence,
  fetchNextCloudThreadsPage,
  readAnswer,
  taskThreadsPageOf,
  threadPresenceOf,
  THREADS_PAGE_SIZE,
  type CloudMessage,
  type CloudThread,
  type CloudThreadsPage,
  type FeedPost,
  type FeedWords,
  type ReadOf,
  type ThreadPresence,
} from "./reads";

/** One read's state: not asked (a helper is never asked an owner's read), on its way, read, or why it failed. */
export type Part<T> = { state: "none" } | { state: "loading" } | { state: "ok"; value: T } | { state: "failed"; offline: boolean };

/** The workspace the screens read: the first the person owns that is ready (whose lifelong conversation is theirs, as
 *  `/app/`'s `companionShopOf`), else the first that is ready. Null when none is. */
export function workspaceOf(workspaces: readonly CloudWorkspace[]): CloudWorkspace | null {
  return workspaces.find((w) => w.role === "owner" && w.ready) ?? workspaces.find((w) => w.ready) ?? null;
}

/** What one answer is kept under: the workspace, the request and the revision that was on the card, so a receipt for the
 *  first revision never covers a changed one, nor a request of another workspace with the same id. */
export const askKey = (workspace: string, approval: ShopApproval): string => `${workspace}/${approval.record.request.id}@${approval.record.request.revision}`;

/** The id the offline copy keeps the lifelong conversation under, beside the task conversations' own. */
export const COMPANION_THREAD = "companion";

/** Who may answer a request here, by approval-core's own rule for the person's role in the workspace, as `/app/`'s
 *  `mayAnswer`: a kind this build does not know is answered by nobody. */
export function mayAnswerHere(role: CloudWorkspace["role"], approval: ShopApproval): boolean {
  const kind = approval.record.request.kind;
  return !isUnknown(kind) && mayDecide(role, kind) && answerable(approval) !== null;
}

/** The most characters a helper's pass-on note may carry, matching the API's limit (the same 500 as ManutThread's). */
export const PASS_ON_NOTE_MAX = 500;

/** Whether this card offers Pass on, on the web's own conditions (`passable` in ManutThread): a helper, for a kind a helper
 *  may not decide, that is open and was not passed on already. A kind a helper may decide is refused by the route with
 *  `decide_yourself`, so offering Pass on for it would be a button that can never work. */
export function passableHere(role: CloudWorkspace["role"], approval: ShopApproval): boolean {
  const kind = approval.record.request.kind;
  return role === "helper" && !mayAnswerHere(role, approval) && !isUnknown(kind) && !mayDecide("helper", kind) && approval.passedOn === null && approval.standing.state === "open";
}

/** What a pass-on came to, as the card says it. `done` and `already` are the route's own answers (200, and 409
 *  `already_passed`); `unclear` is no answer we could read, so the ask is read again before anything is claimed. */
export type PassOutcome = "done" | "already" | "bad_note" | "failed" | "unclear";

/** Sends one pass-on through the shared client, as ManutThread's `PassOn` does: the route's answer alone decides what is
 *  said. A 401 means the note was not accepted, so after the account is opened again once it is posted once more. */
export async function passOnInCloud(client: CloudClient, workspace: string, approval: ShopApproval, note: string): Promise<{ outcome: PassOutcome; sessionEnded: boolean }> {
  const input = { workspace, requestId: approval.record.request.id, note };
  for (let attempt = 0; ; attempt += 1) {
    const sent = await client.passOn(input);
    if (!sent.ok) return { outcome: "unclear", sessionEnded: false };
    const answer = sent.value;
    const err = typeof answer.body === "object" && answer.body !== null ? (answer.body as { error?: unknown }).error : undefined;
    if (answer.status === 200) return { outcome: "done", sessionEnded: false };
    if (answer.status === 409 && err === "already_passed") return { outcome: "already", sessionEnded: false };
    if (answer.status === 401 && err !== "signed_out" && attempt === 0) {
      await client.workspaces();
      continue;
    }
    if (endsSession(answer)) return { outcome: "failed", sessionEnded: true };
    return { outcome: err === "bad_note" ? "bad_note" : "failed", sessionEnded: false };
  }
}

/** Sends one answer through the shared client, choosing the option by what it does, as `/app/`'s `decideAsk`: a workspace
 *  session that ended answers before the body is read, so it is opened again once and the same answer sent once more. No
 *  answer at all is `unclear`, never taken for one that arrived. */
export async function decideInCloud(client: CloudClient, workspace: string, approval: ShopApproval, effect: OptionEffect): Promise<Outcome> {
  const request = answerable(approval);
  const option = request ? optionFor(request, effect) : null;
  if (!request || !option) return { kind: "not_offered" };
  const input = { workspace, requestId: request.id, optionId: option.id, seenRevision: request.revision };
  for (let attempt = 0; ; attempt += 1) {
    const sent = await client.decide(input);
    if (!sent.ok) return { kind: "unclear" };
    const outcome = readDecision(sent.value, effect === "approve");
    if (outcome.kind !== "session_ended" || attempt > 0) return outcome;
    await client.workspaces();
  }
}

/** The words the reads keep offline with what they read: who the person is called and who Manut is. */
export interface KeepWords {
  you: string;
  manut: string;
  /** Formats a given-work line for the offline copy so it stores plain words and never a task id (item 383c5). */
  gaveTo?: (who: string) => string;
}

/** What the offline page draws of what was read, and nothing else: titles, words, names and times. An ask is kept as its
 *  words and a flag; its option ids and revision never are (offline/model.ts `entriesOf` checks again). */
export function offlineReadOf(words: KeepWords, read: {
  threads?: readonly CloudThread[];
  companion?: readonly CompanionMessage[];
  thread?: { id: string; title: string; messages: readonly CloudMessage[] };
  feed?: { words: FeedWords; posts: readonly FeedPost[] };
  asks?: readonly ShopApproval[];
  settledAsks?: readonly string[];
}): OfflineRead {
  const threads: OfflineThread[] = (read.threads ?? []).map((t) => ({ id: t.id, title: t.title, at: t.at }));
  const messages: OfflineMessage[] = [];
  const from = (who: "owner" | "buddy") => (who === "owner" ? words.you : words.manut);
  const gaveTo = words.gaveTo ?? ((who: string) => `${words.manut} gave this to ${who}`);
  const textOf = (m: { readonly from: "owner" | "buddy"; readonly text: string; readonly job?: { readonly kind: string; readonly member: string; readonly taskId?: string } }) =>
    isGivenMessage(m) ? gaveTo(givenMemberName(m.job.member)) : m.text;
  if (read.companion && read.companion.length > 0) {
    const last = read.companion.at(-1)!;
    threads.push({ id: COMPANION_THREAD, title: words.manut, at: last.at });
    for (const m of read.companion) messages.push({ id: `${COMPANION_THREAD}/${m.key}`, thread: COMPANION_THREAD, from: from(m.from), text: textOf(m), at: m.at });
  }
  if (read.thread) {
    const t = read.thread;
    const last = t.messages.at(-1);
    if (last) threads.push({ id: t.id, title: t.title, at: last.at });
    for (const m of t.messages) messages.push({ id: `${t.id}/${m.id}`, thread: t.id, from: from(m.from), text: textOf(m), at: m.at });
  }
  const feed: OfflineFeedItem[] = (read.feed?.posts ?? []).map((p) => ({ id: p.id, text: feedSentence(read.feed!.words, p), at: p.at, ask: false }));
  for (const a of read.asks ?? []) {
    const text = detailOf(a.record.request).text;
    if (text) feed.push({ id: `ask/${a.record.request.id}`, text, at: a.record.request.createdAt, ask: true });
  }
  for (const requestId of read.settledAsks ?? []) {
    feed.push({ id: `ask/${requestId}`, text: "", at: 0, ask: false, removed: true });
  }
  return { threads, messages, feed };
}

/** A companion refusal as a read's: signed out or a session that stayed ended is the session's end. */
function companionWhy(why: CompanionRefusal): "offline" | "ended" | "failed" {
  if (why === "offline") return "offline";
  return why === "signed_out" || why === "session_ended" ? "ended" : "failed";
}

const failedOf = <T,>(read: Exclude<ReadOf<unknown>, { ok: true }>): Part<T> => ({ state: "failed", offline: read.why === "offline" });

export interface WorkspaceReadsInput {
  client: CloudClient;
  /** The workspace to read, or null while there is none (signed out, or none ready): nothing is read. */
  workspace: CloudWorkspace | null;
  /** Asks the account to check the session (CloudAccount `check`), once a read found it over. */
  ended: () => void | Promise<unknown>;
  offline: OfflineStore | null | undefined;
  keepWords: KeepWords;
  /** The feed's words; with none, the feed is not read. */
  feedWords: FeedWords | null;
  /** The Face ID sheet's line, should keeping to the copy ask for it. */
  reason: string;
  clock?: () => number;
  /** Skip reading the companion here when the host mounts `ManutThread` directly (item 342c), avoiding duplicate reads. */
  skipCompanion?: boolean;
  /** Skip reading open approvals here when the host reads them through `useCloudNeeds` (item 342c), avoiding duplicate reads. */
  skipAsks?: boolean;
}

/** The most pages the feed read follows: the route's page is 50 posts, so ten reach back over 500, far more than a day, and
 *  a long feed does not keep the phone reading (the web's brief read has the same bound). */
export const FEED_MAX_PAGES = 10;

/** The posts the offline copy keeps: the newest 50, plus the daily summaries read beyond them, each id once. */
export function offlineFeedPosts(posts: readonly FeedPost[]): FeedPost[] {
  const recent = posts.slice(0, 50);
  const have = new Set(recent.map((p) => p.id));
  return [...recent, ...posts.slice(50).filter((p) => p.kind === "summary" && !have.has(p.id))];
}

/** The workspace's feed, newest first, following `next` so a daily summary a busy day pushed past the first page is still
* read (item 350a). The first page failing fails the read; a later page failing keeps the posts already read but says the
 *  read is `partial`, so the card keeps Retry beside them and a transient failure never hides the way to the whole brief. */
async function readFeed(client: CloudClient, shop: string): Promise<ReadOf<{ posts: FeedPost[]; partial: boolean }>> {
  const posts: FeedPost[] = [];
  let before: string | undefined;
  for (let page = 0; page < FEED_MAX_PAGES; page++) {
    const read = readAnswer(await client.feed(shop, before), feedOf);
    if (!read.ok) return page === 0 || read.why === "ended" ? read : { ok: true, value: { posts, partial: true } };
    posts.push(...read.value.posts);
    if (read.value.next === null) break;
    before = read.value.next;
  }
  return { ok: true, value: { posts, partial: false } };
}

const EMPTY_OUTCOMES: ReadonlyMap<string, Outcome> = new Map();
const EMPTY_PASSES: ReadonlyMap<string, PassOutcome> = new Map();

export function useWorkspaceReads({ client, workspace, ended, offline, keepWords, feedWords, reason, clock = Date.now, skipCompanion = false, skipAsks = false }: WorkspaceReadsInput) {
  const owner = workspace?.role === "owner";
  const [threads, setThreads] = useState<Part<CloudThread[]>>({ state: "none" });
  const [threadsHasMore, setThreadsHasMore] = useState(false);
  const [threadsLoadingMore, setThreadsLoadingMore] = useState(false);
  const [threadsMoreFailed, setThreadsMoreFailed] = useState(false);
  const threadsLoadingMoreRef = useRef<number | null>(null);
  const threadsPageRef = useRef<CloudThreadsPage | null>(null);
  // The workspace the parts below were last loaded for. On the render where the active workspace has just changed, the
  // stored parts are still the previous workspace's, so they are hidden until `load` has begun for the new one.
  const [loadedFor, setLoadedFor] = useState<string | null>(workspace?.id ?? null);
  const [companion, setCompanion] = useState<Part<Pager>>({ state: "none" });
  const [feed, setFeed] = useState<Part<FeedPost[]>>({ state: "none" });
  // True when a later page of the feed failed: the posts read stay, and the card offers Retry beside them.
  const [feedPartial, setFeedPartial] = useState(false);
  const [asks, setAsks] = useState<Part<ShopApproval[]>>({ state: "none" });
  const [older, setOlder] = useState<"idle" | "busy" | "failed">("idle");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<CompanionRefusal | null>(null);
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(() => new Map());
  const [deciding, setDeciding] = useState<string | null>(null);
  const [passes, setPasses] = useState<ReadonlyMap<string, PassOutcome>>(() => new Map());
  const [passing, setPassing] = useState<string | null>(null);
  // A read that answers after the workspace changed, or after the screen went, changes nothing.
  const generation = useRef(0);
  const endedOnce = useRef(false);
  const live = useRef(true);
  // The workspace the screen reads now, so an answer to a request of another one, finishing late, is not recorded here.
  const shopNow = useRef<string | null>(null);
  shopNow.current = workspace?.id ?? null;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const scope = workspace?.you ? { person: workspace.you, workspace: workspace.id } : null;
  // The erasure count when a read begins, handed to `keep` when it ends, so an erase (sign-out) that came while it was on its
  // way, even one that came before `keep` was called, stops the write (CodeRabbit, #575; coderabbit-standard, stale async result).
  const erasedNow = useCallback(() => (offline ? offlineErasures(offline) : 0), [offline]);
  // The offline store's own ledger (`keepRead`) records which scope's copy is on the disk and which writes are on their way,
  // for this hook's reads and an open chat's alike, so a deletion that finishes late reads one record and not this hook's.
  const keep = useCallback(
    (read: Parameters<typeof offlineReadOf>[1], since: number) => {
      void keepRead(offline, scope, offlineReadOf(keepWords, read), clock(), reason, since).catch(() => false);
    },
    // The scope is two strings of the workspace; the rest are the host's and stay as they are.
    // oxlint-disable-next-line react/exhaustive-deps
    [offline, workspace?.id, workspace?.you, keepWords, reason, clock],
  );
  const over = useCallback(() => {
    // One check for however many reads found the session over at once; the check itself goes to the account.
    if (endedOnce.current) return;
    endedOnce.current = true;
    void ended();
  }, [ended]);

  /** The newest requests-list read of the hook, so an older answer that arrives after a newer read began publishes nothing:
   *  two pass-ons on two cards each reread, and the older answer must never put back a card the newer one shows as passed on
   *  (CodeRabbit on #878). */
  const asksSeq = useRef(0);
  /** Pass-ons are numbered as they start, and the number of each one whose answer was lost is kept by its request. A listing that
   *  applies answers for every pass-on that started before its read began, whichever read had that pass-on in mind: so the notice
   *  "checking again" of an earlier request goes when a later read shows the listing, and stays when the read failed or the pass-on
   *  is newer than the read (CodeRabbit on #922). */
  const passOps = useRef(0);
  const unclearAt = useRef(new Map<string, number>());
  /** The requests that wait, read for one workspace. `mine` is the generation it began under: a read that answers after the
   *  account or workspace changed changes nothing. True only when this read's listing was applied, so a caller that keeps a
   *  notice until a reread confirms the listing can tell a reread that failed or was overtaken from one that did. */
  const readAsks = useCallback(async (shop: string, mine: number, since: number = erasedNow(), quiet = false): Promise<boolean> => {
    const seq = ++asksSeq.current;
    const startedAfter = passOps.current;
    const still = () => live.current && mine === generation.current && seq === asksSeq.current;
    // A quiet read (after a pass-on) keeps the requests on screen while it runs, so the card and what it says stay put.
    if (!quiet) setAsks({ state: "loading" });
    const result = await client.approvals(shop, "open");
    if (!still()) return false;
    if (!result.ok) {
      // A quiet read that fails leaves what is shown, unless an older read it overtook left "loading" there.
      const failed = { state: "failed", offline: result.refusal.kind === "offline" } as const;
      setAsks((was) => (!quiet || was.state === "loading" ? failed : was));
      return false;
    }
    const listing = readListing(result.value);
    if (!listing.ok) {
      // A 403 other than owner_only ends the session as it does for every other read, though the listing calls it
      // unavailable (CodeRabbit on #571).
      if (listing.why !== "unavailable" || endsSession(result.value)) over();
      setAsks((was) => (!quiet || was.state === "loading" ? { state: "failed", offline: false } : was));
      return false;
    }
    const waiting = listing.approvals.filter(isAsk);
    setAsks({ state: "ok", value: waiting });
    keep({ asks: waiting }, since);
    // This listing is current, so every lost pass-on that began before it was asked is answered by it.
    const answered = [...unclearAt.current].filter(([, at]) => at <= startedAfter).map(([key]) => key);
    if (answered.length > 0) {
      for (const key of answered) unclearAt.current.delete(key);
      setPasses((was) => {
        const kept = new Map(was);
        for (const key of answered) if (kept.get(key) === "unclear") kept.delete(key);
        return kept.size === was.size ? was : kept;
      });
    }
    return true;
  }, [client, keep, over, erasedNow]);

  /** The newest chat-list read of the hook, so a read that a newer one overtook (two Try agains, or one beside the load's)
   *  publishes nothing and is never returned as current, whichever caller started it. */
  const threadsSeq = useRef(0);
  /** The chats the workspace keeps, read for one workspace; refreshes page 1 (with pinned rows) and records `next`/`orderRev`
   *  for incremental scroll paging (`moreThreads`). Never proves a chat is gone on its own. */
  const readThreads = useCallback(async (shop: string, mine: number, since: number = erasedNow()): Promise<boolean> => {
    const seq = ++threadsSeq.current;
    threadsPageRef.current = null;
    threadsLoadingMoreRef.current = null;
    setThreadsHasMore(false);
    setThreadsLoadingMore(false);
    setThreadsMoreFailed(false);
    setThreads({ state: "loading" });
    const result = await client.threads(shop);
    if (!live.current || mine !== generation.current || seq !== threadsSeq.current) return false;
    const read = readAnswer(result, taskThreadsPageOf);
    if (!read.ok && read.why === "ended") over();
    if (read.ok) {
      threadsPageRef.current = read.value;
      setThreadsHasMore(read.value.next !== null);
      setThreads({ state: "ok", value: read.value.threads });
      keep({ threads: read.value.threads }, since);
      return true;
    }
    setThreads(failedOf(read));
    return false;
  }, [client, keep, over, erasedNow]);

  /** Loads the next page of task chats on scroll with bounded head-walk reconciliation when `orderRev` changes. */
  const moreThreads = useCallback(async (limit = THREADS_PAGE_SIZE): Promise<boolean> => {
    if (!workspace || !owner || threadsLoadingMoreRef.current !== null) return false;
    const currentPage = threadsPageRef.current;
    if (!currentPage || currentPage.next === null) return false;
    const shop = workspace.id;
    const mine = generation.current;
    const seq = ++threadsSeq.current;
    const since = erasedNow();
    endedOnce.current = false;
    threadsLoadingMoreRef.current = seq;
    setThreadsLoadingMore(true);
    setThreadsMoreFailed(false);
    const isCurrent = () => live.current && mine === generation.current && seq === threadsSeq.current && shopNow.current === shop;
    try {
      const read = await fetchNextCloudThreadsPage(
        currentPage,
        async (page) => {
          if (!isCurrent()) return { ok: false, why: "failed" };
          const result = await client.threads(shop, page);
          if (!isCurrent()) return { ok: false, why: "failed" };
          return readAnswer(result, taskThreadsPageOf);
        },
        limit,
      );
      if (!isCurrent()) return false;
      if (!read.ok) {
        setThreadsMoreFailed(true);
        if (read.why === "ended") over();
        return false;
      }
      threadsPageRef.current = read.value.page;
      setThreadsHasMore(read.value.page.next !== null);
      setThreads({ state: "ok", value: read.value.page.threads });
      // Persist only newly fetched or modified thread rows so scrolling stays O(N) rather than O(N^2) in offline writes.
      const prevById = new Map(currentPage.threads.map((t) => [t.id, t]));
      const delta = read.value.page.threads.filter((t) => {
        const prev = prevById.get(t.id);
        return !prev || prev.at !== t.at || prev.title !== t.title;
      });
      if (delta.length > 0) keep({ threads: delta }, since);
      return true;
    } catch {
      if (isCurrent()) setThreadsMoreFailed(true);
      return false;
    } finally {
      if (threadsLoadingMoreRef.current === seq) {
        threadsLoadingMoreRef.current = null;
        if (live.current) setThreadsLoadingMore(false);
      }
    }
  }, [client, workspace, owner, keep, over, erasedNow]);

  /** Reads only the chat list again (the drawer's Try again). The conversation and the box's unsent words are left alone,
   *  as the requests' retry leaves them (CodeRabbit on #571). */
  const retryThreads = useCallback(async (): Promise<boolean> => {
    if (!workspace || !owner) return false;
    endedOnce.current = false;
    return readThreads(workspace.id, generation.current);
  }, [workspace, owner, readThreads]);

  /** Checks `GET /v1/web/chat/threads/{id}?shop=` to settle an uncertain removal; only 404 `thread_not_found` proves gone. */
  const checkThread = useCallback(async (shop: string, id: string): Promise<Exclude<ThreadPresence, "ended">> => {
    const mine = generation.current;
    const presence = threadPresenceOf(await client.thread(shop, id), id);
    if (!live.current || mine !== generation.current || shopNow.current !== shop) return "unknown";
    if (presence === "ended") {
      over();
      return "unknown";
    }
    return presence;
  }, [client, over]);

  /** Reads only the requests again (Try again, Check again). The conversation's send and earlier page are the person's own
   *  work in progress and are left alone: only the account or the workspace changing invalidates them. A fresh check of
   *  the account is allowed, since this is a new attempt the person asked for. */
  const retryAsks = useCallback(async () => {
    if (!workspace) return;
    endedOnce.current = false;
    setOutcomes((was) => {
      const kept = new Map([...was].filter(([, outcome]) => outcome.kind !== "unclear"));
      return kept.size === was.size ? was : kept;
    });
    await readAsks(workspace.id, generation.current, erasedNow());
  }, [workspace, readAsks, erasedNow]);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    const since = erasedNow();
    endedOnce.current = false;
    // An operation this load invalidates (its completion is ignored below) must not leave its control busy, so Show earlier
    // messages and the composer are free again; an uncertain answer's receipt goes, since this read says whether the
    // request is still open and so whether the buttons come back (the answer itself is never sent again by itself).
    setOlder("idle");
    setSending(false);
    setSendError(null);
    // A pass-on on its way is dropped when it answers (its generation is old), so its busy mark and receipts go now.
    setPassing(null);
    setPasses((was) => (was.size === 0 ? was : new Map()));
    unclearAt.current.clear();
    setOutcomes((was) => {
      const kept = new Map([...was].filter(([, outcome]) => outcome.kind !== "unclear"));
      return kept.size === was.size ? was : kept;
    });
    const still = () => live.current && mine === generation.current;
    setLoadedFor(workspace?.id ?? null);
    if (!workspace) {
      // No workspace (signed out): nothing read under the last one stays on screen.
      threadsPageRef.current = null;
      threadsLoadingMoreRef.current = null;
      setThreadsHasMore(false);
      setThreadsLoadingMore(false);
      setThreadsMoreFailed(false);
      setThreads({ state: "none" });
      setCompanion({ state: "none" });
      setFeed({ state: "none" });
      setFeedPartial(false);
      setAsks({ state: "none" });
      setOutcomes(new Map());
      return;
    }
    const shop = workspace.id;
    const reads: Promise<void>[] = [];
    if (!owner) {
      // A helper's workspace has no conversations of its own to show: what an owner's workspace read stays off the screen.
      threadsPageRef.current = null;
      threadsLoadingMoreRef.current = null;
      setThreadsHasMore(false);
      setThreadsLoadingMore(false);
      setThreadsMoreFailed(false);
      setThreads({ state: "none" });
      setCompanion({ state: "none" });
    } else {
      setThreads({ state: "loading" });
      reads.push(readThreads(shop, mine, since).then(() => undefined));
      if (skipCompanion) {
        setCompanion({ state: "none" });
      } else {
        setCompanion({ state: "loading" });
        reads.push(
          openCompanion(companionApi(client), shop).then((read) => {
            if (!still()) return;
            if (!read.ok) {
              const why = companionWhy(read.why);
              if (why === "ended") over();
              setCompanion({ state: "failed", offline: why === "offline" });
              return;
            }
            setCompanion({ state: "ok", value: read.value });
            keep({ companion: read.value.messages }, since);
          }),
        );
      }
    }
    if (feedWords) {
      setFeed({ state: "loading" });
      setFeedPartial(false);
      reads.push(
        readFeed(client, shop).then((read) => {
          if (!still()) return;
          if (!read.ok && read.why === "ended") over();
          setFeed(read.ok ? { state: "ok", value: read.value.posts } : failedOf(read));
          setFeedPartial(read.ok && read.value.partial);
          // The offline copy keeps the newest 50 posts and every summary the walk read, even one past the first page, once each.
          if (read.ok) keep({ feed: { words: feedWords, posts: offlineFeedPosts(read.value.posts) } }, since);
        }),
      );
    } else {
      // This workspace reads no feed: the last one's posts must not be drawn as its own.
      setFeed({ state: "none" });
      setFeedPartial(false);
    }
    if (skipAsks) setAsks({ state: "none" });
    else reads.push(readAsks(shop, mine, since).then(() => undefined));
    await Promise.all(reads);
  }, [client, workspace, owner, feedWords, keep, over, readAsks, readThreads, erasedNow, skipCompanion, skipAsks]);

  // Read once for each workspace the session names; Retry reads again.
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => void load(), [client, workspace?.id, owner]);

  /** The conversation's earlier messages, when the person scrolls up or presses Show earlier messages. */
  const readEarlier = useCallback(async () => {
    // Not while a send is on its way: each ends by replacing the whole conversation, so one would erase the other's result.
    if (!workspace || companion.state !== "ok" || companion.value.done || older === "busy" || sending) return;
    const since = erasedNow();
    const mine = generation.current;
    // A new paging attempt may check the account again, as a read of its own; one refusal is still one check.
    endedOnce.current = false;
    setOlder("busy");
    const read = await readOlder(companionApi(client), workspace.id, companion.value);
    if (!live.current || mine !== generation.current) return;
    if (!read.ok) {
      if (companionWhy(read.why) === "ended") over();
      setOlder("failed");
      return;
    }
    setOlder("idle");
    setCompanion({ state: "ok", value: read.value });
    keep({ companion: read.value.messages }, since);
  }, [client, workspace, companion, older, sending, keep, over, erasedNow]);

  /** The owner's words to Manut, one at a time; the answer arrives with them. */
  const send = useCallback(async (text: string): Promise<boolean> => {
    if (!workspace || !owner || companion.state !== "ok" || sending || older === "busy") return false;
    const since = erasedNow();
    const mine = generation.current;
    // A manual send is a new attempt, so it may check the account even when an earlier check found it offline.
    endedOnce.current = false;
    setSending(true);
    setSendError(null);
    const read = await sendToCompanion(companionApi(client), workspace.id, text, companion.value);
    if (!live.current || mine !== generation.current) return false;
    setSending(false);
    if (!read.ok) {
      if (read.why === "signed_out" || read.why === "session_ended") over();
      setSendError(read.why);
      return false;
    }
    // The answer's identity is for a caller that announces it; the pager kept is the history alone.
    const { answer: _answer, ended, ...pager } = read.value;
    setCompanion({ state: "ok", value: pager });
    // The send committed, but its history reread found the session over: the account is checked as for any other read, and
    // nothing read under the old session goes to the offline copy.
    if (ended) {
      over();
      return true;
    }
    keep({ companion: pager.messages }, since);
    return true;
  }, [client, workspace, owner, companion, sending, older, keep, over, erasedNow]);

  /** One answer to one request, once: the buttons go while it is on its way, the outcome stays on the card until
   *  the requests are read again by Try again or a new opening; nothing is read again by itself. */
  const decide = useCallback(async (approval: ShopApproval, effect: OptionEffect) => {
    if (!workspace) return;
    const shop = workspace.id;
    const key = askKey(shop, approval);
    if (deciding !== null || outcomes.has(key) || !mayAnswerHere(workspace.role, approval)) return;
    setDeciding(approval.record.request.id);
    const outcome = await decideInCloud(client, shop, approval, effect);
    if (!live.current) return;
    setDeciding(null);
    // The receipt is kept for the exact revision answered, and only while that workspace is still the one on screen.
    if (shopNow.current !== shop) return;
    setOutcomes((was) => new Map(was).set(key, outcome));
    if (outcome.kind === "left" || outcome.kind === "session_ended") over();
  }, [client, workspace, deciding, outcomes, over]);

  /** One pass-on of one request, once: the form goes while it is on its way (the ref stops a second press the same tick), and
   *  the outcome stays on the card. A lost answer is `unclear`: the request is read again, never posted again by itself. */
  // The token is the generation that took the lock: a switch to another workspace is not held up by the old one's pending
  // pass-on, and each completion releases only its own token (CodeRabbit on #878).
  const passInFlight = useRef<number | null>(null);
  const passOn = useCallback(async (approval: ShopApproval, note: string) => {
    if (!workspace || passInFlight.current === generation.current) return;
    const shop = workspace.id;
    const key = askKey(shop, approval);
    const trimmed = note.trim();
    // A refusal or a failure leaves the form for another try; only a pass-on the server has taken is never sent again.
    const before = passes.get(key);
    if (!passableHere(workspace.role, approval) || before === "done" || before === "already") return;
    if (trimmed === "" || [...trimmed].length > PASS_ON_NOTE_MAX) {
      setPasses((was) => new Map(was).set(key, "bad_note"));
      return;
    }
    const mine = generation.current;
    const op = ++passOps.current;
    passInFlight.current = mine;
    setPassing(approval.record.request.id);
    let result: Awaited<ReturnType<typeof passOnInCloud>>;
    try {
      result = await passOnInCloud(client, shop, approval, trimmed);
    } catch {
      result = { outcome: "unclear", sessionEnded: false };
    } finally {
      if (passInFlight.current === mine) passInFlight.current = null;
    }
    // A late answer after sign-out, a workspace switch or unmount changes nothing here.
    if (!live.current || mine !== generation.current || shopNow.current !== shop) return;
    setPassing(null);
    if (result.sessionEnded) over();
    setPasses((was) => new Map(was).set(key, result.outcome));
    if (result.outcome === "unclear") unclearAt.current.set(key, op);
    else unclearAt.current.delete(key);
    // The server's record is the truth: after a pass-on, a repeat from another device, or an answer that never came, the
    // requests are read again so the card shows who it was passed on to and with what note, or comes back as it was.
    if (result.outcome === "done" || result.outcome === "already" || result.outcome === "unclear") {
      const confirmed = await readAsks(shop, mine, erasedNow(), true);
      if (!live.current || mine !== generation.current || shopNow.current !== shop) return;
      // The notice that the outcome is unconfirmed goes only when a reread has shown the listing; a reread that failed or was
      // overtaken leaves it, since the request may already be passed on.
      if (result.outcome === "unclear" && confirmed) {
        setPasses((was) => {
          const kept = new Map(was);
          kept.delete(key);
          return kept;
        });
      }
    }
  }, [client, workspace, passes, over, readAsks, erasedNow]);

  const fresh = loadedFor === (workspace?.id ?? null);
  const hidden = <T,>(part: Part<T>): Part<T> => (fresh ? part : { state: "none" });
  return {
    owner,
    threads: hidden(threads),
    threadsHasMore: fresh && threadsHasMore,
    threadsLoadingMore: fresh && threadsLoadingMore,
    threadsMoreFailed: fresh && threadsMoreFailed,
    companion: hidden(companion),
    feed: hidden(feed),
    feedPartial: fresh && feedPartial,
    asks: hidden(asks),
    older,
    sending,
    sendError,
    outcomes: fresh ? outcomes : (EMPTY_OUTCOMES),
    deciding,
    passes: fresh ? passes : (EMPTY_PASSES),
    passing,
    retry: load, retryThreads, moreThreads, checkThread, retryAsks, readEarlier, send, decide, passOn,
  };
}

type WorkspaceReadsReturn = ReturnType<typeof useWorkspaceReads>;
export type WorkspaceReads = Omit<WorkspaceReadsReturn, "threadsHasMore" | "threadsLoadingMore" | "threadsMoreFailed" | "moreThreads"> &
  Partial<Pick<WorkspaceReadsReturn, "threadsHasMore" | "threadsLoadingMore" | "threadsMoreFailed" | "moreThreads">>;
