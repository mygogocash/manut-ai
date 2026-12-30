// Approval and clarify cards (timeline slot "cards"). While open: a small card with buttons. Once answered
// (or once its turn is over, or the gateway gave up on it) it collapses to one gray line.
//
// Keys, only while the card has focus (never global): on an approval 1 / 2 / 3 = Not now / Approve / Allow for
// the rest of this chat (item 309); on a question the digit of a numbered choice picks it ("Other…" is the last number, never while typing
// in a field or composing) and Enter picks the focused choice or sends the text. The sidebar's Needs-you strip and ⌘J
// scroll a card into view and focus it.
//
// An ask of Manut or a team member (item 380b, teamAsk.ts) is drawn as the approved flow draws one (flows/approvals.md): the message as a
// message (MessageBox.tsx), a main button that names the act, then Change and Not now, and one menu for the rest. While any of a long
// message is out of sight that button only shows it. A coding agent's ask keeps its own buttons, order, words and printed keys.
//
// Needs you draws these same cards (item 380d, pages/NeedsPage.tsx), so an ask is answered there by the one way it is answered here. A card
// there is given its `place`: the face and name of who asks and since when, a way to its chat, and the next card for the focus once it is over.
// A chat's card has no place, and nothing of this changes it.
//
// An ask from one of several shops (docs/several-shops.md) names its shop at the top, and offers what the person's role
// there allows: where a helper may not decide (money, a public post, a payment, a command) the card says who may, and
// offers Ask <owner> instead, which passes the request on with a note, once; a note passed on shows on the card, in the
// canvas's People board words ("Passed on by Mint", "Mint: <note>").
import "./cards.css";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { Menu, Spinner, type MenuItem } from "@manut/ui-kit";
import { deskText } from "../../canvas/deskCopy";
import { dayTime } from "../../app/time";
import type { SlotProps } from "../../features";
import type { ApprovalChoice, AskSubagent, ClarifyAnswers, ClarifyQuestion } from "../../lib/protocol";
import { useShowingCache } from "../../runtime/link";
import { useLanded } from "../parts/arrival";
import { COPIED_MS } from "../parts/Copy";
import { askOpen, getStore, shopName, useStore, type ApprovalItem, type ClarifyItem, type TimelineItem } from "../../state/store";
import { onDraftGen } from "../../app/draftScope";
import { clearAskNote, useAskNote } from "./askNote";
import {
  answerOf,
  choiceIndexForKey,
  clearAllQuestionDrafts,
  clearQuestionDraft,
  EMPTY,
  onQuestionDraftSize,
  parseChoice,
  pruneQuestionDrafts,
  questionDraftBots,
  questionDraftKey,
  readQuestionDraft,
  saveQuestionDraft,
  type Pick,
  type QuestionDraft,
} from "./choices";
import { ALLOW_LABEL, buttonId, checkApprovalStatus, EXPIRED_LABEL, expiredLabel, passOn, settleApproval, settleQuestion, type CardButton } from "./respond";
import { getOperationRecord, subscribeOperationLedger } from "./reconcileOp";
import { helpedShop, shopAskLines } from "../../lib/shops";
import { accessFor, barredWords, cachedHelperPlace, deriveStoreAccessSnapshot, type HelperAccessSnapshot } from "../../pages/helperAccess";
import { askTurn } from "../../pages/needsStates";
import { riskOf } from "./risk";
import { plainAsk } from "./plain";
import { t } from "../../i18n";
import { Markdown } from "../parts/Markdown";
import { composing, holdImeEnter } from "../../lib/ime";
import { focusIfLost, focusLost } from "../../lib/focusLost";
import { prefersReducedMotion } from "../../lib/reducedMotion";
import { maskCommand, maskSecrets, revealHidden, showCommand } from "../../lib/secrets";
import { cardButtons, KitSays, kitDoneText, useKitCard } from "../../code/KitCardParts";
import { addRule, updateKitProjects } from "../../code/project";
import { computerAsk } from "../../computer/computer";
import { PhotoReadCard } from "../../computer/PhotoReadCard";
import { parsePhotoReadAsk, type PhotoReadActor } from "../../computer/photoReadGrant";
import { computerWords } from "./computerCard";
import { useAskDisplay } from "../../windows/useAskDisplay";
import { windowQuestionParts } from "../../windows/questionParts";
import { Icon } from "../../ui/icons";
import type { FaceState } from "@manut/faces";
import { formatMoney } from "@manut/format";
import { Avatar, DrawnFace } from "../../ui";
import { memberLook } from "../../ui/face";
import { AskAgain, canChange, ChangeEditor } from "./AskChange";
import { MessageBox, useWholeMessage } from "./MessageBox";
import { canOpenReviewDialog, ReviewDialog } from "./ReviewDialog";
import { STILL_SENDING_MS, useStillSending } from "./stillSending";
import { actText, goesOut, isTeamAsk, messageOf, shownMessage } from "./teamAsk";
import { u4Text } from "./u4Copy";
import "./cardsU4.css";

export { STILL_SENDING_MS };

export const slot = "cards";

/** Clips a long recipient name in the middle so both its beginning and end remain visible (item 363; flows/approvals.md).
 *  Uses code points rather than UTF-16 code units and trims dangling combining marks at the ellipsis boundary. */
export function clipMiddle(text: string, max = 36): string {
  const chars = Array.from(text);
  if (chars.length <= max || max < 5) return text;
  const headLen = Math.ceil((max - 1) / 2);
  const tailLen = Math.floor((max - 1) / 2);
  let head = chars.slice(0, headLen).join("").replace(/\p{Mn}+$/u, "");
  let tail = chars.slice(-tailLen).join("").replace(/^\p{Mn}+/u, "");
  if (!head) head = chars.slice(0, headLen).join("");
  if (!tail) tail = chars.slice(-tailLen).join("");
  return `${head}…${tail}`;
}

/** Where a card stands when it is not in its chat (item 380d): on Needs you each card is alone, so it says whose it is and since when. */
export interface AskPlace {
  /** the face of who asks, beside the title */
  readonly face: ReactNode;
  /** who asks: the line of a card that is over begins with it */
  readonly who: string;
  /** who asks, their shop where there are several, and since when it waits: the line under the title */
  readonly line: string;
  /** opens the chat it was asked in */
  readonly open: () => void;
  /** Why the person may not answer it now (a helper's access changed, or could not be confirmed): the card keeps its words and has no answers. */
  readonly barred?: string;
  /** The access `barred` was read from, which an open Change editor or Review goes by as well. Left out where there is none to read. */
  readonly access?: HelperAccessSnapshot | null;
}

/** Selector matching any open waiting card in the timeline for post-settlement focus handoff (item 363, 383d). */
const WAITING_CARD_SELECTOR = '[data-testid="card-approval"], [data-testid="card-grouped-reply"], [data-testid="card-clarify"], [data-testid="card-interview"]';
/** Selector matching any open ask card in a chat timeline (including photo-read and thread-route cards) so an answered
 *  card never folds or slides a waiting ask below it in a chat where the 0.7 s Needs-you press guard does not run. */
const CHAT_ASK_BELOW_SELECTOR = `${WAITING_CARD_SELECTOR}, [data-testid="photo-read-card"], [data-testid="thread-route"]`;

/** Shared Web Animations id for cards sliding up on Needs you, so focus scroll and interruption share one handle. */
export const SLIDE_ANIM_ID = "needs-card-slide";
/** Attribute storing a cancelled slide's vertical offset so useStillCards resumes seamlessly after scrollIntoView. */
export const SLIDE_OFFSET_ATTR = "data-slide-offset";
/** Marker on the inert visual ghost cloned for a card folding to its line. */
export const FOLD_GHOST_ATTR = "data-card-fold-ghost";
/** Fallback durations matching M0's Move (360 ms), Fade in (160 ms) and Fade out (150 ms) tokens when styles are absent. */
export const DEFAULT_MOVE_MS = 360;
export const DEFAULT_FADE_IN_MS = 160;
export const DEFAULT_FADE_OUT_MS = 150;
/** Extra margin past a slide's nominal duration before the fallback timer guarantees the post-slide hold starts. */
export const SLIDE_GRACE_MS = 60;
const PLAIN_EASE_FALLBACK = "cubic-bezier(0.22, 1, 0.36, 1)";

export interface CardMotionTokens {
  readonly moveMs: number;
  readonly fadeInMs: number;
  readonly fadeOutMs: number;
  readonly moveEasing: string;
  readonly plainEasing: string;
}

function parseCssMs(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const n = Number.parseFloat(trimmed);
  if (!Number.isFinite(n) || n < 0) return fallback;
  if (trimmed.endsWith("ms")) return n;
  if (trimmed.endsWith("s")) return n * 1000;
  return fallback;
}

