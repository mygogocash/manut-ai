// Session-local revision-bound visual and code review notes (UX E04, #1118):
// - Anchors preview picks and diff line notes to the revision (`anchorRev`) where they were captured.
// - Builds a single unsent batch preview showing destination, scope refusals, and individual notes
//   so one deliberate send produces one local lane message with zero public PR comments.
// - Reconciles notes against newer revisions to detect shifted lines, deleted files, or moved visual
//   elements while keeping moved/missing anchors unresolved until a human explicitly confirms or resolves them.
import { useSyncExternalStore } from "react";
import { draftGen, onDraftGen } from "../app/draftScope";
import { rowsOf } from "../chat/activity/diffLayout";
import {
  atText,
  dropCarried,
  getCarried,
  noteBlock,
  scopeRefusal,
  setCarried,
  type AnchorStatus,
  type NoteAt,
  type NoteChip,
  type Scope,
  type VisualAnchor,
} from "../chat/box/carry";
import { changes } from "../lib/changes";
import type { DiffFile } from "../lib/protocol";
import type { DesignPick } from "./designPick";

export type { AnchorStatus, VisualAnchor };

export type ReviewNoteKind = "code" | "visual";

export interface ReviewNote {
  id: string;
  chatKey: string;
  kind: ReviewNoteKind;
  quote: string;
  more: number;
  note: string;
  scope: Scope;
  at?: NoteAt;
  visualAnchor?: VisualAnchor;
  /** Revision where the confirmed anchor was captured or confirmed. */
  anchorRev: string;
  /** Latest revision this note has been reconciled against. */
  currentRev: string;
  anchorStatus: AnchorStatus;
  /** Proposed shifted code range when anchorStatus === "moved"; never auto-applied. */
  suggestedAt?: NoteAt;
  /** Proposed shifted visual element when anchorStatus === "moved"; never auto-applied. */
  suggestedVisual?: VisualAnchor;
  /** False while queued in the unsent batch; true after deliberate local send so later revisions reopen it. */
  sent: boolean;
  /** Explicitly resolved by human confirmation or resolution; stale/moved notes stay false. */
  resolved: boolean;
  createdAt: number;
}

export interface RevisionFileSnapshot {
  path: string;
  /** 1-indexed source lines of the file at this revision (index 0 is line 1). */
  lines: readonly string[];
  deleted?: boolean;
}

export interface VisualElementSnapshot {
  tag: string;
  component: string | null;
  selector?: string;
  text?: string;
}

export interface RevisionSnapshot {
  rev: string;
  files?: readonly RevisionFileSnapshot[];
  visuals?: readonly VisualElementSnapshot[];
}

export interface RefusedReviewNote {
  note: ReviewNote;
  reason: "shop" | "account";
}

export interface ReviewBatchPreview {
  chatKey: string;
  targetLabel: string;
  currentRev: string;
  /** Unsent notes allowed by the current target scope that will be sent together in one batch. */
  included: readonly ReviewNote[];
  /** Unsent notes excluded because workspace or account scope changed. */
  refused: readonly RefusedReviewNote[];
  /** Notes (sent or unsent) that still need reviewer attention because they are moved, missing, or unresolved. */
  unresolved: readonly ReviewNote[];
  /** Count of unresolved notes whose anchor moved or went missing. */
  staleCount: number;
  /** Combined single-batch message payload; empty when `included` is empty. */
  payload: string;
  /** Hard invariant: sending a review batch never posts a public PR comment. */
  publicPrComment: false;
}

export interface BatchSendResult {
  ok: boolean;
  reason?: "empty" | "scope" | "busy" | "send_failed";
  sentCount: number;
  publicPrComment: false;
}

/** Derive a deterministic, redacted visual anchor selector from a validated DesignPick. */
export function visualAnchorFromPick(pick: DesignPick): VisualAnchor {
  const attrs = pick.attributes;
  let selector = pick.tag;
  if (attrs.id) selector = `#${attrs.id}`;
  else if (attrs["data-testid"]) selector = `[data-testid="${attrs["data-testid"]}"]`;
  else if (attrs.name) selector = `${pick.tag}[name="${attrs.name}"]`;
  else if (attrs.role && attrs["aria-label"]) selector = `${pick.tag}[role="${attrs.role}"][aria-label="${attrs["aria-label"]}"]`;
  else if (attrs.class) {
    const first = attrs.class.trim().split(/\s+/)[0];
    if (first) selector = `${pick.tag}.${first}`;
  }
  const text = pick.text.trim() || undefined;
  return {
    tag: pick.tag,
    component: pick.component,
    selector,
    ...(text ? { text } : {}),
  };
}

