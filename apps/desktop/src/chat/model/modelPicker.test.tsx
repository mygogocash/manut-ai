// @vitest-environment jsdom
// The older model picker, in the box of a chat with no box of its own (item 382d): beside Send it is the same quiet button as Manut's. In
// Practice nobody picked what a demo member runs on, so it says "Any AI" until the person picks; elsewhere it names the model.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot, ModelCurrent, ModelOptions } from "../../lib/protocol";
import * as runtime from "../../runtime";
import type { RuntimeKind } from "../../runtime/adapter";
import { getStore, useStore } from "../../state/store";
import { askModelMenu } from "../box/askModel";
import ModelPicker from "./ModelPicker.slot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAM: Bot = { name: "nam", display_name: "Nam", is_default: false, model: "claude-sonnet-5-5", provider: "anthropic", description: "", status: "online", running: false };
const IN_FORCE: ModelCurrent = { model: "claude-sonnet-5-5", provider: "anthropic", reasoning: "low" };
const OPTIONS: ModelOptions = { providers: [{ slug: "anthropic", name: "Anthropic", models: ["claude-sonnet-5-5", "claude-opus-5-5"] }], current: IN_FORCE, reasoning_levels: ["low", "high"] };

/** As the chat draws it: the picker is handed the chat the store keeps. */
function Drawn() {
  return <ModelPicker bot={NAM} chat={useStore().chats.nam} inBox />;
}

let el: HTMLDivElement;
let root: Root;
const store = getStore();
// jsdom has no layout to scroll
Element.prototype.scrollIntoView ??= () => {};
beforeEach(() => {
  setLang("en");
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  store.dispatch({ type: "chat.forget", bot: "nam" });
  store.dispatch({ type: "models", bot: "nam", options: OPTIONS });
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  store.dispatch({ type: "chat.forget", bot: "nam" });
  el.remove();
});

const at = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const pill = () => at("model-pill")!;
const said = () => pill().getAttribute("aria-label");
const draw = async (kind: RuntimeKind) => {
  vi.spyOn(runtime, "runtimeKind").mockReturnValue(kind);
  await act(async () => root.render(<Drawn />));
};
const picked = (change: { model?: string; reasoning?: string }) => act(async () => store.dispatch({ type: "model.set", bot: "nam", current: { ...IN_FORCE, ...change }, change }));

