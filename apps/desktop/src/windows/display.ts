// The display state machine of a lane in the second window (item 163g, docs/second-window.md "Focus, keys, menus and closing"):
// `main -> opening -> secondary -> returning -> main`. Main alone runs it, and it moves nothing but where the lane is shown. The lane's
// agent, its chat, its drafts and its asks stay where they were, in main's store, and nothing here sends, settles or approves.
//
// Opening makes the window, then lets the owner's binding (owner.ts) take the lane's ask buttons away from main and publish the first
// snapshot, and only when the shell says the window's page was given that view does main's pane for the lane give way. So the old
// display loses its buttons before the new one has them, never the other way round, and a window that was not made, or did not come up,
// leaves the lane exactly where it was. Returning runs the other way: no further request is taken, what main already runs ends, the
// window loses its right to anything and closes, and only then do the buttons and the box belong to main again. A return asked for twice
// is one return. Nothing calls `openLaneInWindow` yet: no button, menu or key opens the window until item 163n.
import { inTauri } from "../lib/tauri";
import { shellBridge, type Registration, type WindowBridge } from "./bridge";
import { shellDisplay, type DisplayShell } from "./displayShell";
import { displayState, type DisplayStore, type Note } from "./displayState";
import { setForwarder } from "./holder";
import type { LaneAccess } from "./laneOwner";
import { bindOwnerLane, ownerLaneAccess } from "./owner";
import { sameTarget, type LaneTarget } from "./protocol";
import { secondWindowOn } from "./secondWindowSetting";

/** How long a window has to be given its view before main takes the lane back, with the window closed: the secondary's own screens
 *  wait this long for main (`PATIENCE_MS`), so the two agree on when a window has not come up. */
export const READY_MS = 10_000;
/** How often main reads the display while the lane is in the window; a hint from the shell, which the window's end sends, reads at once. */
export const WATCH_MS = 1_000;
/** The same, while the window is still coming up, so the placeholder says what it is quickly. */
export const FAST_MS = 250;
/** How long a return waits for what main is running for the window to end. An effect that has begun is never cancelled, so past this
 *  main goes on without waiting for it, and it still ends once. */
export const RETURN_WAIT_MS = 5_000;
/** How long the note of an unrequested return is said. */
export const NOTE_MS = 8_000;
/** How long, at most, a switch of shop keeps waiting for an operation a return gave up while it may still be running (item 163n, the lead's
 *  review of 163m). The refusal says "Try again in a moment": every press within this time is refused while the operation runs, and once it
 *  ends, or this time is over, the switch goes ahead. A call that never answers must not hold the person's switch for good, and nothing
 *  reaches the other shop either way (the scope was read before the operation began, and its late outcome is told to nobody). */
export const SWITCH_HOLD_MS = 30_000;

type OpenResult =
  | { readonly ok: true }
  // `busy`: a lane is already in the window or on its way, and the shell has one; `not_a_lane`: no such lane runs as a chat here;
  // `not_available`: the window could not be made (the lane is where it was)
  | { readonly ok: false; readonly reason: "busy" | "not_a_lane" | "not_available" };

/** What the display needs of the owner's binding: to end what it runs, to give up as unknown an operation that has not ended when the
 *  wait for it is over (item 163m), and to let go. */
export interface DisplayBinding {
  quiesce(): Promise<void>;
  abandon(): Promise<void>;
  stop(): void;
  /** The operation main is still carrying out for the window, which settles when it ends; null when none runs (item 163n). */
  lingering?(): Promise<void> | null;
}

interface DisplayDeps {
  readonly shell: DisplayShell;
  /** The lane as main has it: whether it runs as a chat, and the runtime and shop it is under. */
  readonly access: Pick<LaneAccess, "scope" | "scopeKnown" | "read">;
  /** Binds the owner's side of the lane to the window the shell made (owner.ts). `requestReturn` is what the window's Return calls. */
  bind(made: Registration, hooks: { requestReturn(): void }): Promise<DisplayBinding>;
  /** Hears the shell's hints that the windows changed. Returns how to stop. */
  listen(wake: () => void): Promise<() => void>;
  /** Where the scope a lane was moved under is kept across a load of main's page (item 221), so the page after it takes a kept window up
   *  only under the same runtime and shop. Session storage by default, which a reload keeps and a new launch does not. */
  memo?: ScopeMemo;
  /** A clock in milliseconds that never goes back (`performance.now` by default): the waits here are timed on it, so the system clock
   *  set back or forward (a time zone, a network time correction) neither lengthens nor shortens them (the lead's review of 163n). */
  now?(): number;
  /** Whether the person has the second window on (Settings, Developer). A kept window is taken up only while it is: with the setting off
   *  a reload closed the window before item 221, and it still does. On by default, so a stand-in need not say. */
  enabled?(): boolean;
}

