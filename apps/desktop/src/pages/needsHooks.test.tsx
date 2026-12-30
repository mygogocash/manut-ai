// @vitest-environment jsdom
// Motion M2 unit tests for Needs you (needsHooks.ts, NeedsPage.tsx, needs.css):
// answered card folds in 360 ms Move, waiting cards below slide up with Move and no bounce,
// placeIn excludes running translateY transforms, the 700 ms press guard starts only after the
// slide ends or is cancelled (backed by a timer when animations are missing or fail), reduced
// motion skips slides while keeping the 700 ms hold, grouped replies fold only once zero replies
// remain open, and workspace switches clean up in-flight ghosts.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reloadAnswers } from "../app/answers";
import { DEFAULT_MOVE_MS, FOLD_GHOST_ATTR, SLIDE_ANIM_ID, SLIDE_GRACE_MS } from "../chat/cards/Cards.slot";
import { OPENED_HOLD_MS } from "../chat/cards/MessageBox";
import { clearOperationLedger } from "../chat/cards/reconcileOp";
import { setLang } from "../i18n";
import type { ApprovalChoice, AskShop, Bot } from "../lib/protocol";
import { pinComputerZone } from "../lib/zone";
import { getStore } from "../state/store";
import { resetAskDisplay } from "../windows/askDisplay";
import { clearHelperPlaceCache } from "./helperAccess";
import type { AsksRead } from "./needsStates";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = vi.hoisted(() => ({ read: "ready" as string, reduced: false }));
vi.mock("./needsHooks", async (original) => ({ ...(await original<typeof import("./needsHooks")>()), useAsksRead: () => box.read as AsksRead }));
vi.mock("../lib/reducedMotion", () => ({ prefersReducedMotion: () => box.reduced }));
vi.mock("../ui", async (original) => ({
  ...(await original<typeof import("../ui")>()),
  Avatar: ({ bot, size }: { bot: string; size: number }) => <i data-testid="face" data-who={bot} data-size={size} />,
  DrawnFace: ({ state, size }: { state: string; size: number }) => <i data-testid="drawn-face" data-state={state} data-size={size} />,
}));

const { NeedsPage } = await import("./NeedsPage");
const { placeIn } = await import("./needsHooks");

const AT = Date.UTC(2026, 11, 28, 7, 0, 0);
const TEAM = ["buddy", "nam", "pim", "ton", "kit"];
const named = (name: string): Bot => ({ name, display_name: name[0].toUpperCase() + name.slice(1), is_default: name === "buddy", model: "m", provider: "p", description: "", status: "online", running: false });
type Over = Record<string, unknown>;

interface FakeAnim {
  readonly target: Element;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  id: string;
  playState: AnimationPlayState;
  readonly finished: Promise<Animation>;
  finishNow: () => void;
  cancel: () => void;
}

function makeFakeAnim(target: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions, neverResolve = false): FakeAnim {
  let resolveFinished!: (a: Animation) => void;
  let rejectFinished!: (err: unknown) => void;
  let settled = false;
  const finished = new Promise<Animation>((res, rej) => {
    resolveFinished = res;
    rejectFinished = rej;
  });
  // Prevent unhandled rejections when tests inspect cancellation paths before awaiting.
  void finished.catch(() => undefined);

  const anim: FakeAnim = {
    target,
    keyframes,
    options,
    id: "",
    playState: "running",
    finished,
    finishNow: () => {
      if (settled) return;
      settled = true;
      anim.playState = "finished";
      if (!neverResolve) resolveFinished(anim as unknown as Animation);
    },
    cancel: () => {
      if (settled) return;
      settled = true;
      anim.playState = "idle";
      if (!neverResolve) rejectFinished(new DOMException("cancelled", "AbortError"));
    },
  };
  return anim;
}

const memory = new Map<string, string>();
let host: HTMLDivElement;
let root: Root;
let answers: [string, ApprovalChoice][];
let anims: FakeAnim[];
let animateMode: "controlled" | "never_resolve" | "throws" | "missing" = "controlled";
let rectListTop = 40;
let rectHeights = new Map<string, number>();

