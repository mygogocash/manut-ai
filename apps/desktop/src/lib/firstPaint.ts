// When a page's rows and body arrive, decided once (item 85c, docs/motion.md "Lists and pages"). The Motion board's Rise
// is for something that ARRIVES, so it plays the first time a page shows its content in a session and never again: not
// on a re-render, a refetch, a filter, a sort, a row added later, or coming back to the page.
//
// Pages name what arrives in their markup, with attributes and no hook (the tests read a page's element tree without
// React, and a view stays a plain function of its props):
//   data-arrive="<key>"      a container whose rows rise; `<key>` is spent for the session once its rows have shown
//   data-arrive-rows="<css>" which descendants are the rows (a selector relative to the container)
//   data-ask                 on a row that IS an ask or a decision waiting: it fades where it stands, never moves
//   data-arrive-body="<key>" a page's body, which fades in once (the page's header stays still)
//   data-flip-list           a container whose `data-flip="<key>"` children slide when they are reordered
//   data-flip-scope="<s>"    a change of scope (a filter, a search) is another list, not a row moving: no slide
// One driver (`startMotionDriver`, called once from main.tsx) watches the document and does the rest.
import { moved } from "./flip";
import { prefersReducedMotion } from "./reducedMotion";

/** How long a page counts as arriving: the last of Rise's four steps (0.5 s and 4 x 50 ms) with a little to spare. */
export const ARRIVING_MS = 800;

const spent = new Set<string>();

/** This page's rows have arrived in this session already. */
export const hasArrived = (key: string): boolean => spent.has(key);
/** Spends the key: the page has shown its content once. */
export const markArrived = (key: string): void => void spent.add(key);
/** For tests: a fresh session. */
export const resetArrived = (): void => spent.clear();

/** Each row's step: its place among the rows that share its parent, so the stagger runs per list and Home's three parts
 *  each start from the first step. The CSS caps it at four. */
export function stepsOf<P>(parents: readonly P[]): number[] {
  const seen = new Map<P, number>();
  return parents.map((p) => {
    const n = seen.get(p) ?? 0;
    seen.set(p, n + 1);
    return n;
  });
}

interface ListState {
  keys: string;
  tops: Map<string, number>;
  scope: string;
  width: number;
  elWidth: number;
}

interface ActiveSlide {
  anim: Animation;
  dy: number;
}

const done = new WeakSet<Element>();
const lists = new WeakMap<Element, ListState>();
const runningSlides = new WeakMap<HTMLElement, ActiveSlide>();
const listSlides = new WeakMap<Element, Map<string, ActiveSlide>>();


/** Runs what the driver does for arrivals once; exported for the tests, which have no observer to wait on. */
export function arrive(): void {
  // With reduced motion nothing arrives: the key is still spent (so the page is not "new" again if the setting changes), but no
  // class is put on, because a class that only waits out a timer leaves a composited layer behind that is dropped 800 ms later,
  // and that re-draws the page's edges inside a frame a person would call still (item 357, the Motion board's reduced-motion spec).
  const still = prefersReducedMotion();
  for (const el of document.querySelectorAll<HTMLElement>("[data-arrive-body]")) {
    if (done.has(el)) continue;
    done.add(el);
    const key = `body:${el.dataset.arriveBody}`;
    if (hasArrived(key)) continue;
    markArrived(key);
    if (still) continue;
    el.classList.add("arriving");
    setTimeout(() => el.classList.remove("arriving"), ARRIVING_MS);
  }
  for (const el of document.querySelectorAll<HTMLElement>("[data-arrive]")) {
    if (done.has(el)) continue;
    const rows = [...el.querySelectorAll<HTMLElement>(el.dataset.arriveRows || ":scope > li")];
    // A page with nothing to show yet is looked at again when its rows come.
    if (rows.length === 0) continue;
    done.add(el);
    const key = el.dataset.arrive!;
    if (hasArrived(key)) continue;
    markArrived(key);
    if (still) continue;
    const steps = stepsOf(rows.map((r) => r.parentElement));
    rows.forEach((r, i) => {
      r.style.setProperty("--i", String(steps[i]));
      // An ask or a decision waiting fades where it stands; every other row rises.
      r.classList.add(r.hasAttribute("data-ask") ? "mo-fade" : "mo-rise");
    });
    setTimeout(
      () =>
        rows.forEach((r) => {
          r.classList.remove("mo-rise", "mo-fade");
          r.style.removeProperty("--i");
        }),
      ARRIVING_MS,
    );
  }
}