/** The scope (runtime and shop, `LaneAccess.scope`) the lane in the window was moved under, kept for the next page of main. */
export interface ScopeMemo {
  get(): string | null;
  set(scope: string | null): void;
}

const MEMO_KEY = "manut.window.scope";
/** Session storage, which a reload of main's page keeps. Storage that cannot be read or written is no memo, so no kept window is taken
 *  up, which is the window closing as it did before item 221. */
export const sessionMemo: ScopeMemo = {
  get() {
    try {
      return sessionStorage.getItem(MEMO_KEY);
    } catch {
      return null;
    }
  },
  set(scope) {
    try {
      if (scope === null) sessionStorage.removeItem(MEMO_KEY);
      else sessionStorage.setItem(MEMO_KEY, scope);
    } catch {
      /* no memo: the next page gives a kept window back */
    }
  },
};

/** How a kept window was dealt with by the page after the one that moved its lane (item 221). `none`: no window was kept for this page.
 *  `taken`: the lane is shown in it again, from this page. `given_back`: it was closed, the lane being gone, under another scope, or not
 *  bound in time, and the lane is main's. */
export type AdoptResult = "none" | "taken" | "given_back";

/** What a return does besides moving the lane. `focusMain` is for a return the person asked for (the button, the menu, the palette, the
 *  window's own Return or ⌘W): main comes forward when the lane is back, so the person is where it is. A return nobody asked for (the
 *  window closed, the shop changed, the lane went) leaves the keyboard where it is. */
interface ReturnOptions {
  readonly focusMain?: boolean;
}

export interface Display {
  /** Moves lane `laneId` into the window. Refused with the lane untouched when the window cannot be made or does not come up. Asking for
   *  the lane that is already there brings its window forward instead (docs/second-window.md: "Asking for the target already there
   *  focuses it"), and moves and sends nothing. */
  open(laneId: string): Promise<OpenResult>;
  /** Gives the lane back to main, whichever way it was asked for: the button, the palette, the window's own Return, or a window that
   *  closed. Safe to ask twice and with nothing in the window; resolves when the lane is main's again. */
  giveBack(note?: Note | null, options?: ReturnOptions): Promise<void>;
  /** Before main's shop changes by the person's own switch (item 163m, docs/second-window.md "Runtime changes, sign-out or shop
   *  switch"): the lane in the window comes back to main first, under the shop it was moved under, with the words its window passed on.
   *  True when nothing the window asked for is left running, so the switch may go on; false when an operation was still running when the
   *  wait for it ended (it was given up as unknown, and the lane is main's all the same), so the switch should wait for it. A later press
   *  is refused too while that operation is still running, for at most `SWITCH_HOLD_MS` from when it was given up (item 163n). True at once
   *  with nothing in the window and nothing given up still running. */
  beforeScopeChange(): Promise<boolean>;
  /** Stops saying why the lane came back. */
  dismissNote(): void;
  /** Takes up the lane window the page of main before this one kept when this page loaded (item 221): the lane is shown in it again from
   *  this page, as an open would show it, once the lane is back in this page's sessions. A lane that does not come back within
   *  `READY_MS`, a window kept under another runtime or shop, and a binding that fails give the window back (it closes). Asked once, after
   *  the session list is back (main.tsx); nothing at all when no window was kept. */
  adopt(): Promise<AdoptResult>;
}

