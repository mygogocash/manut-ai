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
import { keepRead, type OfflineFeedItem, type OfflineMessage, type OfflineRead, type OfflineStore, type OfflineThread } from "../offline/model";
import { answerable, detailOf, isAsk, optionFor, readDecision, readListing, type Outcome, type ShopApproval } from "./asks";
import type { CloudClient, CloudWorkspace } from "./client";
import { openCompanion, readOlder, sendToCompanion, type CompanionMessage, type CompanionRefusal, type Pager } from "./companion";
import { companionApi, endsSession, feedOf, feedSentence, readAnswer, taskThreadsOf, type CloudMessage, type CloudThread, type FeedPost, type FeedWords, type ReadOf } from "./reads";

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
}

/** What the offline page draws of what was read, and nothing else: titles, words, names and times. An ask is kept as its
 *  words and a flag; its option ids and revision never are (offline/model.ts `entriesOf` checks again). */
export function offlineReadOf(words: KeepWords, read: {
  threads?: readonly CloudThread[];
  companion?: readonly CompanionMessage[];
  thread?: { id: string; title: string; messages: readonly CloudMessage[] };
  feed?: { words: FeedWords; posts: readonly FeedPost[] };
  asks?: readonly ShopApproval[];
}): OfflineRead {
  const threads: OfflineThread[] = (read.threads ?? []).map((t) => ({ id: t.id, title: t.title, at: t.at }));
  const messages: OfflineMessage[] = [];
  const from = (who: "owner" | "buddy") => (who === "owner" ? words.you : words.manut);
  if (read.companion && read.companion.length > 0) {
    const last = read.companion.at(-1)!;
    threads.push({ id: COMPANION_THREAD, title: words.manut, at: last.at });
    for (const m of read.companion) messages.push({ id: `${COMPANION_THREAD}/${m.key}`, thread: COMPANION_THREAD, from: from(m.from), text: m.text, at: m.at });
  }
  if (read.thread) {
    const t = read.thread;
    const last = t.messages.at(-1);
    if (last) threads.push({ id: t.id, title: t.title, at: last.at });
    for (const m of t.messages) messages.push({ id: `${t.id}/${m.id}`, thread: t.id, from: from(m.from), text: m.text, at: m.at });
  }
  const feed: OfflineFeedItem[] = (read.feed?.posts ?? []).map((p) => ({ id: p.id, text: feedSentence(read.feed!.words, p), at: p.at, ask: false }));
  for (const a of read.asks ?? []) {
    const text = detailOf(a.record.request).text;
    if (text) feed.push({ id: `ask/${a.record.request.id}`, text, at: a.record.request.createdAt, ask: true });
  }
  return { threads, messages, feed };
}

/** A companion refusal as a read's: signed out or a session that stayed ended is the session's end. */
function companionWhy(why: CompanionRefusal): "offline" | "ended" | "failed" {
  if (why === "offline") return "offline";
  return why === "signed_out" || why === "session_ended" ? "ended" : "failed";
}

const failedOf = <T,>(read: Exclude<ReadOf<unknown>, { ok: true }>): Part<T> => ({ state: "failed", offline: read.why === "offline" });

/** The most posts the phone holds of the feed: the API keeps the newest 200 a workspace (docs/pilot-api.md, "Manut's
 *  updates"), so a page beyond it could only repeat them. At the limit Show earlier updates is no longer offered. */
export const FEED_HOLD_MAX = 200;

export interface WorkspaceReadsInput {
  client: CloudClient;
  /** The workspace to read, or null while there is none (signed out, or none ready): nothing is read. */
  workspace: CloudWorkspace | null;
  /** Asks the account to check the session (CloudAccount `check`), once a read found it over. */
  ended: () => void;
  offline: OfflineStore | null | undefined;
  keepWords: KeepWords;
  /** The feed's words; with none, the feed is not read. */
  feedWords: FeedWords | null;
  /** The Face ID sheet's line, should keeping to the copy ask for it. */
  reason: string;
  clock?: () => number;
}

