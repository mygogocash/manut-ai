// These are presentation contracts, never application state or authority to execute an action.
export const PROTOCOL_VERSION = 1;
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
type TerminalTarget =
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

interface AskReference {
  readonly itemId: string;
  readonly requestId: string;
  readonly renderReceipt: string;
  // This version belongs to the owner's presentation, not ApprovalItem or the runtime's revision.
  readonly presentationVersion: number;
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
    });

type Pane = "diff" | "preview" | "tests" | "files";
type SnapshotView =
  | { readonly kind: "lane"; readonly title: string; readonly draft: string; readonly offset: number; readonly hasMore: boolean; readonly items: readonly ViewItem[] }
  | { readonly kind: "pane"; readonly pane: Pane; readonly resourceId: string; readonly offset: number; readonly hasMore: boolean; readonly text: string }
  | { readonly kind: "file"; readonly bufferId: string; readonly bufferVersion: number; readonly offset: number; readonly totalBytes: number; readonly text: string }
  | { readonly kind: "terminal"; readonly offset: number; readonly totalBytes: number; readonly data: string; readonly columns: number; readonly rows: number };

export interface Snapshot {
  readonly kind: "snapshot";
  readonly identity: SnapshotIdentity;
  readonly view: SnapshotView;
}

type LaneAction =
  | { readonly kind: "draft"; readonly text: string }
  | { readonly kind: "send"; readonly text: string }
  | { readonly kind: "interrupt" }
  | { readonly kind: "pane-read"; readonly pane: Pane; readonly resourceId: string; readonly offset: number }
  | { readonly kind: "file-edit"; readonly bufferId: string; readonly bufferVersion: number; readonly offset: number; readonly totalBytes: number; readonly text: string }
  | { readonly kind: "file-save"; readonly bufferId: string; readonly bufferVersion: number; readonly conflict: "check" | "overwrite" }
  | { readonly kind: "file-reload"; readonly bufferId: string; readonly bufferVersion: number }
  | { readonly kind: "preview-reload"; readonly resourceId: string }
  | (AskReference & { readonly kind: "approval-response"; readonly choiceId: string })
  | (AskReference & { readonly kind: "clarification-response"; readonly choiceId: string; readonly text: string });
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