const store = () => getStore();
const dispatch = (action: Parameters<ReturnType<typeof getStore>["dispatch"]>[0]) => act(() => store().dispatch(action));
const ask = (bot: string, id: string, min: number, over: Over = {}) =>
  dispatch({
    type: "event",
    now: AT,
    ev: {
      event: "approval.request",
      bot,
      request_id: id,
      title: `Reply ${id}`,
      command: `Send on LINE: “Words of ${id}.”`,
      how: "Send on LINE",
      words: `Words of ${id}.`,
      revision: 1,
      choices: ["once", "deny"],
      kind: "reply",
      asked_at: AT / 1000 - min * 60,
      ...over,
    } as never,
  });

const q = <T extends HTMLElement = HTMLElement>(id: string, at: ParentNode = host) => at.querySelector<T>(`[data-testid="${id}"]`);
const li = (bot: string, id: string) =>
  [...host.querySelectorAll<HTMLElement>("li[data-ask]")].find((el) => el.dataset.ask?.startsWith(`${bot}:`) && el.dataset.ask.endsWith(`-${id}`))!;
const card = (bot: string, id: string) => li(bot, id).querySelector<HTMLElement>("[data-need-stop]")!;
const button = (bot: string, id: string, choice: string) => li(bot, id).querySelector<HTMLButtonElement>(`[data-choice="${choice}"]`)!;
const open = () => act(async () => root.render(<NeedsPage />));
const point = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { detail: 1, bubbles: true, cancelable: true })));
const enter = async (el: HTMLElement) => {
  act(() => el.focus());
  await act(async () => el.click());
};
const key = async (k: string, at: Element, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more });
  await act(async () => void at.dispatchEvent(e));
  return e;
};
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** Computes deterministic stacked DOMRects for `.needs-col`, each `li[data-ask]`, open cards, and settled lines. */
function installLayoutMocks() {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const col = q("needs-col");
    if (this === col) {
      return { top: rectListTop, left: 0, width: 640, height: 1000, right: 640, bottom: rectListTop + 1000, x: 0, y: rectListTop, toJSON: () => ({}) };
    }
    const items = col ? [...col.querySelectorAll<HTMLElement>("li[data-ask]")] : [];
    const heightForLi = (row: HTMLElement): number => {
      const k = row.dataset.ask ?? "";
      if (rectHeights.has(k)) return rectHeights.get(k)!;
      if (row.querySelector('[data-testid="card-grouped-reply"]')) return 360;
      if (row.querySelector('[data-testid="card-batch-revised-followup"]')) return 300;
      if (row.querySelector('[data-testid="needs-ended"]')) {
        if (row.querySelector('[data-testid="card-batch-summary"]')) return 120;
        return 36;
      }
      return 220;
    };
    const topForLi = (target: HTMLElement): number => {
      let y = rectListTop;
      for (const row of items) {
        if (row === target) break;
        y += heightForLi(row) + 16;
      }
      // Include active inline/computed translateY if set on the element, mirroring real browser getBoundingClientRect.
      const ty = Number(target.dataset.mockTranslateY ?? "0") || 0;
      return y + ty;
    };
    if (this.matches?.("li[data-ask]")) {
      const h = heightForLi(this);
      const t = topForLi(this);
      return { top: t, left: 0, width: 640, height: h, right: 640, bottom: t + h, x: 0, y: t, toJSON: () => ({}) };
    }
    const parentLi = this.closest?.<HTMLElement>("li[data-ask]");
    if (parentLi) {
      const t = topForLi(parentLi);
      const isLine = this.dataset.testid === "card-line";
      const isSummary = this.dataset.testid === "card-batch-summary";
      const h = isLine ? 36 : isSummary ? 120 : heightForLi(parentLi);
      return { top: t, left: 0, width: 640, height: h, right: 640, bottom: t + h, x: 0, y: t, toJSON: () => ({}) };
    }
    return { top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) };
  });
}

