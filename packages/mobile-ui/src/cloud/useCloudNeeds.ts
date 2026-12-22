// Cloud approvals across the signed-in phone's workspaces (item 342c): one road for Home's Needs you card and the Manut
// tab's inline approval cards, through the shared cloud client and approval-core's settle-once rules.
//
// - Reads open and recently settled approvals across every ready workspace, keeping late responses from older loads or
//   previous sessions from touching state.
// - Answers strictly once per workspace, request and revision, only while online and only when approval-core permits the
//   person's role for that kind.
// - Hands only open asks of the primary workspace to the phone's sealed offline copy (`keepRead`), with their words and
//   ask flag only (never option ids, revisions or recipients) and guarded by the erasure generation captured before the read.
import type { OptionEffect } from "@manut/approval-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { keepRead, offlineErasures, onOfflineErased, viewOf, type OfflineStore } from "../offline/model";
import type { AppStrings } from "../strings/app";
import { outcomeWords, type Tone } from "./AskCard";
import { askId, isAsk, outcomeSettles, readListing, type Outcome, type ShopApproval } from "./asks";
import type { CloudClient, CloudWorkspace } from "./client";
import type { WebAnswer } from "./companion";
import { cloudNeedsApi, decideAsk, isOver, mayAnswer, readInFull, readNeeds, recheckAskBeforeAnswer, type Ask, type NeedsRead, type RecheckResult } from "./needs";
import { offlineReadOf, workspaceOf, type KeepWords } from "./useWorkspaceReads";

/** An answer kept in memory for the person's own decision, keyed by workspace and ask revision. */
export type CloudAnswered = { ask: Ask; outcome: Outcome; tone: Tone; text: string; settled?: boolean };

/** Maximum settled-revision watermarks kept in memory across workspaces (CodeRabbit bounded cache rule). */
const MAX_SETTLED_WATERMARKS = 200;

/** Workspace-scoped key for an approval revision so two workspaces with the same request id never collide. */
export const scopedAskKey = (ask: Ask): string => `${ask.shop.id}/${askId(ask.approval)}`;

/** The workspace and request id of a scoped key, without its revision, so two revisions of one request match. */
const requestOf = (key: string): string => key.slice(0, key.lastIndexOf("@"));

/** Workspace and request id key without revision, used for settled-revision watermarks. */
const requestScopeKey = (shopId: string, requestId: string): string => `${shopId}/${requestId}`;