describe("the older picker beside Send (item 382d)", () => {
  it("says Any AI in Practice, with no level and no mark, until the person picks", async () => {
    await draw("mock");
    expect(pill().textContent).toBe("Any AI");
    expect(said()).toBe("Which AI answers: Any AI");
    expect(pill().title).toBe("Which AI answers");
    expect(pill().querySelector(".model-ic, .mp-mk, .mp-d")).toBeNull();
    await picked({ model: "claude-opus-5-5" });
    // what they picked is said, and the level nobody picked is not
    expect(said()).toBe("Which AI answers: claude-opus-5-5");
    await picked({ reasoning: "high" });
    expect(said()).toBe("Which AI answers: claude-sonnet-5-5 · high");
  });

  it("says a level picked alone beside Any AI", async () => {
    await draw("mock");
    await picked({ reasoning: "high" });
    expect(said()).toBe("Which AI answers: Any AI · high");
  });

  it("keeps what was picked when the chat is opened again", async () => {
    await draw("mock");
    await picked({ model: "claude-opus-5-5" });
    await act(async () => store.dispatch({ type: "chat.opened", bot: "nam", res: { session_id: "main-nam", messages: [], running: false, model: "claude-opus-5-5", provider: "anthropic", reasoning: "low" }, now: 1 }));
    expect(said()).toBe("Which AI answers: claude-opus-5-5");
  });

  it("marks no row and no level in Practice until the person picks, so the ones in force can be picked too", async () => {
    // CodeRabbit on #1318: under a button that said Any AI, the row that runs was marked as chosen, and a press on it did nothing
    const asked: unknown[] = [];
    vi.spyOn(runtime.PracticeRuntime.prototype, "request").mockImplementation((async (what: string, params: Partial<ModelCurrent>) => {
      if (what !== "chat.set_model") throw new Error(`not asked for here: ${what}`);
      asked.push(params);
      return { ...IN_FORCE, ...(params.model && { model: params.model }), ...(params.reasoning && { reasoning: params.reasoning }) };
    }) as never);
    store.dispatch({ type: "select", bot: "nam" });
    await draw("mock");
    await act(async () => pill().click());
    const rows = () => [...el.querySelectorAll<HTMLElement>('[data-testid="model-opt"]')];
    const levels = () => [...el.querySelectorAll<HTMLElement>('[data-testid="reasoning-seg"] [role="radio"]')];
    const on = (list: HTMLElement[], mark: string) => list.filter((e) => e.getAttribute(mark) === "true").map((e) => e.textContent);
    const press = (list: HTMLElement[], words: string) => act(async () => list.find((e) => e.textContent === words)!.click());
    expect(on(rows(), "aria-pressed")).toEqual([]);
    expect(on(levels(), "aria-checked")).toEqual([]);

    await press(rows(), "claude-sonnet-5-5");
    expect(said()).toBe("Which AI answers: claude-sonnet-5-5");
    expect(on(rows(), "aria-pressed")).toEqual(["claude-sonnet-5-5"]);
    expect(on(levels(), "aria-checked")).toEqual([]);
    await press(levels(), "low");
    expect(said()).toBe("Which AI answers: claude-sonnet-5-5 · low");
    expect(on(levels(), "aria-checked")).toEqual(["low"]);

    // once it is picked, another press on it asks for nothing
    await press(rows(), "claude-sonnet-5-5");
    await press(levels(), "low");
    expect(asked).toEqual([{ bot: "nam", model: "claude-sonnet-5-5", provider: "anthropic" }, { bot: "nam", reasoning: "low" }]);
  });

  it("names the model of the person's own setup, and of a team's, from the start", async () => {
    await draw("websocket");
    expect(said()).toBe("Which AI answers: claude-sonnet-5-5 · low");
    await act(async () => store.dispatch({ type: "models", bot: "nam", options: PRICED }));
    await draw("http");
    // a team's choice has no level
    expect(said()).toBe("Which AI answers: claude-sonnet-5-5");
  });

  /** A team's few models, each with what it costs, as the owner's session is answered them. */
  const PRICED: ModelOptions = { ...OPTIONS, prices: { "claude-sonnet-5-5": { inputSatangPerMillion: 7000, outputSatangPerMillion: 35000 } } };

  it("opens from the line under an answer that is slow, by the member's name in their main chat", async () => {
    await draw("websocket");
    expect(at("model-pop")).toBeNull();
    let opened = false;
    await act(async () => void (opened = askModelMenu("nam")));
    expect(opened).toBe(true);
    expect(at("model-pop")).not.toBeNull();
  });

  it("draws the makers' marks only in a gateway's long list, which they tell apart", async () => {
    const marks = async (kind: RuntimeKind) => {
      await draw(kind);
      await act(async () => pill().click());
      const n = at("model-pop")!.querySelectorAll('[data-testid="model-opt"] .model-ic').length;
      expect(at("model-pop")!.querySelectorAll('[data-testid="model-opt"]')).toHaveLength(2);
      expect(at("model-pop")!.closest('[role="dialog"]')!.getAttribute("aria-label")).toBe("Which AI answers");
      await act(async () => pill().click());
      return n;
    };
    expect(await marks("websocket")).toBe(2);
    expect(await marks("mock")).toBe(0);
    await act(async () => store.dispatch({ type: "models", bot: "nam", options: PRICED }));
    expect(await marks("http")).toBe(0);
  });
});