/** Reads M0's Move, Fade and curve tokens from `:root` so scripts never duplicate curves or durations. */
export function readMotionTokens(doc: Document = document): CardMotionTokens {
  if (typeof getComputedStyle !== "function" || !doc.documentElement) {
    return {
      moveMs: DEFAULT_MOVE_MS,
      fadeInMs: DEFAULT_FADE_IN_MS,
      fadeOutMs: DEFAULT_FADE_OUT_MS,
      moveEasing: PLAIN_EASE_FALLBACK,
      plainEasing: PLAIN_EASE_FALLBACK,
    };
  }
  const style = getComputedStyle(doc.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const plainEasing = read("--ease-plain") || PLAIN_EASE_FALLBACK;
  const moveEasing = read("--spring-move") || plainEasing;
  return {
    moveMs: parseCssMs(read("--move-move"), DEFAULT_MOVE_MS),
    fadeInMs: parseCssMs(read("--move-fade-in"), DEFAULT_FADE_IN_MS),
    fadeOutMs: parseCssMs(read("--move-fade-out"), DEFAULT_FADE_OUT_MS),
    moveEasing,
    plainEasing,
  };
}

/** Current vertical translation of `el` in CSS pixels from its computed transform (0 when none). */
export function translateYOf(el: HTMLElement): number {
  if (typeof getComputedStyle !== "function") return 0;
  const transform = getComputedStyle(el).transform;
  if (!transform || transform === "none") return 0;
  if (typeof DOMMatrixReadOnly !== "undefined") {
    try {
      const y = new DOMMatrixReadOnly(transform).m42;
      return Number.isFinite(y) ? y : 0;
    } catch {
      // Fall through to matrix string parsing if the runtime rejects the value.
    }
  }
  const m2d = /^matrix\([^,]+,[^,]+,[^,]+,[^,]+,[^,]+,\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\)$/i.exec(transform);
  if (m2d) return Number(m2d[1]) || 0;
  const m3d = /^matrix3d\((?:[^,]+,){13}\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?),/i.exec(transform);
  if (m3d) return Number(m3d[1]) || 0;
  return 0;
}

/** Starts a Web Animation safely, falling back to `fallbackEasing` when an engine rejects a sampled spring curve, and
 *  returning null if `animate` is unavailable or fails so callers can still run their timer-backed safety holds. */
export function safeAnimate(
  el: Element,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  fallbackEasing: string = PLAIN_EASE_FALLBACK,
): Animation | null {
  if (typeof el.animate !== "function") return null;
  try {
    return el.animate(keyframes, options);
  } catch {
    if (options.easing && options.easing !== fallbackEasing) {
      try {
        return el.animate(keyframes, { ...options, easing: fallbackEasing });
      } catch {
        // Fall through to ease-out below.
      }
    }
    try {
      return el.animate(keyframes, { ...options, easing: "ease-out" });
    } catch {
      return null;
    }
  }
}

const INTERACTIVE_BLOCK_TAGS = new Set(["FORM", "DETAILS", "TEXTAREA"]);
const INTERACTIVE_INLINE_TAGS = new Set(["BUTTON", "INPUT", "SELECT", "A", "SUMMARY", "LABEL"]);
const DROPPED_GHOST_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED"]);
const STRIPPED_ATTRS = new Set(["id", "role", "tabindex", "for", "name", "href", "open", "disabled", "contenteditable"]);
let foldGhostSeq = 0;

function sanitiseNode(node: Node, doc: Document, svgPrefix: string): Node | null {
  if (node.nodeType === Node.TEXT_NODE) return doc.createTextNode(node.textContent ?? "");
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  if (el.namespaceURI === "http://www.w3.org/2000/svg") {
    const svgClone = el.cloneNode(true) as Element;
    const idMap = new Map<string, string>();
    const svgNodes = [svgClone, ...svgClone.querySelectorAll("*")];
    for (const n of svgNodes) {
      for (const attr of [...n.attributes]) {
        const lower = attr.name.toLowerCase();
        if (lower.startsWith("data-") || lower.startsWith("aria-") || lower === "role" || lower === "tabindex") {
          n.removeAttribute(attr.name);
        } else if (lower === "id" && attr.value) {
          const renamed = `${svgPrefix}-${attr.value}`;
          idMap.set(attr.value, renamed);
          n.setAttribute("id", renamed);
        }
      }
    }
    if (idMap.size > 0) {
      for (const n of svgNodes) {
        for (const attr of [...n.attributes]) {
          if (!attr.value.includes("url(#")) continue;
          const updated = attr.value.replace(/url\(#([^)]+)\)/g, (m, id: string) => {
            const next = idMap.get(id);
            return next ? `url(#${next})` : m;
          });
          if (updated !== attr.value) n.setAttribute(attr.name, updated);
        }
      }
    }
    return svgClone;
  }

  const tag = el.tagName.toUpperCase();
  if (DROPPED_GHOST_TAGS.has(tag)) return null;
  const outTag = INTERACTIVE_BLOCK_TAGS.has(tag) ? "div" : INTERACTIVE_INLINE_TAGS.has(tag) ? "span" : tag.toLowerCase();
  const clone = doc.createElement(outTag);
  for (const attr of [...el.attributes]) {
    const lower = attr.name.toLowerCase();
    if (STRIPPED_ATTRS.has(lower) || lower.startsWith("data-") || lower.startsWith("aria-") || lower.startsWith("on")) continue;
    if ((outTag === "span" || outTag === "div") && (lower === "type" || lower === "value" || lower === "placeholder" || lower === "rows" || lower === "maxlength")) continue;
    clone.setAttribute(attr.name, attr.value);
  }
  if (tag === "INPUT" || tag === "TEXTAREA") {
    const val = (el as HTMLInputElement | HTMLTextAreaElement).value;
    if (val) clone.textContent = val;
    return clone;
  }
  for (const child of el.childNodes) {
    const next = sanitiseNode(child, doc, svgPrefix);
    if (next) clone.appendChild(next);
  }
  return clone;
}

/** Builds a strictly visual, inert, non-interactive clone of a card element for its 360 ms fold animation. Every
 *  interactive tag, id, role, tabindex, data-* and aria-* attribute is removed so focus, clicks, queries and screen
 *  readers see only the real settled line from frame 0. */
export function sanitiseFoldGhost(source: HTMLElement): HTMLElement {
  const doc = source.ownerDocument;
  const prefix = `fg${++foldGhostSeq}`;
  const out = sanitiseNode(source, doc, prefix);
  const ghost = out instanceof HTMLElement ? out : doc.createElement("div");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  ghost.inert = true;
  ghost.setAttribute(FOLD_GHOST_ATTR, "true");
  return ghost;
}

const hostPositions = new WeakMap<HTMLElement, { count: number; prev: string }>();

export interface FoldCardOptions {
  readonly host: HTMLElement | null;
  readonly ghost: HTMLElement;
  readonly oldWidth: number;
  readonly oldHeight: number;
  readonly oldRadius: string;
  readonly target: HTMLElement;
  readonly tokens: CardMotionTokens;
  readonly topOffset?: number;
  readonly onDone?: () => void;
}

/** Folds an answered card's inert visual ghost down onto its settled `target` line in Move time using only clip-path
 *  and opacity. Always cleans up via both animation completion and a timer fallback so missing/failing animations never
 *  leave a ghost behind. */
export function foldCardElement({
  host,
  ghost,
  oldWidth,
  oldHeight,
  oldRadius,
  target,
  tokens,
  topOffset = 0,
  onDone,
}: FoldCardOptions): (() => void) | null {
  if (!host || tokens.moveMs <= 0) return null;
  const targetRect = target.getBoundingClientRect();
  const cut = Math.max(0, oldHeight - targetRect.height);
  if (cut <= 1 || oldWidth <= 0 || oldHeight <= 0) return null;

  const targetStyle = typeof getComputedStyle === "function" ? getComputedStyle(target) : null;
  const newRadius = targetStyle?.borderRadius || oldRadius || "0px";
  const startRadius = oldRadius || "0px";
  const hostStyle = typeof getComputedStyle === "function" ? getComputedStyle(host) : null;
  let adjustedHost = false;
  if (hostStyle?.position === "static") {
    const tracked = hostPositions.get(host);
    if (tracked) {
      tracked.count += 1;
    } else {
      hostPositions.set(host, { count: 1, prev: host.style.position });
      host.style.position = "relative";
    }
    adjustedHost = true;
  }

  const hostRect = host.getBoundingClientRect();
  ghost.style.position = "absolute";
  ghost.style.top = `${targetRect.top - topOffset - hostRect.top}px`;
  ghost.style.left = `${targetRect.left - hostRect.left}px`;
  ghost.style.width = `${oldWidth}px`;
  ghost.style.maxWidth = "none";
  ghost.style.height = `${oldHeight}px`;
  ghost.style.margin = "0";
  ghost.style.pointerEvents = "none";
  ghost.style.zIndex = "2";
  ghost.style.boxSizing = "border-box";
  host.insertBefore(ghost, host.firstChild);

  const restoreHost = () => {
    if (!adjustedHost) return;
    const tracked = hostPositions.get(host);
    if (!tracked) return;
    tracked.count -= 1;
    if (tracked.count <= 0) {
      host.style.position = tracked.prev;
      hostPositions.delete(host);
    }
  };

  const running: Animation[] = [];
  const clipAnim = safeAnimate(
    ghost,
    [{ clipPath: `inset(0px 0px 0px 0px round ${startRadius})` }, { clipPath: `inset(0px 0px ${cut}px 0px round ${newRadius})` }],
    { duration: tokens.moveMs, easing: tokens.moveEasing, fill: "both" },
    tokens.plainEasing,
  );

  if (!clipAnim) {
    ghost.remove();
    restoreHost();
    return null;
  }

  let cleaned = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    for (const anim of running) {
      try {
        anim.cancel();
      } catch {
        // Ignore already-cancelled animations during teardown.
      }
    }
    ghost.remove();
    restoreHost();
    onDone?.();
  };

  running.push(clipAnim);

  const fadeGhost = safeAnimate(
    ghost,
    [{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }],
    { duration: tokens.moveMs, easing: tokens.plainEasing, fill: "both" },
    tokens.plainEasing,
  );
  if (fadeGhost) running.push(fadeGhost);

  for (const child of ghost.children) {
    const childFade = safeAnimate(
      child,
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: tokens.fadeOutMs, easing: tokens.plainEasing, fill: "both" },
      tokens.plainEasing,
    );
    if (childFade) running.push(childFade);
  }

  const lineFade = safeAnimate(
    target,
    [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1 }],
    { duration: tokens.moveMs, easing: tokens.plainEasing, fill: "none" },
    tokens.plainEasing,
  );
  if (lineFade) running.push(lineFade);

  timer = setTimeout(clean, tokens.moveMs + SLIDE_GRACE_MS);
  if (typeof clipAnim.finished?.then === "function") {
    void clipAnim.finished.then(clean, clean);
  }
  return clean;
}

const comesAfter = (anchor: Element, el: Element): boolean => (anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/** Whether another open ask waits below `anchor` in the same chat timeline. */
export function hasWaitingAskBelow(anchor: HTMLElement | null): boolean {
  if (!anchor) return false;
  const scope = anchor.closest('[data-testid="timeline"]') ?? anchor.closest(".pane") ?? anchor.ownerDocument;
  for (const el of scope.querySelectorAll<HTMLElement>(CHAT_ASK_BELOW_SELECTOR)) {
    if (el !== anchor && comesAfter(anchor, el)) return true;
  }
  return false;
}

/** Finds the next waiting card after `anchor` in DOM order, wrapping to the first remaining waiting card in the same container. */
export function nextWaitingCard(anchor: HTMLElement | null): HTMLElement | null {
  if (!anchor) return null;
  // On Needs you it is the next place J stops at below this one, and it never goes round to the top: a number key answers the card that has
  // the focus, and the first card may be out of sight there.
  const list = anchor.closest("[data-ask-list]");
  if (list) return [...list.querySelectorAll<HTMLElement>("[data-need-stop]")].find((el) => comesAfter(anchor, el)) ?? null;
  const scope = anchor.closest('[data-testid="timeline"]') ?? anchor.closest(".pane") ?? anchor.ownerDocument;
  const openCards = [...scope.querySelectorAll<HTMLElement>(WAITING_CARD_SELECTOR)].filter((el) => el !== anchor);
  if (!openCards.length) return null;
  const following = openCards.find((el) => comesAfter(anchor, el));
  return following ?? openCards[0] ?? null;
}

/** Finds an enabled chat composer in the same pane (or document) as fallback focus target when no waiting card remains. */
export function enabledComposer(anchor: HTMLElement | null): HTMLElement | null {
  const pane = anchor?.closest(".pane");
  const doc = anchor?.ownerDocument ?? document;
  return (
    pane?.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled)') ??
    doc.querySelector<HTMLElement>('[data-testid="composer"]:not(:disabled)')
  );
}

/** Scrolls `next` into view at its resting layout position, never mid-slide: if its card row is sliding from an earlier
 *  close, records the cancelled offset on the row so useStillCards resumes seamlessly after scrollIntoView finishes. */
function scrollRestingIntoView(next: HTMLElement): void {
  const li = next.closest<HTMLElement>("li[data-ask]");
  if (li) {
    const ty = translateYOf(li);
    const running = typeof li.getAnimations === "function" ? li.getAnimations().filter((a) => a.id === SLIDE_ANIM_ID) : [];
    if (Math.abs(ty) > 0.5 || running.length > 0) {
      const existing = Number(li.getAttribute(SLIDE_OFFSET_ATTR) ?? "0") || 0;
      li.setAttribute(SLIDE_OFFSET_ATTR, String(existing + ty));
      for (const anim of running) anim.cancel();
    }
  }
  next.scrollIntoView?.({ block: "nearest" });
}

/** On Needs you, gives the focus that a card had when it closed to the next card below, else to the card's own line. The next card is brought
 *  into view after the person's own answer (`own`) only: an ask that ended by itself never moves the page under someone who has read on. */
export function focusNextOnPage(line: HTMLElement | null, own: boolean): void {
  const next = nextWaitingCard(line);
  if (focusIfLost(next ?? line) && own && next) scrollRestingIntoView(next);
}

/** Folds an answered card in a chat to its settled line when no waiting ask sits below it and motion is allowed.
 *  When another ask waits below in a chat, the card goes to its line at once so nothing slides without the Needs-you
 *  0.7 s press guard. Also fades a standalone reply that split out of a grouped card in place. */