const token = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const ms = (v: string, fallback: number) => {
  const n = v.endsWith("ms") ? parseFloat(v) : v.endsWith("s") ? parseFloat(v) * 1000 : NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Reads `--move-fade-out` from `:root` (0 under reduced motion), falling back to 150 ms so row leaves stay bound to motion.css. */
export function fadeOutMs(): number {
  if (prefersReducedMotion()) return 0;
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return 150;
  return ms(token("--move-fade-out", "150ms"), 150);
}

function startSlide(node: HTMLElement, dy: number, duration: number, easing: string): Animation | undefined {
  if (!node.animate) return undefined;
  const frames = [{ transform: `translateY(${dy}px)` }, { transform: "none" }];
  try {
    return node.animate(frames, { duration, easing });
  } catch {
    // Fall back to the plain ease if an engine rejects the spring token value in WAAPI.
    try {
      return node.animate(frames, { duration, easing: token("--ease-plain", "ease-out") });
    } catch {
      return undefined;
    }
  }
}

function cancelSlide(listEl: Element, key: string, node: HTMLElement): void {
  const active = runningSlides.get(node);
  if (!active) return;
  runningSlides.delete(node);
  const byKey = listSlides.get(listEl);
  if (byKey?.get(key) === active) byKey.delete(key);
  try {
    active.anim.cancel();
  } catch {
    /* animation already finished or detached */
  }
}

/** Returns the current visual vertical offset (px) of a row mid-slide inside `listEl`, or 0 when resting.
 *  Lets a row that leaves mid-slide fade out from its painted position rather than snapping to rest first. */
export function flipOffset(listEl: Element | null, key: string): number {
  if (!listEl) return 0;
  const active = listSlides.get(listEl)?.get(key);
  if (!active || active.anim.playState === "finished" || active.anim.playState === "idle") return 0;
  const progress = active.anim.effect?.getComputedTiming?.().progress;
  if (typeof progress !== "number" || !Number.isFinite(progress)) return 0;
  return active.dy * (1 - Math.min(1, Math.max(0, progress)));
}

/** Runs what the driver does for FLIP list slides once; exported for unit tests. */
export function flip(): void {
  const still = prefersReducedMotion();
  for (const el of document.querySelectorAll<HTMLElement>("[data-flip-list]")) {
    const items = [...el.querySelectorAll<HTMLElement>("[data-flip]")].filter((c) => !c.hasAttribute("data-leaving"));
    const keys = items.map((c) => c.dataset.flip!).join("\u0000");
    const scope = el.dataset.flipScope ?? "";
    const was = lists.get(el);
    const elWidth = Math.round(el.getBoundingClientRect().width);

    if (still) {
      // With reduced motion on, stop any running slide immediately and record the resting layout tops.
      for (const c of items) cancelSlide(el, c.dataset.flip!, c);
      listSlides.delete(el);
      const base = el.getBoundingClientRect().top;
      const tops = new Map<string, number>();
      for (const c of items) tops.set(c.dataset.flip!, c.getBoundingClientRect().top - base);
      lists.set(el, { keys, tops, scope, width: innerWidth, elWidth });
      continue;
    }

    // Unrelated DOM mutations outside this list must not cancel or re-measure slides already in flight.
    if (was && was.keys === keys && was.scope === scope && was.width === innerWidth && was.elWidth === elWidth) continue;

    // Read each sliding row's painted top while its slide is still active, then stop its slide and read where it rests.
    // The difference is the exact in-flight offset, so a second remove or an undo starts smoothly from where each row is now.
    const baseBefore = el.getBoundingClientRect().top;
    const visualTops = new Map<string, number>();
    for (const c of items) {
      const k = c.dataset.flip!;
      if (runningSlides.has(c)) visualTops.set(k, c.getBoundingClientRect().top - baseBefore);
    }

    for (const c of items) cancelSlide(el, c.dataset.flip!, c);
    const present = new Set(items.map((c) => c.dataset.flip!));
    const prevSlides = listSlides.get(el);
    if (prevSlides) {
      for (const [k, active] of prevSlides) {
        if (present.has(k)) continue;
        try {
          active.anim.cancel();
        } catch {
          /* detached */
        }
        prevSlides.delete(k);
      }
    }

    const baseRest = el.getBoundingClientRect().top;
    const nodes = new Map<string, HTMLElement>();
    const tops = new Map<string, number>();
    const inFlight = new Map<string, number>();
    for (const c of items) {
      const k = c.dataset.flip!;
      const restTop = c.getBoundingClientRect().top - baseRest;
      nodes.set(k, c);
      tops.set(k, restTop);
      const visual = visualTops.get(k);
      if (visual !== undefined) inFlight.set(k, visual - restTop);
    }

    lists.set(el, { keys, tops, scope, width: innerWidth, elWidth });
    // A new scope is another list; a different window or container width reflowed everything.
    if (!was || was.scope !== scope || was.width !== innerWidth || was.elWidth !== elWidth) continue;

    // Move tokens from motion.css (--move-move 360ms, --spring-move with no overshoot).
    const duration = ms(token("--move-move", "360ms"), 360);
    if (duration <= 0) continue;
    const easing = token("--spring-move", token("--ease-plain", "ease-out"));

    let byKey = listSlides.get(el);
    if (!byKey) {
      byKey = new Map();
      listSlides.set(el, byKey);
    }
    for (const [k, dy] of moved(was.tops, tops, inFlight)) {
      const node = nodes.get(k);
      if (!node) continue;
      const anim = startSlide(node, dy, duration, easing);
      if (!anim) continue;
      const entry: ActiveSlide = { anim, dy };
      runningSlides.set(node, entry);
      byKey.set(k, entry);
      const clear = () => {
        if (runningSlides.get(node) === entry) runningSlides.delete(node);
        if (byKey.get(k) === entry) byKey.delete(k);
      };
      anim.onfinish = clear;
      anim.oncancel = clear;
    }
  }
}

let started = false;
/** Watches the document for pages that name their moves, once. Returns a stop for tests. */
export function startMotionDriver(): () => void {
  if (started || typeof MutationObserver === "undefined") return () => {};
  started = true;
  let queued = false;
  const run = () => {
    queued = false;
    arrive();
    flip();
  };
  const watch = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(run);
  });
  watch.observe(document.body, { childList: true, subtree: true });
  run();
  return () => {
    watch.disconnect();
    started = false;
  };
}
