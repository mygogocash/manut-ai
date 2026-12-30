// The timeline's way back: a "Jump to latest" pill as soon as the person detaches above the bottom (with "· N new"
// once messages came in since they scrolled up), and a one-line header with the person's last message while the
// answer below it is read (that bubble scrolled off the top). Both sit in the scrolling column on 0-high sticky anchors,
// so they take no room and never move the messages.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { t } from "../../i18n";
import type { TimelineItem } from "../../state/store";
import { distanceFromBottom, isAwayFromBottom, maxScrollTop } from "./timelineScroll";

/** The kinds that count as a new message under the pill: what people and the team said, and the line that says a member has the work
 *  (item 383c3a), which is what came of a message. */
const counts = (it: TimelineItem) => it.kind === "user" || it.kind === "assistant" || it.kind === "given";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const scrollBehavior = (): ScrollBehavior => (reduced() ? "auto" : "smooth");

/** How many messages came in since the person let go of the bottom, when `since` holds the messages they had then. Messages put above
 *  everything they had are older ones that Show older read (item 102l-6), not messages that came in since: only what is below the first
 *  message they had counts. (An answer slotted above a message sent while it was being written is below that first one, and counts.) */
export function freshSince(items: readonly TimelineItem[], since: ReadonlySet<string>): number {
  const held = items.findIndex((i) => since.has(i.id));
  return items.filter((i, k) => counts(i) && !since.has(i.id) && k > held).length;
}

export interface TimelineNav {
  /** detached above the bottom */
  away: boolean;
  /** messages that arrived since the person let go of the bottom */
  fresh: number;
  /** the person's last message while its bubble is above the view, else null */
  pin: { id: string; text: string } | null;
  /** read the scroll position again (after a scroll, a reflow, new items) */
  measure(): void;
  /** the person let go of the bottom (true) or came back to it (false) */
  letGo(off: boolean): void;
  jump(): void;
  showPin(): void;
}

/** `pinned` is the Timeline's own stick-to-bottom flag: the pill's click sets it again. `onScrollSync` lets the
 *  caller keep its tracked scroll baseline synchronized when `jump()` moves immediately (reduced motion / tests). */
export function useTimelineNav(
  ref: RefObject<HTMLDivElement | null>,
  items: TimelineItem[],
  bot: string,
  pinned: { current: boolean },
  onScrollSync?: (top: number) => void,
): TimelineNav {
  const [away, setAway] = useState(false);
  const [pin, setPin] = useState<{ id: string; text: string } | null>(null);
  const [since, setSince] = useState<Set<string> | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // the latest own message, the only one the header carries
  const own = [...items].reverse().find((i) => i.kind === "user");
  const ownId = own?.id ?? null;
  const ownText = own && own.kind === "user" ? own.text.replace(/\s+/g, " ").trim() : "";

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setAway(isAwayFromBottom(pinned.current, distanceFromBottom(el)));
    let next: { id: string; text: string } | null = null;
    if (ownId && ownText) {
      const row = el.querySelector<HTMLElement>(`[data-item="${CSS.escape(ownId)}"]`);
      // only while something is drawn under it (the answer being read) and its bubble is wholly above the view
      const after = row?.nextElementSibling;
      if (row && after && !after.classList.contains("tl-anchor") && row.getBoundingClientRect().bottom <= el.getBoundingClientRect().top + 4) next = { id: ownId, text: ownText };
    }
    setPin((p) => (p?.id === next?.id && p?.text === next?.text ? p : next));
  }, [ref, pinned, ownId, ownText]);

  const letGo = useCallback((off: boolean) => {
    setSince((s) => (off ? (s ?? new Set(itemsRef.current.filter(counts).map((i) => i.id))) : null));
  }, []);

  // another chat: start over
  useEffect(() => {
    setSince(null);
    setAway(false);
    setPin(null);
  }, [bot]);

  useEffect(() => measure(), [measure, items]);

  const jump = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    pinned.current = true;
    setSince(null);
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: scrollBehavior() });
    onScrollSync?.(Math.min(el.scrollTop, maxScrollTop(el)));
  }, [ref, pinned, onScrollSync]);

  const showPin = useCallback(() => {
    const el = ref.current;
    if (!el || !pin) return;
    const target = el.querySelector<HTMLElement>(`[data-item="${CSS.escape(pin.id)}"]`);
    if (!target) return;
    const was = pinned.current;
    pinned.current = false;
    if (was) letGo(true);
    target.scrollIntoView({ block: "start", behavior: scrollBehavior() });
    measure();
  }, [ref, pin, pinned, letGo, measure]);

  const fresh = since ? freshSince(items, since) : 0;
  return { away, fresh, pin, measure, letGo, jump, showPin };
}

/** The sticky top anchor with the person's last message (one muted line; a click brings the bubble back). */
export function PinnedOwn({ nav }: { nav: TimelineNav }) {
  return (
    <div className="tl-anchor tl-anchor-top" aria-hidden={nav.pin ? undefined : true} data-find-skip>
      {nav.pin && (
        <button type="button" className="tl-pin" data-testid="pinned-own" data-pin={nav.pin.id} title={nav.pin.text} aria-label={t("tl.pinnedOwn", { text: nav.pin.text })} onClick={nav.showPin}>
          <span className="tl-pin-t">{nav.pin.text}</span>
        </button>
      )}
    </div>
  );
}

/** The sticky bottom anchor with the pill. */
export function JumpPill({ nav }: { nav: TimelineNav }) {
  const label = nav.fresh ? `${t("tl.jump")} · ${t("tl.jumpNew", { n: nav.fresh })}` : t("tl.jump");
  return (
    <div className="tl-anchor tl-anchor-bottom" aria-hidden={nav.away ? undefined : true} data-find-skip>
      {nav.away && (
        <button type="button" className="tl-jump" data-testid="jump-bottom" data-new={nav.fresh} onClick={nav.jump}>
          {label}
        </button>
      )}
    </div>
  );
}