const zoneBefore = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Asia/Bangkok";
});
afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  setLang("en");
  pinComputerZone("Asia/Bangkok");
  memory.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => memory.get(k) ?? null,
    setItem: (k: string, v: string) => void memory.set(k, v),
    removeItem: (k: string) => void memory.delete(k),
  });
  reloadAnswers();
  clearOperationLedger();
  box.read = "ready";
  box.reduced = false;
  answers = [];
  anims = [];
  animateMode = "controlled";
  rectListTop = 40;
  rectHeights = new Map();

  // Stub Element.prototype.animate with controllable fake animations.
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value: function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions = {}) {
      if (animateMode === "throws") throw new Error("WAAPI unavailable");
      const a = makeFakeAnim(this, keyframes, options, animateMode === "never_resolve");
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

  store().dispatch({ type: "bots", bots: TEAM.map(named) });
  vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice, bot) => {
    answers.push([id, choice]);
    store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, delivery: choice === "once" ? "sent" : undefined });
    return { ok: true };
  });
  vi.spyOn(store().actions, "respondClarify").mockImplementation(async (id, answer, bot) => {
    answers.push([id, answer as ApprovalChoice]);
    store().dispatch({ type: "clarify.resolved", bot: bot!, request_id: id, answer: String(answer) });
  });

  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  installLayoutMocks();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetAskDisplay();
  clearOperationLedger();
  clearHelperPlaceCache();
  for (const bot of [...TEAM, "agent:s1"]) store().dispatch({ type: "chat.forget", bot });
  store().dispatch({ type: "shops", list: [], current: null, left: [] });
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("placeIn ignores active translateY transforms", () => {
  it("subtracts matrix and matrix3d vertical transforms from getBoundingClientRect", () => {
    const rectAt = (top: number): DOMRect => ({ top, left: 0, width: 640, height: 220, right: 640, bottom: top + 220, x: 0, y: top, toJSON: () => ({}) });
    const list = document.createElement("div");
    const row = document.createElement("li");
    list.getBoundingClientRect = () => rectAt(40);
    row.getBoundingClientRect = () => rectAt(260);
    const cs = vi.spyOn(window, "getComputedStyle");

    cs.mockReturnValue({ transform: "none" } as CSSStyleDeclaration);
    expect(placeIn(list, row)).toBe(220);

    // Mid-slide at translateY(120px): visual top is 380 while resting layout top is still 220.
    row.getBoundingClientRect = () => rectAt(380);
    cs.mockReturnValue({ transform: "matrix(1, 0, 0, 1, 0, 120)" } as CSSStyleDeclaration);
    expect(placeIn(list, row)).toBe(220);

    cs.mockReturnValue({ transform: "matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 120, 0, 1)" } as CSSStyleDeclaration);
    expect(placeIn(list, row)).toBe(220);
  });
});

