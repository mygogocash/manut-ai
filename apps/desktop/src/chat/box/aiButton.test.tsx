// @vitest-environment jsdom
// Which AI answers, as a quiet button beside Send (item 382d): "Any AI" until the person picks one, no maker's mark anywhere, the cost and the
// way to Settings in its menu, and the approval level on its own at the row's start, whose refusal the box says.
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../../app/drafts";
import { LANGS, setLang, t } from "../../i18n";
import type { AgentBox, Bot } from "../../lib/protocol";
import { newChatBox } from "../../pages/home";
import { setAiChoice, type AiChoice } from "../../runtime/ownKey";
import { boxUsage } from "../../runtime/providerRoute";
import { getStore } from "../../state/store";
import { Composer } from "../parts/Composer";
import { AgentBoxAi, AgentBoxLevel, aiWords, answeringBox, boxLabel } from "./AgentBox";
import { ModelMenu } from "./ModelMenu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AUTO: AiChoice = { runtime: "auto", provider: "openai" };
const BOT: Bot = { name: "buddy", display_name: "Manut", is_default: true, model: "", provider: "", description: "", status: "online", running: false };
const BOX: AgentBox = {
  agent: "claude",
  label: "Claude Code",
  models: [
    { id: "default", label: "Default (recommended)", detail: "Opus 5.5, most capable" },
    { id: "opus", label: "Opus 5.5" },
    { id: "haiku", label: "Haiku 5.5" },
  ],
  model: "",
  running: "",
  efforts: ["low", "medium", "high"],
  effort: "",
  approvals: ["default", "plan", "auto"],
  approval: "default",
};
/** A chat answered through the person's own key: the key's one model is on, and nobody picked it. */
const KEY: AgentBox = { ...BOX, agent: "openai", label: "OpenAI (your key)", models: [{ id: "gpt", label: "gpt" }], model: "gpt", running: "gpt", efforts: [], approvals: ["default"] };
const SAMPLE: AgentBox = { ...BOX, agent: "sample", label: "Practice sample", models: [], efforts: [], approvals: ["default"] };

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  clearDrafts();
  setLang("en");
  setAiChoice(AUTO);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  el.remove();
  clearDrafts();
  setLang("en");
  setAiChoice(AUTO);
  getStore().actions.closeSettings();
});

