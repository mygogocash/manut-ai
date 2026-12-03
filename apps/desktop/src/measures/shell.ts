// The page's side of item 212's counters (docs/session-core-rust.md, "What row 212 measures"). The shell keeps them in one small
// file of numbers on this computer (src-tauri/src/measures.rs); this page tells it what only the page can see (how its start
// went, and which asks a person answered that Kit's dial was never given) and reads them back for Settings › Report a problem.
//
// Nothing here makes a request to anything but the shell: no fetch, no socket, no beacon. A plain browser (the web build, the
// tests) has no shell, so there the counters are not kept and a reading says so; the end-to-end specs stand one in with
// `window.__manutMeasures`, as the report's system facts have `__manutReportSystem`.
import { inTauri } from "../lib/tauri";

/** A part of the page's start-up, told to the shell with the page's own clock (`performance.now()`, from the load's start). */
export type MeasureMark = "first_paint" | "list" | "chat";
/** What Kit's dial's rules say of an ask, worked out and never used (src/code/kitAsks.ts `dialVerdict`). */
export type DialVerdict = "ask" | "allow" | "refuse";

export interface MeasuresPage {
  /** Milliseconds from the process's start to this load beginning. */
  beganMs: number;
  /** Milliseconds from this load beginning. */
  firstPaintMs: number | null;
  listMs: number | null;
  chatsMs: number[];
}
export interface MeasuresLaunch {
  /** When the process started, milliseconds since the epoch. */
  at: number;
  /** How many times main's page began to load; the first is the launch's, the rest are loads again. */
  loads: number;
  /** How many times main's content process ended, whether or not a page loaded after it. */
  ends: number;
  pages: MeasuresPage[];
}
export interface MeasuresAsks {
  /** Asks a person answered that reached them without Kit's dial having looked. */
  answered: number;
  /** Of those, the ones the dial's rules would have allowed by themselves, and the ones they would have refused. */
  allowed: number;
  refused: number;
}
export interface MeasuresSnapshot {
  /** When counting began on this computer, milliseconds since the epoch. */
  since: number;
  /** The clock when it was read. */
  now: number;
  /** Oldest first; the last is this launch. */
  launches: MeasuresLaunch[];
  asks: MeasuresAsks;
}

export interface MeasuresHost {
  mark(kind: MeasureMark, ms: number): Promise<void>;
  ask(verdict: DialVerdict): Promise<void>;
  /** Every counter, or null where none is kept (a plain browser, a shell that does not know the commands). */
  read(): Promise<MeasuresSnapshot | null>;
}

const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const orNull = (v: unknown): number | null => (count(v) ? v : null);

function pageOf(v: unknown): MeasuresPage | null {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (!count(p.beganMs)) return null;
  return { beganMs: p.beganMs, firstPaintMs: orNull(p.firstPaintMs), listMs: orNull(p.listMs), chatsMs: Array.isArray(p.chatsMs) ? p.chatsMs.filter(count) : [] };
}

function launchOf(v: unknown): MeasuresLaunch | null {
  if (!v || typeof v !== "object") return null;
  const l = v as Record<string, unknown>;
  if (!count(l.at) || !count(l.loads) || !count(l.ends)) return null;
  const pages = Array.isArray(l.pages) ? l.pages.flatMap((p) => pageOf(p) ?? []) : [];
  return { at: l.at, loads: l.loads, ends: l.ends, pages };
}

/** What the shell (or a stand-in) said, kept only as far as it has the shape; null when it is not a reading at all. */
export function readMeasures(v: unknown): MeasuresSnapshot | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (!count(r.since) || !count(r.now) || !Array.isArray(r.launches)) return null;
  const a = (r.asks && typeof r.asks === "object" ? r.asks : {}) as Record<string, unknown>;
  const launches = r.launches.flatMap((l) => launchOf(l) ?? []);
  return { since: r.since, now: r.now, launches, asks: { answered: count(a.answered) ? a.answered : 0, allowed: count(a.allowed) ? a.allowed : 0, refused: count(a.refused) ? a.refused : 0 } };
}

export class TauriMeasuresHost implements MeasuresHost {
  protected async core(): Promise<Pick<typeof import("@tauri-apps/api/core"), "invoke">> {
    return import("@tauri-apps/api/core");
  }
  async mark(kind: MeasureMark, ms: number): Promise<void> {
    const { invoke } = await this.core();
    await invoke("measures_mark", { kind, ms });
  }
  async ask(verdict: DialVerdict): Promise<void> {
    const { invoke } = await this.core();
    await invoke("measures_ask", { verdict });
  }
  async read(): Promise<MeasuresSnapshot | null> {
    const { invoke } = await this.core();
    try {
      return readMeasures(await invoke("measures_read"));
    } catch (e) {
      // a shell from before this item does not have the command
      if (/not found/i.test(String(e))) return null;
      throw e;
    }
  }
}

type Stand = { __manutMeasures?: MeasuresSnapshot | null; __manutMeasuresCalls?: { op: string; arg: unknown }[] };

/** The browser has no shell: nothing is kept, and a spec may stand a reading in and read what was told. */
export class BrowserMeasuresHost implements MeasuresHost {
  private w = (): Stand => (typeof window === "undefined" ? {} : (window as unknown as Stand));
  private note(op: string, arg: unknown): void {
    const w = this.w();
    if (typeof window !== "undefined") (w.__manutMeasuresCalls ??= []).push({ op, arg });
  }
  async mark(kind: MeasureMark, ms: number): Promise<void> {
    this.note("mark", { kind, ms });
  }
  async ask(verdict: DialVerdict): Promise<void> {
    this.note("ask", verdict);
  }
  async read(): Promise<MeasuresSnapshot | null> {
    return readMeasures(this.w().__manutMeasures ?? null);
  }
}

let host: MeasuresHost | null = null;
export const getMeasures = (): MeasuresHost => (host ??= inTauri() ? new TauriMeasuresHost() : new BrowserMeasuresHost());
/** Tests only: another host, or none (the next call picks the real one again). */
export const setMeasures = (next: MeasuresHost | null): void => {
  host = next;
};

/** Tells the shell something, and never lets a failure reach the app: a counter must not get in anyone's way. */
export function tell(run: (h: MeasuresHost) => Promise<void>): void {
  try {
    void run(getMeasures()).catch(() => undefined);
  } catch {
    /* no host, no counter */
  }
}
