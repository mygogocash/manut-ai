// @vitest-environment jsdom
// Forget on the memory half of Customize, drawn for real on the app's store and the demo runtime (item 378's review): two presses
// of Forget it in one frame send one yes and leave the question held until it is answered, and a fact the forget finds gone
// closes its question, so the fact read back afterwards is not drawn still asking. The yes and the forget pass through stand-ins
// put on the store's actions before its first answer, so a test can hold one or refuse it. The demo runtime is the file's one, so
// each test forgets a fact of its own.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { OWN_SHOP } from "../runtime/mock/shops";
import { getStore } from "../state/store";
import { CustomizePage } from "./CustomizePage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });

type Actions = ReturnType<typeof getStore>["actions"];
/** What the stand-ins do instead of the demo runtime, for the test that sets it; null passes the call on. */
const instead: {
  decide: ((...a: Parameters<Actions["memoryRemovalDecision"]>) => ReturnType<Actions["memoryRemovalDecision"]>) | null;
  forget: ((...a: Parameters<Actions["memoryForget"]>) => ReturnType<Actions["memoryForget"]>) | null;
} = { decide: null, forget: null };
const decisions: boolean[] = [];
/** The store's own actions, which the stand-ins pass a call on to. */
const real = {} as Pick<Actions, "memoryRemovalDecision" | "memoryForget">;

let host: HTMLDivElement;
let root: Root;

const rowOf = (text: string) => [...document.querySelectorAll<HTMLElement>("[data-fact]")].find((row) => row.textContent?.includes(text)) ?? null;
const inRow = (text: string, testId: string) => rowOf(text)?.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`) ?? null;
const errorLine = () => document.querySelector('[data-testid="memory-error"]')?.textContent ?? null;

beforeAll(() => {
  // Put on before the store's first snapshot, which copies its actions, so the page calls these.
  const actions = getStore().actions;
  real.memoryRemovalDecision = actions.memoryRemovalDecision.bind(actions);
  real.memoryForget = actions.memoryForget.bind(actions);
  actions.memoryRemovalDecision = (...a) => {
    decisions.push(a[2]);
    return instead.decide ? instead.decide(...a) : real.memoryRemovalDecision(...a);
  };
  actions.memoryForget = (...a) => (instead.forget ? instead.forget(...a) : real.memoryForget(...a));
});

beforeEach(async () => {
  setLang("en");
  vi.stubGlobal("localStorage", memoryStorage());
  // The focus helpers wait a frame; the frame runs at once here.
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    run(0);
    return 0;
  });
  if (typeof CSS === "undefined" || typeof CSS.escape !== "function") vi.stubGlobal("CSS", { escape: (s: string) => s.replace(/["\\]/g, "\\$&") });
  instead.decide = null;
  instead.forget = null;
  decisions.length = 0;
  await getStore().actions.init();
  await getStore().actions.switchShop(OWN_SHOP);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<CustomizePage />));
  await flush();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Opens the Forget question of the fact that says `text`, with its exact request. */
async function askForget(text: string) {
  await act(async () => inRow(text, "fact-forget")!.click());
  await flush();
  expect(inRow(text, "forget-question")).not.toBeNull();
}

describe("Forget it on Customize's memory half", () => {
  it("sends one yes for two presses in one frame, and holds the question until the first is answered", async () => {
    await askForget("Rush work");
    // The yes is held on its way, and goes on to the demo runtime when the test lets it.
    let answer: () => void = () => {};
    instead.decide = (...a) => new Promise((resolve, reject) => {
      answer = () => void real.memoryRemovalDecision(...a).then(resolve, reject);
    });
    const yes = inRow("Rush work", "forget-yes")!;
    // Both presses land before the page draws the first one's `busy`.
    await act(async () => {
      yes.click();
      yes.click();
    });
    await flush();
    expect(decisions).toEqual([true]);
    // The second press was turned away, not refused: no refusal is said, and the question still waits for the first.
    expect(errorLine()).toBeNull();
    expect(inRow("Rush work", "forget-yes")?.disabled).toBe(true);
    expect(inRow("Rush work", "forget-keep")?.disabled).toBe(true);
    instead.decide = null;
    answer();
    await flush();
    await flush();
    expect(rowOf("Rush work")).toBeNull();
    expect(errorLine()).toBeNull();
  });

  it("closes the question of a fact the forget finds gone, so the fact read back is not drawn still asking", async () => {
    await askForget("Reply warmly");
    instead.forget = () => Promise.reject(Object.assign(new Error("gone"), { code: "not_found" }));
    await act(async () => inRow("Reply warmly", "forget-yes")!.click());
    await flush();
    await flush();
    expect(errorLine()).toBe(t("memory.refuse.not_found"));
    // The list is read again, and the demo runtime still has the fact: it comes back as a fact, its question closed.
    expect(rowOf("Reply warmly")).not.toBeNull();
    expect(inRow("Reply warmly", "forget-question")).toBeNull();
    expect(inRow("Reply warmly", "forget-yes")).toBeNull();
    expect(inRow("Reply warmly", "fact-forget")).not.toBeNull();
  });
});