const at = (id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...el.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const press = (x: Element | null) => act(async () => (x as HTMLElement).click());
const field = () => el.querySelector<HTMLTextAreaElement>('textarea[data-testid="composer"]')!;
const type = (words: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field(), words);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const inBox = (tools: ReactNode, toolsEnd: ReactNode, more: Partial<ComponentProps<typeof Composer>> = {}) =>
  act(async () => root.render(<Composer bot={BOT} running={false} offline={false} onSend={() => {}} onStop={() => {}} rows tools={tools} toolsEnd={toolsEnd} {...more} />));
const draw = (box: AgentBox, onChoose: Parameters<typeof AgentBoxLevel>[0]["onChoose"] = async () => null, bot = "buddy") =>
  inBox(<AgentBoxLevel bot={bot} box={box} onChoose={onChoose} />, <AgentBoxAi bot={bot} box={box} onChoose={onChoose} />);

/** The words on the button of a chat with this box, with this choice in Settings. */
const says = (box: AgentBox, choice: AiChoice) => aiWords(answeringBox(box, choice), choice);

describe("the words on the button (item 382d)", () => {
  it("is Any AI until the person picks one, whatever answers by itself", () => {
    expect(says(BOX, AUTO)).toBe("Any AI");
    // what the agent runs of its own accord is for the card to say: nobody picked it
    expect(says({ ...BOX, running: "Opus 5.5" }, AUTO)).toBe("Any AI");
    expect(says({ ...BOX, model: "default" }, AUTO)).toBe("Any AI");
    expect(says(KEY, AUTO)).toBe("Any AI");
    expect(says(SAMPLE, AUTO)).toBe("Any AI");
    expect(says({ ...BOX, agent: "", label: "No coding agent", models: [] }, AUTO)).toBe("Any AI");
  });

  it("names a model picked in this chat, by its id until the agent has listed its names, and not one the agent no longer lists", () => {
    expect(says({ ...BOX, model: "opus" }, AUTO)).toBe("Opus 5.5");
    expect(says({ ...BOX, model: "opus", models: [] }, AUTO)).toBe("opus");
    expect(says({ ...BOX, model: "gone" }, AUTO)).toBe("Any AI");
    // the pick stands over the setting it was made under: it is this chat's
    expect(says({ ...BOX, model: "opus" }, { runtime: "agent", provider: "openai" })).toBe("Opus 5.5");
  });

  it("names the AI picked by name in Settings, from the setting itself, as the chat's own box follows it a moment later", () => {
    expect(says(BOX, { runtime: "agent", provider: "openai" })).toBe("Claude Code");
    expect(says(BOX, { runtime: "own", provider: "anthropic" })).toBe("Anthropic (your key)");
    expect(says(BOX, { runtime: "sample", provider: "openai" })).toBe("Practice sample");
    expect(says(BOX, { runtime: "hosted", provider: "openai" })).toBe("Manut AI's free allowance");
    // a model picked while the coding agent answered is not what answers now
    expect(says({ ...BOX, model: "opus" }, { runtime: "hosted", provider: "openai" })).toBe("Manut AI's free allowance");
  });

  it("knows who answers whether or not anyone picked, and never gives the cost of one under the name of another", () => {
    const line = (box: AgentBox, choice: AiChoice) => [answeringBox(box, choice).label, boxUsage(answeringBox(box, choice))];
    expect(line(BOX, AUTO)).toEqual(["Claude Code", "Your Claude Code account · cost unknown before sending"]);
    expect(line(KEY, AUTO)).toEqual(["OpenAI (your key)", "Your OpenAI account · cost unknown before sending"]);
    // the chat's box is still the coding agent's: the key is being looked up, or what was chosen is not on yet
    expect(line(BOX, { runtime: "own", provider: "anthropic" })).toEqual(["Anthropic (your key)", "Your Anthropic account · cost unknown before sending"]);
    expect(line(BOX, { runtime: "hosted", provider: "openai" })).toEqual(["Manut AI's free allowance", "Usage source unknown · cost not assumed free"]);
    expect(line(BOX, { runtime: "sample", provider: "openai" })).toEqual(["Practice sample", "Sample only · no provider contacted"]);
  });

  it("says whose account it is, and never that an unknown cost is free", () => {
    expect(boxUsage(BOX)).toBe("Your Claude Code account · cost unknown before sending");
    expect(boxUsage(KEY)).toBe("Your OpenAI account · cost unknown before sending");
    expect(boxUsage({ ...KEY, agent: "anthropic" })).toBe("Your Anthropic account · cost unknown before sending");
    expect(boxUsage(SAMPLE)).toBe("Sample only · no provider contacted");
    expect(boxUsage({ ...BOX, agent: "manut" })).toBe("Usage source unknown · cost not assumed free");
    expect(boxUsage({ ...BOX, agent: "codex", label: "Codex" })).toBe("Usage source unknown · cost not assumed free");
    // nothing can answer, so nothing costs: the line above the box says what to do
    expect(boxUsage({ ...BOX, agent: "" })).toBeNull();
  });
});

describe("the button", () => {
  const button = () => at("model-pill")!;

  it("carries no maker's mark or dot, says no level nobody picked, and is read with what it is for", async () => {
    await draw({ ...BOX, effort: "high" });
    expect(button().textContent).toBe("Any AI");
    expect(button().getAttribute("aria-label")).toBe("Which AI answers: Any AI");
    expect(button().title).toBe("Which AI answers");
    expect(button().querySelector(".model-ic, .mp-mk, .mp-d")).toBeNull();
    expect(at("reasoning-label")).toBeNull();
  });

  it("says a level the person picked in this chat, beside the model", async () => {
    await draw({ ...BOX, model: "opus", effort: "high", effortPicked: true });
    expect(at("model-label")!.textContent).toBe("Opus 5.5");
    expect(at("reasoning-label")!.textContent).toBe("High effort");
    expect(button().getAttribute("aria-label")).toBe("Which AI answers: Opus 5.5 · High effort");
    // the level goes with the list it was picked from: one that thinks at no level says none
    await draw({ ...BOX, efforts: [], effort: "high", effortPicked: true });
    expect(at("reasoning-label")).toBeNull();
    expect(button().getAttribute("aria-label")).toBe("Which AI answers: Any AI");
  });

  it("follows the setting as it changes, with the chat left as it is", async () => {
    await draw(BOX);
    await act(async () => setAiChoice({ runtime: "sample", provider: "openai" }));
    expect(at("model-label")!.textContent).toBe("Practice sample");
    await act(async () => setAiChoice(AUTO));
    expect(at("model-label")!.textContent).toBe("Any AI");
  });

  it("stands at the row's end beside Send, the count before it, and the approval level at the row's start", async () => {
    const row = async (rows: boolean, ids: string[]) => {
      await inBox(<AgentBoxLevel bot="buddy" box={BOX} />, <AgentBoxAi bot="buddy" box={BOX} />, { maxChars: 10, rows });
      await type("nine and a half");
      const all = [...at("composer-box")!.querySelectorAll("[data-testid], .bx-gap")].map((x) => (x as HTMLElement).dataset.testid ?? "gap");
      return all.filter((id) => ids.includes(id));
    };
    const inOrder = ["box-approval", "gap", "composer-count", "model-pill", "send"];
    expect(await row(true, inOrder)).toEqual(inOrder);
    // a box of one row has its text in the row, and all of these after it
    const oneRow = ["composer", "box-approval", "composer-count", "model-pill", "send"];
    expect(await row(false, oneRow)).toEqual(oneRow);
  });

  it("is said in every language, with the AI's name in Latin letters", async () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(says(BOX, AUTO), lang).toContain("AI");
      expect(t("box.aiTitle"), lang).toContain("AI");
    }
  });
});

