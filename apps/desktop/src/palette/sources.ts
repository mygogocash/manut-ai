// Async remote sources for the command palette (UX U02 #1130): loads workspace jobs (for Chats) and team-made items
// (for Files and drafts) without blocking local results. Each source tracks its own generation, AbortController, and
// workspace so a late completion after a query change, workspace switch, retry, or palette close changes nothing.
import { t } from "../i18n";
import { isBridgeError } from "../lib/protocol";
import { saysWhy } from "../pages/load";
import type { MadeItem } from "../runtime/made";
import type { JobRow } from "../runtime/mission";

/** Remote sources the palette fetches asynchronously; each fails and retries independently. */
export type RemoteSourceKey = "chats" | "files-drafts";

/** Any group that can report a loading, offline, or failed source state inline. */
export type StatusSourceKey = RemoteSourceKey | "members";

/** Lifecycle phase of one source. "idle" means no remote source is active (e.g. unsupported on this bridge). */
export type SourcePhase = "idle" | "loading" | "ready" | "offline" | "failed";

/** Public status attached to a palette group so the UI draws an inline loading/offline/retry indicator. */
export interface SourceStatus {
  phase: SourcePhase;
  /** Human-readable status or refusal sentence when offline or failed. */
  message?: string;
  /** Scoped retry handler for this source alone; present when failed or offline. */
  retry?: () => void;
}

/** Named cap on items retained per remote source in memory so a huge workspace response stays bounded. */
export const SOURCE_ITEM_CAP = 200;

/** Context passed to each source fetcher, carrying the captured workspace, query, and cancellation signal. */
export interface SourceFetchCtx {
  workspace: string | null;
  query: string;
  signal: AbortSignal;
}

export interface PaletteSourceFetchers {
  chats: (ctx: SourceFetchCtx) => Promise<{ jobs: readonly JobRow[]; shop?: string | null }>;
  filesDrafts: (ctx: SourceFetchCtx) => Promise<{ items: readonly MadeItem[]; shop: string | null }>;
  /** When true for a source, changing the typed query cancels any in-flight request and re-queries for the new text. */
  queryScoped?: Partial<Record<RemoteSourceKey, boolean>>;
}

export interface PaletteSourcesSnapshot {
  workspace: string | null;
  jobs: readonly JobRow[];
  made: readonly MadeItem[];
  chats: SourceStatus;
  filesDrafts: SourceStatus;
}

/** Refusal codes that mean this runtime simply does not expose that remote op (Practice or dev Hermes-only bridge). */
const UNSUPPORTED_CODES = new Set(["unknown_op", "not_yet", "not_offered", "practice", "feature_disabled"]);

/** Refusal codes that enforce a session or role boundary: never show remote data and never claim a network failure. */
const AUTH_BOUNDARY_CODES = new Set(["signed_out", "no_shop", "owner_only", "not_permitted", "not_a_helper"]);

const SOURCE_GROUP_HEADING: Record<RemoteSourceKey, "pal.chats" | "pal.filesDrafts"> = {
  chats: "pal.chats",
  "files-drafts": "pal.filesDrafts",
};

const groupLabelOf = (key: RemoteSourceKey): string => t(SOURCE_GROUP_HEADING[key]);

/** Classifies a failed source read into unsupported (idle), auth-blocked (idle), offline, or failed. */
export function classifySourceError(
  err: unknown,
  offlineNow: boolean,
  sourceKey: RemoteSourceKey = "chats",
): { kind: "unsupported" } | { kind: "auth" } | { kind: "offline"; message: string } | { kind: "failed"; message: string } {
  const group = groupLabelOf(sourceKey);
  if (isBridgeError(err)) {
    if (UNSUPPORTED_CODES.has(err.code)) return { kind: "unsupported" };
    if (AUTH_BOUNDARY_CODES.has(err.code)) return { kind: "auth" };
    if (err.code === "offline") return { kind: "offline", message: t("pal.sourceOffline", { group }) };
    if (offlineNow) return { kind: "offline", message: t("pal.sourceOffline", { group }) };
    const message = saysWhy({ code: err.code }) && err.message ? err.message : t("pal.sourceFailed", { group });
    return { kind: "failed", message };
  }
  if (offlineNow) return { kind: "offline", message: t("pal.sourceOffline", { group }) };
  return { kind: "failed", message: t("pal.sourceFailed", { group }) };
}

interface Slot<T> {
  gen: number;
  abort: AbortController | null;
  phase: SourcePhase;
  items: readonly T[];
  shop: string | null;
  message?: string;
  supported: boolean;
  started: boolean;
}

function emptySlot<T>(workspace: string | null): Slot<T> {
  return { gen: 0, abort: null, phase: "idle", items: [], shop: workspace, supported: true, started: false };
}

