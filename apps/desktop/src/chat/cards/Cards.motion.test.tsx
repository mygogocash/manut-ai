// @vitest-environment jsdom
// Motion M2 unit tests for Cards.slot.tsx:
// - Chat cards fold in 360 ms Move when no waiting ask sits below them, with an inert ghost and line present on frame 0.
// - Two waiting asks in one chat: answering the first goes straight to its line without folding or sliding the second.
// - Reduced motion skips folding cleanly; refused-send cards and open editors do not fold.
// - focusNextOnPage cancels an active slide transform and records its offset before calling scrollIntoView({ block: "nearest" })
//   so keyboard focus scroll always aims at where the card will stand, never mid-slide.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import { getStore, useStore, type ApprovalItem, type ClarifyItem } from "../../state/store";
import { resetAskDisplay } from "../../windows/askDisplay";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("../../lib/reducedMotion", () => ({ prefersReducedMotion: () => motion.reduced }));

const {
  default: Cards,
  DEFAULT_MOVE_MS,
  FOLD_GHOST_ATTR,
  SLIDE_ANIM_ID,
  SLIDE_OFFSET_ATTR,
  focusNextOnPage,
  hasWaitingAskBelow,
  readMotionTokens,
  safeAnimate,
  sanitiseFoldGhost,
  translateYOf,
} = await import("./Cards.slot");

const AT = Date.UTC(2026, 11, 28, 7, 0, 0);
const BOT = "nam";
type Over = Record<string, unknown>;

interface RecordedAnim {
  readonly target: Element;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  id: string;
  playState: AnimationPlayState;
  readonly finished: Promise<Animation>;
  finishNow: () => void;
  cancel: () => void;
}

function createAnim(target: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): RecordedAnim {
  let res!: (a: Animation) => void;
  let rej!: (e: unknown) => void;
  let done = false;
  const finished = new Promise<Animation>((resolve, reject) => {
    res = resolve;
    rej = reject;
  });
  void finished.catch(() => undefined);
  const a: RecordedAnim = {
    target,
    keyframes,
    options,
    id: "",
    playState: "running",
    finished,
    finishNow: () => {
      if (done) return;
      done = true;
      a.playState = "finished";
      res(a as unknown as Animation);
    },
    cancel: () => {
      if (done) return;
      done = true;
      a.playState = "idle";
      rej(new DOMException("cancelled", "AbortError"));
    },
  };
  return a;
}

let host: HTMLDivElement;
let root: Root;
let anims: RecordedAnim[];

const store = () => getStore();
const tell = (ev: Over) => act(() => store().dispatch({ type: "event", now: AT, ev: ev as never }));
const askEv = (id: string, over: Over = {}): Over => ({
  event: "approval.request",
  bot: BOT,
  request_id: id,
  title: `Reply ${id}`,
  command: `Send on LINE: “Words of ${id}.”`,
  how: "Send on LINE",
  words: `Words of ${id}.`,
  revision: 1,
  choices: ["once", "deny"],
  kind: "reply",
  ...over,
});
const clarifyEv = (id: string, over: Over = {}): Over => ({
  event: "clarify.request",
  bot: BOT,
  request_id: id,
  question: `Question ${id}?`,
  choices: ["One", "Two"],
  ...over,
});