describe("its menu", () => {
  const open = async (box: AgentBox, onChoose?: Parameters<typeof draw>[1]) => {
    await draw(box, onChoose);
    await press(at("model-pill"));
  };

  it("keeps the button's words while it is open, and is named by what it is for", async () => {
    await open(BOX);
    expect(at("model-label")!.textContent).toBe("Any AI");
    expect(at("model-select")).toBeNull();
    expect(at("model-pop")!.closest('[role="dialog"]')!.getAttribute("aria-label")).toBe("Which AI answers");
    expect(at("model-pop")!.closest(".ui-pop")!.className).toContain("ui-pop-right");
  });

  it("names what runs on the card, with no maker's mark and the ink at the top level", async () => {
    await open({ ...BOX, running: "Opus 5.5", effort: "high" });
    expect(at("effort-model")!.textContent).toBe("Opus 5.5");
    expect(at("effort-level")!.textContent).toBe("High effort");
    expect(at("effort-card")!.dataset.brand).toBe("ink");
    expect(at("model-pop")!.querySelector(".model-ic")).toBeNull();
  });

  it("has nothing of the coding agent's while something else was chosen in Settings: not what it runs, its models or its levels", async () => {
    setAiChoice({ runtime: "hosted", provider: "openai" });
    await open({ ...BOX, model: "opus", running: "Opus 5.5", effort: "high", effortPicked: true });
    expect(at("model-pill")!.textContent).toBe("Manut AI's free allowance");
    expect(at("effort-model")!.textContent).toBe("Manut AI's free allowance");
    expect(at("model-answers")!.textContent).toBe("Answers via Manut AI's free allowance");
    expect(at("model-usage")!.textContent).toBe("Usage source unknown · cost not assumed free");
    // and not "lists its models once it has started", which only a coding agent does
    expect(at("effort-none")!.textContent).toBe("No thinking levels to choose for this model.");
    expect(at("effort-slider")).toBeNull();
    expect(at("ultrathink-row")).toBeNull();
    await press(at("effort-title"));
    expect(all("model-opt")).toEqual([]);
  });

  it("keeps the chosen one's own model once the chat's box is its own", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    await open(KEY);
    expect(at("model-pill")!.textContent).toBe("OpenAI (your key)");
    expect(at("effort-model")!.textContent).toBe("gpt");
    await press(at("effort-title"));
    expect(all("model-opt").map((x) => x.textContent)).toEqual(["gpt"]);
  });

  it("lists the agent's own choice as what the button says with nothing picked, which is the way back to it", async () => {
    const took = vi.fn(async () => null);
    await open({ ...BOX, model: "opus" }, took);
    await press(at("effort-title"));
    expect(all("model-opt").map((x) => x.textContent)).toEqual(["Any AI", "Opus 5.5", "Haiku 5.5"]);
    // what the agent says of its own choice stays under the pointer
    expect(all("model-opt")[0].title).toBe("Opus 5.5, most capable");
    expect(all("model-opt").map((x) => x.getAttribute("aria-pressed"))).toEqual(["false", "true", "false"]);
    expect(at("model-list")!.querySelector(".model-ic")).toBeNull();
    await press(all("model-opt")[0]);
    expect(took).toHaveBeenCalledWith({ model: "default" });
  });

  it("says who answers, on whose account, and opens the setting with the menu closed and the keyboard on its button", async () => {
    await open(BOX);
    expect(at("model-answers")!.textContent).toBe("Answers via Claude Code");
    expect(at("model-usage")!.textContent).toBe("Your Claude Code account · cost unknown before sending");
    const link = at("model-settings")!;
    expect(link.parentElement!.textContent).toBe("Applies to this chat · Change in Settings");
    await press(link);
    expect(getStore().getState().ui).toMatchObject({ view: "settings", settingsPage: "ai" });
    expect(at("model-pill")!.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(at("model-pill"));
  });

  it("says when a coding agent that has not started yet will list its models", async () => {
    await open({ ...BOX, models: [], efforts: [] });
    expect(at("effort-none")!.textContent).toBe("Claude Code lists its models once it has started. Send a message, then pick one here.");
  });

  it("offers Claude Code's word for thinking hardest to no other agent", async () => {
    await open({ ...BOX, effort: "high" });
    expect(at("ultrathink-row")).not.toBeNull();
    await draw({ ...BOX, agent: "codex", label: "Codex", effort: "high" });
    expect(at("effort-slider")).not.toBeNull();
    expect(at("ultrathink-row")).toBeNull();
  });

  it("says a Practice sample has nothing to choose, and not that it lists models once it has started", async () => {
    await open(SAMPLE);
    expect(at("effort-none")!.textContent).toBe("No thinking levels to choose for this model.");
    expect(at("model-usage")!.textContent).toBe("Sample only · no provider contacted");
  });

  it("says no cost where nothing can answer", async () => {
    await open({ ...BOX, agent: "", label: "No coding agent", models: [], efforts: [] });
    expect(at("effort-none")!.textContent).toBe("No coding agent can answer yet, so there is no model to pick.");
    expect(at("model-usage")).toBeNull();
  });

  it("says in the menu why a model was not taken", async () => {
    await open(BOX, async () => "the agent refused it");
    await press(at("effort-title"));
    await press(all("model-opt")[1]);
    expect(at("model-note")!.textContent).toBe("Not changed: the agent refused it");
    expect(at("attach-error")).toBeNull();
  });
});