/** Coordinates independent async source reads for one open palette instance, enforcing workspace and query freshness. */
export class PaletteSourceLoader {
  private workspace: string | null = null;
  private query = "";
  private offline = false;
  private switching = false;
  private allowRemoteFilesDrafts = true;
  private initialized = false;
  private disposed = false;
  private chats: Slot<JobRow> = emptySlot<JobRow>(null);
  private filesDrafts: Slot<MadeItem> = emptySlot<MadeItem>(null);
  private snapshot: PaletteSourcesSnapshot;

  constructor(
    private readonly fetchers: PaletteSourceFetchers,
    private readonly onChange: (snap: PaletteSourcesSnapshot) => void,
  ) {
    this.snapshot = this.buildSnapshot();
  }

  get state(): PaletteSourcesSnapshot {
    return this.snapshot;
  }

  /** Synchronises the loader with the current workspace, query, connection, authorization, and workspace-switch state. */
  sync(params: { workspace: string | null; query: string; offline: boolean; switching: boolean; allowRemoteFilesDrafts?: boolean }): void {
    if (this.disposed) return;
    const { workspace, query, offline, switching, allowRemoteFilesDrafts = true } = params;

    if (switching) {
      const changed = !this.switching || this.workspace !== workspace;
      this.switching = true;
      this.workspace = workspace;
      this.query = query;
      this.offline = offline;
      this.allowRemoteFilesDrafts = allowRemoteFilesDrafts;
      this.initialized = true;
      if (changed) {
        this.resetSlot(this.chats, workspace, "loading");
        this.resetSlot(this.filesDrafts, workspace, allowRemoteFilesDrafts ? "loading" : "idle");
        this.emit();
      }
      return;
    }

    const cameOutOfSwitch = this.switching;
    this.switching = false;

    if (!this.initialized || workspace !== this.workspace || cameOutOfSwitch) {
      this.initialized = true;
      this.workspace = workspace;
      this.query = query;
      this.offline = offline;
      this.allowRemoteFilesDrafts = allowRemoteFilesDrafts;
      this.resetSlot(this.chats, workspace, offline ? "offline" : "loading");
      this.resetSlot(this.filesDrafts, workspace, !allowRemoteFilesDrafts ? "idle" : offline ? "offline" : "loading");
      if (offline) {
        this.chats.message = t("pal.sourceOffline", { group: groupLabelOf("chats") });
        if (allowRemoteFilesDrafts) this.filesDrafts.message = t("pal.sourceOffline", { group: groupLabelOf("files-drafts") });
        this.emit();
      } else {
        this.load("chats");
        if (allowRemoteFilesDrafts) this.load("files-drafts");
      }
      return;
    }

    if (allowRemoteFilesDrafts !== this.allowRemoteFilesDrafts) {
      this.allowRemoteFilesDrafts = allowRemoteFilesDrafts;
      if (!allowRemoteFilesDrafts) {
        // Revoked / switched to helper role: abort any pending fetch and drop remote owner-only items.
        this.resetSlot(this.filesDrafts, workspace, "idle");
        this.emit();
      } else if (offline) {
        this.markOffline("files-drafts", this.filesDrafts);
        this.emit();
      } else {
        this.load("files-drafts");
      }
    }

    if (offline !== this.offline) {
      this.offline = offline;
      if (offline) {
        this.markOffline("chats", this.chats);
        if (this.allowRemoteFilesDrafts) this.markOffline("files-drafts", this.filesDrafts);
        this.emit();
      } else {
        let kicked = false;
        if (this.chats.supported && (this.chats.phase === "offline" || !this.chats.started)) {
          this.load("chats");
          kicked = true;
        }
        if (this.allowRemoteFilesDrafts && this.filesDrafts.supported && (this.filesDrafts.phase === "offline" || !this.filesDrafts.started)) {
          this.load("files-drafts");
          kicked = true;
        }
        if (!kicked) this.emit();
      }
    }

    if (query !== this.query) {
      this.query = query;
      if (this.fetchers.queryScoped?.chats && this.chats.supported) {
        if (this.offline) {
          this.markOffline("chats", this.chats);
          this.emit();
        } else {
          this.load("chats");
        }
      }
      if (this.allowRemoteFilesDrafts && this.fetchers.queryScoped?.["files-drafts"] && this.filesDrafts.supported) {
        if (this.offline) {
          this.markOffline("files-drafts", this.filesDrafts);
          this.emit();
        } else {
          this.load("files-drafts");
        }
      }
    }
  }

  /** Retries one failed or offline source alone without disturbing any other source or local results. */
  retry(key: RemoteSourceKey): void {
    if (this.disposed || this.switching) return;
    if (key === "files-drafts" && !this.allowRemoteFilesDrafts) return;
    const slot = key === "chats" ? this.chats : this.filesDrafts;
    slot.supported = true;
    this.load(key);
  }