/** Records the highest settled revision for `scopeKey` with oldest-first eviction at `MAX_SETTLED_WATERMARKS`. */
function recordSettledWatermark(map: Map<string, number>, scopeKey: string, revision: number): void {
  const prev = map.get(scopeKey);
  if (prev !== undefined && prev >= revision) return;
  map.delete(scopeKey);
  map.set(scopeKey, revision);
  while (map.size > MAX_SETTLED_WATERMARKS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

/** True only when `outcome` means this revision itself is over (not a role refusal like `not_permitted`, where a helper
 *  must still see the open ask so they can pass it on to the workspace owner). */
function isRevisionOver(outcome: Outcome): boolean {
  return (
    outcome.kind === "decided" ||
    outcome.kind === "already" ||
    outcome.kind === "changed" ||
    outcome.kind === "superseded" ||
    outcome.kind === "expired" ||
    outcome.kind === "gone"
  );
}

/** Retires finished cards after one complete read where their ask is no longer listed, while keeping delivery warnings,
 *  errors and in-progress deliveries until the session ends (matching `/app/`'s `reconcileAnswered`). */
function reconcileAnswered(current: Map<string, CloudAnswered>, listed: Set<string>): Map<string, CloudAnswered> {
  const next = new Map<string, CloudAnswered>();
  for (const [key, one] of current) {
    const delivering =
      one.outcome.kind === "decided" &&
      one.outcome.approved &&
      one.outcome.action !== "confirmed" &&
      one.outcome.action !== "failed" &&
      one.outcome.action !== "unknown";
    if (listed.has(key) || delivering || one.tone === "warn" || one.tone === "err") next.set(key, one);
    else if (!one.settled) next.set(key, { ...one, settled: true });
  }
  return next;
}

export interface CloudNeedsInput {
  client: CloudClient;
  /** Every workspace the signed-in person is in; empty while signed out. */
  workspaces: readonly CloudWorkspace[];
  /** Whether the device has a live connection: false locks answering and refuses any decision. */
  live: boolean;
  s: AppStrings;
  /** Asks the account to check the session once a read or decision finds it ended. */
  ended: (why?: "signed_out" | "session_ended") => void | Promise<boolean>;
  offline: OfflineStore | null | undefined;
  /** The active workspace whose sealed offline copy this phone keeps (defaults to primary when omitted). */
  offlineWorkspace?: CloudWorkspace | null;
  keepWords: KeepWords;
  reason: string;
  clock?: () => number;
}

export function useCloudNeeds({ client, workspaces, live, s, ended, offline, offlineWorkspace, keepWords, reason, clock = Date.now }: CloudNeedsInput) {
  // Stable key describing the workspace scope so switching workspaces hides the prior workspace's approvals immediately
  // while a refresh within the same scope keeps the current list visible.
  const wsKey = workspaces.map((w) => `${w.id}:${w.role}:${w.ready ? 1 : 0}:${w.you ?? ""}`).join("\n");
  const [needsState, setNeedsState] = useState<{ scope: string; read: NeedsRead } | null>(null);
  const needs = needsState !== null && needsState.scope === wsKey ? needsState.read : null;
  const [answered, setAnswered] = useState<Map<string, CloudAnswered>>(() => new Map());
  const [busy, setBusy] = useState<{ shop: string; ask: string; effect: OptionEffect } | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [readGeneration, setReadGeneration] = useState(0);

  const mounted = useRef(true);
  // Bounded map of `${shopId}/${requestId}` -> highest settled revision so a lagging open listing never resurrects an
  // approval already decided, expired, or superseded in this session (UX X03, #1127).
  const settledWatermarks = useRef<Map<string, number>>(new Map());
  // Unique token for the active decision attempt so a stale pre-sign-out completion can never release a newer attempt's lock.
  const inFlight = useRef<symbol | null>(null);
  // The workspace the active decision belongs to, so a workspace that leaves the scope releases the lock it held.
  const inFlightShop = useRef<string | null>(null);
  // Automatic re-reads allowed after an account check restored the session: one per read the person or scope started, so a
  // server that keeps ending the session cannot loop.
  const recoveries = useRef(0);
  const readRef = useRef<(auto?: boolean) => Promise<void>>(async () => {});
  // Asks whose answer came back unclear, by the read generation current when it did: no second answer is sent for one until a
  // read that began after it lists the request still open (the first answer may already be recorded).
  const unclearAt = useRef(new Map<string, number>());
  // Set when the phone came back online: one read that then fails offline is tried once more, so the thread does not stay
  // read-only while the phone reports online.
  const recoverOffline = useRef(false);
  // Generation counter for reads; late answers from older loads are dropped.
  const readSeq = useRef(0);
  // Generation counter for sessions; sign-out invalidates every in-flight read and decision.
  const sessionSeq = useRef(0);
  // Remembers which open request IDs actually committed to each store + scope so settled asks omitted from a later
  // listing can be tombstoned even across overlapping reads, and serializes reconciliations with in-flight puts.
  const savedAsksRef = useRef<WeakMap<OfflineStore, Map<string, Set<string>>>>(new WeakMap());
  const offlineQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastReadRef = useRef<{ seq: number; session: number; scopeKey: string; since: number } | null>(null);
  const onlineNow = useRef(live);
  onlineNow.current = live;
  const wsKeyNow = useRef(wsKey);
  wsKeyNow.current = wsKey;
  const workspacesNow = useRef(workspaces);
  workspacesNow.current = workspaces;
  const answeredNow = useRef(answered);
  answeredNow.current = answered;
  const endedRef = useRef(ended);
  endedRef.current = ended;
  const stringsRef = useRef(s);
  stringsRef.current = s;
  const keepWordsRef = useRef(keepWords);
  keepWordsRef.current = keepWords;
  const clockRef = useRef(clock);
  clockRef.current = clock;
  const offlineWorkspaceNow = useRef(offlineWorkspace);
  offlineWorkspaceNow.current = offlineWorkspace;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current = null;
      inFlightShop.current = null;
    };
  }, []);

  useEffect(() => {
    if (!offline) return;
    return onOfflineErased(offline, () => {
      savedAsksRef.current.delete(offline);
    });
  }, [offline]);

  const offlineScopeKey =
    offlineWorkspace === undefined ? "" : offlineWorkspace ? `${offlineWorkspace.id}:${offlineWorkspace.you ?? ""}` : "none";

  const keepOffline = useCallback(
    (next: Extract<NeedsRead, { ok: true }>, list: readonly CloudWorkspace[], seq: number, session: number, scopeKey: string, since: number) => {
      const target = offlineWorkspaceNow.current === undefined ? workspaceOf(list) : offlineWorkspaceNow.current;
      const scope = target?.you ? { person: target.you, workspace: target.id } : null;
      if (!offline || !target || !scope) return;
      const storeScopeKey = `${scope.person}\n${scope.workspace}`;
      const stillSameScope = () =>
        mounted.current &&
        seq === readSeq.current &&
        session === sessionSeq.current &&
        scopeKey === wsKeyNow.current &&
        (offlineWorkspaceNow.current === undefined || offlineWorkspaceNow.current?.id === target.id);
      const run = async () => {
        if (!stillSameScope() || offlineErasures(offline) !== since) return;
        const settled = new Set(next.settledIds);
        const targetAsks = next.asks
          .filter((one) => one.shop.id === target.id && !settled.has(`${one.shop.id}/${one.approval.record.request.id}`))
          .map((one) => one.approval);
        const openIds = new Set(targetAsks.map((a) => a.record.request.id));
        const settledAsks = new Set<string>();
        const prefix = `${target.id}/`;
        for (const key of next.settledIds) {
          if (key.startsWith(prefix)) {
            const reqId = key.slice(prefix.length);
            if (reqId && !openIds.has(reqId)) settledAsks.add(reqId);
          }
        }
        for (const entry of answeredNow.current.values()) {
          if (entry.ask.shop.id === target.id && outcomeSettles(entry.outcome)) {
            const reqId = entry.ask.approval.record.request.id;
            if (!openIds.has(reqId)) settledAsks.add(reqId);
          }
        }
        const complete = !next.problems.some((p) => p.shop.id === target.id) && next.unreadable === 0;
        let storeMap = savedAsksRef.current.get(offline);
        let prevSaved = storeMap?.get(storeScopeKey);
        if (complete && prevSaved === undefined) {
          // After an app restart, seed `prevSaved` from the stored approval entries for this scope so asks settled
          // while closed are tombstoned without touching chat or regular feed entries.
          const st = await offline.status().catch(() => null);
          if (!stillSameScope() || offlineErasures(offline) !== since) return;
          if (st?.ok && st.value.on) {
            const existing = await offline.read(reason, scope).catch(() => null);
            if (!stillSameScope() || offlineErasures(offline) !== since) return;
            if (existing?.ok) {
              const diskIds = new Set<string>();
              if (existing.value) {
                for (const item of viewOf(existing.value).feed) {
                  if (item.ask && item.id.startsWith("ask/")) diskIds.add(item.id.slice("ask/".length));
                }
              }
              prevSaved = diskIds;
              if (!storeMap) savedAsksRef.current.set(offline, (storeMap = new Map()));
              storeMap.set(storeScopeKey, diskIds);
            }
          }
        }
        if (complete && prevSaved) {
          for (const reqId of prevSaved) {
            if (!openIds.has(reqId)) settledAsks.add(reqId);
          }
        }
        const kept = await keepRead(
          offline,
          scope,
          offlineReadOf(keepWordsRef.current, { asks: targetAsks, settledAsks: [...settledAsks] }),
          clockRef.current(),
          reason,
          since,
          stillSameScope,
        ).catch(() => false);
        // Track committed writes by store and scope even if a newer read arrived mid-put, as long as no erase intervened.
        if (!kept || offlineErasures(offline) !== since) return;
        storeMap = savedAsksRef.current.get(offline);
        if (!storeMap) savedAsksRef.current.set(offline, (storeMap = new Map()));
        if (complete) {
          storeMap.set(storeScopeKey, openIds);
        } else {
          // Preserve previously saved IDs when the listing is incomplete, dropping only IDs explicitly settled now.
          const retained = new Set(storeMap.get(storeScopeKey));
          for (const reqId of settledAsks) retained.delete(reqId);
          for (const reqId of openIds) retained.add(reqId);
          storeMap.set(storeScopeKey, retained);
        }
      };
      const queued = offlineQueueRef.current.then(run, run);
      offlineQueueRef.current = queued;
    },
    [offline, reason],
  );

  const read = useCallback(async (auto = false): Promise<void> => {
    if (!auto) recoveries.current = 1;
    const list = workspacesNow.current;
    const scopeKey = wsKeyNow.current;
    if (list.length === 0 || scopeKey === "") return;
    const seq = ++readSeq.current;
    const session = sessionSeq.current;
    const since = offline ? offlineErasures(offline) : 0;
    const stillActive = () =>
      mounted.current && seq === readSeq.current && session === sessionSeq.current && scopeKey === wsKeyNow.current;
    // One more read when this one, begun around a reconnect, failed offline although the phone says it is online.
    const recoverAfterOffline = () => {
      if (!recoverOffline.current || !onlineNow.current) return;
      recoverOffline.current = false;
      void readRef.current(true);
    };
    const api = cloudNeedsApi(client, {
      reopen: false,
      // Only let the current read notify the account check so a superseded read's 401 never triggers after a switch.
      onSessionEnded: (why) => {
        if (!stillActive()) return;
        const check = endedRef.current(why);
        if (!check || typeof check.then !== "function" || why === "signed_out") return;
        // A confirmed recovery reads again for the same scope, so the approvals the refused read left out come back; a
        // sign-out, an unreachable check or a newer read leaves things as they are.
        void check.then((signedIn) => {
          if (!signedIn || recoveries.current <= 0) return;
          if (!mounted.current || session !== sessionSeq.current || scopeKey !== wsKeyNow.current || seq !== readSeq.current) return;
          recoveries.current -= 1;
          void readRef.current(true);
        });
      },
    });
    let next: NeedsRead;
    try {
      next = await readNeeds(api, list);
    } catch {
      if (!stillActive()) return;
      setNeedsState({ scope: scopeKey, read: { ok: false, why: "offline" } });
      recoverAfterOffline();
      return;
    }
    if (!stillActive()) return;
    if (!next.ok) {
      setNeedsState({ scope: scopeKey, read: next });
      if (next.why === "signed_out") void endedRef.current("signed_out");
      if (next.why === "offline") recoverAfterOffline();
      return;
    }
    // The settled set is built from every recent listing before the display cut, and it serves the offline copy too, which
    // must not keep a request that settled as one still waiting (CodeRabbit on #759, rule 3).
    const settled = new Set(next.settledIds);
    const cleared: string[] = [];
    let effectiveNext = next;
    if (unclearAt.current.size > 0) {
      const open = new Map(next.asks.map((one) => [scopedAskKey(one), one.shop.id] as const));
      const recentRead = new Set(next.recentRead);
      const candidates = new Map<string, Set<string>>();
      for (const [key, after] of unclearAt.current) {
        const shopId = open.get(key);
        if (seq > after && shopId !== undefined && recentRead.has(shopId) && !settled.has(requestOf(key))) {
          let set = candidates.get(shopId);
          if (!set) candidates.set(shopId, (set = new Set()));
          set.add(key);
        }
      }
      if (candidates.size > 0) {
        // Confirm each candidate against a fresh post-recent open listing so a settled request omitted by a bounded
        // recent listing never drops its unclear hold, and carry confirmed open lists into state and offline writes.
        let sawSignedOut = false;
        const confirmedOpen = new Map<string, { shop: CloudWorkspace; approvals: ShopApproval[]; unreadable: number }>();
        await Promise.all(
          [...candidates.entries()].map(async ([shopId, keys]) => {
            let ans: WebAnswer;
            try {
              ans = await api.approvals(shopId, "open");
            } catch {
              return;
            }
            const ansBody =
              typeof ans.body === "object" && ans.body !== null && !Array.isArray(ans.body)
                ? (ans.body as Record<string, unknown>)
                : null;
            if (ans.status === 401 && ansBody?.error === "signed_out") {
              sawSignedOut = true;
              return;
            }
            const listing = readListing(ans);
            if (!listing.ok) return;
            const shop = list.find((w) => w.id === shopId);
            if (shop) confirmedOpen.set(shopId, { shop, approvals: listing.approvals.filter(isAsk), unreadable: listing.unreadable.length });
            const liveKeys = new Set(
              listing.approvals
                .filter((a) => a.standing.state === "open")
                .map((a) => `${shopId}/${askId(a)}`),
            );
            for (const key of keys) {
              if (liveKeys.has(key)) cleared.push(key);
            }
          }),
        );
        if (!stillActive()) return;
        if (sawSignedOut) {
          setNeedsState({ scope: scopeKey, read: { ok: false, why: "signed_out" } });
          void endedRef.current("signed_out");
          return;
        }
        if (confirmedOpen.size > 0) {
          const asks: Ask[] = next.asks.filter((one) => !confirmedOpen.has(one.shop.id));
          let unreadable = next.unreadable;
          for (const entry of confirmedOpen.values()) {
            for (const approval of entry.approvals) asks.push({ shop: entry.shop, approval });
            if (entry.unreadable > 0) unreadable = Math.max(unreadable, entry.unreadable);
          }
          asks.sort(
            (a, b) =>
              a.approval.record.request.createdAt - b.approval.record.request.createdAt ||
              (a.approval.record.request.id < b.approval.record.request.id
                ? -1
                : a.approval.record.request.id > b.approval.record.request.id
                  ? 1
                  : 0),
          );
          effectiveNext = { ...next, asks, unreadable };
        }
      }
    }
    recoverOffline.current = false;
    // Update settled-revision watermarks from fresh recent listings so lagging open listings never resurrect settled asks.
    for (const entry of effectiveNext.recent) {
      recordSettledWatermark(
        settledWatermarks.current,
        requestScopeKey(entry.shop.id, entry.approval.record.request.id),
        entry.approval.record.request.revision,
      );
    }
    const filteredAsks = effectiveNext.asks.filter((one) => {
      const wm = settledWatermarks.current.get(requestScopeKey(one.shop.id, one.approval.record.request.id));
      return wm === undefined || one.approval.record.request.revision > wm;
    });
    if (filteredAsks.length !== effectiveNext.asks.length) {
      effectiveNext = { ...effectiveNext, asks: filteredAsks };
    }
    lastReadRef.current = { seq, session, scopeKey, since };
    setNeedsState({ scope: scopeKey, read: effectiveNext });
    setLastSyncedAt(clockRef.current());
    setReadGeneration(seq);
    // Converge previously unclear transport attempts once a fresh recent listing reports the recorded approval decision (#1153).
    // GET /v1/approvals?state=recent returns approval-core record + standing only and carries NO provider delivery state,
    // so never inflate unclear or unknown approvals into action: "confirmed" from recent listings alone.
    if (effectiveNext.recent.length > 0) {
      const recentByScope = new Map(
        effectiveNext.recent.map((entry) => [requestScopeKey(entry.shop.id, entry.approval.record.request.id), entry] as const),
      );
      setAnswered((current) => {
        let changed = false;
        const nextMap = new Map(current);
        for (const [key, entry] of current) {
          if (entry.outcome.kind !== "unclear") continue;
          const reqScope = requestScopeKey(entry.ask.shop.id, entry.ask.approval.record.request.id);
          const recentEntry = recentByScope.get(reqScope);
          if (!recentEntry || recentEntry.approval.standing.state !== "decided") continue;
          const decision = recentEntry.approval.standing.decision;
          const approved = recentEntry.approval.record.request.options.some(
            (opt) => opt.id === decision.optionId && opt.effect === "approve",
          );
          const convergedOutcome: Outcome = approved
            ? { kind: "decided", approved: true, action: "unknown" }
            : { kind: "decided", approved: false, action: null };
          const words = outcomeWords(stringsRef.current, convergedOutcome, recentEntry, clockRef.current(), false);
          nextMap.set(key, { ask: recentEntry, outcome: convergedOutcome, ...words });
          unclearAt.current.delete(key);
          changed = true;
        }
        return changed ? nextMap : current;
      });
    }
    if (cleared.length > 0) {
      for (const key of cleared) unclearAt.current.delete(key);
      setAnswered((current) => {
        const kept = new Map(current);
        for (const key of cleared) if (kept.get(key)?.outcome.kind === "unclear") kept.delete(key);
        return kept;
      });
    }
    if (readInFull(effectiveNext)) {
      const listed = new Set(effectiveNext.asks.map(scopedAskKey));
      setAnswered((current) => reconcileAnswered(current, listed));
    }
    // Keep only open asks of the active offline workspace in its AAD-bound offline copy, and reconcile settled asks.
    keepOffline(effectiveNext, list, seq, session, scopeKey, since);
  }, [client, offline, keepOffline]);
  readRef.current = read;

  useEffect(() => {
    if (wsKey === "") {
      readSeq.current += 1;
      sessionSeq.current += 1;
      inFlight.current = null;
      inFlightShop.current = null;
      unclearAt.current.clear();
      settledWatermarks.current.clear();
      savedAsksRef.current = new WeakMap();
      lastReadRef.current = null;
      recoverOffline.current = false;
      setNeedsState(null);
      setAnswered(new Map());
      setBusy(null);
      setLastSyncedAt(null);
      return;
    }
    // Drop answers and settled watermarks for workspaces the person is no longer in so removed scopes never linger.
    const ids = new Set(workspacesNow.current.map((w) => w.id));
    for (const wmKey of [...settledWatermarks.current.keys()]) {
      const shopId = wmKey.slice(0, wmKey.indexOf("/"));
      if (!ids.has(shopId)) settledWatermarks.current.delete(wmKey);
    }
    // A decision in flight for a workspace that has left the scope must not keep the lock against the next workspace's asks;
    // its own completion still cannot release a newer token (the check in `finally`).
    if (inFlightShop.current !== null && !ids.has(inFlightShop.current)) {
      inFlight.current = null;
      inFlightShop.current = null;
      setBusy(null);
    }
    setAnswered((current) => {
      let changed = false;
      const kept = new Map<string, CloudAnswered>();
      for (const [key, entry] of current) {
        if (ids.has(entry.ask.shop.id)) kept.set(key, entry);
        else changed = true;
      }
      return changed ? kept : current;
    });
    void read();
  }, [client, wsKey, read]);

  // Recover automatically after returning online from an offline read failure without polling on server errors.
  const needsNow = useRef(needs);
  needsNow.current = needs;
  const prevOfflineScope = useRef(offlineScopeKey);
  useEffect(() => {
    if (prevOfflineScope.current === offlineScopeKey) return;
    prevOfflineScope.current = offlineScopeKey;
    if (wsKey === "") return;
    const cur = needsNow.current;
    const meta = lastReadRef.current;
    const currentSince = offline ? offlineErasures(offline) : 0;
    if (cur?.ok && meta && meta.session === sessionSeq.current && meta.scopeKey === wsKey) {
      if (meta.since !== currentSince) {
        if (onlineNow.current) void readRef.current();
        return;
      }
      const target = offlineWorkspaceNow.current === undefined ? workspaceOf(workspacesNow.current) : offlineWorkspaceNow.current;
      if (target && cur.problems.some((p) => p.shop.id === target.id && p.why === "unavailable") && onlineNow.current) {
        void readRef.current();
      } else {
        keepOffline(cur, workspacesNow.current, readSeq.current, sessionSeq.current, wsKey, meta.since);
      }
    } else if (cur !== null && !cur.ok && onlineNow.current) {
      void readRef.current();
    }
  }, [wsKey, offlineScopeKey, offline, keepOffline]);
  useEffect(() => {
    const current = needsNow.current;
    if (!live) {
      recoverOffline.current = false;
      return;
    }
    if (wsKey === "") return;
    recoverOffline.current = true;
    if (current !== null && !current.ok && current.why === "offline") {
      void read();
    }
  }, [live, wsKey, read]);

  // Re-check active revisions and current workspace permissions whenever the mobile surface returns to the foreground.
  useEffect(() => {
    if (!live || wsKey === "" || typeof document === "undefined") return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && onlineNow.current && wsKeyNow.current !== "") {
        void readRef.current(true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [live, wsKey]);

  const answer = useCallback(
    async (ask: Ask, effect: OptionEffect): Promise<void> => {
      if (inFlight.current !== null || !onlineNow.current) return;
      if (!mayAnswer(ask)) return;
      const key = scopedAskKey(ask);
      const reqId = ask.approval.record.request.id;
      const reqRev = ask.approval.record.request.revision;
      const scopeReqKey = requestScopeKey(ask.shop.id, reqId);
      // Settle strictly once: an ask already settled in memory or at/below the settled revision watermark is never dispatched again.
      if (outcomeSettles(answeredNow.current.get(key)?.outcome)) return;
      const wm = settledWatermarks.current.get(scopeReqKey);
      if (wm !== undefined && reqRev <= wm) return;
      // An answer that came back unclear may be recorded already: nothing more is sent until a read shows the ask still open.
      if (answeredNow.current.get(key)?.outcome.kind === "unclear" || unclearAt.current.has(key)) return;
      // Verify current workspace membership, readiness, role, and account identity before dispatching.
      const liveShop = workspacesNow.current.find(
        (w) => w.id === ask.shop.id && w.ready && w.role === ask.shop.role && w.you === ask.shop.you,
      );
      if (!liveShop) return;
      // If the latest read already observed a newer active revision for this request, refuse locally without dispatching stale revision.
      const currentNeeds = needsNow.current;
      if (currentNeeds?.ok) {
        const latestOpen = currentNeeds.asks.find((one) => one.shop.id === ask.shop.id && one.approval.record.request.id === reqId);
        if (latestOpen && latestOpen.approval.record.request.revision !== reqRev) {
          const changedOutcome: Outcome = { kind: "changed" };
          const words = outcomeWords(stringsRef.current, changedOutcome, ask, clockRef.current(), false);
          setAnswered((current) => new Map(current).set(key, { ask, outcome: changedOutcome, ...words }));
          return;
        }
        if (currentNeeds.settledIds.includes(scopeReqKey) && !latestOpen) {
          recordSettledWatermark(settledWatermarks.current, scopeReqKey, reqRev);
          return;
        }
      }
      const token = Symbol("decision");
      inFlight.current = token;
      inFlightShop.current = ask.shop.id;
      const session = sessionSeq.current;
      const id = askId(ask.approval);
      const stillCurrent = () =>
        mounted.current &&
        // The phone may go offline while the session is being opened again: then the answer is not sent a second time.
        onlineNow.current &&
        // A lock released meanwhile (the scope left and came back) means this attempt is no longer the person's tap.
        inFlight.current === token &&
        session === sessionSeq.current &&
        workspacesNow.current.some(
          (w) => w.id === ask.shop.id && w.ready && w.role === ask.shop.role && w.you === ask.shop.you,
        );
      setBusy({ shop: ask.shop.id, ask: id, effect });
      let signedOut = false;
      let outcome: Outcome;
      try {
        outcome = await decideAsk(
          cloudNeedsApi(client, {
            reopen: true,
            onSessionEnded: (why) => {
              if (why === "signed_out") signedOut = true;
            },
          }),
          ask,
          effect,
          stillCurrent,
        );
        if (!mounted.current || session !== sessionSeq.current) return;
        // The lock was released while this waited: its result must not overwrite a newer attempt's outcome, and what the
        // workspace holds is read again, since the answer may have gone.
        if (inFlight.current !== token) {
          void readRef.current();
          return;
        }
        if (!workspacesNow.current.some((w) => w.id === ask.shop.id && w.role === ask.shop.role && w.you === ask.shop.you)) return;
        if (outcome.kind === "unclear") unclearAt.current.set(key, readSeq.current);
        if (isRevisionOver(outcome)) {
          recordSettledWatermark(settledWatermarks.current, scopeReqKey, reqRev);
        }
        const words = outcomeWords(stringsRef.current, outcome, ask, clockRef.current(), false);
        setAnswered((current) => new Map(current).set(key, { ask, outcome, ...words }));
      } finally {
        // Release only the lock this attempt took; a newer decision after sign-out/re-sign-in may own it now.
        if (inFlight.current === token) {
          inFlight.current = null;
          inFlightShop.current = null;
          if (mounted.current) setBusy(null);
        }
      }
      if (!mounted.current || session !== sessionSeq.current) return;
      if (signedOut || outcome.kind === "left" || outcome.kind === "session_ended") {
        void endedRef.current(signedOut ? "signed_out" : "session_ended");
        return;
      }
      if (isOver(outcome) || outcome.kind === "unclear") await read();
    },
    [client, read],
  );

  // Explicit on-demand recheck of an ask's active revision, workspace scope, and permission before answering (UX X03, #1127).
  const recheck = useCallback(
    async (ask: Ask): Promise<RecheckResult> => {
      const session = sessionSeq.current;
      const scopeKey = wsKeyNow.current;
      const api = cloudNeedsApi(client, { reopen: false });
      return recheckAskBeforeAnswer(api, ask, {
        online: onlineNow.current,
        workspaces: workspacesNow.current,
        stillCurrent: () => mounted.current && session === sessionSeq.current && scopeKey === wsKeyNow.current,
      });
    },
    [client],
  );

  // Read-only reconciliation of an existing uncertain/unknown approval operation (item #1153, UX B02).
  // Re-reads open and recent approvals without ever issuing a second decide call or queueing offline.
  const checkStatus = useCallback(
    async (_ask: Ask): Promise<void> => {
      if (!onlineNow.current) return;
      await readRef.current();
    },
    [],
  );

  // Try again. A workspace whose session could not be opened is skipped by a plain read, so with one in the result the
  // account check runs first: it reopens workspace readiness (a changed list re-reads by itself) and then this reads
  // again. A listings-only read stays the answer for a transient failure in a ready workspace (CodeRabbit on #759).
  const retry = useCallback(async (): Promise<void> => {
    const held = needsNow.current;
    const unready = held?.ok === true && held.problems.some((one) => one.why === "unavailable" && !one.shop.ready);
    if (unready) {
      const session = sessionSeq.current;
      await endedRef.current();
      if (!mounted.current || session !== sessionSeq.current) return;
    }
    await readRef.current();
  }, []);
  return { needs, answered, busy, lastSyncedAt, readGeneration, retry, answer, recheck, checkStatus };
}

export interface CloudNeedsState {
  readonly needs: NeedsRead | null;
  readonly answered: Map<string, CloudAnswered>;
  readonly busy: { shop: string; ask: string; effect: OptionEffect } | null;
  readonly lastSyncedAt?: number | null;
  readonly readGeneration?: number;
  readonly retry: () => Promise<void>;
  readonly answer: (ask: Ask, effect: OptionEffect) => Promise<void>;
  readonly recheck?: (ask: Ask) => Promise<RecheckResult>;
  readonly checkStatus?: (ask: Ask) => Promise<void>;
}