/** Whether `work` ended within `ms`. Either way it is not cancelled. */
const within = (work: Promise<unknown>, ms: number) =>
  new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void work.then(
      () => resolve(true),
      () => resolve(true),
    ).finally(() => clearTimeout(timer));
  });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createDisplay(deps: DisplayDeps, store: DisplayStore = displayState): Display {
  // monotonic: `Date.now` set back an hour would hold a switch of shop for an hour, and set forward would end the hold at once
  const now = deps.now ?? (() => performance.now());
  const memo = deps.memo ?? sessionMemo;
  let binding: DisplayBinding | null = null;
  let opening: Promise<OpenResult> | null = null;
  // a return under way, and whether what main ran for the window ended within the wait (item 163m)
  let returning: Promise<boolean> | null = null;
  let stopWatching: (() => void) | null = null;
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  // An operation a return gave up that may still be running, and until when a switch of shop waits for it (item 163n): cleared when it ends.
  let lingering: { readonly until: number } | null = null;

  const clearNote = () => {
    clearTimeout(noteTimer);
    noteTimer = undefined;
  };
  /** The lane is main's, and `why` is what the person is told when they did not ask for it. */
  function settle(why: Note | null, laneId: string | null) {
    clearNote();
    // the lane is main's, so no page after this one has a window to take up for it (item 221)
    memo.set(null);
    store.set({ phase: "main", away: false, laneId: why ? laneId : null, note: why, focused: false });
    if (!why) return;
    noteTimer = setTimeout(() => {
      noteTimer = undefined;
      if (store.get().phase === "main") store.set({ laneId: null, note: null });
    }, NOTE_MS);
  }

  /** Reads the display while the lane is in the window, and takes the lane back when the window is gone, was replaced, did not come up
   *  in time, or the lane or the shop it was moved under is no more. A window that has been given its view is the one that holds the
   *  lane: that is when main's pane gives way for good. A read that fails says nothing, and the next one is made. */
  function watch(made: Registration, target: LaneTarget, scope: string, since: number = now()) {
    let stopped = false;
    // The deadline does not depend on the shell answering: a read that keeps failing never reaches the check below, and one that never
    // settles keeps its `checking` flag up, so a timer of its own gives the display back when no view was confirmed in time.
    const deadline = setTimeout(() => {
      if (!stopped && store.get().phase === "opening") void giveBack("not_ready");
    }, Math.max(0, READY_MS - (now() - since)));
    let checking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unlisten: (() => void) | undefined;
    const check = async () => {
      if (stopped || checking) return;
      checking = true;
      try {
        const shown = await deps.shell.read();
        if (stopped) return;
        // whether the person is in the window now: what main's notifications and sounds for the lane read (holder.ts `secondaryWatching`)
        store.set({ focused: !!shown && shown.lifecycle === "ready" && shown.focused === true });
        if (!shown || shown.lifecycle !== "ready" || shown.displayGeneration !== made.displayGeneration || !sameTarget(shown.target, target)) void giveBack("closed");
        else if (deps.access.scope() !== scope) void giveBack("scope");
        else if (!deps.access.read(target)) void giveBack(null);
        else if (shown.viewed) {
          if (store.get().phase === "opening") store.set({ phase: "secondary" });
        } else if (now() - since >= READY_MS) void giveBack("not_ready");
      } catch {
        // the shell did not answer this time
      } finally {
        checking = false;
      }
    };
    const later = () => {
      if (stopped) return;
      timer = setTimeout(() => void check().finally(later), store.get().phase === "opening" ? FAST_MS : WATCH_MS);
    };
    // A listener that could not be installed costs only time: the timer reads all the same.
    void deps.listen(() => void check()).then(
      (off) => (stopped ? off() : (unlisten = off)),
      () => {},
    );
    later();
    void check();
    stopWatching = () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      unlisten?.();
      stopWatching = null;
    };
  }

  /** Binds the owner to the window, for at most until `until` on the display's clock. A bind that has not settled by then is given up:
   *  `late` is returned, and a binding it makes afterwards is let go at once, so it never marks the lane away or holds its ask buttons
   *  for a window that has been given back. A bind that fails throws, as `deps.bind` does. */
  async function bindBy(made: Registration, until: number): Promise<DisplayBinding | "late"> {
    const pending = deps.bind(made, { requestReturn: () => void giveBack(null, { focusMain: true }) });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), Math.max(0, until - now()));
    });
    try {
      const got = await Promise.race([pending, late]);
      if (got === "late") void pending.then((b) => b.stop(), () => {});
      return got;
    } finally {
      clearTimeout(timer);
    }
  }

  async function begin(laneId: string): Promise<OpenResult> {
    const target: LaneTarget = { kind: "lane", laneId };
    let scope: string;
    try {
      scope = deps.access.scope();
      if (!deps.access.read(target)) return { ok: false, reason: "not_a_lane" };
    } catch {
      return { ok: false, reason: "not_a_lane" };
    }
    clearNote();
    store.set({ phase: "opening", laneId, away: false, note: null });
    let made: Registration;
    try {
      made = await deps.shell.open(target);
    } catch {
      // No window was made, and the shell took its registration back: main never lost the lane, and nothing moved.
      settle("open_failed", laneId);
      return { ok: false, reason: "not_available" };
    }
    // The scope it was moved under, for a page of main that loads again while the lane is in the window (item 221, `adopt`). It is kept
    // before the bind starts, since a bind publishes the first snapshot and the window may read it, and main may load again, before the
    // bind returns: the page after it must then find the scope and keep the window. A failed bind clears it again (`settle`).
    memo.set(scope);
    const since = now();
    try {
      // Takes the lane's ask buttons from main and publishes the first snapshot, in that order (laneOwner.ts).
      const bound = await bindBy(made, since + READY_MS);
      if (bound === "late") {
        // the window did not come up in time and the bind has not settled: the window is closed and the lane never left
        binding = null;
        await deps.shell.close().catch(() => {});
        settle("not_ready", laneId);
        return { ok: false, reason: "not_available" };
      }
      binding = bound;
    } catch {
      // the window exists and nothing holds the lane for it: it is closed again, and the lane never left
      binding = null;
      await deps.shell.close().catch(() => {});
      settle("open_failed", laneId);
      return { ok: false, reason: "not_available" };
    }
    // main's pane gives way now: a window that never comes up is taken back by `watch`, which restores it
    store.set({ away: true });
    watch(made, target, scope, since);
    return { ok: true };
  }

  /** The lane asked for is the one in the window, or on its way: its window comes forward. The shell says whether it held that window,
   *  and the lane is busy where it is otherwise (a window that is gone is taken back by `watch`). */
  async function again(laneId: string): Promise<OpenResult> {
    let brought = false;
    try {
      brought = await deps.shell.focus({ kind: "lane", laneId });
    } catch {
      /* the shell did not answer: the lane is busy where it is */
    }
    return brought ? { ok: true } : { ok: false, reason: "busy" };
  }

  function open(laneId: string): Promise<OpenResult> {
    const shown = store.get();
    if ((shown.phase === "secondary" || shown.phase === "opening") && shown.laneId === laneId) return again(laneId);
    if (shown.phase !== "main" || opening) return Promise.resolve({ ok: false, reason: "busy" });
    const run: Promise<OpenResult> = begin(laneId).finally(() => {
      if (opening === run) opening = null;
    });
    opening = run;
    return run;
  }

  /** The kept window's lane, taken up by this page (item 221): `begin` without making a window, since the shell kept the one the person
   *  was working in. The lane comes back with this page's session list, so it is waited for, at most `READY_MS`. */
  async function takeUp(made: Registration, target: LaneTarget): Promise<OpenResult> {
    const laneId = target.laneId;
    clearNote();
    store.set({ phase: "opening", laneId, away: false, note: null });
    let scope = "";
    for (const since = now(); ; await pause(FAST_MS)) {
      let back = false;
      try {
        // The lane record comes from the restored session list, but the shop is set later, when the shops list loads. Until it
        // has, the scope reads a null shop, which never matches the memo, so the lane is not back and nothing is compared yet.
        scope = deps.access.scope();
        back = (deps.access.scopeKnown?.() ?? true) && !!deps.access.read(target);
      } catch {
        /* not back yet */
      }
      if (back) break;
      if (now() - since >= READY_MS) {
        // the lane did not come back to this page (it ended with the page before, or its record is gone): nothing is left to show
        await close();
        settle(null, laneId);
        return { ok: false, reason: "not_a_lane" };
      }
    }
    // Moved under another runtime or shop than this page's (a change of runtime loads the page again): the lane is not carried across,
    // as a switch gives it back (`beforeScopeChange`). A page that has no memo of the scope cannot tell, so it gives the window back too.
    const kept = memo.get();
    if (kept !== scope) {
      await close();
      settle(kept === null ? null : "scope", laneId);
      return { ok: false, reason: "not_available" };
    }
    // The setting is read again here: the wait for the lane's return can be long, and a second window switched off during it must not be
    // bound for a lane that then stays open until the next reload (CodeRabbit, PR 428).
    if (!(deps.enabled?.() ?? true)) {
      await close();
      settle(null, laneId);
      return { ok: false, reason: "not_available" };
    }
    const since = now();
    try {
      const bound = await bindBy(made, since + READY_MS);
      if (bound === "late") {
        binding = null;
        await close();
        settle("not_ready", laneId);
        return { ok: false, reason: "not_available" };
      }
      binding = bound;
    } catch {
      binding = null;
      await close();
      settle("open_failed", laneId);
      return { ok: false, reason: "not_available" };
    }
    // As after an open: main's pane gives way, and the watch takes the lane back when the window's page is not given its view in time.
    store.set({ away: true });
    watch(made, target, scope, since);
    return { ok: true };
  }

  async function adopt(): Promise<AdoptResult> {
    if (store.get().phase !== "main" || opening || returning) return "none";
    let outcome: AdoptResult = "none";
    // The claim is in flight from the first call to the shell, not from when it answers: until then `opening` is what an open and a
    // switch of shop read. An open in the gap is refused as busy and cannot clear the scope this window needs, and a switch waits for
    // the claim and then gives the window back, whether or not it returned one (CodeRabbit, PR 428).
    const run: Promise<OpenResult> = (async (): Promise<OpenResult> => {
      let made: Registration | null = null;
      try {
        made = (await deps.shell.takeCarried?.()) ?? null;
      } catch {
        made = null;
      }
      if (!made) return { ok: false, reason: "not_available" };
      const target = made.target;
      if (made.role !== "secondary" || target?.kind !== "lane" || store.get().phase !== "main" || !(deps.enabled?.() ?? true)) {
        // not a lane's window, which the shell never keeps, or the second window is switched off since (a reload closed it then, and
        // still does): it is given back
        await close();
        outcome = "given_back";
        return { ok: false, reason: "not_available" };
      }
      const result = await takeUp(made, target);
      outcome = result.ok ? "taken" : "given_back";
      return result;
    })().finally(() => {
      if (opening === run) opening = null;
    });
    opening = run;
    await run;
    return outcome;
  }

  async function close() {
    // the shell does nothing for a window that is already gone, so a failure here is the shell's own; a few more tries, then the
    // binding is let go all the same, which leaves a window that nothing answers
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await deps.shell.close();
        return;
      } catch {
        await pause(200);
      }
    }
  }

  /** The return itself, once however often it is asked. True when what main was running for the window ended within the wait. */
  function returnLane(note: Note | null = null, options: ReturnOptions = {}): Promise<boolean> {
    if (returning) return returning;
    if (store.get().phase === "main" && !opening) return Promise.resolve(true);
    const run: Promise<boolean> = (async () => {
      // an open that is still being made ends first: it left the lane in main, or put it in the window, which is now given back
      if (opening) await opening.catch(() => {});
      if (store.get().phase === "main") return true;
      const laneId = store.get().laneId;
      store.set({ phase: "returning" });
      stopWatching?.();
      const held = binding;
      // 1. no further request is taken, and what main already runs for the window ends and tells the shell, once
      const ended = held ? await within(held.quiesce(), RETURN_WAIT_MS) : true;
      // An operation that has not ended by then is never cancelled, but the shell would keep its one slot for it, and refuse every later
      // window, until it ends, which a call that never answers never does (item 163m): it is given up as unknown, which the shell lets go
      // of when the display is given back below.
      if (held && !ended) {
        await held.abandon().catch(() => {});
        // It may still be running, and a switch of shop waits for it a while (`SWITCH_HOLD_MS`), so the "Try again in a moment" it is refused
        // with stays true for more than one press.
        const late = held.lingering?.() ?? null;
        if (late) {
          const hold = { until: now() + SWITCH_HOLD_MS };
          lingering = hold;
          void late.finally(() => {
            if (lingering === hold) lingering = null;
          });
        }
      }
      // 2. the window loses its right to anything, and closes: the old display is revoked before the new one is granted
      await close();
      // 3. the lane's ask buttons and its box are main's again, with the draft the window left in the owner's store
      held?.stop();
      binding = null;
      settle(note, laneId);
      // 4. the person asked for the lane back: main comes forward, with the lane and its box main's again (item 163l)
      if (options.focusMain) {
        try {
          await deps.shell.focusMain();
        } catch {
          /* the lane is back whether or not main could be brought forward */
        }
      }
      return ended;
    })().finally(() => {
      if (returning === run) returning = null;
    });
    returning = run;
    return run;
  }

  function giveBack(note: Note | null = null, options: ReturnOptions = {}): Promise<void> {
    return returnLane(note, options).then(() => undefined);
  }

  return {
    open,
    giveBack,
    // The person's own switch of shop (item 163m): the lane comes back first, with the note that says why, and the switch learns whether
    // anything the window asked for was still running: an operation the return gave up holds the switch while it runs, for at most
    // `SWITCH_HOLD_MS` (item 163n).
    beforeScopeChange: async () => {
      const ended = await returnLane("scope");
      return ended && !(lingering && now() < lingering.until);
    },
    dismissNote() {
      clearNote();
      if (store.get().phase === "main") store.set({ laneId: null, note: null });
    },
    adopt,
  };
}