function LiveChat({ ids }: { ids: readonly string[] }) {
  const items =
    useStore().chats[BOT]?.items.filter(
      (i): i is ApprovalItem | ClarifyItem => (i.kind === "approval" || i.kind === "clarify") && ids.includes(i.request_id),
    ) ?? [];
  return (
    <div data-testid="timeline" className="thread">
      {items.map((item) => (
        <div key={item.id} className={`row row-${item.kind}`} data-kind={item.kind} data-row={item.id}>
          <Cards bot={BOT} item={item} />
        </div>
      ))}
    </div>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  setLang("en");
  motion.reduced = false;
  anims = [];
  store().dispatch({ type: "chat.forget", bot: BOT });

  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value: function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions = {}) {
      const a = createAnim(this, keyframes, options);
      anims.push(a);
      return a as unknown as Animation;
    },
  });
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    writable: true,
    value: function (this: Element) {
      return anims.filter((a) => a.target === this && a.playState === "running") as unknown as Animation[];
    },
  });

  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("card")) {
      return { top: 100, left: 40, width: 520, height: 200, right: 560, bottom: 300, x: 40, y: 100, toJSON: () => ({}) };
    }
    if (this.dataset.testid === "card-line") {
      return { top: 100, left: 40, width: 520, height: 24, right: 560, bottom: 124, x: 40, y: 100, toJSON: () => ({}) };
    }
    if (this.classList.contains("row")) {
      return { top: 100, left: 0, width: 600, height: 200, right: 600, bottom: 300, x: 0, y: 100, toJSON: () => ({}) };
    }
    return { top: 0, left: 0, width: 600, height: 600, right: 600, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
  });

  vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice, bot) => {
    store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
    return { ok: true };
  });
  vi.spyOn(store().actions, "respondClarify").mockImplementation(async (id, answer, bot) => {
    store().dispatch({ type: "clarify.resolved", bot: bot!, request_id: id, answer: String(answer) });
  });

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetAskDisplay();
  store().dispatch({ type: "chat.forget", bot: BOT });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("motion helper primitives", () => {
  it("readMotionTokens honours 0ms reduced-motion custom properties without falling back to 360", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      getPropertyValue: (prop: string) =>
        ({ "--move-move": "0ms", "--move-fade-in": "0ms", "--move-fade-out": "0ms", "--spring-move": "linear", "--ease-plain": "cubic-bezier(0.22, 1, 0.36, 1)" })[prop] ?? "",
    } as unknown as CSSStyleDeclaration);
    expect(readMotionTokens(document)).toEqual({
      moveMs: 0,
      fadeInMs: 0,
      fadeOutMs: 0,
      moveEasing: "linear",
      plainEasing: "cubic-bezier(0.22, 1, 0.36, 1)",
    });
  });

  it("safeAnimate falls back when the sampled spring easing throws and returns null when animate fails entirely", () => {
    const el = document.createElement("div");
    let calls = 0;
    el.animate = (_kf: Keyframe[] | PropertyIndexedKeyframes | null, opts?: number | KeyframeAnimationOptions) => {
      calls += 1;
      if (calls === 1) throw new Error("unsupported easing");
      return { opts } as unknown as Animation;
    };
    const res = safeAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 360, easing: "custom-spring" }, "cubic-bezier(0.22, 1, 0.36, 1)");
    expect(res).not.toBeNull();
    expect(calls).toBe(2);

    el.animate = () => {
      throw new Error("broken");
    };
    expect(safeAnimate(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 360 })).toBeNull();
  });

  it("sanitiseFoldGhost strips interactive controls, ids, testids, roles and aria while keeping SVG clipPaths uniquely scoped", () => {
    const src = document.createElement("div");
    src.id = "card-1";
    src.dataset.testid = "card-approval";
    src.setAttribute("role", "group");
    src.innerHTML = `<svg viewBox="0 0 10 10"><defs><clipPath id="clip1"><rect width="10" height="10"/></clipPath></defs><g clip-path="url(#clip1)"></g></svg><button data-choice="once" aria-label="Send">Send it</button><input value="Typed" />`;
    const ghost = sanitiseFoldGhost(src);
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.hasAttribute("inert")).toBe(true);
    expect(ghost.getAttribute(FOLD_GHOST_ATTR)).toBe("true");
    expect(ghost.id).toBe("");
    expect(ghost.querySelector("button")).toBeNull();
    expect(ghost.querySelector("input")).toBeNull();
    expect(ghost.querySelector("[data-testid], [data-choice], [role], [aria-label]")).toBeNull();
    expect(ghost.textContent).toContain("Send it");
    expect(ghost.textContent).toContain("Typed");
    const clip = ghost.querySelector("clipPath");
    const group = ghost.querySelector("g");
    expect(clip?.id).toMatch(/^fg\d+-clip1$/);
    expect(group?.getAttribute("clip-path")).toBe(`url(#${clip?.id})`);
  });

  it("focusNextOnPage cancels an active slide transform and records its offset before calling scrollIntoView at resting layout", () => {
    const list = document.createElement("div");
    list.setAttribute("data-ask-list", "");
    const li1 = document.createElement("li");
    li1.dataset.ask = "a";
    const line1 = document.createElement("div");
    li1.append(line1);
    const li2 = document.createElement("li");
    li2.dataset.ask = "b";
    const card2 = document.createElement("div");
    card2.setAttribute("data-need-stop", "");
    card2.tabIndex = -1;
    li2.append(card2);
    list.append(li1, li2);
    host.append(list);

    const running = createAnim(li2, [{ transform: "translateY(140px)" }, { transform: "none" }], { duration: 360 });
    running.id = SLIDE_ANIM_ID;
    anims.push(running);
    const cancelSpy = vi.spyOn(running, "cancel");

    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
      if (el === li2) return { transform: running.playState === "running" ? "matrix(1, 0, 0, 1, 0, 92)" : "none" } as CSSStyleDeclaration;
      return { transform: "none" } as CSSStyleDeclaration;
    });
    expect(translateYOf(li2)).toBe(92);

    const seenAtScroll: { playState: string; offset: string | null }[] = [];
    card2.scrollIntoView = vi.fn(() => {
      seenAtScroll.push({ playState: running.playState, offset: li2.getAttribute(SLIDE_OFFSET_ATTR) });
    });

    focusNextOnPage(line1, true);
    expect(document.activeElement).toBe(card2);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(card2.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest" });
    expect(seenAtScroll).toEqual([{ playState: "idle", offset: "92" }]);
  });
});