describe("a coding chat's button, which this leaves as it was", () => {
  it("keeps its maker's mark, its dot, its level and its words while open, and opens from its left edge", async () => {
    const menu = (
      <ModelMenu label="Opus 5.5" mark={{ model: "Opus 5.5", provider: "claude" }} live options={BOX.models} isOn={(o) => o.id === "opus"} onPick={async () => {}} canPick efforts={BOX.efforts} effort="high" onEffort={() => {}} empty="" foot="Applies to this session" />
    );
    await inBox(menu, null);
    const button = at("model-pill")!;
    expect(button.querySelector(".mp-mk .mp-d.live")).not.toBeNull();
    expect(button.title).toBe("Model and reasoning");
    expect(button.getAttribute("aria-label")).toBeNull();
    expect(at("reasoning-label")!.textContent).toBe("High effort");
    await press(button);
    expect(at("model-select")!.textContent).toBe("Select effort");
    expect(at("model-pop")!.closest(".ui-pop")!.className).toContain("ui-pop-left");
    expect(at("effort-card")!.dataset.brand).toBe("colour");
    expect(at("effort-model")!.querySelector("svg, img")).not.toBeNull();
    expect(el.querySelector(".mp-f")!.textContent).toBe("Applies to this session");
  });
});

describe("a level that was not taken is said in the box (item 382d)", () => {
  const pick = async (mode: string) => {
    await press(at("box-approval"));
    await press(el.querySelector(`[data-testid="box-approval-opt"][data-mode="${mode}"]`));
  };
  const said = () => at("attach-error")?.textContent ?? null;

  it("says why in the box's red line, until the person types", async () => {
    await draw(BOX, async () => "wait for the answer to finish");
    await pick("plan");
    expect(said()).toBe("Not changed: wait for the answer to finish");
    await type("a");
    expect(said()).toBeNull();
  });

  it("goes with the message that is sent next", async () => {
    await draw(BOX, async () => "not now");
    await type("What sold best this week?");
    await pick("plan");
    expect(said()).toBe("Not changed: not now");
    await press(at("send"));
    expect(field().value).toBe("");
    expect(said()).toBeNull();
  });

  /** A box whose next send ends as the test says: it goes, or fails with these words. */
  const sending = async (onChoose: Parameters<typeof AgentBoxLevel>[0]["onChoose"]) => {
    let end: { went: () => void; failed: (why: string) => void };
    const onSend = () => new Promise<boolean>((yes, no) => (end = { went: () => yes(true), failed: (why) => no(new Error(why)) }));
    await inBox(<AgentBoxLevel bot="buddy" box={BOX} onChoose={onChoose} />, null, { onSend, onSendFiles: async () => true });
    return { went: () => act(async () => end.went()), failed: (why: string) => act(async () => end.failed(why)) };
  };

  it("goes as Send is pressed, and not only once a send that takes a while has gone", async () => {
    const { went } = await sending(async () => "not now");
    await type("What sold best this week?");
    await pick("plan");
    await press(at("send"));
    expect(field().value).toBe("What sold best this week?");
    expect(said()).toBeNull();
    await went();
    expect(field().value).toBe("");
  });

  it("stands in front of a send that failed before it, which is said again once the person types", async () => {
    const { failed } = await sending(async () => "not now");
    await type("What sold best this week?");
    await press(at("send"));
    await failed("Manut is offline");
    expect(said()).toBe("Manut is offline");
    await pick("plan");
    expect(said()).toBe("Not changed: not now");
    await type("What sold best this month?");
    expect(said()).toBe("Manut is offline");
  });

  it("gives way to a send that fails after it, and stays as a file is added", async () => {
    const { failed } = await sending(async () => "not now");
    await type("What sold best this week?");
    await press(at("send"));
    await pick("plan");
    expect(said()).toBe("Not changed: not now");
    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["a page"], "page.txt", { type: "text/plain" })] });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
    expect(said()).toBe("Not changed: not now");
    await failed("Manut is offline");
    expect(said()).toBe("Manut is offline");
    // and it is not there behind the failure
    await type("What sold best this month?");
    expect(said()).toBe("Manut is offline");
  });

  it("takes it back as the next choice is made, before its answer", async () => {
    let answer: (why: string | null) => void = () => {};
    const answers = [async () => "not now", () => new Promise<string | null>((done) => (answer = done))];
    await draw(BOX, () => answers.shift()!());
    await pick("plan");
    expect(said()).toBe("Not changed: not now");
    await pick("auto");
    expect(said()).toBeNull();
    await act(async () => answer(null));
    expect(said()).toBeNull();
  });

  it("says nothing of an earlier choice whose answer comes after a later one's", async () => {
    const done: ((why: string | null) => void)[] = [];
    await draw(BOX, () => new Promise<string | null>((resolve) => done.push(resolve)));
    await pick("plan");
    await pick("auto");
    await act(async () => done[1](null));
    await act(async () => done[0]("too late"));
    expect(said()).toBeNull();
  });

  it("does not say it to the next one the box is for, whether it came before the change or after", async () => {
    let answer: (why: string | null) => void = () => {};
    await draw(BOX, async () => "not now");
    await pick("plan");
    expect(said()).toBe("Not changed: not now");
    await draw(BOX, () => new Promise<string | null>((done) => (answer = done)), "nam");
    expect(said()).toBeNull();
    await pick("plan");
    await draw(BOX, async () => null, "ton");
    await act(async () => answer("too late"));
    expect(said()).toBeNull();
  });

  it("does not say it of the main chat when it was the chat Home had not made yet that refused", async () => {
    await draw(BOX, async () => "not now");
    await pick("plan");
    expect(said()).toBe("Not changed: not now");
    // Manut's main chat and a new one are two places under one name
    await inBox(<AgentBoxLevel bot="buddy" box={BOX} />, <AgentBoxAi bot="buddy" box={BOX} />);
    expect(said()).toBeNull();
  });

  it("goes with the chip, and an answer after it is dropped", async () => {
    let answer: (why: string | null) => void = () => {};
    await draw(BOX, async () => "not now");
    await pick("plan");
    await inBox(null, null);
    expect(said()).toBeNull();
    await draw(BOX, () => new Promise<string | null>((done) => (answer = done)));
    await pick("auto");
    await inBox(null, null);
    await act(async () => answer("too late"));
    expect(said()).toBeNull();
  });
});

describe("what a chat's box says was picked", () => {
  it("gives a chat Home has not made yet the AI picked for Manut, and not what his main chat happens to run (item 383c4b)", () => {
    const main: AgentBox = { ...BOX, model: "opus", effort: "high", effortPicked: true };
    expect(says(newChatBox(main, undefined), AUTO)).toBe("Opus 5.5");
    expect(newChatBox(main, undefined)).toMatchObject({ effort: "high", effortPicked: true });
    const running: AgentBox = { ...BOX, running: "Opus 5.5", effort: "high" };
    expect(says(newChatBox(running, undefined), AUTO)).toBe("Any AI");
    expect(newChatBox(running, undefined).effort).toBe("");
    expect(boxLabel(newChatBox(running, undefined))).toBe("Claude Code");
    // the one model a key answers with is on without anyone choosing it, in a new chat as in the main one
    expect(says(newChatBox(KEY, undefined), AUTO)).toBe(says(KEY, AUTO));
  });
});
