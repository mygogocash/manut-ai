// These are presentation contracts, never application state or authority to execute an action.
export const PROTOCOL_VERSION = 1;
/** The option of a question (an ask whose `askKind` is "clarification") that takes the person's own words in `text` (item 265). Every other
 *  option of a question is one of the agent's choices, named by an id main gave it, and carries no words. */
export const OWN_WORDS = "other";
export const LIMITS = Object.freeze({
  snapshotBytes: 256 * 1024,
  intentBytes: 128 * 1024,
  receiptBytes: 2048,
  idBytes: 128,
  labelBytes: 1024,
  textBytes: 32 * 1024,
  draftBytes: 64 * 1024,
  askBytes: 64 * 1024,
  fileChunkBytes: 64 * 1024,
  terminalBatchBytes: 32 * 1024,
  viewBytes: 16 * 1024 * 1024,
  items: 100,
  options: 16,
  questions: 16,
  dimension: 1000,
  depth: 12,
  fields: 16,
  arrayItems: 128,
  nodes: 4096,
  queuedIntents: 32,
  queuedBytes: 512 * 1024,
  retainedReceipts: 128,
  retainedBytes: 1024 * 1024,
  startWindowMs: 30_000,
});

export type LaneTarget = { readonly kind: "lane"; readonly laneId: string };
/** A terminal is a TERMINALS session's (named by the sessions store's id, a string) or a pane of the bottom panel (named by the tab's key
 *  and the pane's id, two numbers). The kinds are never compared with one another: a session `"1"` and the panel's pane 1 are different
 *  terminals (`sameTarget`), and so are tab 3's pane 3 and tab 1's pane 3 (item 163k). */
export type TerminalTarget =
  | { readonly kind: "session-terminal"; readonly sessionId: string }
  | { readonly kind: "panel-pane"; readonly tabId: number; readonly paneId: number };
export type Target = LaneTarget | TerminalTarget;

export interface Generation {
  readonly version: typeof PROTOCOL_VERSION;
  readonly ownerEpoch: number;
  readonly scopeGeneration: number;
  readonly target: Target;
  readonly displayGeneration: number;
}

export interface SnapshotIdentity extends Generation {
  readonly sequence: number;
}

/** The presentation of an ask that a person was shown and pressed on (item 265b): the render receipt and the presentation version its card
 *  was drawn with. A window makes an answer only while the ask still carries exactly these, on its first attempt and on every retry, so a
 *  press is never carried over to an ask that was revised after the person saw it. */
export interface AskShown {
  readonly renderReceipt: string;
  // This version belongs to the owner's presentation, not ApprovalItem or the runtime's revision.
  readonly presentationVersion: number;
}

interface AskReference extends AskShown {
  readonly itemId: string;
  readonly requestId: string;
}

/** One sub-question of a multi-question interview in a lane snapshot (item 265b). Main issues positional ids (`q0`, `q1`, ... for questions;
 *  `c0`, `c1`, ... and `other` for options) so the window never decides the agent-facing words for a choice. */