/** The e2e suite's stand-in for the shell and its window bridge, which a browser has none of. It is set before the page loads, as
 *  `__MANUT_BRIDGE_URL__` is, and nothing in the app sets it. */
interface StandIn {
  readonly shell: DisplayShell;
  readonly bridge: WindowBridge;
}
const standIn = (): StandIn | undefined => (typeof window === "undefined" ? undefined : (window as { __MANUT_DISPLAY_STAND_IN__?: StandIn }).__MANUT_DISPLAY_STAND_IN__);

let shared: Display | null = null;
/** The app's one display. The lane's access is made when it is first needed, so reading a lane's place draws nothing early. */
export function getDisplay(): Display {
  if (shared) return shared;
  const stand = standIn();
  let access: LaneAccess | null = null;
  const lane = () => (access ??= ownerLaneAccess());
  shared = createDisplay({
    shell: stand?.shell ?? shellDisplay,
    access: { scope: () => lane().scope(), scopeKnown: () => lane().scopeKnown?.() ?? true, read: (target) => lane().read(target) },
    bind: (made, hooks) => bindOwnerLane(made, hooks, stand ? { bridge: stand.bridge } : {}),
    listen: (wake) => (stand?.bridge ?? shellBridge).listen(wake),
    enabled: secondWindowOn,
  });
  return shared;
}