function useChatCardFold(
  enabled: boolean,
  isOpen: boolean,
  cardRef: RefObject<HTMLElement | null>,
  lineRef: RefObject<HTMLDivElement | null>,
  allowFold: boolean,
): void {
  const snapRef = useRef<{ el: HTMLElement; width: number; height: number; radius: string } | null>(null);
  const cleanRef = useRef<(() => void) | null>(null);
  const wasOpenRef = useRef(isOpen);
  const followupFadedRef = useRef(false);

  useEffect(
    () => () => {
      cleanRef.current?.();
      cleanRef.current = null;
      snapRef.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    if (!enabled) {
      wasOpenRef.current = isOpen;
      snapRef.current = null;
      return;
    }
    if (isOpen) {
      const el = cardRef.current;
      wasOpenRef.current = true;
      if (!el) return;
      if (!followupFadedRef.current && el.closest(".card-batch-followup")) {
        followupFadedRef.current = true;
        if (!prefersReducedMotion()) {
          const tokens = readMotionTokens(el.ownerDocument);
          if (tokens.fadeInMs > 0) {
            safeAnimate(el, [{ opacity: 0 }, { opacity: 1 }], { duration: tokens.fadeInMs, easing: tokens.plainEasing, fill: "none" }, tokens.plainEasing);
          }
        }
      }
      const capture = () => {
        const rect = el.getBoundingClientRect();
        const radius = typeof getComputedStyle === "function" ? getComputedStyle(el).borderRadius : "";
        snapRef.current = { el, width: rect.width, height: rect.height, radius };
      };
      capture();
      const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(capture);
      observer?.observe(el);
      return () => observer?.disconnect();
    }

    const justClosed = wasOpenRef.current;
    wasOpenRef.current = false;
    const snap = snapRef.current;
    snapRef.current = null;
    if (!justClosed || !allowFold || !snap) return;

    const lineEl = lineRef.current;
    if (!lineEl || prefersReducedMotion() || hasWaitingAskBelow(lineEl)) return;
    const tokens = readMotionTokens(lineEl.ownerDocument);
    if (tokens.moveMs <= 0) return;

    // Replace the bouncy Settle pop with the Move fold when folding in place.
    lineEl.classList.remove("landed");
    cleanRef.current?.();
    let clean: (() => void) | null = null;
    clean = foldCardElement({
      host: lineEl.parentElement,
      ghost: sanitiseFoldGhost(snap.el),
      oldWidth: snap.width,
      oldHeight: snap.height,
      oldRadius: snap.radius,
      target: lineEl,
      tokens,
      onDone: () => {
        if (clean && cleanRef.current === clean) cleanRef.current = null;
      },
    });
    cleanRef.current = clean;
  }, [enabled, isOpen, cardRef, lineRef, allowFold]);
}

/** Whether this blur took the focus out of its card: to another control or, on Needs you, to nothing, as a press on blank space does. A window
 *  that is left keeps its focus, and of a control that goes with the card's own change React tells no blur. */
export function focusLeft(e: FocusEvent<HTMLElement>, onPage: boolean): boolean {
  return !e.currentTarget.contains(e.relatedTarget ?? (onPage ? document.activeElement : e.currentTarget));
}

/** The face of the team member asking inside a chat card (`!place`), matching Needs you and GroupedReplyCard's 30% portrait. */
function teamActorFace(state: ReturnType<typeof useStore>, bot: string, item: ApprovalItem, faceState: FaceState = "ask"): ReactNode {
  const byDisplay = item.member ? state.bots.find((b) => b.display_name === item.member || b.name === item.member)?.name : undefined;
  const memberId = item.memberId || byDisplay || (bot.startsWith("fold:") ? bot.split(":")[1] ?? "buddy" : bot);
  if (item.shop && item.shop.id !== state.shops.current) {
    return <DrawnFace look={memberLook(memberId)} state={faceState} size={40} />;
  }
  return <Avatar bot={memberId} size={40} state={faceState} />;
}

/** Returns a validated non-negative safe integer satang amount, or undefined for malformed/unsafe values. */
function safeSatang(satang: number | undefined): number | undefined {
  return typeof satang === "number" && Number.isSafeInteger(satang) && satang >= 0 ? satang : undefined;
}

/** Returns an item whose amountSatang is omitted when malformed so actText never throws RangeError. */
function actItemOf(item: ApprovalItem): ApprovalItem {
  if (item.amountSatang === undefined || safeSatang(item.amountSatang) !== undefined) return item;
  const { amountSatang: _badAmount, ...rest } = item;
  return rest;
}

/** Formats a validated non-negative safe integer satang amount, returning null for malformed or unsafe values. */
function formatSafeSatang(satang: number | undefined): string | null {
  const safe = safeSatang(satang);
  return safe === undefined ? null : formatMoney(safe, { always: true });
}

