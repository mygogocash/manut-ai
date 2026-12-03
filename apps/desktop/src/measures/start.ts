// How long the page's start takes (item 212): the first paint, the session list drawn, and the first event of each chat that
// continued by itself. Each is told to the shell once, as milliseconds on the page's own clock from the load's start, so the
// shell can say it from the process's start (the load's own start is the shell's) and keep it with the launch.
//
// A page that loads again (a reload, a content process that ended) tells all of these again, as a new load; the shell attaches
// them to the newest load. In a window that is hidden at start no frame is drawn, so no paint or list is told, and a chat's first
// event is told whenever it comes.
import { tell } from "./shell";

type Clock = () => number;
const pageClock: Clock = () => (typeof performance === "undefined" ? 0 : performance.now());

let paint = false;
let list = false;
/** Chats that continued by themselves at this start and have not spoken yet. */
const waiting = new Set<string>();

/** The page's clock reads `ms` since the load began, and was told once for each part. */
const once = (kind: "first_paint" | "list", ms: number): void => tell((h) => h.mark(kind, ms));

/** The first paint, once: the page's own paint timing where WebKit gives it, else the first frame drawn after this call. */
export function watchFirstPaint(now: Clock = pageClock): void {
  if (paint) return;
  paint = true;
  const told = (ms: number) => once("first_paint", ms);
  try {
    // An observer asked for an entry type its engine does not support does not throw: it never fires. So the engine is asked
    // first, and one that does not list paint (or does not list at all) takes the frame below, which would else never be reached.
    if (typeof PerformanceObserver !== "undefined" && (PerformanceObserver.supportedEntryTypes ?? []).includes("paint")) {
      let seen = false;
      const observer = new PerformanceObserver((entries) => {
        if (seen) return;
        const at = entries.getEntries().find((e) => e.name === "first-paint") ?? entries.getEntries()[0];
        if (!at) return;
        seen = true;
        observer.disconnect();
        told(at.startTime);
      });
      observer.observe({ type: "paint", buffered: true });
      return;
    }
  } catch {
    /* paint timing is not here: the frame below stands in for it */
  }
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(() => told(now())));
}

/** The session list was drawn (its section's first commit). Once per page. */
export function listDrawn(now: Clock = pageClock): void {
  if (list) return;
  list = true;
  once("list", now());
}

/** A chat will continue by itself at this start: its first event is told. Only a chat the terminal helper kept does (sessions.ts, in
 *  `restore`); a saved chat that was not kept is never started again by the app, so it waits for the person's Resume and is no start's. */
export function chatContinues(id: string): void {
  waiting.add(id);
}

/** A chat that was to continue by itself did not: its start failed (the helper could not be asked, or holds no lane of it), so it
 *  waits paused. What it says after a Resume the person presses later is that person's start, and not this one's. */
export function chatNotContinuing(id: string): void {
  waiting.delete(id);
}

/** A chat's process said its first thing. Told only for a chat that continued by itself, and once for it. */
export function chatSpoke(id: string, now: Clock = pageClock): void {
  if (!waiting.delete(id)) return;
  const ms = now();
  tell((h) => h.mark("chat", ms));
}

/** Tests only. */
export function resetStart(): void {
  paint = false;
  list = false;
  waiting.clear();
}