describe("M2 card fold, slide, and post-slide press guard", () => {
  it("folds the answered card with an inert ghost and holds the sliding card below for the slide plus 700 ms (699 blocked, 701 works)", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    // Answer card A: A folds and B slides up by (220 - 36) = 184 px.
    await point(button("nam", "a", "once"));
    expect(answers).toEqual([["a", "once"]]);

    // The settled line is immediately in the DOM on frame 0 for screen readers, with no ghost buttons inside li A.
    expect(q("card-line", li("nam", "a"))).not.toBeNull();
    expect(li("nam", "a").querySelector("button")).toBeNull();

    // An inert visual ghost folds over the settled line using clip-path.
    const ghost = host.querySelector<HTMLElement>(`[${FOLD_GHOST_ATTR}="true"]`);
    expect(ghost).not.toBeNull();
    expect(ghost!.getAttribute("aria-hidden")).toBe("true");
    expect(ghost!.hasAttribute("inert")).toBe(true);
    expect(ghost!.querySelector("button")).toBeNull();
    expect(ghost!.querySelector("[data-testid]")).toBeNull();
    const foldClip = anims.find((a) => a.target === ghost && "clipPath" in a.keyframes[0]);
    expect(foldClip).toBeDefined();
    expect(foldClip!.options.duration).toBe(DEFAULT_MOVE_MS);

    // Card B started a Move slide animation and is marked data-moved.
    const slideB = anims.find((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID);
    expect(slideB).toBeDefined();
    expect(slideB!.keyframes).toEqual([{ transform: "translateY(184px)" }, { transform: "none" }]);
    expect(slideB!.options.duration).toBe(DEFAULT_MOVE_MS);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);

    // Simulate mid-slide transform (100px) and verify a click during the slide does nothing and does not restart the slide.
    li("pim", "b").dataset.mockTranslateY = "100";
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
      if (el === li("pim", "b")) return { transform: "matrix(1, 0, 0, 1, 0, 100)", position: "static", borderRadius: "12px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
      return { transform: "none", position: "relative", borderRadius: "12px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
    });
    const slideCountBefore = anims.filter((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID).length;
    await pass(180);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"]]);
    expect(anims.filter((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID).length).toBe(slideCountBefore);

    // Finish the slide at t = 360 ms; ghost removes itself and the 700 ms hold begins now.
    await pass(180);
    delete li("pim", "b").dataset.mockTranslateY;
    vi.restoreAllMocks();
    installLayoutMocks();
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice, bot) => {
      answers.push([id, choice]);
      store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, delivery: choice === "once" ? "sent" : undefined });
      return { ok: true };
    });
    await act(async () => {
      foldClip!.finishNow();
      slideB!.finishNow();
    });
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);

    // 699 ms after slide ended: still held; pointer press and number key do nothing.
    await pass(OPENED_HOLD_MS - 1);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);
    await point(button("pim", "b", "once"));
    card("pim", "b").focus();
    const blockedKey = await key("2", card("pim", "b"));
    expect(blockedKey.defaultPrevented).toBe(true);
    expect(answers).toEqual([["a", "once"]]);

    // 701 ms after slide ended (+2 ms total): hold lifts and press works.
    await pass(2);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(false);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([
      ["a", "once"],
      ["b", "once"],
    ]);
  });

  it("starts the full 700 ms hold when a slide is cancelled early, never from when the slide began", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    await point(button("nam", "a", "once"));
    const slideB = anims.find((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID)!;
    expect(slideB).toBeDefined();

    await pass(120);
    await act(async () => slideB.cancel());

    // At 120 + 699 ms: still blocked.
    await pass(OPENED_HOLD_MS - 1);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"]]);

    // At 120 + 701 ms: works.
    await pass(2);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(false);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([
      ["a", "once"],
      ["b", "once"],
    ]);
  });

  it("blocks a double click on Allow, blocks a held number key, and lets Enter and Space on a focused button work", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    await pass(OPENED_HOLD_MS);

    // Double click answers A alone, never B.
    await point(button("nam", "a", "once"));
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"]]);

    // Held number key (repeat) never reaches B, even after the slide and hold pass.
    await pass(DEFAULT_MOVE_MS + SLIDE_GRACE_MS + OPENED_HOLD_MS + 10);
    card("pim", "b").focus();
    const heldNum = await key("2", card("pim", "b"), { repeat: true });
    expect(heldNum.defaultPrevented).toBe(true);
    expect(answers).toEqual([["a", "once"]]);

    // Enter on a focused button works immediately even while a card is sliding/held.
    await point(button("pim", "b", "once"));
    expect(li("ton", "c").hasAttribute("data-moved")).toBe(true);
    await enter(button("ton", "c", "deny"));
    expect(answers).toEqual([
      ["a", "once"],
      ["b", "once"],
      ["c", "deny"],
    ]);
  });

  it("answers three asks as fast as the hold allows and delivers all three to the right asks", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    ask("ton", "c", 1);
    await open();
    await pass(OPENED_HOLD_MS);

    for (const [bot, id] of [
      ["nam", "a"],
      ["pim", "b"],
      ["ton", "c"],
    ] as const) {
      anims = [];
      await point(button(bot, id, "once"));
      // Finish any running slides at Move duration, then advance exactly 700 ms.
      await pass(DEFAULT_MOVE_MS);
      await act(async () => anims.forEach((a) => a.finishNow()));
      await pass(OPENED_HOLD_MS);
    }

    expect(answers).toEqual([
      ["a", "once"],
      ["b", "once"],
      ["c", "once"],
    ]);
  });

  it("holds an ask again when its words change while it is sliding or during its post-slide hold", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    await point(button("nam", "a", "once"));
    const slideB = anims.find((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID)!;

    // Revise card B mid-slide (t = 150 ms).
    await pass(150);
    dispatch({
      type: "approval.revised",
      bot: "pim",
      request_id: "b",
      revision: 2,
      words: "Revised while sliding.",
      command: "Send on LINE: “Revised while sliding.”",
    });
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);

    // Finish slide at t = 360 ms; full 700 ms hold still applies after slide end.
    await pass(210);
    await act(async () => slideB.finishNow());
    await pass(500);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);

    // Revise again during the post-slide hold (t = 500 ms into hold): hold resets to a fresh 700 ms.
    dispatch({
      type: "approval.revised",
      bot: "pim",
      request_id: "b",
      revision: 3,
      words: "Revised during post-slide hold.",
      command: "Send on LINE: “Revised during post-slide hold.”",
    });
    await pass(OPENED_HOLD_MS - 1);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"]]);

    await pass(2);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(false);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([
      ["a", "once"],
      ["b", "once"],
    ]);
  });

  it("handles a group of three replies where one is refused: two settle, grouped card does not fold, third is held and answers alone", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice, bot) => {
      answers.push([id, choice]);
      if (id === "r3" && answers.filter(([x]) => x === "r3").length === 1) {
        return { ok: false, code: "consent_required" };
      }
      store().dispatch({ type: "approval.resolved", bot: bot!, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });

    const batchEv = (id: string, recipient: string, min: number) =>
      ask("nam", id, min, { member: "Nam", member_id: "nam", recipient, batch_id: "batch-m2" });
    batchEv("r1", "Khun Anong", 9);
    batchEv("r2", "Khun Beam", 8);
    batchEv("r3", "Khun Mali", 7);
    ask("pim", "next", 2);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    const batchLi = [...host.querySelectorAll<HTMLElement>("li[data-ask]")].find((el) => el.querySelector('[data-testid="card-grouped-reply"]'))!;
    await point(q("card-batch-send", batchLi)!);

    // Two settled, r3 refused: grouped card stays open (does NOT fold) and r3 renders as its own followup card.
    expect(q("card-batch-summary", batchLi)).not.toBeNull();
    const followup = q("card-batch-revised-followup", batchLi)!;
    expect(followup).not.toBeNull();
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    // Third reply is held via data-moved on its row: immediate press does nothing.
    expect(batchLi.hasAttribute("data-moved")).toBe(true);
    await point(followup.querySelector('[data-choice="once"]')!);
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
      ["r3", "once"],
    ]);

    // After the hold expires, pressing r3 answers only r3 and folds its standalone card cleanly.
    await pass(DEFAULT_MOVE_MS + SLIDE_GRACE_MS + OPENED_HOLD_MS + 10);
    expect(batchLi.hasAttribute("data-moved")).toBe(false);
    anims = [];
    await point(followup.querySelector('[data-choice="once"]')!);
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
      ["r3", "once"],
      ["r3", "once"],
    ]);
    expect(q("card-line", followup)).not.toBeNull();
    // And card "next" below was never answered.
    expect(li("pim", "next").querySelector('[data-testid="card-approval"]')).not.toBeNull();
  });

  it("folds a grouped card once all three of its replies settle and slides the card below", async () => {
    const batchEv = (id: string, recipient: string, min: number) =>
      ask("nam", id, min, { member: "Nam", member_id: "nam", recipient, batch_id: "batch-all" });
    batchEv("r1", "Khun Anong", 9);
    batchEv("r2", "Khun Beam", 8);
    batchEv("r3", "Khun Mali", 7);
    ask("pim", "after", 2);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    const batchLi = [...host.querySelectorAll<HTMLElement>("li[data-ask]")].find((el) => el.querySelector('[data-testid="card-grouped-reply"]'))!;
    await point(q("card-batch-send", batchLi)!);

    expect(q("card-batch-summary", batchLi)).not.toBeNull();
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).not.toBeNull();
    expect(anims.some((a) => a.target === li("pim", "after") && a.id === SLIDE_ANIM_ID)).toBe(true);
  });

  it("with reduced motion, slides and folds nothing while keeping the 700 ms hold", async () => {
    box.reduced = true;
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    await point(button("nam", "a", "once"));
    expect(anims).toHaveLength(0);
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);

    await pass(OPENED_HOLD_MS - 1);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([["a", "once"]]);

    await pass(1);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(false);
    await point(button("pim", "b", "once"));
    expect(answers).toEqual([
      ["a", "once"],
      ["b", "once"],
    ]);
  });

  it("still holds on a timer when animate is missing, throws, or its finished promise never settles", async () => {
    for (const mode of ["missing", "throws", "never_resolve"] as const) {
      animateMode = mode;
      if (mode === "missing") {
        Reflect.deleteProperty(Element.prototype, "animate");
      } else {
        Object.defineProperty(Element.prototype, "animate", {
          configurable: true,
          writable: true,
          value: function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions = {}) {
            if (animateMode === "throws") throw new Error("WAAPI failed");
            const a = makeFakeAnim(this, keyframes, options, animateMode === "never_resolve");
            anims.push(a);
            return a as unknown as Animation;
          },
        });
      }

      answers = [];
      anims = [];
      for (const bot of TEAM) store().dispatch({ type: "chat.forget", bot });
      ask("nam", `a-${mode}`, 9);
      ask("pim", `b-${mode}`, 5);
      await open();
      await pass(OPENED_HOLD_MS);

      await point(button("nam", `a-${mode}`, "once"));
      expect(li("pim", `b-${mode}`).hasAttribute("data-moved")).toBe(true);

      // Blocked right after the close.
      await point(button("pim", `b-${mode}`, "once"));
      expect(answers).toEqual([[`a-${mode}`, "once"]]);

      if (mode === "never_resolve") {
        // Still held through slide + grace + 699 ms, then unlocks cleanly by timer (never stuck forever).
        await pass(DEFAULT_MOVE_MS + SLIDE_GRACE_MS + OPENED_HOLD_MS - 1);
        expect(li("pim", `b-${mode}`).hasAttribute("data-moved")).toBe(true);
        await pass(2);
        expect(li("pim", `b-${mode}`).hasAttribute("data-moved")).toBe(false);
        expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
      } else {
        await pass(OPENED_HOLD_MS - 1);
        expect(li("pim", `b-${mode}`).hasAttribute("data-moved")).toBe(true);
        await pass(1);
        expect(li("pim", `b-${mode}`).hasAttribute("data-moved")).toBe(false);
      }

      await point(button("pim", `b-${mode}`, "once"));
      expect(answers).toEqual([
        [`a-${mode}`, "once"],
        [`b-${mode}`, "once"],
      ]);
      await act(async () => root.render(null));
    }
  });

  it("clears in-flight fold ghosts on workspace switch", async () => {
    const shopA: AskShop = { id: "pilot:a", name: "Shop A", owner: "Fon", role: "owner" };
    const shopB: AskShop = { id: "pilot:b", name: "Shop B", owner: "Fon", role: "owner" };
    dispatch({ type: "shops", list: [shopA, shopB], current: shopA.id, left: [] });
    ask("nam", "a", 9, { shop: shopA });
    await open();
    await pass(OPENED_HOLD_MS);

    await point(button("nam", "a", "once"));
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).not.toBeNull();

    // Switch workspace mid-fold: ghost from Shop A must disappear immediately.
    dispatch({ type: "shops", list: [shopA, shopB], current: shopB.id, left: [] });
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
  });

  it("never slides a waiting ask downward when a header or banner pushes it down, while still holding it", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    // Simulate a top notice or editor growing above card B so B shifts downward by 40 px.
    rectHeights.set(li("nam", "a").dataset.ask!, 260);
    await point(button("pim", "b", "once"));

    // Press is blocked by data-moved, and no slide animation is started for a downward push.
    expect(answers).toEqual([]);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);
    expect(anims.filter((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID)).toHaveLength(0);
  });

  it("does not slide a visible card when an ask completely above a scrolled viewport expires", async () => {
    ask("nam", "a", 9);
    ask("pim", "b", 5);
    await open();
    await pass(OPENED_HOLD_MS);
    anims = [];

    // Scroll the page body so card A sits completely above the scrollport while card B is in view.
    const body = q("needs-col")!.parentElement!;
    body.style.overflowY = "auto";
    Object.defineProperty(body, "scrollTop", { configurable: true, value: 300 });
    body.getBoundingClientRect = () => ({ top: 56, left: 0, width: 640, height: 420, right: 640, bottom: 476, x: 0, y: 56, toJSON: () => ({}) });
    rectListTop = -244; // Card A occupies [-244..-24] (above port.top=56); card B sits at [-8..212].
    document.dispatchEvent(new Event("scroll"));

    dispatch({ type: "event", now: AT, ev: { event: "prompt.expired", bot: "nam", request_id: "a", reason: "timeout" } as never });

    // Card B stays still (scroll anchoring absorbs card A's shrink) with no fold ghost and no slide, yet remains held.
    expect(host.querySelector(`[${FOLD_GHOST_ATTR}="true"]`)).toBeNull();
    expect(anims.filter((a) => a.target === li("pim", "b") && a.id === SLIDE_ANIM_ID)).toHaveLength(0);
    expect(li("pim", "b").hasAttribute("data-moved")).toBe(true);
  });
});
