import { invoke } from "@tauri-apps/api/core";
import { laneClearing } from "../sessions/windowHeld";
import { registration, type Registration } from "./bridge";
import { decodeTarget, type Target } from "./protocol";

// Main's commands about the second window (src-tauri/src/windows.rs, and windows/focus.rs since item 163l). They are main's alone: the
// shell's caller guard refuses every other label, so this module is imported by the owner's display (display.ts) and never by a
// secondary's page, which keeps them out of its module graph (secondary.test.ts).

/** What main reads of the secondary it made: the target the shell gave it, whether the shell still holds it as a ready window, and
 *  whether its page has been given its view. It is a fact about the window and nothing to decide with. */
export interface DisplayView {
  readonly target: Target;
  readonly lifecycle: "ready" | "revoked";
  readonly displayGeneration: number;
  readonly viewed: boolean;
  /** The window has the keyboard now, by its own focus events: a lane the person is looking at in it is watched, as one in main is. */
  readonly focused: boolean;
}

export interface DisplayShell {
  /** Makes the fixed window for `target`: the shell registers the target first and revokes it again when the window cannot be made.
   *  Rejects when none was made; nothing about why is passed on, since a rejection's text can carry runtime details. */
  open(target: Target): Promise<Registration>;
  /** Gives the display back by main's own act: the registration is revoked, so the window asks for nothing more, and the window
   *  closes. Nothing to do for a window that is already gone, so it is safe to repeat. */
  close(): Promise<void>;
  /** Whether the shell holds a secondary, and what it knows of it; null before one was made. */
  read(): Promise<DisplayView | null>;
  /** Brings the second window forward (shown, unminimized, focused) when the shell holds it for exactly `target`, and says whether it
   *  did. The shell decides by its own record of which window holds what: a target that is not in the window, or a window that is gone,
   *  is false and moves nothing. Only for what a person asked for, never for a background event. */
  focus(target: Target): Promise<boolean>;
  /** Brings main forward from wherever it is, as the tray's Open does (hidden in the menu bar, minimised, behind the second window). */
  focusMain(): Promise<void>;
  /** The lane window a page of main before this one kept for it when it loaded again (item 221), once: its registration under this page's
   *  owner epoch, or null when none was kept. Optional, so a stand-in that keeps no window (a test's) has none to give. */
  takeCarried?(): Promise<Registration | null>;
}

/** Checks what the shell answered before anything acts on it. A shell that answers anything but a ready or revoked window with a
 *  target the protocol accepts is an error, so a page that was told nothing believes nothing. */
export function displayView(input: unknown): DisplayView | null {
  if (input === null) return null;
  const bad = () => new Error("window_display_invalid");
  if (!input || typeof input !== "object") throw bad();
  const r = input as Record<string, unknown>;
  if ((r.lifecycle !== "ready" && r.lifecycle !== "revoked") || typeof r.viewed !== "boolean" || typeof r.focused !== "boolean") throw bad();
  const generation = r.displayGeneration;
  if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) throw bad();
  if (!r.target || typeof r.target !== "object") throw bad();
  const target = decodeTarget(r.target);
  if (!target.ok) throw bad();
  return Object.freeze({ target: target.value, lifecycle: r.lifecycle, displayGeneration: generation, viewed: r.viewed, focused: r.focused });
}

/** How long main waits, at most, for the shell to answer the deliberate sign-outs' words about lane windows before it asks for a lane's
 *  window (`open`, item 377). The shell answers at once, so a wait this long means it will not: the open fails then, with no window asked
 *  for, rather than a window made where the shell's fence could still fall on it, or the display left on its way for good. */
export const LANE_CLEAR_WAIT_MS = 5_000;

/** Runs `ask` once the shell has answered every deliberate sign-out's word about lane windows said so far (`laneClearing`), one said while
 *  this waited included, with nothing awaited between the last look and `ask`. When they are not all answered within `LANE_CLEAR_WAIT_MS`,
 *  or the newest was not confirmed, it fails and `ask` never runs (CodeRabbit on #1180). */
async function afterLaneClearing<T>(ask: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), LANE_CLEAR_WAIT_MS);
  });
  try {
    for (let word = laneClearing(); ; word = laneClearing()) {
      const answered = await Promise.race([word, late]);
      if (answered === "late") throw new Error("lane_clear_late");
      // a word said while this waited decides instead
      if (laneClearing() !== word) continue;
      // The newest word was not confirmed: the lane window open then may not be fenced, so no window is asked for until a later sign-out's
      // word is, or main's page loads again. Nothing retries the word (`laneCleared`).
      if (!answered) throw new Error("lane_clear_failed");
      return ask();
    }
  } finally {
    clearTimeout(timer);
  }
}

export const shellDisplay: DisplayShell = {
  // the target is the whole of what a page says: no address, label, size or script of its own choosing makes a window
  open: async (target) => {
    const ask = () => invoke<unknown>("windows_open_secondary", { target });
    // A lane's window only after a deliberate sign-out's word about lane windows is answered and confirmed, so the shell fences the window
    // open then, never this one. A terminal's window does not wait: that fence governs no terminal's window (windows.rs `shown_lane`), so
    // a word refused or still on its way holds none of them up (CodeRabbit on #1180).
    const made = registration(await (target.kind === "lane" ? afterLaneClearing(ask) : ask()));
    if (made.role !== "secondary") throw new Error("window_registration_invalid");
    return made;
  },
  close: async () => {
    await invoke("windows_close_secondary");
  },
  read: async () => displayView(await invoke<unknown>("windows_display")),
  // true only for the one word the shell says, so a page that was told something else brings nothing forward in its own mind either
  focus: async (target) => (await invoke<unknown>("windows_focus_target", { target })) === true,
  focusMain: async () => {
    await invoke("windows_focus_main");
  },
  takeCarried: async () => {
    const kept = await invoke<unknown>("windows_take_carried");
    if (kept === null) return null;
    const made = registration(kept);
    if (made.role !== "secondary") throw new Error("window_registration_invalid");
    return made;
  },
};