describe("chat card folding", () => {
  it("folds an answered approval card to its line when no waiting ask sits below it", async () => {
    tell(askEv("a1"));
    await act(async () => root.render(<LiveChat ids={["a1"]} />));
    anims = [];

    const btn = host.querySelector<HTMLButtonElement>('[data-choice="once"]')!;
    await act(async () => btn.click());

    const line = host.querySelector<HTMLElement>('[data-testid="card-line"]')!;
    expect(line).not.toBeNull();
    expect(line.classList.contains("landed")).toBe(false);
    const ghost = host.querySelector<HTMLElement>(`[${FOLD_GHOST_ATTR}="true"]`);
    expect(ghost).not.toBeNull();
    expect(ghost!.querySelector("button")).toBeNull();
    const clip = anims.find((a) => a.target === ghost && "clipPath" in a.keyframes[0]);
    expect(clip).toBeDefined();
    expect(clip!.options.duration).toBe(DEFAULT_MOVE_MS);

    await act(async () => clip!.finishNow());
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
  });

  it("folds a single clarify card in chat when no ask waits below it", async () => {
    tell(clarifyEv("q1"));
    await act(async () => root.render(<LiveChat ids={["q1"]} />));
    anims = [];

    const chip = host.querySelector<HTMLButtonElement>(".iv-chip")!;
    await act(async () => chip.click());

    expect(host.querySelector('[data-testid="card-line"]')).not.toBeNull();
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).not.toBeNull();
  });

  it("with two asks waiting in one chat, answering the first does not fold and does not slide the second", async () => {
    tell(askEv("a1"));
    tell(askEv("a2"));
    await act(async () => root.render(<LiveChat ids={["a1", "a2"]} />));
    anims = [];

    const cards = [...host.querySelectorAll<HTMLElement>('[data-testid="card-approval"]')];
    expect(cards).toHaveLength(2);
    expect(hasWaitingAskBelow(cards[0])).toBe(true);
    expect(hasWaitingAskBelow(cards[1])).toBe(false);

    await act(async () => cards[0].querySelector<HTMLButtonElement>('[data-choice="once"]')!.click());

    const line = host.querySelector<HTMLElement>('[data-testid="card-line"]')!;
    expect(line).not.toBeNull();
    // Goes straight to its line as before, with no fold ghost and zero animations on the waiting card below.
    expect(line.classList.contains("landed")).toBe(true);
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    expect(anims).toHaveLength(0);
    expect(host.querySelectorAll('[data-testid="card-approval"]')).toHaveLength(1);
  });

  it("with reduced motion, does not fold in chat", async () => {
    motion.reduced = true;
    tell(askEv("a1"));
    await act(async () => root.render(<LiveChat ids={["a1"]} />));
    anims = [];

    await act(async () => host.querySelector<HTMLButtonElement>('[data-choice="once"]')!.click());
    expect(host.querySelector('[data-testid="card-line"]')).not.toBeNull();
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    expect(anims).toHaveLength(0);
  });

  it("does not fold a refused-send card", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice, bot) => {
      store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, sendFailed: "LINE refused" });
      return { ok: true };
    });
    tell(askEv("a1"));
    await act(async () => root.render(<LiveChat ids={["a1"]} />));
    anims = [];

    await act(async () => host.querySelector<HTMLButtonElement>('[data-choice="once"]')!.click());
    expect(host.querySelector('[data-testid="card-send-failed"]')).not.toBeNull();
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    expect(anims).toHaveLength(0);
  });

  it("cleans up without throwing when Element.animate fails during a chat card fold", async () => {
    tell(askEv("a1"));
    await act(async () => root.render(<LiveChat ids={["a1"]} />));
    vi.spyOn(Element.prototype, "animate").mockImplementation(() => {
      throw new Error("animation failed");
    });

    await act(async () => host.querySelector<HTMLButtonElement>('[data-choice="once"]')!.click());
    expect(host.querySelector('[data-testid="card-line"]')).not.toBeNull();
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
  });
});