export interface AskQuestion {
  readonly id: string;
  readonly question: string;
  readonly multi: boolean;
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

export type ViewItem =
  | { readonly kind: "text"; readonly itemId: string; readonly text: string }
  | (AskReference & {
      readonly kind: "ask";
      readonly askKind: "approval" | "clarification";
      readonly title: string;
      readonly exactAction: string;
      readonly options: readonly { readonly id: string; readonly label: string }[];
      readonly state: "open" | "pending" | "settled";
      /** Present and `true` only on an open or pending multi-pick clarification ask (item 265b). Absent otherwise. */
      readonly multi?: true;
      /** Present only on an open or pending multi-question interview clarification ask (item 265b; 2..LIMITS.questions). Mutually exclusive with `multi`. */
      readonly questions?: readonly AskQuestion[];
    });

export type Pane = "diff" | "preview" | "tests" | "files";

/** One row of a list the pane offers (the lane's files): an id main issued for it, which is the only way a window names it, and its words.
 *  The window never names a file by a path of its own. */
export interface PaneEntry {
  readonly id: string;
  readonly label: string;
}

/** One page of a pane, as text (item 163h). For the Diff, Tests and Preview `offset` counts bytes of the resource's text and `text` is the
 *  page; for the file list it counts entries, `entries` is the page and `text` is empty. `resourceId` names the resource and the text it had
 *  (`diff:3fa9c2d1`), so a page of another text is never joined to this one. `frame` is the address the Preview's page may be drawn at while
 *  it runs, and null for every other page: the window still applies the frame's own rules to it. */
export type PaneView = {
  readonly kind: "pane";
  readonly pane: Pane;
  readonly resourceId: string;
  readonly offset: number;
  readonly hasMore: boolean;
  readonly text: string;
  readonly frame: string | null;
  readonly entries: readonly PaneEntry[];
};

/** Why a file could not be edited or saved, in the closed words the editor already has (files.edit*, files.write*). */
export type FileError = "too_large" | "path_refused" | "not_a_lane" | "already_exists" | "untracked" | "not_editable" | "write_unsupported" | "unwritten";
/** The buffer as main holds it: nothing changed, changed and not saved, being saved or read, or just saved. */
export type FileState = "clean" | "dirty" | "busy" | "saved";

/** A text file of the lane and the edit buffer main holds for it (item 163h). `text` is a chunk of the buffer's text, which is the person's
 *  unsaved words while they are editing, and `bufferVersion` counts what moved the buffer's base (a save, a load from disk). `conflict` is
 *  the token of a newer version on disk that a save found, for as long as main holds that conflict; it is nothing the window can act on but
 *  by asking main to overwrite or to load from disk. */
export type FileView = {
  readonly kind: "file";
  readonly bufferId: string;
  readonly bufferVersion: number;
  readonly offset: number;
  readonly totalBytes: number;
  readonly text: string;
  readonly path: string;
  readonly editable: boolean;
  readonly cut: boolean;
  readonly state: FileState;
  readonly conflict: string | null;
  readonly error: FileError | null;
};

/** What a lane's window shows beside its transcript. One at a time: the list or page being read, or the file being edited. */
export type Side = PaneView | FileView;

type SnapshotView =
  | { readonly kind: "lane"; readonly title: string; readonly draft: string; readonly offset: number; readonly hasMore: boolean; readonly items: readonly ViewItem[]; readonly side?: Side; readonly turn?: number }
  | PaneView
  | FileView
  | { readonly kind: "terminal"; readonly offset: number; readonly totalBytes: number; readonly data: string; readonly columns: number; readonly rows: number };

export interface Snapshot {
  readonly kind: "snapshot";
  readonly identity: SnapshotIdentity;
  readonly view: SnapshotView;
}

/** One sub-question's answer inside a multi-question interview response (item 265b). `choiceIds` is empty when skipped, carries choice ids
 *  main issued (`c0`, `c1`, ...) and/or `"other"`, and `text` is non-empty only when `"other"` is selected. */
export interface ClarificationAnswerEntry {
  readonly questionId: string;
  readonly choiceIds: readonly string[];
  readonly text: string;
}

/** The three mutually exclusive payload shapes for a `clarification-response` action (items 265 and 265b): single-pick (`choiceId` + `text`),
 *  multi-pick (`choiceIds` + `text`), or multi-question interview (`answers`). */
export type ClarificationPayload =
  | { readonly choiceId: string; readonly text: string }
  | { readonly choiceIds: readonly string[]; readonly text: string }
  | { readonly answers: readonly ClarificationAnswerEntry[] };

type LaneAction =
  | { readonly kind: "draft"; readonly text: string }
  | { readonly kind: "send"; readonly text: string }
  | { readonly kind: "interrupt"; readonly turn?: number }
  | { readonly kind: "pane-read"; readonly pane: Pane; readonly resourceId: string; readonly offset: number }
  | { readonly kind: "file-edit"; readonly bufferId: string; readonly bufferVersion: number; readonly offset: number; readonly totalBytes: number; readonly text: string }
  | { readonly kind: "file-save"; readonly bufferId: string; readonly bufferVersion: number; readonly conflict: "check" | "overwrite" }
  | { readonly kind: "file-reload"; readonly bufferId: string; readonly bufferVersion: number }
  | { readonly kind: "file-close"; readonly bufferId: string; readonly bufferVersion: number }
  | { readonly kind: "file-discard"; readonly bufferId: string; readonly bufferVersion: number }
  | { readonly kind: "preview-reload"; readonly resourceId: string }
  | (AskReference & { readonly kind: "approval-response"; readonly choiceId: string })
  | (AskReference & { readonly kind: "clarification-response" } & ClarificationPayload);
// A terminal's actions name the stream they were made against (`generation`, the owner's own count of how many times the display's
// copy of the screen was started over), not the screen sequence of a snapshot: the program prints while the person types, so a key
// typed against the last screen would be refused as stale nearly every time the program echoes. The owner refuses a stream that has
// moved on (sessions/termOwner.ts `user`, `userResize`). `terminal-delivered` says the page in the view was taken in, by the sequence
// the intent saw: the owner sends the next page only after it (windows/terminalBinding.ts).
type TerminalAction =
  | { readonly kind: "terminal-input"; readonly generation: number; readonly data: string }
  | { readonly kind: "terminal-resize"; readonly generation: number; readonly columns: number; readonly rows: number }
  | { readonly kind: "terminal-delivered" };
type DisplayAction = { readonly kind: "return" } | { readonly kind: "focus" };
export type Action = LaneAction | TerminalAction | DisplayAction;

// Operation ids are strictly increasing integers within one generation, allocated by the bridge.
// Even reads use a receipt so queue acknowledgement cannot be confused with action completion.
export type Intent = {
  readonly kind: "intent";
  readonly operationId: number;
  readonly startDeadline: number;
} & (
  | { readonly seen: SnapshotIdentity & { readonly target: LaneTarget }; readonly action: LaneAction | DisplayAction }
  | { readonly seen: SnapshotIdentity & { readonly target: TerminalTarget }; readonly action: TerminalAction | DisplayAction }
);

export type Refusal = "malformed" | "unsupported_version" | "too_large" | "stale_owner" | "stale_scope" | "wrong_target" | "stale_display" | "stale_sequence" | "sequence_gap" | "snapshot_required" | "expired" | "deadline_too_far" | "operation_conflict" | "queue_full" | "not_available";
export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: Refusal };
export type Receipt = {
  readonly kind: "receipt";
  readonly operationId: number;
  readonly identity: SnapshotIdentity;
} & (
  | { readonly state: "pending"; readonly reason: "queued" | "started" }
  | { readonly state: "accepted"; readonly reason: "completed" }
  | { readonly state: "refused"; readonly reason: Refusal }
  | { readonly state: "unknown"; readonly reason: "evicted" | "owner_timeout" | "outcome_unknown" }
);
