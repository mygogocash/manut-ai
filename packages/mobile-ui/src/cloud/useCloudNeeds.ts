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
import { keepRead, offlineErasures, type OfflineStore } from "../offline/model";
import type { AppStrings } from "../strings/app";
import { outcomeWords, type Tone } from "./AskCard";
import { askId, outcomeSettles, type Outcome } from "./asks";
import type { CloudClient, CloudWorkspace } from "./client";
import { cloudNeedsApi, decideAsk, isOver, mayAnswer, readInFull, readNeeds, type Ask, type NeedsRead } from "./needs";
import { offlineReadOf, workspaceOf, type KeepWords } from "./useWorkspaceReads";

/** An answer kept in memory for the person's own decision, keyed by workspace and ask revision. */
export type CloudAnswered = { ask: Ask; outcome: Outcome; tone: Tone; text: string; settled?: boolean };

/** Workspace-scoped key for an approval revision so two workspaces with the same request id never collide. */
export const scopedAskKey = (ask: Ask): string => `${ask.shop.id}/${askId(ask.approval)}`;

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
  /** Asks the account card to check the session once a read or decision finds it ended. */
  ended: () => void;
  offline: OfflineStore | null | undefined;
  keepWords: KeepWords;
  reason: string;
  clock?: () => number;
}

export function useCloudNeeds({ client, workspaces, live, s, ended, offline, keepWords, reason, clock = Date.now }: CloudNeedsInput) {
  const [needs, setNeeds] = useState<NeedsRead | null>(null);
  const [answered, setAnswered] = useState<Map<string, CloudAnswered>>(() => new Map());
  const [busy, setBusy] = useState<{ shop: string; ask: string; effect: OptionEffect } | null>(null);

  const mounted = useRef(true);
  // Prevents a second click in the same render tick from dispatching a concurrent decision.
  const inFlight = useRef(false);
  // Generation counter for reads; late answers from older loads are dropped.
  const readSeq = useRef(0);
  // Generation counter for sessions; sign-out invalidates every in-flight read and decision.
  const sessionSeq = useRef(0);
  const onlineNow = useRef(live);
  onlineNow.current = live;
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

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      inFlight.current = false;
    };
  }, []);

  // Stable key describing the workspace list so unrelated object identities do not trigger redundant reads.
  const wsKey = workspaces.map((w) => `${w.id}:${w.role}:${w.ready ? 1 : 0}:${w.you ?? ""}`).join("\n");

  const read = useCallback(async (): Promise<void> => {
    const list = workspacesNow.current;
    if (list.length === 0) return;
    const seq = ++readSeq.current;
    const session = sessionSeq.current;
    const since = offline ? offlineErasures(offline) : 0;
    const api = cloudNeedsApi(client, { reopen: false, onSessionEnded: () => endedRef.current() });
    let next: NeedsRead;
    try {
      next = await readNeeds(api, list);
    } catch {
      if (!mounted.current || seq !== readSeq.current || session !== sessionSeq.current) return;
      setNeeds({ ok: false, why: "offline" });
      return;
    }
    if (!mounted.current || seq !== readSeq.current || session !== sessionSeq.current) return;
    if (!next.ok) {
      setNeeds(next);
      if (next.why === "signed_out") endedRef.current();
      return;
    }
    setNeeds(next);
    if (readInFull(next)) {
      const listed = new Set(next.asks.map(scopedAskKey));
      setAnswered((current) => reconcileAnswered(current, listed));
    }
    // Keep only open asks of the primary workspace in its AAD-bound offline copy, stripped to words and ask flag.
    const primary = workspaceOf(list);
    const scope = primary?.you ? { person: primary.you, workspace: primary.id } : null;
    const primaryAsks = primary ? next.asks.filter((one) => one.shop.id === primary.id).map((one) => one.approval) : [];
    void keepRead(offline, scope, offlineReadOf(keepWordsRef.current, { asks: primaryAsks }), clockRef.current(), reason, since).catch(() => false);
  }, [client, offline, reason]);

  useEffect(() => {
    if (wsKey === "") {
      readSeq.current += 1;
      sessionSeq.current += 1;
      inFlight.current = false;
      setNeeds(null);
      setAnswered(new Map());
      setBusy(null);
      return;
    }
    // Drop answers for workspaces the person is no longer in so a removed workspace's cards never linger.
    const ids = new Set(workspacesNow.current.map((w) => w.id));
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
  useEffect(() => {
    const current = needsNow.current;
    if (live && wsKey !== "" && current !== null && !current.ok && current.why === "offline") {
      void read();
    }
  }, [live, wsKey, read]);

  const answer = useCallback(
    async (ask: Ask, effect: OptionEffect): Promise<void> => {
      if (inFlight.current || !onlineNow.current) return;
      if (!mayAnswer(ask)) return;
      const key = scopedAskKey(ask);
      // Settle strictly once: an ask already settled in memory is never dispatched a second time.
      if (outcomeSettles(answeredNow.current.get(key)?.outcome)) return;
      if (!workspacesNow.current.some((w) => w.id === ask.shop.id && w.ready)) return;
      inFlight.current = true;
      const session = sessionSeq.current;
      const id = askId(ask.approval);
      setBusy({ shop: ask.shop.id, ask: id, effect });
      let outcome: Outcome;
      try {
        outcome = await decideAsk(cloudNeedsApi(client, { reopen: true }), ask, effect);
        if (!mounted.current || session !== sessionSeq.current) return;
        if (!workspacesNow.current.some((w) => w.id === ask.shop.id)) return;
        const words = outcomeWords(stringsRef.current, outcome, ask, clockRef.current(), false);
        setAnswered((current) => new Map(current).set(key, { ask, outcome, ...words }));
      } finally {
        inFlight.current = false;
        if (mounted.current) setBusy(null);
      }
      if (!mounted.current || session !== sessionSeq.current) return;
      if (outcome.kind === "left" || outcome.kind === "session_ended") {
        endedRef.current();
        return;
      }
      if (isOver(outcome) || outcome.kind === "unclear") await read();
    },
    [client, read],
  );

  return { needs, answered, busy, retry: read, answer };
}

export type CloudNeedsState = ReturnType<typeof useCloudNeeds>;
