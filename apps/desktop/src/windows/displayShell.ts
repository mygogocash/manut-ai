import { invoke } from "@tauri-apps/api/core";
import { registration, type Registration } from "./bridge";
import { decodeTarget, type Target } from "./protocol";

// Main's three commands about the second window (src-tauri/src/windows.rs). They are main's alone: the shell's caller guard refuses
// every other label, so this module is imported by the owner's display (display.ts) and never by a secondary's page, which keeps
// them out of its module graph (secondary.test.ts).

/** What main reads of the secondary it made: the target the shell gave it, whether the shell still holds it as a ready window, and
 *  whether its page has been given its view. It is a fact about the window and nothing to decide with. */
export interface DisplayView {
  readonly target: Target;
  readonly lifecycle: "ready" | "revoked";
  readonly displayGeneration: number;
  readonly viewed: boolean;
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
}

/** Checks what the shell answered before anything acts on it. A shell that answers anything but a ready or revoked window with a
 *  target the protocol accepts is an error, so a page that was told nothing believes nothing. */
export function displayView(input: unknown): DisplayView | null {
  if (input === null) return null;
  const bad = () => new Error("window_display_invalid");
  if (!input || typeof input !== "object") throw bad();
  const r = input as Record<string, unknown>;
  if ((r.lifecycle !== "ready" && r.lifecycle !== "revoked") || typeof r.viewed !== "boolean") throw bad();
  const generation = r.displayGeneration;
  if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) throw bad();
  if (!r.target || typeof r.target !== "object") throw bad();
  const target = decodeTarget(r.target);
  if (!target.ok) throw bad();
  return Object.freeze({ target: target.value, lifecycle: r.lifecycle, displayGeneration: generation, viewed: r.viewed });
}

export const shellDisplay: DisplayShell = {
  // the target is the whole of what a page says: no address, label, size or script of its own choosing makes a window
  open: async (target) => {
    const made = registration(await invoke<unknown>("windows_open_secondary", { target }));
    if (made.role !== "secondary") throw new Error("window_registration_invalid");
    return made;
  },
  close: async () => {
    await invoke("windows_close_secondary");
  },
  read: async () => displayView(await invoke<unknown>("windows_display")),
};