export function useWorkspaceReads({ client, workspace, ended, offline, keepWords, feedWords, reason, clock = Date.now }: WorkspaceReadsInput) {
  const owner = workspace?.role === "owner";
  const [threads, setThreads] = useState<Part<CloudThread[]>>({ state: "none" });
  const [companion, setCompanion] = useState<Part<Pager>>({ state: "none" });
  const [feed, setFeed] = useState<Part<FeedPost[]>>({ state: "none" });
  // Where the feed's next (older) page starts, and how reading it is going; both reset with every load.
  const [feedNext, setFeedNext] = useState<string | null>(null);
  const [feedMore, setFeedMore] = useState<"idle" | "busy" | "failed">("idle");
  const [asks, setAsks] = useState<Part<ShopApproval[]>>({ state: "none" });
  const [older, setOlder] = useState<"idle" | "busy" | "failed">("idle");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<CompanionRefusal | null>(null);
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, Outcome>>(() => new Map());
  const [deciding, setDeciding] = useState<string | null>(null);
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
  const keep = useCallback(
    (read: Parameters<typeof offlineReadOf>[1]) => void keepRead(offline, scope, offlineReadOf(keepWords, read), clock(), reason).catch(() => false),
    // The scope is two strings of the workspace; the rest are the host's and stay as they are.
    // oxlint-disable-next-line react/exhaustive-deps
    [offline, workspace?.id, workspace?.you, keepWords, reason, clock],
  );
  const over = useCallback(() => {
    // One check for however many reads found the session over at once; the check itself goes to the account.
    if (endedOnce.current) return;
    endedOnce.current = true;
    ended();
  }, [ended]);

  /** The requests that wait, read for one workspace. `mine` is the generation it began under: a read that answers after the
   *  account or workspace changed changes nothing. */
  const readAsks = useCallback(async (shop: string, mine: number): Promise<void> => {
    const still = () => live.current && mine === generation.current;
    setAsks({ state: "loading" });
    const result = await client.approvals(shop, "open");
    if (!still()) return;
    if (!result.ok) return setAsks({ state: "failed", offline: result.refusal.kind === "offline" });
    const listing = readListing(result.value);
    if (!listing.ok) {
      // A 403 other than owner_only ends the session as it does for every other read, though the listing calls it
      // unavailable (CodeRabbit on #571).
      if (listing.why !== "unavailable" || endsSession(result.value)) over();
      return setAsks({ state: "failed", offline: false });
    }
    const waiting = listing.approvals.filter(isAsk);
    setAsks({ state: "ok", value: waiting });
    keep({ asks: waiting });
  }, [client, keep, over]);

  /** The chats the workspace keeps, read for one workspace; the same read as the load's. */
  const readThreads = useCallback(async (shop: string, mine: number): Promise<void> => {
    setThreads({ state: "loading" });
    const result = await client.threads(shop);
    if (!live.current || mine !== generation.current) return;
    const read = readAnswer(result, taskThreadsOf);
    if (!read.ok && read.why === "ended") over();
    setThreads(read.ok ? { state: "ok", value: read.value } : failedOf(read));
    if (read.ok) keep({ threads: read.value });
  }, [client, keep, over]);

  /** Reads only the chat list again (the drawer's Try again). The conversation and the box's unsent words are left alone,
   *  as the requests' retry leaves them (CodeRabbit on #571). */
  const retryThreads = useCallback(async () => {
    if (!workspace || !owner) return;
    endedOnce.current = false;
    await readThreads(workspace.id, generation.current);
  }, [workspace, owner, readThreads]);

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
    await readAsks(workspace.id, generation.current);
  }, [workspace, readAsks]);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    endedOnce.current = false;
    // An operation this load invalidates (its completion is ignored below) must not leave its control busy, so Show earlier
    // messages and the composer are free again; an uncertain answer's receipt goes, since this read says whether the
    // request is still open and so whether the buttons come back (the answer itself is never sent again by itself).
    setOlder("idle");
    setFeedMore("idle");
    setSending(false);
    setSendError(null);
    setOutcomes((was) => {
      const kept = new Map([...was].filter(([, outcome]) => outcome.kind !== "unclear"));
      return kept.size === was.size ? was : kept;
    });
    const still = () => live.current && mine === generation.current;
    if (!workspace) {
      // No workspace (signed out): nothing read under the last one stays on screen.
      setThreads({ state: "none" });
      setCompanion({ state: "none" });
      setFeed({ state: "none" });
      setFeedNext(null);
      setAsks({ state: "none" });
      setOutcomes(new Map());
      return;
    }
    const shop = workspace.id;
    const reads: Promise<void>[] = [];
    if (!owner) {
      // A helper's workspace has no conversations of its own to show: what an owner's workspace read stays off the screen.
      setThreads({ state: "none" });
      setCompanion({ state: "none" });
    } else {
      setThreads({ state: "loading" });
      setCompanion({ state: "loading" });
      reads.push(
        readThreads(shop, mine),
        openCompanion(companionApi(client), shop).then((read) => {
          if (!still()) return;
          if (!read.ok) {
            const why = companionWhy(read.why);
            if (why === "ended") over();
            setCompanion({ state: "failed", offline: why === "offline" });
            return;
          }
          setCompanion({ state: "ok", value: read.value });
          keep({ companion: read.value.messages });
        }),
      );
    }
    if (feedWords) {
      setFeed({ state: "loading" });
      reads.push(
        client.feed(shop).then((result) => {
          if (!still()) return;
          const read = readAnswer(result, feedOf);
          if (!read.ok && read.why === "ended") over();
          setFeed(read.ok ? { state: "ok", value: read.value.posts } : failedOf(read));
          setFeedNext(read.ok ? read.value.next : null);
          if (read.ok) keep({ feed: { words: feedWords, posts: read.value.posts } });
        }),
      );
    }
    reads.push(readAsks(shop, mine));
    await Promise.all(reads);
  }, [client, workspace, owner, feedWords, keep, over, readAsks, readThreads]);

  // Read once for each workspace the session names; Retry reads again.
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(() => void load(), [client, workspace?.id, owner]);

  /** The conversation's earlier messages, when the person scrolls up or presses Show earlier messages. */
  const readEarlier = useCallback(async () => {
    // Not while a send is on its way: each ends by replacing the whole conversation, so one would erase the other's result.
    if (!workspace || companion.state !== "ok" || companion.value.done || older === "busy" || sending) return;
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
    keep({ companion: read.value.messages });
  }, [client, workspace, companion, older, sending, keep, over]);

  /** The feed's next older page. One at a time; a page that answers after a load, a workspace change or the screen going is
   *  dropped; posts already held are not added twice; and the hold stops at FEED_HOLD_MAX. A failure leaves the posts held
   *  as they were, with the cursor, so the same page is asked again by hand. */
  const readEarlierFeed = useCallback(async () => {
    if (!workspace || feed.state !== "ok" || feedNext === null || feedMore === "busy" || !feedWords) return;
    const mine = generation.current;
    const shop = workspace.id;
    endedOnce.current = false;
    setFeedMore("busy");
    const result = await client.feed(shop, feedNext);
    // The workspace is compared as well: it changes during render, before the load effect advances the generation.
    if (!live.current || mine !== generation.current || shop !== shopNow.current) return;
    const read = readAnswer(result, feedOf);
    if (!read.ok) {
      if (read.why === "ended") over();
      setFeedMore("failed");
      return;
    }
    const held = new Set(feed.value.map((p) => p.id));
    const posts = [...feed.value, ...read.value.posts.filter((p) => !held.has(p.id))].slice(0, FEED_HOLD_MAX);
    setFeedMore("idle");
    setFeed({ state: "ok", value: posts });
    // A page with nothing new, or the limit, ends the walk, so a cursor that only repeats cannot loop.
    setFeedNext(posts.length >= FEED_HOLD_MAX || posts.length === feed.value.length ? null : read.value.next);
    keep({ feed: { words: feedWords, posts } });
  }, [client, workspace, feed, feedNext, feedMore, feedWords, keep, over]);

  /** The owner's words to Manut, one at a time; the answer arrives with them. */
  const send = useCallback(async (text: string): Promise<boolean> => {
    if (!workspace || !owner || companion.state !== "ok" || sending || older === "busy") return false;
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
    keep({ companion: pager.messages });
    return true;
  }, [client, workspace, owner, companion, sending, older, keep, over]);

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

  return { owner, threads, companion, feed, feedNext, feedMore, readEarlierFeed, asks, older, sending, sendError, outcomes, deciding, retry: load, retryThreads, retryAsks, readEarlier, send, decide };
}

export type WorkspaceReads = ReturnType<typeof useWorkspaceReads>;
