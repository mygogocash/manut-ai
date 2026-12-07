// Opt-in in-memory mirror of `src-tauri/src/sessions/keep.rs` for Playwright browser specs and mock tests (item 214b).
// Existing e2e tests leave `window.__manutMockLocalKeep` unset so `page.reload()` continues to stand in for a full app
// restart (with dimmed history and `--resume`). Specs that test page-reload terminal adoption set `__manutMockLocalKeep`
// and persist it across `page.reload()` via `sessionStorage`, mirroring `window.__manutMockDaemon` in `term-daemon.spec.ts`.

const SCREEN_CAP = 64 * 1024;

export interface MockLocalHeld {
  /** `local-<8 hex boot><8 hex id>`, matching `sessions/keep.rs::NAME_PREFIX`. */
  id: string;
  label: string;
  folder: string;
  startedAtMs: number;
  cols: number;
  rows: number;
  running: boolean;
  exitCode: number | null;
  attached: boolean;
  local: number | null;
  fg?: string;
  screen: string;
}

export interface MockLocalKeep {
  /** Eight lowercase hex digits standing for this app run, so an older run's name returns `gone`. */
  boot: string;
  held: MockLocalHeld[];
}

export type LocalKeepGlobals = {
  __manutMockLocalKeep?: MockLocalKeep;
  __manutMockDaemon?: { on?: boolean };
};

function store(g: LocalKeepGlobals): MockLocalKeep | null {
  return g.__manutMockLocalKeep ?? null;
}

/** Append printed bytes to a locally kept terminal's replay buffer, bounded so long mock runs stay small. */
export function appendLocalScreen(entry: MockLocalHeld, text: string): void {
  const next = entry.screen + text;
  entry.screen = next.length > SCREEN_CAP ? next.slice(-SCREEN_CAP) : next;
}

/** Register a newly started mock terminal when `__manutMockLocalKeep` is active, wrapping `onData` so its output is replayed. */
export function registerLocalKeep(
  g: LocalKeepGlobals,
  localId: number,
  label: string,
  folder: string,
  cols: number,
  rows: number,
  onData: (d: string) => void,
): (d: string) => void {
  const k = store(g);
  if (!k) return onData;
  const boot = /^[0-9a-f]{8}$/.test(k.boot) ? k.boot : "00000001";
  const id = `local-${boot}${localId.toString(16).padStart(8, "0")}`;
  const entry: MockLocalHeld = {
    id,
    label,
    folder,
    startedAtMs: Date.now(),
    cols,
    rows,
    running: true,
    exitCode: null,
    attached: true,
    local: localId,
    screen: "",
  };
  k.held.push(entry);
  return (d: string) => {
    appendLocalScreen(entry, d);
    onData(d);
  };
}

/** The app-local keep name for mock pty `localId`, or null when not kept locally. */
export function localNameOf(g: LocalKeepGlobals, localId: number): string | null {
  const k = store(g);
  return k?.held.find((h) => h.local === localId)?.id ?? null;
}

/** Mirror `Sessions::close_local_with`: detach named terminals and remove every other local terminal. */
export function resetLocalKeep(g: LocalKeepGlobals, keep: readonly string[]): void {
  const k = store(g);
  if (!k) return;
  const want = new Set(keep);
  k.held = k.held.filter((h) => want.has(h.id));
  for (const h of k.held) {
    h.attached = false;
    h.local = null;
  }
}

/** Mirror `Sessions::adopt_local`: attach `id` under `localId`, refusing absent (`gone`) or already-attached terminals. */
export function adoptLocalKeep(g: LocalKeepGlobals, id: string, localId: number): MockLocalHeld {
  const k = store(g);
  const entry = k?.held.find((h) => h.id === id);
  if (!entry) throw new Error("gone");
  if (entry.attached) throw new Error("attached");
  entry.attached = true;
  entry.local = localId;
  return entry;
}

/** Remove the local keep entry owned by mock pty `localId` when the terminal is closed. */
export function closeLocalKeep(g: LocalKeepGlobals, localId: number): void {
  const k = store(g);
  if (!k) return;
  k.held = k.held.filter((h) => h.local !== localId);
}

/** Record an exit on a locally kept mock terminal so an adoption after exit can replay its last screen and exit code. */
export function exitLocalKeep(g: LocalKeepGlobals, localId: number, code: number | null): void {
  const k = store(g);
  const entry = k?.held.find((h) => h.local === localId);
  if (!entry) return;
  entry.running = false;
  entry.exitCode = code;
}