  /** Cancels every pending read and drops any response that lands afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abortSlot(this.chats);
    this.abortSlot(this.filesDrafts);
  }

  private abortSlot(slot: Pick<Slot<unknown>, "gen" | "abort">): void {
    slot.gen += 1;
    slot.abort?.abort();
    slot.abort = null;
  }

  private resetSlot<T>(slot: Slot<T>, workspace: string | null, phase: SourcePhase): void {
    this.abortSlot(slot);
    slot.phase = phase;
    slot.items = [];
    slot.shop = workspace;
    slot.message = undefined;
    slot.supported = true;
    slot.started = false;
  }

  private markOffline<T>(key: RemoteSourceKey, slot: Slot<T>): void {
    if (!slot.supported) return;
    this.abortSlot(slot);
    // Keep already-loaded workspace items usable while marking the source offline (CodeRabbit rule 2).
    slot.phase = "offline";
    slot.message = t("pal.sourceOffline", { group: groupLabelOf(key) });
  }

  private load(key: RemoteSourceKey): void {
    const slot = key === "chats" ? this.chats : this.filesDrafts;
    this.abortSlot(slot);
    const gen = slot.gen;
    const workspace = this.workspace;
    const query = this.query;
    const ac = new AbortController();
    slot.abort = ac;
    slot.started = true;
    slot.phase = "loading";
    slot.message = undefined;
    this.emit();

    const isStale = () =>
      this.disposed ||
      this.switching ||
      slot.gen !== gen ||
      this.workspace !== workspace ||
      ac.signal.aborted ||
      (Boolean(this.fetchers.queryScoped?.[key]) && this.query !== query);

    if (key === "chats") {
      void this.fetchers
        .chats({ workspace, query, signal: ac.signal })
        .then(
          (res) => {
            if (isStale()) return;
            // Drop any response tagged for a different workspace and settle as failed with scoped retry instead of hanging in loading.
            if (res.shop !== undefined && workspace !== null && res.shop !== workspace) {
              this.chats.abort = null;
              this.chats.phase = "failed";
              this.chats.message = t("pal.sourceFailed", { group: groupLabelOf("chats") });
              this.emit();
              return;
            }
            this.chats.abort = null;
            this.chats.items = res.jobs.slice(0, SOURCE_ITEM_CAP);
            this.chats.shop = workspace;
            this.chats.phase = "ready";
            this.chats.message = undefined;
            this.emit();
          },
          (err) => {
            if (isStale()) return;
            this.handleFailure("chats", this.chats, err);
          },
        );
    } else {
      void this.fetchers
        .filesDrafts({ workspace, query, signal: ac.signal })
        .then(
          (res) => {
            if (isStale()) return;
            if (workspace !== null && res.shop !== null && res.shop !== workspace) {
              this.filesDrafts.abort = null;
              this.filesDrafts.phase = "failed";
              this.filesDrafts.message = t("pal.sourceFailed", { group: groupLabelOf("files-drafts") });
              this.emit();
              return;
            }
            this.filesDrafts.abort = null;
            this.filesDrafts.items = res.items.slice(0, SOURCE_ITEM_CAP);
            this.filesDrafts.shop = workspace;
            this.filesDrafts.phase = "ready";
            this.filesDrafts.message = undefined;
            this.emit();
          },
          (err) => {
            if (isStale()) return;
            this.handleFailure("files-drafts", this.filesDrafts, err);
          },
        );
    }
  }

  private handleFailure<T>(key: RemoteSourceKey, slot: Slot<T>, err: unknown): void {
    slot.abort = null;
    const classified = classifySourceError(err, this.offline, key);
    if (classified.kind === "unsupported") {
      slot.supported = false;
      slot.phase = "idle";
      slot.message = undefined;
    } else if (classified.kind === "auth") {
      // Never retain or expose remote entries when authorization fails.
      slot.items = [];
      slot.phase = "idle";
      slot.message = undefined;
    } else if (classified.kind === "offline") {
      slot.phase = "offline";
      slot.message = classified.message;
    } else {
      slot.phase = "failed";
      slot.message = classified.message;
    }
    this.emit();
  }

  private statusOf<T>(key: RemoteSourceKey, slot: Slot<T>): SourceStatus {
    if (slot.phase === "failed" || slot.phase === "offline") {
      return {
        phase: slot.phase,
        message: slot.message,
        retry: () => this.retry(key),
      };
    }
    return { phase: slot.phase };
  }

  private buildSnapshot(): PaletteSourcesSnapshot {
    return {
      workspace: this.workspace,
      jobs: this.chats.items,
      made: this.filesDrafts.items,
      chats: this.statusOf("chats", this.chats),
      filesDrafts: this.statusOf("files-drafts", this.filesDrafts),
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    this.onChange(this.snapshot);
  }
}