/** Structured facts shown under the exact message and above the buttons: recipient and amount (integer satang). */
function CardFacts({ recipient, amountSatang }: { recipient: string; amountSatang?: number }) {
  const amount = formatSafeSatang(amountSatang);
  if (!recipient && !amount) return null;
  return (
    <dl className="card-facts" data-testid="card-facts">
      {recipient && (
        <div className="card-fact">
          <dt className="card-fact-k">{t("card.review.recipient")}</dt>
          <dd className="card-fact-v card-recipient" data-testid="card-recipient" title={recipient}>
            {clipMiddle(recipient)}
          </dd>
        </div>
      )}
      {amount && (
        <div className="card-fact">
          <dt className="card-fact-k">{u4Text("u4.fact.amount")}</dt>
          <dd className="card-fact-v card-num" data-testid="card-amount">
            {amount}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** What a card is about: its title, and on Needs you the face of who asks beside it, with who and since when under it. */
function CardHead({ title, place, ids, badge }: { title: string; place?: AskPlace; ids: { readonly ask: string; readonly since: string }; badge?: string }) {
  if (!place) return <div className="card-title">{title}</div>;
  return (
    <div className="card-head">
      {place.face}
      <div className="card-head-words">
        <div className="card-title" id={ids.ask}>
          {title}
        </div>
        <div className="card-since" id={ids.since} data-testid="card-since">
          {place.line}
        </div>
      </div>
      {badge && (
        <span className="card-owner-tag" data-testid="card-owner-tag">
          {badge}
        </span>
      )}
    </div>
  );
}

/** The ids of what a card asks and of the line under it, for what describes the card and its way to the chat. */
export function useHeadIds(): { readonly ask: string; readonly since: string } {
  const id = useId();
  return { ask: `${id}-ask`, since: `${id}-since` };
}

/** The way from a card on Needs you to the chat it was asked in, for what came before it. A card the person may not answer has none: its
 *  chat's card reads no access of its own (item 1134). */
export function OpenChat({ place, askId }: { place?: AskPlace; askId: string }) {
  if (!place || place.barred !== undefined) return null;
  return (
    <button type="button" className="card-btn soft quiet card-open" onClick={place.open} aria-describedby={askId} data-testid="needs-open">
      <Icon name="message" />
      {t("needs.openChat")}
    </button>
  );
}

/** Formats the settled line text for an approval card: optional phone/link origin, honest status ("Sent" only when confirmed), and local time (item 363). */
export function settledText(bot: string, item: ApprovalItem): string {
  const resolved = item.resolved;
  if (!resolved) return "";
  const kitText = kitDoneText(bot, item.request_id);
  const base =
    kitText ??
    (item.delivery === "unknown"
      ? t("card.sendUnknown")
      : resolved === "once" && item.delivery === "sent"
        ? t("card.sent")
        : t(ALLOW_LABEL[resolved]));
  const origin =
    item.decidedVia === "phone" || item.decidedBy
      ? t("card.answeredOnPhone")
      : item.decidedVia === "link"
        ? t("card.answeredFromLink")
        : "";
  const when = typeof item.resolvedAt === "number" && Number.isFinite(item.resolvedAt) && item.resolvedAt > 0 ? dayTime(item.resolvedAt) : "";
  return [origin, base, when].filter(Boolean).join(" · ");
}

/** Masks secret tokens and reveals hidden or bidi control characters before rendering approval metadata (item 363). */
export function shownMeta(text: string): string {
  return revealHidden(maskSecrets(text));
}

/** Settled card shown when a provider refused to send after approval (item 363): names the refusal, keeps the unsent text copyable, and never retries or re-offers approval buttons. */
function RefusedSendCard({
  bot,
  item,
  title,
  shop,
  cardRef,
  place,
}: {
  bot: string;
  item: ApprovalItem;
  title: string;
  shop: string;
  cardRef: RefObject<HTMLDivElement | null>;
  place?: AskPlace;
}) {
  const state = useStore();
  const team = isTeamAsk(item);
  const ids = useHeadIds();
  const [copyState, setCopyState] = useState<"idle" | "done" | "failed">("idle");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyGen = useRef(0);
  useEffect(() => {
    const gen = copyGen;
    return () => {
      gen.current += 1;
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  // Prefer revised words when present so a Change edit never falls back to stale initial copyText, and mask secrets before display or copy.
  const rawUnsent = item.words ?? item.copyText;
  const unsentText = rawUnsent !== undefined ? maskSecrets(rawUnsent) : item.command ? (item.whole ? revealHidden(maskSecrets(item.command)) : maskCommand(item.command)) : "";
  const shownUnsent = unsentText ? revealHidden(unsentText) : "";
  const safeMember = item.member ? shownMeta(item.member) : "";
  const safeRecipient = item.recipient ? shownMeta(item.recipient) : "";
  const safeReason = item.sendFailed ? shownMeta(item.sendFailed) : "";
  const when = typeof item.resolvedAt === "number" && Number.isFinite(item.resolvedAt) && item.resolvedAt > 0 ? dayTime(item.resolvedAt) : "";
  const reasonLine = when ? `${safeReason} · ${when}` : safeReason;
  const copyLabel = copyState === "done" ? t("copy.done") : copyState === "failed" ? t("copy.failed") : t("card.copyText");

  const showCopy = (next: "done" | "failed", mine: number) => {
    if (copyGen.current !== mine) return;
    setCopyState(next);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => {
      if (copyGen.current === mine) setCopyState("idle");
    }, COPIED_MS);
  };

  const copyText = () => {
    if (!unsentText) return;
    const mine = ++copyGen.current;
    const wrote = navigator.clipboard?.writeText(unsentText);
    if (wrote === undefined) return showCopy("failed", mine);
    void wrote.then(
      () => showCopy("done", mine),
      () => showCopy("failed", mine),
    );
  };

  return (
    <div ref={cardRef} tabIndex={-1} className="card card-failed" data-testid="card-send-failed" role="group" aria-label={title}>
      <AskedBy who={item.subagent} />
      {place ? (
        <CardHead title={title} place={place} ids={ids} />
      ) : team ? (
        <div className="card-head card-head-team">
          {teamActorFace(state, bot, item, "idle")}
          <div className="card-head-words">
            <div className="card-title">{title}</div>
            {(safeMember || shop) && (
              <div className="card-head-meta">
                {safeMember && (
                  <div className="card-member" data-testid="card-member">
                    {t("card.fromMember", { member: safeMember })}
                  </div>
                )}
                {shop && (
                  <div className="card-shop" data-testid="card-shop">
                    {shop}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {shop && (
            <div className="card-shop" data-testid="card-shop">
              {shop}
            </div>
          )}
          {safeMember && (
            <div className="card-member" data-testid="card-member">
              {t("card.fromMember", { member: safeMember })}
            </div>
          )}
          <CardHead title={title} ids={ids} />
        </>
      )}
      <div className="card-err card-failed-reason" role="alert" data-testid="card-send-failed-reason">
        {reasonLine}
      </div>
      {shownUnsent && (messageOf(item) === null ? <CommandBlock text={shownUnsent} /> : <MessageBox text={shownUnsent} />)}
      <CardFacts recipient={safeRecipient} amountSatang={item.amountSatang} />
      {(unsentText || place) && (
        <div className="card-acts">
          {unsentText && (
            <button type="button" className="card-btn soft" data-testid="card-copy-text" onClick={copyText}>
              {copyLabel}
            </button>
          )}
          <OpenChat place={place} askId={ids.ask} />
        </div>
      )}
    </div>
  );
}

// The buttons' order and words (ANSWER_BUTTONS) and the words of a card that stopped waiting (EXPIRED_LABEL) are respond.ts's, which
// the second window's projection reads too, so a lane's card says the same thing in both windows.

/** A command in the card's mono block, whole (item 117). A long one scrolls inside the block, and by keyboard once clicked
 *  into (Home and End move the command, not the chat, whose End jumps to its bottom); it is no stop of Tab, so an answer stays the
 *  card's first. While more of it is below the fold its lower edge fades, as a long list of agents does (sessions.css
 *  `.ss-scroll.more`), so the block reads as one that scrolls; the fade is gone once it is scrolled to its end. */
function CommandBlock({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [more, setMore] = useState(false);
  const measure = (el: HTMLElement) => setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure(el);
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure(el));
    seen?.observe(el);
    return () => seen?.disconnect();
  }, [text]);
  return (
    <pre
      ref={ref}
      className={more ? "card-cmd more" : "card-cmd"}
      data-testid="card-command"
      tabIndex={-1}
      aria-label={t("card.command")}
      onScroll={(e) => measure(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === "Home" || e.key === "End") e.stopPropagation();
      }}
    >
      {text}
    </pre>
  );
}

/** A command as an approval shows it (showCommand): its keys masked, or, when masking it could change what it seems to do,
 *  whole with a plain note that it may hold a key; and every character that does not show, or that reorders what does, as
 *  a visible mark, with a note that it holds hidden characters (item 121). */
function ShownCommandBlock({ command }: { command: string }) {
  const shown = showCommand(command);
  return (
    <>
      <CommandBlock text={shown.text} />
      <CommandNotes unmasked={shown.unmasked} hidden={shown.hidden} />
    </>
  );
}

/** The plain notes under a command, or under a message (item 380b): it may hold a key, it holds hidden characters (item 121). */
export function CommandNotes({ unmasked, hidden, message = false }: { unmasked: boolean; hidden: boolean; message?: boolean }) {
  return (
    <>
      {unmasked && (
        <div className="card-note" data-testid="card-cmd-key" role="note">
          {t(message ? "card.msgMayHoldKey" : "card.cmdMayHoldKey")}
        </div>
      )}
      {hidden && (
        <div className="card-note" data-testid="card-cmd-hidden" role="note">
          {t(message ? "card.msgHidden" : "card.cmdHidden")}
        </div>
      )}
    </>
  );
}

/** The agent's own words and the folder of an ask whose title is a plain sentence (item 309, plain.ts), under Details
 *  below the buttons. The exact action is never here: the command and every file stay above the buttons, unfolded (the
 *  lead's ruling on #466). Details opens by itself when its words or folder hold a character that does not show, so a
 *  mark that must be read is never folded away. */
function AgentWords({ item, cwd }: { item: ApprovalItem; cwd: ReactNode }) {
  const marked = (s: string | undefined) => !!s && revealHidden(s) !== s;
  if (!item.title.trim() && !cwd) return null;
  return (
    <details className="card-details" data-testid="card-details" open={marked(item.title) || marked(item.cwd) || undefined}>
      <summary className="card-details-s">{t("card.details")}</summary>
      {item.title.trim() && (
        <div className="card-asked" data-testid="card-asked">
          {t("card.askedAs", { title: revealHidden(item.title) })}
        </div>
      )}
      {cwd}
    </details>
  );
}

/** Every file a reworded step names, above the buttons and never cut (item 309): one name to a line, and a long list
 *  scrolls inside its box as a long command does. It takes a Tab stop so the
 *  keyboard can scroll it too: a name below the first rows must be readable before the person approves (CodeRabbit, #466). */
function FileList({ files }: { files: string[] }) {
  return (
    <ul
      className="card-files"
      data-testid="card-files"
      aria-label={t("card.files")}
      tabIndex={0}
      // The chat timeline cancels Home and End to jump the chat; stopping them here, without cancelling, lets the list scroll
      // to its last names as CommandBlock does.
      onKeyDown={(e) => {
        if (e.key === "Home" || e.key === "End" || ((e.metaKey || e.ctrlKey) && (e.key === "ArrowUp" || e.key === "ArrowDown"))) e.stopPropagation();
      }}
    >
      {files.map((f, i) => (
        <li key={i}>{revealHidden(f)}</li>
      ))}
    </ul>
  );
}

/** Bound remembered focus request sequences so long-lived sessions never retain an unbounded Set. */
export const MAX_HANDLED_FOCUS = 64;
/** Cards already scrolled to for a given focus request, so a re-mount does not steal focus again. */
const handled = new Set<number>();

/** Records a handled focus sequence with FIFO eviction at MAX_HANDLED_FOCUS, returning false if already handled. */
export function markFocusHandled(seq: number): boolean {
  if (handled.has(seq)) return false;
  if (handled.size >= MAX_HANDLED_FOCUS) {
    const oldest = handled.values().next().value;
    if (oldest !== undefined) handled.delete(oldest);
  }
  handled.add(seq);
  return true;
}

/** Scrolls the card into view and focuses it when the Needs-you strip or ⌘J asked for it. `onCard`: the card itself takes the focus even
 *  when its first answer was asked for. */
function useFocusRequest(bot: string, id: string, ref: RefObject<HTMLElement | null>, open: boolean, onCard = false) {
  const req = useStore().ui.focusAsk;
  useEffect(() => {
    if (!open || !req || req.bot !== bot || req.id !== id) return;
    const el = ref.current;
    if (!el || !markFocusHandled(req.seq)) return;
    el.scrollIntoView({ block: "center" });
    // Esc on a waiting turn (item 357) lands on the first answer, so Enter answers and Tab walks the rest. Where the first answer is
    // the act (item 380b) it lands on the card, so an Enter after it sends nothing.
    const target = req.button && !onCard ? el.querySelector<HTMLElement>("button:not([disabled])") ?? el : el;
    target.focus({ preventScroll: true });
  }, [req, bot, id, open, ref, onCard]);
}

/** What a pressed answer says while it is on its way. */
export function OnItsWay() {
  return (
    <>
      <Spinner size={12} tone="current" />
      <span>{t("card.sending")}</span>
    </>
  );
}

/** A closed card's one line. `ok`: an Allow, whose tick takes the green of done. */
function Line({ icon, text, detail, testid, landed, ok, lineRef, focusable = true }: { icon: string; text: string; detail?: string; testid: string; landed?: boolean; ok?: boolean; lineRef?: RefObject<HTMLDivElement | null>; focusable?: boolean }) {
  return (
    // `lineRef` makes the line a place focus can be handed to (tabIndex -1: reachable by script, not a tab stop)
    <div ref={lineRef} tabIndex={lineRef && focusable ? -1 : undefined} className={`line card-line${ok ? " ok" : ""}${landed ? " landed" : ""}`} data-testid={testid} title={detail ? `${text} · ${detail}` : text}>
      <span className="line-ic">{icon}</span>
      <span className="line-t">
        {text}
        {detail && <span className="card-line-d"> · {detail}</span>}
      </span>
    </div>
  );
}

function useOpen(bot: string, item: ApprovalItem | ClarifyItem): boolean {
  const items = useStore().chats[bot]?.items ?? [];
  return askOpen(items, item);
}

function Approval({ bot, item, place }: { bot: string; item: ApprovalItem; place?: AskPlace }) {
  const open = useOpen(bot, item);
  const onPage = place !== undefined;
  const barred = place?.barred;
  const ids = useHeadIds();
  const state = useStore();
  const shop = item.shop ? shopName(state, item.shop) : "";
  // The runtime can show only a kept read of the shop while the API cannot be reached: the ask is there to read, but
  // answering needs the live record, so no answer is offered (the runtime refuses one too).
  const kept = useShowingCache();
  // A lane shown in a window of its own has its ask cards there: this card keeps what it says and loses its buttons, so an ask
  // never has two sets (item 163e; the settlement entry refuses a press from here too, respond.ts). One the person may not answer now
  // loses them the same way (`barred`), and keeps an editor that is open with the words in it.
  const elsewhere = useAskDisplay(bot) === "elsewhere" || barred !== undefined;
  // The page reads the clock every few seconds, and a helper's hours can end in between, so on Needs you each answer asks again as it goes:
  // what the page last said, else what the store says at this moment. A chat's card asks nothing here, and the service judges (item 1134).
  const lastBarred = useRef(barred);
  useLayoutEffect(() => {
    lastBarred.current = barred;
  }, [barred]);
  const barredNow = onPage ? (live: ApprovalItem) => lastBarred.current ?? barredWords(accessFor(getStore().getState().shops, live, Date.now()), live) : undefined;
  // An ask this version cannot answer (a kind or a state it does not know) offers no answer at all, connected or not:
  // the runtime sends nothing for it, and the card says to update the app.
  const outdated = !!item.outdated;
  const [busy, setBusy] = useState<{ choice: ApprovalChoice; keep: boolean } | null>(null);
  const stillSending = useStillSending(busy !== null);
  const [err, setErr] = useState<string | null>(null);
  // An answer that was refused says why until the person's access changes. From then on the card says why they may not, or offers the answers.
  useEffect(() => setErr(null), [barred]);
  // Attempt generation fences late async responses after unmount so nothing calls setState on a removed card.
  const pickGen = useRef(0);
  useEffect(() => {
    const g = pickGen;
    return () => {
      g.current += 1;
    };
  }, []);
  // a helper writing the note that goes to the owner with the request (Ask <owner>), and whether it is on its way
  const [note, setNote] = useState<string | null>(null);
  const [passing, setPassing] = useState(false);
  // Change's editor is open (item 237n); its Change button takes focus back when it closes
  const [changing, setChanging] = useState(false);
  const [draft, setDraft] = useState("");
  const changeBtn = useRef<HTMLButtonElement>(null);
  // Focused review dialog with accessible hold + two-step confirmation (item #1152, UX B01)
  const [reviewing, setReviewing] = useState(false);
  // what opened it, which takes the focus back: the card's Review button, or the menu's own button when Review is in the menu
  const reviewOpener = useRef<HTMLElement | null>(null);
  const openReview = (opener: Element | null) => {
    reviewOpener.current = opener instanceof HTMLElement ? opener : null;
    setReviewing(true);
  };
  const opRec = useSyncExternalStore(
    subscribeOperationLedger,
    () => getOperationRecord(bot, item.request_id, item.shop?.id),
    () => null,
  );
  const uncertainOp = !item.resolved && opRec?.stage === "unknown";
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [reconcileNote, setReconcileNote] = useState<string | null>(null);
  const handleCheckStatus = async () => {
    if (checkingStatus) return;
    const mine = pickGen.current;
    setCheckingStatus(true);
    try {
      const res = await checkApprovalStatus(getStore(), bot, item);
      if (pickGen.current === mine) setReconcileNote(res.text);
    } finally {
      if (pickGen.current === mine) setCheckingStatus(false);
    }
  };
  const answering = (on: boolean) => {
    answeredHereRef.current = on;
  };
  const closeChange = () => {
    setChanging(false);
    // the editor is gone after this render; its Change button is back and takes the focus
    requestAnimationFrame(() => changeBtn.current?.focus());
  };
  // what became of an Approve pressed on a notification, which the app had no card on screen to show (askNote.ts)
  const noted = useAskNote(item.request_id);
  const ref = useRef<HTMLDivElement>(null);
  const failedCardRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  // a coding session's ask, read as one of Kit's steps (src/code/): its words, and Always allow in this project
  const kit = useKitCard(bot, item);
  // an ask of Manut or a team member, and the message a yes would send when it holds one (item 380b)
  const team = !kit && isTeamAsk(item);
  const words = team ? messageOf(item) : null;
  const message = words === null ? null : shownMessage(words);
  const whole = useWholeMessage(message ? message.text : null, item.choices.includes("once") && !elsewhere);
  // a request to show an ask is for the card in its chat: this one would use it up as Open the chat is pressed on it (item 380d)
  useFocusRequest(bot, item.id, ref, open && !onPage, team);
  // a closed card's line names the shop too, so a list of them from several shops still says whose each was; a key in
  // the command is never shown there (maskCommand), as on a coding session's ask
  // a computer use card (item 82) is drawn in the person's language from what the shell named (computerCard.ts)
  const comp = computerAsk(item.tool?.computer);
  const said = comp ? computerWords(comp) : null;
  const photoAsk = parsePhotoReadAsk(item);
  // every character that does not show, or reorders what does, is a visible mark there too (item 121)
  const detail = [
    place?.who,
    shop,
    photoAsk
      ? `${t("folderPerm.photo.operationValue")} · ${photoAsk.folderName}`
      : said
        ? said.title
        : item.command
          ? maskCommand(item.command)
          : revealHidden(maskSecrets(item.title)),
  ].filter(Boolean).join(" · ");
  const plain = plainAsk(item);
  const title = item.plan ? t("card.startPlan") : said ? said.title : revealHidden(plain.title) || t("card.approvalNeeded");

  // Allow or No landing while the person watched settles into the row; a card that was decided before it mounted is still
  const landed = useLanded(!!item.resolved);
  const resolvedLine = useRef<HTMLDivElement>(null);
  const resolved = !!item.resolved;
  const isOpen = !item.resolved && !(item.expired && !busy) && (open || !!busy);
  useChatCardFold(!onPage, isOpen, ref, resolvedLine, !changing && !(item.resolved && item.sendFailed));

  // Track whether focus lived inside this card (or the user answered directly on this card) before it closed,
  // so focus hands off to the next waiting card or composer without ever stealing focus held elsewhere (item 363).
  const inCardRef = useRef(false);
  const answeredHereRef = useRef(false);
  const wasOpenRef = useRef(isOpen);

  const safeMember = item.member ? shownMeta(item.member) : "";
  const safeRecipient = item.recipient ? shownMeta(item.recipient) : "";

  // Polite live announcements for newly arriving cards and settlements (item 363; flows/approvals.md).
  // Kept empty on initial render so SSR markup and historical settled cards never emit redundant text.
  const [liveMsg, setLiveMsg] = useState("");
  const announcedArrival = useRef(false);
  useEffect(() => {
    // Needs you says how many wait, so its cards do not each say that they came (item 380d)
    if (announcedArrival.current || !isOpen || onPage) return;
    announcedArrival.current = true;
    const msg =
      safeMember && safeRecipient
        ? t("card.liveArrivedFromTo", { member: safeMember, recipient: clipMiddle(safeRecipient), title })
        : safeMember
          ? t("card.liveArrivedFrom", { member: safeMember, title })
          : t("card.liveArrived", { title });
    setLiveMsg(msg);
  }, [isOpen, onPage, safeMember, safeRecipient, title]);

  // Move focus before paint when an active card closes, and announce the settlement politely.
  useLayoutEffect(() => {
    const justClosed = wasOpenRef.current && !isOpen;
    wasOpenRef.current = isOpen;
    if (!justClosed) return;
    const announcement = item.resolved
      ? item.sendFailed
        ? shownMeta(item.sendFailed)
        : item.delivery === "sent" && safeRecipient
          ? t("card.liveSentTo", { recipient: clipMiddle(safeRecipient) })
          : settledText(bot, item)
      : item.expired
        ? expiredLabel(item)
        : t("card.notAnswered");
    setLiveMsg(announcement);

    // an editor that closes as its ask is settled was the person's Save and send, in a chat; on Needs you the editor says so (`answering`),
    // since the phone may have answered it meanwhile
    const own = answeredHereRef.current || (!onPage && resolved && changing);
    const hadCardFocus = inCardRef.current || own;
    inCardRef.current = false;
    answeredHereRef.current = false;
    if (reviewing || !hadCardFocus || !focusLost()) return;

    if (item.resolved && item.sendFailed) {
      focusIfLost(failedCardRef.current);
      return;
    }
    if (onPage) {
      // an editor whose ask ended under it stays open with the person's words, and takes the focus itself (AskChange.tsx)
      if (resolved || !changing) focusNextOnPage(resolvedLine.current, own);
      return;
    }
    const anchor = resolvedLine.current ?? liveRef.current;
    const nextCard = nextWaitingCard(anchor);
    if (nextCard) {
      focusIfLost(nextCard);
      return;
    }
    // Change's Save and send expects focus on the settled line when no other waiting card remains (ask-change.spec.ts).
    if (resolved && changing) {
      focusIfLost(resolvedLine.current);
      return;
    }
    const composer = enabledComposer(anchor);
    if (composer) {
      focusIfLost(composer);
      return;
    }
    focusIfLost(resolvedLine.current);
  }, [isOpen, item, bot, resolved, changing, reviewing, safeRecipient, onPage]);

  const liveRegion = (
    <span ref={liveRef} className="card-vh" role="status" aria-live="polite" aria-atomic="true" data-testid="card-live">
      {liveMsg}
    </span>
  );

  const reviewDialog = reviewing ? (
    <ReviewDialog
      bot={bot}
      item={item}
      access={place?.access}
      barredNow={barredNow}
      returnFocusTo={reviewOpener.current}
      onClose={() => {
        setReviewing(false);
        if (!reviewOpener.current?.isConnected) {
          (resolvedLine.current ?? failedCardRef.current)?.focus();
        }
      }}
    />
  ) : null;

  if (item.resolved) {
    if (item.sendFailed) {
      return (
        <>
          <RefusedSendCard bot={bot} item={item} title={title} shop={shop} cardRef={failedCardRef} place={place} />
          {reviewDialog}
          {liveRegion}
        </>
      );
    }
    const denied = item.resolved === "deny";
    const isReply = item.approvalKind === "reply" || item.words !== undefined;
    return (
      <>
        <Line icon={denied ? "✕" : "✓"} text={settledText(bot, item)} detail={detail} testid="card-line" landed={!onPage && landed} ok={!denied} lineRef={resolvedLine} />
        {item.delivery === "unknown" && (
          <div className="card-acts" data-testid="card-reconcile">
            <button
              type="button"
              className="card-btn soft"
              disabled={checkingStatus}
              aria-busy={checkingStatus || undefined}
              onClick={() => void handleCheckStatus()}
              data-testid="card-check-status"
            >
              {checkingStatus ? t("card.checkingStatus") : t("card.checkStatus")}
            </button>
            <span className="card-note" role="status" data-testid="card-op-ref">
              {reconcileNote ?? t("card.opRef", { id: item.request_id })}
            </span>
          </div>
        )}
        {item.resolved === "once" && item.delivery === "sent" && isReply && (
          <div className="card-note" data-testid="card-delivery-stages">
            {`${t("card.stage.accepted")} · ${t("card.stage.delivered")} · ${t("card.stage.readNotReported")}`}
          </div>
        )}
        {reviewDialog}
        {liveRegion}
      </>
    );
  }
  // the runtime's own words for why it stopped waiting ("Already decided by Mint at 19:42"), when it gave them; one that timed out and
  // that its member can prepare again offers Ask again under the line (item 237n), which makes a new ask and never reopens this one
  if (item.expired && !busy) {
    const expText = expiredLabel(item);
    // An editor with words in it outlives the ask's end: the words stay, Save and send is off, and the line says why it ended
    // (CodeRabbit on #846). Closing it is the person's call.
    if (changing) {
      return (
        <>
          <Line icon="–" text={expText} detail={detail} testid="card-line" lineRef={resolvedLine} />
          <ChangeEditor bot={bot} item={item} draft={draft} setDraft={setDraft} ended onClose={closeChange} />
          {reviewDialog}
          {liveRegion}
        </>
      );
    }
    const line = <Line icon="–" text={expText} detail={detail} testid="card-line" lineRef={resolvedLine} />;
    return item.expired === "timeout" && item.askAgain && !elsewhere ? (
      <>
        {line}
        <AskAgain bot={bot} item={item} />
        {reviewDialog}
        {liveRegion}
      </>
    ) : (
      <>
        {line}
        {reviewDialog}
        {liveRegion}
      </>
    );
  }
  if (!open && !busy) {
    return (
      <>
        <Line icon="–" text={t("card.notAnswered")} detail={detail} testid="card-line" lineRef={resolvedLine} />
        {reviewDialog}
        {liveRegion}
      </>
    );
  }

  // Scoped single-use photo-read approval (item #1161, UX I01): renders PhotoReadCard with member, purpose,
  // exact folder, operation, duration/expiry, unsupported-platform disabled Allow, and approval-core + Rust boundary.
  if (photoAsk) {
    const derivePhotoActor = (st: { readonly shops: typeof state.shops }, target: ApprovalItem): PhotoReadActor => {
      const blocked = kept || !!target.outdated || elsewhere || !!target.resolved || !!target.expired;
      if (target.shop) {
        const left = st.shops.left.some((l) => l.id === target.shop!.id);
        const wrongShop = st.shops.current !== null && st.shops.current !== target.shop.id;
        if (left || wrongShop) return { id: "blocked", role: "helper", authorized: false };
        const snap = deriveStoreAccessSnapshot(st.shops, target.shop.id, {
          place: cachedHelperPlace(target.shop.id),
          nowMs: Date.now(),
          fallbackShop: { name: target.shop.name, owner: target.shop.owner, role: target.shop.role },
        });
        const isOwner = snap !== null && snap.role === "owner" && !snap.left && !snap.refreshFailed;
        return { id: isOwner ? "owner" : "helper", role: isOwner ? "owner" : "helper", authorized: !blocked && isOwner };
      }
      if (helpedShop(st.shops) !== null) {
        return { id: "helper", role: "helper", authorized: false };
      }
      if (st.shops.current !== null && st.shops.left.some((l) => l.id === st.shops.current)) {
        return { id: "removed", role: "helper", authorized: false };
      }
      return { id: "owner", role: "owner", authorized: !blocked };
    };
    const photoActor = derivePhotoActor(state, item);
    const expectedRev = item.revision ?? 1;
    const expectedCmd = item.command;
    const resolveLivePhotoActor = (): PhotoReadActor => {
      const liveState = getStore().getState();
      const liveItem = liveState.chats[bot]?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.id === item.id);
      if (!liveItem || (liveItem.revision ?? 1) !== expectedRev || liveItem.command !== expectedCmd) {
        return { id: "stale", role: "helper", authorized: false };
      }
      return derivePhotoActor(liveState, liveItem);
    };
    return (
      <>
        <PhotoReadCard
          ask={photoAsk}
          actor={photoActor}
          resolveLiveActor={resolveLivePhotoActor}
          onSettled={(res) => {
            if (res.ok) {
              void settleApproval(getStore(), bot, item, res.kind === "read_once" ? "once" : "deny", undefined, {
                from: "card",
                ...(item.shop?.id ? { shop: item.shop.id } : {}),
              });
            }
          }}
        />
        {reviewDialog}
        {liveRegion}
      </>
    );
  }

  /** `keep`: Always allow in this project, which allows this one ask once and then keeps the project's rule. */
  const pick = async (choice: ApprovalChoice, keep = false) => {
    // while Change's editor is open the only way to answer is its Save and send (which revises first); a number key pressed from
    // its buttons must not answer the first words (CodeRabbit on #846)
    if (busy || kept || outdated || elsewhere || changing) return;
    const mine = ++pickGen.current;
    answeredHereRef.current = true;
    setBusy({ choice, keep });
    setErr(null);
    clearAskNote(item.request_id);
    try {
      // Approve on a notification settles through this same call (respond.ts), so there is one way an approval is answered.
      const e = await settleApproval(getStore(), bot, item, choice, undefined, {
        from: "card",
        barred: barredNow,
        seen: (live) => (choice === "deny" || askTurn(live) === askTurn(item) ? null : "changed"),
      });
      if (pickGen.current !== mine) return;
      // the rule is kept only once the ask itself was taken: an approval covers this one ask, the rule the next ones
      const rule = keep && !e ? kit?.always : null;
      if (kit && rule) updateKitProjects((p) => addRule(p, kit.root, rule));
      // an answer that was not taken did not close this card: if the ask ends later, it ends by itself
      if (e && onPage) answeredHereRef.current = false;
      setErr(e);
    } finally {
      if (pickGen.current === mine) setBusy(null);
    }
  };
  /** A press of the card's own buttons and keys. While any of the message is out of sight a yes only shows it, and none is taken in the
   *  moment after it opens, so nobody sends words they were not shown. A no needs no reading. */
  const actItem = actItemOf(item);
  const press = (choice: ApprovalChoice, keep = false) => {
    if (choice !== "deny" && !busy && !elsewhere && !changing) {
      if (whole.hiddenNow()) {
        whole.open();
        setLiveMsg(t("card.readDone", { act: actText(actItem) }));
        return;
      }
      if (whole.justOpened) return;
    }
    void pick(choice, keep);
  };
  // the same buttons a lane's own window offers for this ask (item 265, windows/laneProjection.ts)
  const shown: readonly CardButton[] = cardButtons(kit, item.choices);
  const { only, passed } = shopAskLines(item);
  const ownerOnlyBadge = only && item.shop?.role === "helper" ? u4Text("u4.tag.ownerOnly") : undefined;
  const owner = item.shop?.owner ?? "";
  const sendNote = async () => {
    if (passing || kept || barred !== undefined || note === null || !note.trim()) return;
    const why = barredNow?.(item) ?? null;
    if (why !== null) return setErr(why);
    setPassing(true);
    setErr(null);
    const e = await passOn(getStore(), bot, item, note);
    setErr(e);
    setPassing(false);
    if (e === null) setNote(null);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // The open menu's keys are its own: a digit there answers nothing. The chat timeline takes End to jump the chat, so what moves in the
    // menu stops here, without cancelling it, as in FileList.
    if ((e.target as Element).closest('[role="menu"]')) {
      if (e.key === "Home" || e.key === "End" || ((e.metaKey || e.ctrlKey) && (e.key === "ArrowUp" || e.key === "ArrowDown"))) e.stopPropagation();
      return;
    }
    if (elsewhere || changing || reviewing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const b = shown.find((x) => x.key === e.key);
    if (!b) return;
    e.preventDefault();
    // a key held down is one press: held on, it would open a long message and then send it
    if (team && e.repeat) return;
    press(b.choice, !!b.keep);
  };

  // a computer use card's lines are an app's words, and a message a person's, not a command: no command risk is read in them
  // The shell may send a command only in its step's `line`; it is then the command shown and read for risk, never hidden.
  const commandText = item.command || (item.tool?.kind === "command" ? item.tool.line ?? item.tool.shownLine ?? "" : "");
  const risks = said || message ? [] : riskOf(commandText);
  const cwdLine = item.cwd && (
    <div className="card-cwd" title={revealHidden(item.cwd)} data-testid="card-cwd">
      {t("card.inCwd", { cwd: revealHidden(item.cwd) })}
    </div>
  );
  const commandBlock = commandText && !said && !item.whole && <ShownCommandBlock command={commandText} />;
  // How the message goes, over the words. A runtime that does not say has its whole sentence there, so nothing it said is lost.
  const how = shownMeta(item.how ?? (item.command !== words ? item.command : ""));

  const act = team ? shown.find((b) => b.choice === "once") : undefined;
  const notNow = team ? shown.find((b) => b.choice === "deny") : undefined;
  const sendingNo = busy?.choice === "deny";
  const sendingYes = !!busy && !sendingNo;
  // Everything else the card offers, in one menu: Review, and Allow for the rest of this chat where the runtime offers it. What cannot be
  // picked now stays in it with the reason, so a menu that is open does not vanish under the focus when the connection goes.
  const held = kept ? t("rt.connectToAnswer") : uncertainOp ? t("card.stage.unconfirmed") : undefined;
  const more: MenuItem[] = [];
  if (team && !elsewhere) {
    // the menu has given its button the focus by the time it acts, so that is where Review gives it back
    if (canOpenReviewDialog(item)) more.push({ label: t("card.review"), testId: "card-review", disabled: !!busy, why: held, onSelect: () => openReview(document.activeElement) });
    for (const b of shown) {
      if (b === act || b === notNow) continue;
      more.push({ label: t(b.label), data: { "data-choice": buttonId(b) }, disabled: !!busy, why: held ?? (whole.hidden ? t("card.readFirst") : undefined), onSelect: () => press(b.choice) });
    }
  }
  const changeButton = canChange(item) && !elsewhere && !kept && !uncertainOp && (
    <button
      ref={changeBtn}
      type="button"
      className="card-btn soft"
      disabled={!!busy}
      onClick={() => {
        setDraft(item.words ?? "");
        setChanging(true);
      }}
      data-testid="card-change"
    >
      {t("card.change")}
    </button>
  );
  return (
    <>
      <div
        ref={ref}
        tabIndex={-1}
        className={`card${team ? " team" : ""}${risks.length ? " risky" : ""}`}
        data-testid="card-approval"
        data-need-stop={onPage ? "" : undefined}
        role="group"
        aria-label={title}
        aria-describedby={onPage ? ids.since : undefined}
        aria-keyshortcuts={kept || outdated || elsewhere ? undefined : shown.map((b) => b.key).join(" ")}
        onKeyDown={onKey}
        onFocus={() => {
          inCardRef.current = true;
        }}
        onBlur={(e) => {
          // Clear card-focus tracking only when focus intentionally moves to another control outside the card.
          if (focusLeft(e, onPage)) inCardRef.current = false;
        }}
      >
        <AskedBy who={item.subagent} />
        {place ? (
          <CardHead title={title} place={place} ids={ids} badge={ownerOnlyBadge} />
        ) : team ? (
          <div className="card-head card-head-team">
            {teamActorFace(state, bot, item)}
            <div className="card-head-words">
              <div className="card-title">{title}</div>
              {(safeMember || shop) && (
                <div className="card-head-meta">
                  {safeMember && (
                    <div className="card-member" data-testid="card-member">
                      {t("card.fromMember", { member: safeMember })}
                    </div>
                  )}
                  {shop && (
                    <div className="card-shop" data-testid="card-shop">
                      {shop}
                    </div>
                  )}
                </div>
              )}
            </div>
            {ownerOnlyBadge && (
              <span className="card-owner-tag" data-testid="card-owner-tag">
                {ownerOnlyBadge}
              </span>
            )}
          </div>
        ) : (
          <>
            {shop && (
              <div className="card-shop" data-testid="card-shop">
                {shop}
              </div>
            )}
            {safeMember && (
              <div className="card-member" data-testid="card-member">
                {t("card.fromMember", { member: safeMember })}
              </div>
            )}
            <CardHead title={title} ids={ids} />
          </>
        )}
      {risks.length > 0 && (
        <div className="card-risk" data-testid="card-risk" role="note">
          {risks.join(" · ")}
        </div>
      )}
      {/* a browser write's sentence is read whole before it is approved, exactly as the API wrote it: its block grows
          with it (cards.css .whole), and nothing in it is masked, since what is approved must be what is typed. Every
          other command arrives whole, its line breaks kept, and hides only the keys in it (showCommand: never a
          substitution, a pipe, a second command or another word); a long one scrolls in its block, which the keyboard can
          scroll too (item 117). One that masking could change is shown as it is, with a note that it may hold a key
          (item 121). */}
      {/* A message is drawn as a message, exactly as it would be sent, and Change's editor takes its place (item 380b). */}
      {message ? (
        !changing && (
          <>
            <MessageBox text={message.text} how={how} whole={whole} />
            <CommandNotes unmasked={message.key} hidden={message.hidden} message />
          </>
        )
      ) : said ? (
        <>
          <pre className="card-cmd whole" data-testid="card-computer">
            {said.lines}
          </pre>
          {/* the control as it looked at the ask (the shell's picture of just that part of the window), beside its name */}
          {comp?.picture && <img className="card-computer-picture" data-testid="card-computer-picture" src={`data:image/png;base64,${comp.picture}`} alt={t("computer.ask.picture", { app: comp.app })} />}
        </>
      ) : (
        commandText &&
        (item.whole ? (
          <>
            <pre className="card-cmd whole">{revealHidden(item.command)}</pre>
            <CommandNotes unmasked={false} hidden={revealHidden(item.command) !== item.command} />
          </>
        ) : (
          commandBlock
        ))
      )}
      {/* every file a reworded step names, above the buttons and never folded (item 309) */}
      {plain.files.length > 0 && <FileList files={plain.files} />}
      {kit && <KitSays card={kit} />}
      {/* plan mode's plan: the agent's markdown as an answer reads, whole, scrolling inside the card */}
      {item.plan && (
        <div className="card-plan md" data-testid="card-plan">
          <Markdown text={revealHidden(item.plan)} />
        </div>
      )}
      {!plain.reworded && cwdLine}
      <CardFacts recipient={safeRecipient} amountSatang={item.amountSatang} />
      {passed && (
        <div className="card-passed" data-testid="card-passed">
          <div className="card-passed-h">{passed.title}</div>
          <div className="card-passed-n">{passed.note}</div>
        </div>
      )}
      {only && (
        <div className="card-note card-only" data-testid="card-only">
          {only}
        </div>
      )}
      {note !== null && item.passOn && (
        <form
          className="card-pass"
          onSubmit={(e) => {
            e.preventDefault();
            void sendNote();
          }}
        >
          <textarea
            className="card-in card-pass-in"
            value={note}
            rows={2}
            maxLength={500}
            autoFocus
            disabled={passing || kept || barred !== undefined}
            aria-label={t("card.passNote", { owner })}
            placeholder={t("card.passNote", { owner })}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              // the card's number keys are for its buttons, never for a note being written
              e.stopPropagation();
              if (e.key === "Escape" && !composing(e)) setNote(null);
            }}
            data-testid="card-pass-note"
          />
          <div className="card-acts">
            <button type="submit" className="card-btn soft once" disabled={passing || kept || barred !== undefined || !note.trim()} data-testid="card-pass-send">
              {t("card.passSend", { owner })}
            </button>
            <button type="button" className="card-btn soft" disabled={passing} onClick={() => setNote(null)}>
              {t("card.passCancel")}
            </button>
          </div>
        </form>
      )}
      {changing && (
        <ChangeEditor
          bot={bot}
          item={item}
          draft={draft}
          setDraft={setDraft}
          access={place?.access}
          barredNow={barredNow}
          answering={onPage ? answering : undefined}
          onClose={closeChange}
        />
      )}
      {!changing && <div className={team ? "card-acts team" : "card-acts"}>
        {/* the act, Change, Not now: the order seen, heard and tabbed (item 380b) */}
        {act && !elsewhere && (
          <button
            type="button"
            // the colour that means yes comes with the act: Read it all sends nothing, so it is the black button (item 380c)
            className={`card-btn soft ${goesOut(item) && !whole.hidden ? "yes" : buttonId(act)}`}
            data-choice={buttonId(act)}
            // reading needs no connection, so Read it all works where an answer does not
            disabled={!sendingYes && (sendingNo || (!whole.hidden && (kept || uncertainOp)))}
            aria-busy={sendingYes || undefined}
            aria-disabled={sendingYes || (whole.justOpened && !whole.hidden) || undefined}
            aria-expanded={whole.hidden ? false : undefined}
            onClick={() => press(act.choice)}
          >
            {sendingYes ? <OnItsWay /> : whole.hidden ? t("card.readAll") : actText(actItem)}
          </button>
        )}
        {team && changeButton}
        {notNow && !elsewhere && (
          <button
            type="button"
            className={`card-btn soft quiet ${buttonId(notNow)}`}
            data-choice={buttonId(notNow)}
            disabled={!sendingNo && (sendingYes || kept || uncertainOp)}
            aria-busy={sendingNo || undefined}
            aria-disabled={sendingNo || undefined}
            onClick={() => press(notNow.choice)}
          >
            {sendingNo ? <OnItsWay /> : t(notNow.label)}
          </button>
        )}
        {(elsewhere || team ? [] : shown).map((b) => {
          const pressed = busy?.choice === b.choice && busy.keep === !!b.keep;
          return (
            <button
              key={b.key}
              type="button"
              className={`card-btn soft ${buttonId(b)}`}
              data-choice={buttonId(b)}
              disabled={kept || uncertainOp || (!!busy && !pressed)}
              aria-busy={pressed || undefined}
              aria-disabled={pressed || undefined}
              onClick={() => press(b.choice, !!b.keep)}
            >
              {pressed ? <OnItsWay /> : t(b.label)}
            </button>
          );
        })}
        {/* Focused review before sending (item #1152): scoped to customer/external/workspace approvals, placed after answer choices and before Change */}
        {!team && canOpenReviewDialog(item) && !elsewhere && !kept && !uncertainOp && (
          <button
            type="button"
            className="card-btn soft"
            disabled={!!busy}
            onClick={(e) => openReview(e.currentTarget)}
            data-testid="card-review"
          >
            {t("card.review")}
          </button>
        )}
        {/* Change: only where the runtime can revise this ask */}
        {!team && changeButton}
        {uncertainOp && barred === undefined && (
          <button
            type="button"
            className="card-btn soft"
            disabled={checkingStatus}
            aria-busy={checkingStatus || undefined}
            onClick={() => void handleCheckStatus()}
            data-testid="card-check-status"
          >
            {checkingStatus ? t("card.checkingStatus") : t("card.checkStatus")}
          </button>
        )}
        {item.passOn && note === null && !elsewhere && (
          <button type="button" className="card-btn soft" disabled={kept || passing} onClick={() => setNote("")} data-testid="card-ask-owner">
            {t("card.askOwner", { owner })}
          </button>
        )}
        {team && <OpenChat place={place} askId={ids.ask} />}
        {more.length > 0 && (
          <Menu label={t("card.more")} items={more} side="top" align="right" testId="card-more">
            <Icon name="dots" />
          </Menu>
        )}
        {uncertainOp && barred === undefined && (
          <span className="card-note" role="status" data-testid="card-unconfirmed-op">
            {reconcileNote ?? t("card.stage.unconfirmed")}
          </span>
        )}
        {stillSending && (
          <span className="card-note" role="status" data-testid="card-still-sending">
            {t("card.stillSending")}
          </span>
        )}
        {barred !== undefined ? (
          <span className="card-note" data-testid="needs-restricted">
            {barred}
          </span>
        ) : elsewhere ? (
          <span className="card-note" data-testid="card-elsewhere">
            {t("card.heldElsewhere")}
          </span>
        ) : outdated ? (
          <span className="card-note" data-testid="card-outdated">
            {t("rt.updateToAnswer")}
          </span>
        ) : kept ? (
          <span className="card-note" data-testid="card-offline">
            {t("rt.connectToAnswer")}
          </span>
        ) : (
          // the numbers follow the order of a coding agent's buttons; those of a team ask keep them unprinted, since they do not
          !team && (
            <span className="card-keys" aria-hidden="true">
              {shown.map((b) => b.key).join(" · ")}
            </span>
          )
        )}
        {(err ?? noted) && <span className="card-err">{t("card.notSent", { error: (err ?? noted) as string })}</span>}
        {!team && <OpenChat place={place} askId={ids.ask} />}
      </div>}
      {/* under the answers, so an answer stays the card's first stop of Tab (its summary is one); only the agent's words and the folder, never the exact action */}
      {plain.reworded && <AgentWords item={item} cwd={cwdLine} />}
      </div>
      {reviewDialog}
      {liveRegion}
    </>
  );
}


let stopDraftWatch: (() => void) | null = null;
const lastWatchedItems = new Map<string, readonly TimelineItem[] | undefined>();

/** Keeps RAM question drafts aligned with the store (clearing entries when their chat is deleted/reset or when
 *  their ask closes while the user is viewing another chat) and deliberate sign-out. Attached only while at least
 *  one active draft exists in RAM, and caches each watched chat's `items` reference so unrelated store updates
 *  (streaming deltas, composer keystrokes, other chats) skip pruning in O(1). */
function ensureQuestionDraftWatch(): void {
  if (stopDraftWatch) return;
  const store = getStore();
  const initialChats = store.getState().chats;
  for (const bot of questionDraftBots()) {
    lastWatchedItems.set(bot, initialChats[bot]?.items);
  }
  const unsubStore = store.subscribe(() => {
    const activeBots = questionDraftBots();
    if (activeBots.length === 0) return;
    const chats = store.getState().chats;
    const activeSet = new Set(activeBots);
    for (const tracked of [...lastWatchedItems.keys()]) {
      if (!activeSet.has(tracked)) lastWatchedItems.delete(tracked);
    }
    let dirtyBots: Set<string> | null = null;
    for (const bot of activeBots) {
      const items = chats[bot]?.items;
      if (!lastWatchedItems.has(bot) || lastWatchedItems.get(bot) !== items) {
        lastWatchedItems.set(bot, items);
        (dirtyBots ??= new Set()).add(bot);
      }
    }
    if (!dirtyBots) return;
    pruneQuestionDrafts((bot, requestId, askGen) => {
      const chat = chats[bot];
      if (!chat) return "missing_chat";
      const found = chat.items.find(
        (it): it is ClarifyItem =>
          it.kind === "clarify" &&
          it.request_id === requestId &&
          (askGen === undefined ? it.ask_gen === undefined : it.ask_gen === askGen),
      );
      if (!found) return "missing_item";
      if (found.answer !== undefined || !!found.expired || !askOpen(chat.items, found)) return "closed";
      return "open";
    }, dirtyBots);
  });
  const unsubSignOut = onDraftGen(() => clearAllQuestionDrafts());
  const unsubSize = onQuestionDraftSize((size) => {
    if (size === 0 && stopDraftWatch) {
      const stop = stopDraftWatch;
      stopDraftWatch = null;
      lastWatchedItems.clear();
      stop();
    }
  });
  stopDraftWatch = () => {
    unsubStore();
    unsubSignOut();
    unsubSize();
    lastWatchedItems.clear();
  };
}

function persistQuestionDraft(bot: string, requestId: string, askGen: number | undefined, draft: QuestionDraft): void {
  const chat = getStore().getState().chats[bot];
  const hasItem = Boolean(
    chat?.items.some(
      (it) =>
        it.kind === "clarify" &&
        it.request_id === requestId &&
        (askGen === undefined ? it.ask_gen === undefined : it.ask_gen === askGen),
    ),
  );
  const stored = saveQuestionDraft(bot, requestId, askGen, draft, { chat: Boolean(chat), item: hasItem });
  if (stored) {
    lastWatchedItems.set(bot, chat?.items);
    ensureQuestionDraftWatch();
  }
}

/** What a card needs from its question: the digit-key handler, for a card whose own frame has the focus. */
interface QuestionKeys {
  key: (e: KeyboardEvent<HTMLElement>) => void;
}

/** One question's choices as numbered rows, one per line (gray when selected), plus a free-text "Other" as the
 *  last number, or just the text field. A row shows the choice without a trailing "(Recommended)" / "(권장)" (a
 *  badge instead) and splits a " — " into a title and a dimmer description; the answer is still the choice as
 *  given. The "Other…" row looks like its siblings and, once clicked, opens a text field as wide as the rows;
 *  emptied and left, it folds back into the row. `onPickOne` answers a single-select question at once. */
function QuestionInput({
  q,
  pick,
  disabled,
  onChange,
  index,
  onPickOne,
  onSubmitOther,
  flat,
  keys,
}: {
  q: ClarifyQuestion;
  pick: Pick;
  disabled: boolean;
  onChange: (p: Pick) => void;
  index: number;
  onPickOne?: (c: string) => void;
  onSubmitOther?: () => void;
  flat?: boolean;
  keys?: Ref<QuestionKeys>;
}) {
  const choices = q.choices?.filter((c) => c.trim()) ?? [];
  const multi = !!q.multi_select && choices.length > 0;
  const otherInputId = useId();
  const [otherOpen, setOtherOpen] = useState(false);
  const otherRef = useRef<HTMLInputElement>(null);
  const toggle = (c: string) => {
    if (onPickOne && !multi) return onPickOne(c);
    const on = pick.chosen.includes(c);
    if (multi) onChange({ ...pick, chosen: on ? pick.chosen.filter((x) => x !== c) : [...pick.chosen, c] });
    // Single-select questions preserve any typed "Other" note when selecting or changing an option.
    else onChange({ ...pick, chosen: on ? [] : [c] });
  };
  const openOther = () => {
    setOtherOpen(true);
    otherRef.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    if (disabled) return;
    const i = choiceIndexForKey(e, choices.length + 1);
    if (i < 0) return;
    e.preventDefault();
    if (i === choices.length) openOther();
    else toggle(choices[i]);
  };
  useImperativeHandle(keys, () => ({ key: onKey }));
  if (!choices.length) {
    return (
      <input
        className="card-in iv-in"
        value={pick.other}
        disabled={disabled}
        placeholder={t("card.answerOpt")}
        aria-label={t("card.answerN", { n: index + 1 })}
        onChange={(e) => onChange({ chosen: [], other: e.target.value })}
      />
    );
  }
  const showOther = otherOpen || !!pick.other;
  const hasOther = pick.other.trim().length > 0;
  const pairedWithChoice = !multi && !onPickOne && pick.chosen.some((c) => c.trim().length > 0);
  return (
    <div className={`iv-chips${flat ? " flat" : ""}`} role={multi || onPickOne ? "group" : "radiogroup"} aria-label={revealHidden(q.question)} onKeyDown={flat ? undefined : onKey}>
      {/* the Other row stays in the list (pressed while its field is open); the field takes the next line */}
      {choices.map((c, i) => {
        const on = pick.chosen.includes(c);
        const { title, desc, recommended } = parseChoice(c);
        return (
          <button
            key={c}
            type="button"
            className={`iv-chip${on ? " on" : ""}`}
            role={onPickOne && !multi ? undefined : multi ? "checkbox" : "radio"}
            aria-checked={onPickOne && !multi ? undefined : on}
            aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
            disabled={disabled}
            onClick={(e) => {
              e.currentTarget.focus(); // WebKit (macOS) does not focus a button on click; the digit keys need it
              toggle(c);
            }}
          >
            <span className="iv-num" aria-hidden="true">{i + 1}</span>
            {multi && <span className="iv-box" aria-hidden="true">{on ? "✓" : ""}</span>}
            <span className="iv-body">
              <span className="iv-title">
                {revealHidden(title)}
                {recommended && " "}
                {recommended && <span className="iv-badge">{t("card.recommended")}</span>}
              </span>
              {desc && <span className="iv-desc">{revealHidden(desc)}</span>}
            </span>
          </button>
        );
      })}
      <button
        type="button"
        className={`iv-chip iv-more${showOther ? " open" : ""}${hasOther && !pairedWithChoice ? " on" : ""}`}
        aria-expanded={showOther}
        aria-controls={showOther ? otherInputId : undefined}
        aria-keyshortcuts={choices.length < 9 ? String(choices.length + 1) : undefined}
        disabled={disabled}
        onClick={() => openOther()}
      >
        <span className="iv-num" aria-hidden="true">{choices.length + 1}</span>
        {multi && <span className="iv-box" aria-hidden="true">{hasOther ? "✓" : ""}</span>}
        <span className="iv-body">
          <span className="iv-title">{t("card.other")}</span>
        </span>
      </button>
      {showOther && (
        <input
          id={otherInputId}
          ref={otherRef}
          className="card-in iv-in iv-other"
          value={pick.other}
          disabled={disabled}
          autoFocus={otherOpen && !pick.other}
          placeholder={multi || pairedWithChoice ? t("card.otherMulti") : t("card.otherOne")}
          aria-label={t("card.otherN", { n: index + 1 })}
          aria-description={pairedWithChoice ? t("card.otherMulti") : undefined}
          data-paired-note={pairedWithChoice ? "true" : undefined}
          onChange={(e) => onChange({ ...pick, other: e.target.value })}
          onBlur={() => {
            if (!pick.other.trim()) setOtherOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !pick.other) {
              e.stopPropagation();
              setOtherOpen(false);
            }
            if (e.key === "Enter" && onSubmitOther && !composing(e)) {
              e.preventDefault();
              onSubmitOther();
            }
          }}
        />
      )}
    </div>
  );
}

/** Several questions at once (Hermes' clarify with 2-5 questions): numbered, all answered with one Submit.
 *  Questions left blank go back as skipped. When another window holds this lane's interactive asks (item 265b),
 *  the controls are hidden here until the window gives the lane back. */
function Interview({
  bot,
  item,
  cardRef,
  elsewhere,
  place,
  held,
  busy,
  setBusy,
}: {
  bot: string;
  item: ClarifyItem;
  cardRef: RefObject<HTMLFormElement | null>;
  elsewhere: boolean;
  place?: AskPlace;
  held: HeldFocus;
  /** The person's answer is on its way. `Clarify` keeps it, since it draws an ask that ended meanwhile as over only once that is known. */
  busy: boolean;
  setBusy: (on: boolean) => void;
}) {
  const ids = useHeadIds();
  const qs = item.questions ?? [];
  const [picks, setPicks] = useState<Record<string, Pick>>(() => readQuestionDraft(bot, item.request_id, item.ask_gen)?.picks ?? {});
  const picksRef = useRef(picks);
  const inFlight = useRef(false);
  const submitGen = useRef(0);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const g = submitGen;
    return () => {
      g.current += 1;
      inFlight.current = false;
    };
  }, []);
  useEffect(
    () =>
      onDraftGen(() => {
        submitGen.current += 1;
        inFlight.current = false;
        picksRef.current = {};
        setPicks({});
        setErr(null);
      }),
    [],
  );
  const buildAnswers = (source: Record<string, Pick>): ClarifyAnswers =>
    Object.fromEntries(qs.map((q) => [q.qid, answerOf(source[q.qid] ?? EMPTY, !!q.multi_select && !!q.choices?.length)]));
  const given = Object.values(buildAnswers(picks)).filter((v) => v !== null).length;

  const updateQuestionPick = (qid: string, nextPick: Pick) => {
    const next = { ...picksRef.current, [qid]: nextPick };
    picksRef.current = next;
    setPicks(next);
    persistQuestionDraft(bot, item.request_id, item.ask_gen, { picks: next });
  };

  const submit = async () => {
    if (inFlight.current || busy || elsewhere) return;
    inFlight.current = true;
    const mine = ++submitGen.current;
    held.answering(true);
    setBusy(true);
    setErr(null);
    try {
      const a = buildAnswers(picksRef.current);
      const e = await settleQuestion(getStore(), bot, item, a, { from: "card" });
      if (!e) clearQuestionDraft(bot, item.request_id, item.ask_gen);
      if (submitGen.current !== mine) return;
      if (e) held.answering(false);
      setErr(e);
    } finally {
      if (submitGen.current === mine) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };

  return (
    <form
      ref={cardRef}
      tabIndex={-1}
      className="card iv"
      onKeyDown={holdImeEnter}
      data-testid="card-interview"
      data-need-stop={place ? "" : undefined}
      role="group"
      aria-label={t("card.questions", { n: qs.length })}
      aria-describedby={place ? ids.since : undefined}
      onFocus={held.onFocus}
      onBlur={held.onBlur}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <AskedBy who={item.subagent} />
      <CardHead title={t("card.questions", { n: qs.length })} place={place} ids={ids} />
      <ol className="iv-list">
        {qs.map((q, i) => (
          <li key={q.qid} className="iv-q" data-testid="iv-question">
            <div className="iv-text">
              <span className="iv-n">{i + 1}</span>
              {revealHidden(q.question)}
              {q.choices?.length ? <span className="iv-hint"> · {q.multi_select ? t("card.pickAny") : t("card.pickOne")}</span> : null}
            </div>
            {!elsewhere && (
              <QuestionInput
                q={q}
                index={i}
                pick={picks[q.qid] ?? EMPTY}
                disabled={busy}
                onChange={(p) => updateQuestionPick(q.qid, p)}
              />
            )}
          </li>
        ))}
      </ol>
      <p className="card-note" data-testid="card-question-boundary">
        {deskText("desk.question.notApproval")}
      </p>
      <div className="card-acts">
        {elsewhere ? (
          <span className="card-note" data-testid="card-elsewhere">
            {t("card.heldElsewhere")}
          </span>
        ) : (
          <>
            <button type="submit" className="card-btn primary" disabled={busy}>
              {t("card.submit")}
            </button>
            <span className="iv-count" data-testid="iv-count">
              {t("card.answered", { given, n: qs.length })}
              {given < qs.length ? t("card.skipped", { n: qs.length - given }) : ""}
            </span>
          </>
        )}
        {err && <span className="card-err">{t("card.notSent", { error: err })}</span>}
        <OpenChat place={place} askId={ids.ask} />
      </div>
    </form>
  );
}

/** "Subagent · Write c.txt via echo asks": over a card raised inside a subagent, so the person knows who asks. */
function AskedBy({ who }: { who?: AskSubagent }) {
  if (!who) return null;
  return (
    <div className="card-who" data-testid="card-subagent" title={revealHidden(who.name)}>
      {t("card.subagentAsks", { name: revealHidden(who.name) || t("sub.untitled", { n: 1 }) })}
    </div>
  );
}

/** Whether the person is at a question: the focus is in it, or they answered it (a browser may leave a pressed button without the focus). */
interface HeldFocus {
  /** Their answer is on its way, or (`false`) it was not taken. */
  readonly answering: (on: boolean) => void;
  readonly onFocus: () => void;
  readonly onBlur: (e: FocusEvent<HTMLElement>) => void;
}

/** On Needs you, hands the focus on when the question the person is at closes, as an approval's card does. `line` is the question's own line
 *  there. In a chat (`!onPage`), a question hands nothing on, as before. */
function useHeldFocus(over: boolean, line: RefObject<HTMLElement | null>, onPage: boolean): HeldFocus {
  const here = useRef(false);
  const answered = useRef(false);
  const was = useRef(over);
  useLayoutEffect(() => {
    const closed = over && !was.current;
    was.current = over;
    if (!closed) return;
    const own = answered.current;
    const had = here.current || own;
    here.current = false;
    answered.current = false;
    if (onPage && had && focusLost()) focusNextOnPage(line.current, own);
  }, [over, line, onPage]);
  return {
    answering: (on) => {
      answered.current = on;
    },
    onFocus: () => {
      here.current = true;
    },
    onBlur: (e) => {
      if (focusLeft(e, true)) here.current = false;
    },
  };
}

function Clarify({ bot, item, place }: { bot: string; item: ClarifyItem; place?: AskPlace }) {
  const open = useOpen(bot, item);
  const onPage = place !== undefined;
  const ids = useHeadIds();
  // While another window holds this lane's interactive asks, main hides its controls for every question the window draws interactively
  // (single-pick, multi-pick, and bounded interviews, item 265b) and keeps controls only for questions that stay words there: over a limit,
  // or with an id the protocol cannot carry. `windowQuestionParts` is the window's own test, so the two never disagree.
  const elsewhere = useAskDisplay(bot) === "elsewhere" && windowQuestionParts(item) !== null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState(() => readQuestionDraft(bot, item.request_id, item.ask_gen)?.text ?? "");
  const [pick, setPick] = useState<Pick>(() => readQuestionDraft(bot, item.request_id, item.ask_gen)?.pick ?? EMPTY);
  const inFlight = useRef(false);
  const submitGen = useRef(0);
  useEffect(() => {
    const g = submitGen;
    return () => {
      g.current += 1;
      inFlight.current = false;
    };
  }, []);
  useEffect(
    () =>
      onDraftGen(() => {
        submitGen.current += 1;
        inFlight.current = false;
        setText("");
        setPick(EMPTY);
        setErr(null);
        setBusy(false);
      }),
    [],
  );
  const keys = useRef<QuestionKeys>(null);
  const ref = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const interview = (item.questions?.length ?? 0) > 1;
  useFocusRequest(bot, item.id, interview ? formRef : ref, open && !onPage);
  // When the window takes this question's controls (item 265b), the control that held the focus is gone with them: the card takes it,
  // before the browser paints, so a keyboard user stays on the question and is not sent back to the top of the page (ui rule: focus goes
  // somewhere on every close). Only that change does it, as `hadPane` in windows/LaneView.tsx: a card drawn while the window already holds
  // its controls took no control away, so it takes no focus either. Focus the person put anywhere else stays where it is.
  const wasElsewhere = useRef(elsewhere);
  useLayoutEffect(() => {
    const taken = elsewhere && !wasElsewhere.current;
    wasElsewhere.current = elsewhere;
    if (taken) focusIfLost(interview ? formRef.current : ref.current);
  }, [elsewhere, interview]);

  const line = useRef<HTMLDivElement>(null);
  const over = item.answer !== undefined || (!busy && (!!item.expired || !open));
  useEffect(() => {
    if (over) clearQuestionDraft(bot, item.request_id, item.ask_gen);
  }, [over, bot, item.request_id, item.ask_gen]);
  const held = useHeldFocus(over, line, onPage);
  useChatCardFold(!onPage, !over, interview ? formRef : ref, line, true);
  const detail = [place?.who, interview ? t("card.questions", { n: item.questions!.length }) : revealHidden(item.question)].filter(Boolean).join(" · ");
  const landed = useLanded(item.answer !== undefined);
  if (item.answer !== undefined) return <Line icon="✓" text={t("card.answeredWith", { answer: item.answer })} detail={detail} testid="card-line" landed={!onPage && landed} ok lineRef={line} focusable={onPage} />;
  if (item.expired && !busy) return <Line icon="–" text={t(EXPIRED_LABEL[item.expired])} detail={detail} testid="card-line" lineRef={line} focusable={onPage} />;
  if (!open && !busy) return <Line icon="–" text={t("card.notAnswered")} detail={detail} testid="card-line" lineRef={line} focusable={onPage} />;
  if (interview) return <Interview bot={bot} item={item} cardRef={formRef} elsewhere={elsewhere} place={place} held={held} busy={busy} setBusy={setBusy} />;

  const updateText = (nextText: string) => {
    setText(nextText);
    persistQuestionDraft(bot, item.request_id, item.ask_gen, { text: nextText });
  };
  const updatePick = (nextPick: Pick) => {
    setPick(nextPick);
    persistQuestionDraft(bot, item.request_id, item.ask_gen, { pick: nextPick });
  };

  const answer = async (a: string) => {
    const trimmed = a.trim();
    if (!trimmed || inFlight.current || busy || elsewhere) return;
    inFlight.current = true;
    const mine = ++submitGen.current;
    held.answering(true);
    setBusy(true);
    setErr(null);
    try {
      const e = await settleQuestion(getStore(), bot, item, trimmed, { from: "card" });
      if (!e) clearQuestionDraft(bot, item.request_id, item.ask_gen);
      if (submitGen.current !== mine) return;
      if (e) held.answering(false);
      setErr(e);
    } finally {
      if (submitGen.current === mine) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  };
  const choices = item.choices?.filter((c) => c.trim()) ?? [];
  const multi = !!item.multi && choices.length > 0;
  const q: ClarifyQuestion = { qid: "q", question: item.question, choices, multi_select: multi };
  const given = answerOf(pick, multi);

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="card"
      data-testid="card-clarify"
      data-need-stop={onPage ? "" : undefined}
      role="group"
      aria-label={t("card.question")}
      aria-describedby={onPage ? `${ids.ask} ${ids.since}` : undefined}
      onKeyDown={!elsewhere && choices.length ? (e) => keys.current?.key(e) : undefined}
      onFocus={held.onFocus}
      onBlur={held.onBlur}
    >
      <AskedBy who={item.subagent} />
      <CardHead title={revealHidden(item.question)} place={place} ids={ids} />
      {!elsewhere && choices.length > 0 && (
        <QuestionInput
          q={q}
          index={0}
          pick={pick}
          disabled={busy}
          onChange={updatePick}
          onPickOne={(c) => void answer(c)}
          onSubmitOther={() => void answer(multi ? given ?? "" : pick.other)}
          flat
          keys={keys}
        />
      )}
      <p className="card-note" data-testid="card-question-boundary">
        {deskText("desk.question.notApproval")}
      </p>
      <div className="card-acts">
        {elsewhere ? (
          <span className="card-note" data-testid="card-elsewhere">
            {t("card.heldElsewhere")}
          </span>
        ) : choices.length > 0 ? (
          (multi || pick.other.trim()) && (
            <button type="button" className="card-btn primary" disabled={busy || given === null} onClick={() => void answer(given ?? "")}>
              {t("card.answer")}
            </button>
          )
        ) : (
          <form
            className="card-ask"
            onKeyDown={holdImeEnter}
            onSubmit={(e) => {
              e.preventDefault();
              void answer(text);
            }}
          >
            <input
              className="card-in"
              value={text}
              disabled={busy}
              placeholder={t("card.yourAnswer")}
              aria-label={t("card.yourAnswer")}
              onChange={(e) => updateText(e.target.value)}
            />
            <button type="submit" className="card-btn primary" disabled={busy || !text.trim()}>
              {t("card.answer")}
            </button>
          </form>
        )}
        {err && <span className="card-err">{t("card.notSent", { error: err })}</span>}
        <OpenChat place={place} askId={ids.ask} />
      </div>
    </div>
  );
}

/** An ask's card: in its chat, and with a `place` on Needs you (item 380d). */
export default function Cards({ bot, item, place }: SlotProps["cards"] & { place?: AskPlace }) {
  // The card is keyed by chat, request id, and ask generation (collision-free across colons in `bot` or `request_id`):
  // a question the core opened again keeps its item id, so React would keep the old question's selections and draft under
  // the new one, and Submit could send them with the new stamp. The same generation, or none, keeps its state across a
  // replay (CodeRabbit, PR 428).
  const key = questionDraftKey(bot, item.request_id, item.ask_gen);
  return item.kind === "approval" ? <Approval key={key} bot={bot} item={item} place={place} /> : <Clarify key={key} bot={bot} item={item} place={place} />;
}