/** Human-readable label for a visual anchor. */
export function visualAnchorLabel(anchor: VisualAnchor): string {
  const parts = [anchor.selector || anchor.tag];
  if (anchor.component) parts.push(`(${anchor.component})`);
  if (anchor.text) parts.push(`"${anchor.text}"`);
  return parts.join(" ");
}

/** Build a RevisionSnapshot from DiffFile entries currently drawn in the Diff pane. */
export function revisionSnapshotFromDiffFiles(rev: string, files: readonly DiffFile[]): RevisionSnapshot {
  const snapFiles: RevisionFileSnapshot[] = files.map((file) => {
    if (file.kind === "delete") return { path: file.path, lines: [], deleted: true };
    const rows = rowsOf(file.lines);
    const maxLine = rows.reduce((m, r) => (r.kind !== "del" && r.new && r.new > m ? r.new : m), 0);
    const lines = Array.from<string>({ length: maxLine }).fill("");
    for (const r of rows) {
      if (r.kind === "hunk" || r.kind === "del" || !r.new) continue;
      lines[r.new - 1] = r.text;
    }
    return { path: file.path, lines };
  });
  return { rev, files: snapFiles };
}

/** Strip leading unified-diff line markers (`+`, `-`, ` `) so quoted patch fragments match source lines cleanly. */
function quoteContentLines(quote: string): string[] {
  return quote
    .split("\n")
    .map((line) => (/^[+\- ]/.test(line) ? line.slice(1) : line))
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function matchesAt(fileLines: readonly string[], startZeroBased: number, targetLines: readonly string[]): boolean {
  if (startZeroBased < 0 || startZeroBased + targetLines.length > fileLines.length) return false;
  for (let i = 0; i < targetLines.length; i += 1) {
    if ((fileLines[startZeroBased + i] ?? "").trim() !== targetLines[i]) return false;
  }
  return true;
}

function findShiftedStart(fileLines: readonly string[], targetLines: readonly string[], originalStartZero: number): number | null {
  if (!targetLines.length) return null;
  let best: number | null = null;
  let bestDist = Infinity;
  for (let i = 0; i <= fileLines.length - targetLines.length; i += 1) {
    if (i === originalStartZero) continue;
    if (matchesAt(fileLines, i, targetLines)) {
      const dist = Math.abs(i - originalStartZero);
      if (dist < bestDist) {
        best = i;
        bestDist = dist;
      }
    }
  }
  return best;
}

/** Reconcile a single review note against a newer revision snapshot without ever silently mutating its confirmed anchor. */
export function reconcileNoteWithRevision(note: ReviewNote, snapshot: RevisionSnapshot): ReviewNote {
  if (snapshot.rev === note.currentRev) return note;

  if (note.kind === "code" && note.at && snapshot.files) {
    const file = snapshot.files.find((f) => f.path === note.at!.file);
    if (!file || file.deleted) {
      return {
        ...note,
        currentRev: snapshot.rev,
        anchorStatus: "missing",
        suggestedAt: undefined,
        resolved: false,
      };
    }
    const targetLines = quoteContentLines(note.quote);
    if (!targetLines.length) {
      return { ...note, currentRev: snapshot.rev, anchorStatus: "valid", suggestedAt: undefined };
    }
    const from = note.at.range?.from ?? 1;
    const origZero = Math.max(0, from - 1);
    if (matchesAt(file.lines, origZero, targetLines)) {
      return { ...note, currentRev: snapshot.rev, anchorStatus: "valid", suggestedAt: undefined };
    }
    const shifted = findShiftedStart(file.lines, targetLines, origZero);
    if (shifted !== null) {
      const newFrom = shifted + 1;
      const newTo = newFrom + targetLines.length - 1;
      return {
        ...note,
        currentRev: snapshot.rev,
        anchorStatus: "moved",
        suggestedAt: {
          file: note.at.file,
          range: { from: newFrom, to: newTo, side: note.at.range?.side ?? "new" },
        },
        resolved: false,
      };
    }
    return {
      ...note,
      currentRev: snapshot.rev,
      anchorStatus: "missing",
      suggestedAt: undefined,
      resolved: false,
    };
  }

  if (note.kind === "visual" && note.visualAnchor && snapshot.visuals) {
    const a = note.visualAnchor;
    const exact = snapshot.visuals.find(
      (v) =>
        v.tag === a.tag &&
        v.component === a.component &&
        (a.selector ? v.selector === a.selector : true) &&
        (a.text ? v.text === a.text : true),
    );
    if (exact) {
      return { ...note, currentRev: snapshot.rev, anchorStatus: "valid", suggestedVisual: undefined };
    }
    // Look for a shifted candidate matching component+tag, selector, or tag+text without silently applying it.
    const moved = snapshot.visuals.find(
      (v) =>
        (a.component && v.component === a.component && v.tag === a.tag) ||
        (a.selector && v.selector === a.selector && v.tag === a.tag) ||
        (a.text && v.text === a.text && v.tag === a.tag),
    );
    if (moved) {
      return {
        ...note,
        currentRev: snapshot.rev,
        anchorStatus: "moved",
        suggestedVisual: moved,
        resolved: false,
      };
    }
    return {
      ...note,
      currentRev: snapshot.rev,
      anchorStatus: "missing",
      suggestedVisual: undefined,
      resolved: false,
    };
  }

  return { ...note, currentRev: snapshot.rev };
}

/** Reconcile a list of review notes against a new revision snapshot. */
export function reconcileNotesForRevision(notes: readonly ReviewNote[], snapshot: RevisionSnapshot): ReviewNote[] {
  return notes.map((n) => reconcileNoteWithRevision(n, snapshot));
}

/** Format all included unsent review notes into ONE combined local message payload carrying each note's revision tag. */
export function formatReviewBatch(notes: readonly ReviewNote[], body = ""): string {
  const blocks = notes.map((n) => {
    const anchor = n.at ? atText(n.at) : n.visualAnchor ? visualAnchorLabel(n.visualAnchor) : "";
    const statusNote = n.anchorStatus === "valid" ? "" : ` [${n.anchorStatus}]`;
    const revLine = `> Revision: ${n.anchorRev}${anchor ? ` · ${anchor}` : ""}${statusNote}`;
    return `${revLine}\n${noteBlock(n)}`;
  });
  const typed = body.trim();
  return [...blocks, typed].filter(Boolean).join("\n\n");
}

/** Build the unsent batch preview and unresolved revision summary for a lane or chat. */
export function buildBatchPreview(
  notes: readonly ReviewNote[],
  chatKey: string,
  targetLabel: string,
  targetScope: Scope,
  currentRev?: string,
): ReviewBatchPreview {
  const included: ReviewNote[] = [];
  const refused: RefusedReviewNote[] = [];
  const unresolved: ReviewNote[] = [];

  for (const n of notes) {
    if (!n.sent) {
      const why = scopeRefusal(n.scope, targetScope);
      if (why) refused.push({ note: n, reason: why });
      else included.push(n);
    }
    if (!n.resolved && (n.sent || n.anchorStatus !== "valid")) {
      unresolved.push(n);
    }
  }

  const staleCount = notes.filter((n) => !n.resolved && n.anchorStatus !== "valid").length;
  const rev = currentRev ?? notes[notes.length - 1]?.currentRev ?? "local";
  return {
    chatKey,
    targetLabel,
    currentRev: rev,
    included,
    refused,
    unresolved,
    staleCount,
    payload: formatReviewBatch(included),
    publicPrComment: false,
  };
}

// ---- Session-local reactive store (in-memory only; zero disk or remote writes) -------------------------------------

/** Maximum distinct chats retained in the session-local review-note store (oldest chat evicted first). */
export const MAX_REVIEW_NOTE_CHATS = 32;
/** Maximum notes retained per chat in the session-local review-note store (oldest note evicted first). */
export const MAX_REVIEW_NOTES_PER_CHAT = 32;

const byChat = new Map<string, ReviewNote[]>();
const inFlight = new Set<string>();
const listeners = changes();
const NONE: readonly ReviewNote[] = Object.freeze([]);
let snapshots = new Map<string, readonly ReviewNote[]>();
/** Monotonic generation bumped on every reset/sign-out so mid-flight sends never write back after cleanup. */
let resetGen = 0;

function publish(): void {
  snapshots = new Map([...byChat].map(([k, list]) => [k, [...list] as readonly ReviewNote[]]));
  listeners.emitSnapshot();
}

function syncCarryChip(chatKey: string, updated: ReviewNote): void {
  const cur = getCarried(chatKey);
  let touched = false;
  const next = cur.map((chip) => {
    if (chip.kind !== "note" || chip.id !== updated.id) return chip;
    touched = true;
    return {
      ...chip,
      ...(updated.at ? { at: updated.at } : {}),
      anchorRev: updated.anchorRev,
      anchorStatus: updated.anchorStatus,
      ...(updated.visualAnchor ? { visualAnchor: updated.visualAnchor } : {}),
    };
  });
  if (touched) setCarried(chatKey, next);
}

/** Record a note chip into the session-local revision-bound review store for `chatKey`. */
export function recordReviewNote(
  chatKey: string,
  chip: NoteChip,
  opts: { kind?: ReviewNoteKind; rev?: string } = {},
): ReviewNote {
  const rev = (opts.rev ?? chip.anchorRev ?? "local").trim() || "local";
  const kind: ReviewNoteKind = opts.kind ?? (chip.visualAnchor ? "visual" : "code");
  const entry: ReviewNote = {
    id: chip.id,
    chatKey,
    kind,
    quote: chip.quote,
    more: chip.more,
    note: chip.note,
    scope: chip.scope,
    ...(chip.at ? { at: chip.at } : {}),
    ...(chip.visualAnchor ? { visualAnchor: chip.visualAnchor } : {}),
    anchorRev: rev,
    currentRev: rev,
    anchorStatus: chip.anchorStatus ?? "valid",
    sent: false,
    resolved: false,
    createdAt: Date.now(),
  };
  if (!byChat.has(chatKey) && byChat.size >= MAX_REVIEW_NOTE_CHATS) {
    const oldestKey = byChat.keys().next().value;
    if (oldestKey !== undefined) byChat.delete(oldestKey);
  }
  const existing = byChat.get(chatKey) ?? [];
  const filtered = existing.filter((n) => n.id !== entry.id);
  const bounded = filtered.length >= MAX_REVIEW_NOTES_PER_CHAT ? filtered.slice(-(MAX_REVIEW_NOTES_PER_CHAT - 1)) : filtered;
  byChat.set(chatKey, [...bounded, entry]);
  publish();
  return entry;
}

export const getReviewNotes = (chatKey: string): readonly ReviewNote[] => snapshots.get(chatKey) ?? NONE;

export function useReviewNotes(chatKey: string): readonly ReviewNote[] {
  return useSyncExternalStore(
    listeners.subscribe,
    () => getReviewNotes(chatKey),
    () => getReviewNotes(chatKey),
  );
}

/** Remove a single review note from both the session-local review store and the chat's carry chips. */
export function removeReviewNote(chatKey: string, noteId: string): void {
  const cur = byChat.get(chatKey);
  if (cur) {
    const next = cur.filter((n) => n.id !== noteId);
    if (next.length) byChat.set(chatKey, next);
    else byChat.delete(chatKey);
    publish();
  }
  dropCarried(chatKey, noteId);
}

/** Cancel the current unsent batch for `chatKey` without sending anything; already-sent unresolved notes stay visible. */
export function cancelReviewBatch(chatKey: string): void {
  const cur = byChat.get(chatKey);
  if (!cur) return;
  const unsentIds = new Set(cur.filter((n) => !n.sent).map((n) => n.id));
  const kept = cur.filter((n) => n.sent);
  if (kept.length) byChat.set(chatKey, kept);
  else byChat.delete(chatKey);
  publish();
  for (const id of unsentIds) dropCarried(chatKey, id);
}

/** Reconcile all session-local review notes for `chatKey` against a new revision snapshot. */
export function applyRevision(chatKey: string, snapshot: RevisionSnapshot): readonly ReviewNote[] {
  const cur = byChat.get(chatKey);
  if (!cur || !cur.length) return NONE;
  const next = reconcileNotesForRevision(cur, snapshot);
  byChat.set(chatKey, next);
  publish();
  for (const n of next) {
    if (!n.sent) syncCarryChip(chatKey, n);
  }
  return getReviewNotes(chatKey);
}

/** Explicit human confirmation for a moved anchor: updates the confirmed anchor to the suggested location and current rev. */
export function confirmMovedAnchor(chatKey: string, noteId: string): ReviewNote | null {
  const cur = byChat.get(chatKey);
  if (!cur) return null;
  let updated: ReviewNote | null = null;
  const next = cur.map((n) => {
    if (n.id !== noteId || n.anchorStatus !== "moved") return n;
    updated = {
      ...n,
      ...(n.suggestedAt ? { at: n.suggestedAt } : {}),
      ...(n.suggestedVisual ? { visualAnchor: n.suggestedVisual } : {}),
      anchorRev: n.currentRev,
      anchorStatus: "valid",
      suggestedAt: undefined,
      suggestedVisual: undefined,
    };
    return updated;
  });
  if (!updated) return null;
  byChat.set(chatKey, next);
  publish();
  syncCarryChip(chatKey, updated);
  return updated;
}

/** Explicitly mark a note resolved by human decision. */
export function resolveReviewNote(chatKey: string, noteId: string): ReviewNote | null {
  const cur = byChat.get(chatKey);
  if (!cur) return null;
  let updated: ReviewNote | null = null;
  const next = cur.map((n) => {
    if (n.id !== noteId) return n;
    updated = { ...n, resolved: true };
    return updated;
  });
  if (!updated) return null;
  byChat.set(chatKey, next);
  publish();
  return updated;
}

/** Send all scope-allowed unsent notes for `chatKey` as ONE deliberate local batch, never posting a public PR comment. */
export async function sendReviewBatch(
  chatKey: string,
  targetLabel: string,
  targetScope: Scope,
  deliver: (payload: string, included: readonly ReviewNote[]) => Promise<boolean> | boolean,
): Promise<BatchSendResult> {
  if (inFlight.has(chatKey)) {
    return { ok: false, reason: "busy", sentCount: 0, publicPrComment: false };
  }
  const notes = getReviewNotes(chatKey);
  const preview = buildBatchPreview(notes, chatKey, targetLabel, targetScope);
  if (!preview.included.length) {
    return {
      ok: false,
      reason: preview.refused.length ? "scope" : "empty",
      sentCount: 0,
      publicPrComment: false,
    };
  }

  const startDraftGen = draftGen();
  const startResetGen = resetGen;
  inFlight.add(chatKey);
  try {
    const delivered = await deliver(preview.payload, preview.included);
    // Drop post-await mutations if a deliberate sign-out or reset ran while delivery was in flight.
    if (draftGen() !== startDraftGen || resetGen !== startResetGen) {
      return { ok: false, reason: "send_failed", sentCount: 0, publicPrComment: false };
    }
    if (!delivered) {
      return { ok: false, reason: "send_failed", sentCount: 0, publicPrComment: false };
    }
    const sentIds = new Set(preview.included.map((n) => n.id));
    const latest = byChat.get(chatKey) ?? [];
    const next = latest.map((n) => (sentIds.has(n.id) ? { ...n, sent: true } : n));
    if (next.length) byChat.set(chatKey, next);
    publish();
    for (const id of sentIds) dropCarried(chatKey, id);
    return { ok: true, sentCount: sentIds.size, publicPrComment: false };
  } catch {
    return { ok: false, reason: "send_failed", sentCount: 0, publicPrComment: false };
  } finally {
    inFlight.delete(chatKey);
  }
}

/** Clear all session-local review notes (used by tests and deliberate sign-out). */
export function resetReviewNotes(): void {
  resetGen += 1;
  byChat.clear();
  inFlight.clear();
  publish();
}

// Clear private in-memory code quotes and review notes on every deliberate sign-out.
onDraftGen(resetReviewNotes);