/** Moves a lane into the window. Nothing in the app calls it: the button, the menu entry and the key come with 163n's gate. */
// @public Item 163g builds this entry on purpose; item 163n's button, menu entry and key call it.
export const openLaneInWindow = (laneId: string): Promise<OpenResult> => getDisplay().open(laneId);
/** The More menu's, the palette's and the placeholder's Return: the lane is main's again, and main comes forward. */
export const returnLaneToMain = (): Promise<void> => getDisplay().giveBack(null, { focusMain: true });
/** Main's start-up, once the session list is back (main.tsx): the lane window the page before this one kept is shown from this page again
 *  (item 221). Nothing when no window was kept, which is every start but a load of main's page while a lane was in the window. */
export const adoptCarriedWindow = (): Promise<AdoptResult> => getDisplay().adopt();

// What the places that take the person to a lane or a terminal use to bring the right window forward (holder.ts): the shell's own two
// focus commands, through the stand-in a browser spec put in the page when there is one, and a page with no shell brings nothing.
// Installed when this module loads, which is before any window can exist, since this module is what makes one.
const reach = (): DisplayShell | null => standIn()?.shell ?? (inTauri() ? shellDisplay : null);
setForwarder({
  forward: async (target) => (await reach()?.focus(target)) === true,
  main: async () => (await reach()?.focusMain()),
  held: async () => (await reach()?.read())?.lifecycle === "ready",
  giveBack: () => getDisplay().giveBack("closed"),
  // the store's switch of shop asks first (item 163m); with nothing in the window the display answers at once, and asks the shell nothing
  scopeChanging: () => getDisplay().beforeScopeChange(),
});

/** For a browser spec: when it has put a stand-in for the shell in the page, the display is reachable from the page to drive it. The
 *  stand-in is set before any module loads, so this reads it once, as this module is loaded. A page with none has no handle. */
function exposeDisplayForTests(): void {
  if (!standIn()) return;
  (window as unknown as { __manutDisplay?: unknown }).__manutDisplay = { open: openLaneInWindow, giveBack: returnLaneToMain, dismissNote: () => getDisplay().dismissNote() };
}
exposeDisplayForTests();
