// The effort card's rules (item 132), as GoSpark's EffortSlider.swift and UltrathinkDraft.swift have them: the title
// words, the default and Reset, where a drag or a key lands, the provider's colour at the top level, the Ultrathink
// row's line, and the card drawn from props with react-dom/server. How it moves under a hand and what reaches the agent
// is e2e/effort-card.spec.ts's.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../../i18n";
import { setGateForTests, silencedCount } from "../../sound";
import { brandColour, defaultEffort, effortHintKey, effortTitle, isTop, keyStep, keyStop, nearestStop, pointerFraction, restingIndex, stopFraction, stopTracker, TRACK_H } from "./effort";
import { keywordAt, settingUltrathink, takesSlashPath, ULTRATHINK_LINE, ultrathinkRow, ultrathinkState } from "./ultrathink";
import { EffortCard, type EffortCardProps } from "./EffortCard";

afterEach(() => {
  setLang("en");
  setGateForTests(null);
});

const CLAUDE = ["low", "medium", "high", "xhigh", "max"];

describe("the title words", () => {
  it("name each level explicitly as effort so low effort never reads as low quality", () => {
    expect(CLAUDE.map(effortTitle)).toEqual(["Low effort", "Medium effort", "High effort", "Extra High effort", "Max effort"]);
    expect(["none", "minimal", "ultra", "extra-high"].map(effortTitle)).toEqual(["No effort", "Minimal effort", "Ultra effort", "Extra High effort"]);
    expect(effortTitle("")).toBe("Default effort");
    expect(effortTitle("effort")).toBe("Default effort");
    expect(effortTitle("Low effort")).toBe("Low effort");
    expect(effortTitle("Xhigh effort")).toBe("Extra High effort");
    expect(effortTitle("xhigh effort")).toBe("Extra High effort");
    expect(effortTitle("none effort")).toBe("No effort");
    expect(effortTitle("No effort")).toBe("No effort");
    for (const lv of [...CLAUDE, "none", "minimal", "ultra", "extra-high", ""]) {
      expect(effortTitle(effortTitle(lv)), lv).toBe(effortTitle(lv));
    }
  });

  it("stay in English in every language, as the agent's own setting names do", () => {
    for (const l of LANGS) {
      setLang(l);
      expect(effortTitle("xhigh")).toBe("Extra High effort");
    }
  });

  it("maps each known level to a plain hint and returns null for unknown levels", () => {
    expect(effortHintKey("none")).toBe("ef.hint.none");
    expect(effortHintKey("minimal")).toBe("ef.hint.low");
    expect(effortHintKey("low")).toBe("ef.hint.low");
    expect(effortHintKey("medium")).toBe("ef.hint.medium");
    expect(effortHintKey("high")).toBe("ef.hint.high");
    expect(effortHintKey("xhigh")).toBe("ef.hint.high");
    expect(effortHintKey("Xhigh effort")).toBe("ef.hint.high");
    expect(effortHintKey("max")).toBe("ef.hint.max");
    expect(effortHintKey("ultra")).toBe("ef.hint.max");
    expect(effortHintKey("turbo")).toBeNull();
    expect(effortHintKey("")).toBeNull();
  });

  it("uses one consistent plain Thai word across all four effort hint stops", () => {
    for (const k of ["ef.hint.low", "ef.hint.medium", "ef.hint.high", "ef.hint.max"] as const) {
      expect(DICT.th[k], k).toContain("โควตา");
      expect(DICT.th[k], k).not.toContain("ลิมิต");
    }
  });
});

describe("the default and where the knob rests", () => {
  it("falls back as GoSpark's defaultEffort does when a model names no default: high or medium in the agent's order, else the first", () => {
    expect(defaultEffort(CLAUDE)).toBe("medium");
    expect(defaultEffort(["low", "high"])).toBe("high");
    expect(defaultEffort(["minimal", "low"])).toBe("minimal");
    expect(defaultEffort([])).toBeNull();
  });

  it("rests on the level in force, else on the default, else on the first stop", () => {
    expect(restingIndex(CLAUDE, "xhigh")).toBe(3);
    expect(restingIndex(CLAUDE, "")).toBe(1);
    expect(restingIndex(CLAUDE, "turbo")).toBe(1);
    expect(restingIndex(["minimal", "low"], "")).toBe(0);
    expect(restingIndex([], "high")).toBe(0);
  });

  it("calls only the last of more than one level the top", () => {
    expect(isTop(4, 5)).toBe(true);
    expect(isTop(3, 5)).toBe(false);
    expect(isTop(0, 1)).toBe(false);
  });
});

describe("where a drag, a click or a key lands", () => {
  it("puts the first and last stops half the track's height in from its ends, and a pointer beyond them on them", () => {
    const width = 298;
    expect(pointerFraction(TRACK_H / 2, width)).toBe(0);
    expect(pointerFraction(width - TRACK_H / 2, width)).toBe(1);
    expect(pointerFraction(0, width)).toBe(0);
    expect(pointerFraction(width + 40, width)).toBe(1);
    expect(pointerFraction(width / 2, width)).toBeCloseTo(0.5);
    expect(pointerFraction(10, 20)).toBe(0);
  });

  it("snaps to the nearest stop", () => {
    expect([0, 0.12, 0.13, 0.5, 0.62, 0.63, 0.87, 0.88, 1].map((f) => nearestStop(f, 5))).toEqual([0, 0, 1, 2, 2, 3, 3, 4, 4]);
    expect(nearestStop(0.7, 1)).toBe(0);
    // a stop's place and the fraction that lands on it agree
    for (let i = 0; i < 6; i++) expect(nearestStop(stopFraction(i, 6), 6)).toBe(i);
  });

  it("moves one stop with the arrows, to either end with Home and End, and ignores other keys", () => {
    expect(keyStop("ArrowRight", 1, 5)).toBe(2);
    expect(keyStop("ArrowUp", 1, 5)).toBe(2);
    expect(keyStop("ArrowLeft", 1, 5)).toBe(0);
    expect(keyStop("ArrowDown", 1, 5)).toBe(0);
    expect(keyStop("ArrowRight", 4, 5)).toBe(4);
    expect(keyStop("ArrowLeft", 0, 5)).toBe(0);
    expect(keyStop("Home", 3, 5)).toBe(0);
    expect(keyStop("End", 1, 5)).toBe(4);
    expect(keyStop("Enter", 1, 5)).toBeNull();
    expect(keyStop("ArrowRight", 0, 0)).toBeNull();
  });
});

describe("the stops' sound (item 131's effortTick)", () => {
  it("ticks once for each stop a drag crosses into, with that stop and the count, and not for a move within one", () => {
    const ticks: [number, number][] = [];
    const t = stopTracker(2, 5, (i, n) => ticks.push([i, n]));
    expect(t.move(stopFraction(2, 5) + 0.05)).toBe(2);
    expect(t.move(0.7)).toBe(3);
    expect(t.move(0.74)).toBe(3);
    expect(t.move(1)).toBe(4);
    // back across the stop it passed: it ticks again, as GoSpark retriggers its tick
    expect(t.move(0.75)).toBe(3);
    expect(t.under).toBe(3);
    expect(ticks).toEqual([
      [3, 5],
      [4, 5],
      [3, 5],
    ]);
  });

  it("ticks for each key step, and not for a key at an end or one the slider leaves alone", () => {
    const ticks: [number, number][] = [];
    const tick = (i: number, n: number) => ticks.push([i, n]);
    expect(keyStep("ArrowRight", 1, 5, tick)).toBe(2);
    expect(keyStep("End", 2, 5, tick)).toBe(4);
    expect(keyStep("ArrowRight", 4, 5, tick)).toBe(4);
    expect(keyStep("Home", 4, 5, tick)).toBe(0);
    expect(keyStep("Enter", 0, 5, tick)).toBeNull();
    expect(ticks).toEqual([
      [2, 5],
      [4, 5],
      [0, 5],
    ]);
  });

  it("plays through the app's sound by default, which asks its gate first and makes no sound in a test", () => {
    setGateForTests(false);
    const t = stopTracker(0, 4);
    t.move(1 / 3);
    t.move(2 / 3);
    t.move(2 / 3 + 0.05);
    expect(silencedCount()).toBe(2);
    keyStep("ArrowRight", 2, 4);
    keyStep("ArrowRight", 3, 4);
    expect(silencedCount()).toBe(3);
  });
});

describe("the provider's colour at the top level", () => {
  it("is the one colour a provider's mark is drawn in, and the ink for a mark drawn in the text's colour", () => {
    expect(brandColour("claude")).toBe("#d97757");
    expect(brandColour("claude-code")).toBe("#d97757");
    expect(brandColour("deepseek")).toBe("#4d6bfe");
    // Codex and OpenAI's marks are drawn in the text's colour, as GoSpark's silver brands are white
    expect(brandColour("codex")).toBeNull();
    expect(brandColour("openai")).toBeNull();
    expect(brandColour("pi")).toBeNull();
    // Gemini's star is drawn in its one blue (with a gradient over it); Antigravity's in several colours, so the ink
    expect(brandColour("gemini")).toBe("#3186ff");
    expect(brandColour("antigravity")).toBeNull();
    expect(brandColour("someone-else")).toBeNull();
    expect(brandColour("")).toBeNull();
  });
});

describe("the Ultrathink row", () => {
  it("reads the keyword as Claude Code does: whole words, any case, never in a slash command", () => {
    expect(keywordAt("please ULTRATHINK this")).toEqual([7]);
    expect(keywordAt("ultrathinking")).toEqual([]);
    expect(keywordAt("ultrathinkครับ")).toEqual([0]);
    expect(keywordAt("ultrathinK")).toEqual([]);
    expect(keywordAt("  /review ultrathink")).toEqual([]);
    expect(takesSlashPath("\n /x")).toBe(true);
    expect(takesSlashPath("a /x")).toBe(false);
  });

  it("adds its visible line at the top, and takes away only that line", () => {
    expect(settingUltrathink(true, "fix the checkout")).toBe(`${ULTRATHINK_LINE}\nfix the checkout`);
    expect(settingUltrathink(true, "")).toBe(`${ULTRATHINK_LINE}\n`);
    expect(ultrathinkState(`${ULTRATHINK_LINE}\nfix the checkout`)).toBe("inserted");
    expect(settingUltrathink(false, `${ULTRATHINK_LINE}\nfix the checkout`)).toBe("fix the checkout");
    expect(settingUltrathink(false, ULTRATHINK_LINE)).toBe("");
    // on and on again changes nothing; off when it is off changes nothing
    expect(settingUltrathink(true, `${ULTRATHINK_LINE}\nx`)).toBe(`${ULTRATHINK_LINE}\nx`);
    expect(settingUltrathink(false, "x")).toBe("x");
  });

  it("locks on a word the person typed, which only they can take out", () => {
    expect(ultrathinkState("ultrathink about the cart")).toBe("typed");
    expect(ultrathinkState(`${ULTRATHINK_LINE}\nand ultrathink again`)).toBe("typed");
    expect(settingUltrathink(false, "ultrathink about the cart")).toBe("ultrathink about the cart");
    expect(ultrathinkRow("ultrathink about the cart", true, true)).toEqual({ kind: "typed" });
    // the line edited into something else is the person's own text now
    expect(ultrathinkState("Ultrathink: and more")).toBe("typed");
    expect(ultrathinkState("Ultrathinker:\nx")).toBe("off");
  });

  it("is off and locked for a slash command, which never gets a line in front of it", () => {
    expect(ultrathinkRow("/review the cart", true, true)).toEqual({ kind: "slash" });
    expect(settingUltrathink(true, "/review the cart")).toBe("/review the cart");
  });

  it("shows only in a Claude Code chat whose model has levels", () => {
    expect(ultrathinkRow("hi", false, true)).toEqual({ kind: "hidden" });
    expect(ultrathinkRow("hi", true, false)).toEqual({ kind: "hidden" });
    expect(ultrathinkRow("hi", true, true)).toEqual({ kind: "toggle", on: false });
    expect(ultrathinkRow(`${ULTRATHINK_LINE}\nhi`, true, true)).toEqual({ kind: "toggle", on: true });
  });

  it("keeps the keyword in Latin in every language's words", () => {
    for (const l of LANGS) {
      for (const k of ["ef.utTitle", "ef.utAdds"] as const) expect(DICT[l][k], `${l} ${k}`).toMatch(/Ultrathink/);
      expect(DICT[l]["ef.utAdds"], l).toContain("Ultrathink:");
      expect(DICT[l]["ef.utTyped"], l).toContain("ultrathink");
    }
  });
});

describe("the card", () => {
  const card = (over: Partial<EffortCardProps> = {}) =>
    renderToString(
      createElement(EffortCard, {
        modelName: "Opus 5.5",
        mark: { model: "Opus 5.5", provider: "claude" },
        levels: CLAUDE,
        level: "high",
        canPick: true,
        brand: brandColour("claude"),
        onLevel: vi.fn(),
        onReset: vi.fn(),
        onModels: vi.fn(),
        empty: "nothing yet",
        ...over,
      }),
    );

  it("names the level explicitly with the model under it, one stop for each level, plain effort hint, and Reset", () => {
    const html = card();
    expect(html).toMatch(/data-testid="effort-level"[^>]*>High effort</);
    expect(html).toMatch(/data-testid="effort-model"/);
    expect(html).toContain("Opus 5.5");
    expect(html.match(/data-testid="effort-stop"/g)).toHaveLength(5);
    expect(html).toMatch(/role="slider"[^>]*aria-valuemin="0"[^>]*aria-valuemax="4"[^>]*aria-valuenow="2"[^>]*aria-valuetext="High effort"/);
    expect(html).toContain('data-testid="effort-hint"');
    expect(html).toContain("Thinks longer for harder work. Takes more time and uses more of your limit.");
    expect(html).toMatch(/data-testid="effort-reset"/);
    expect(html).not.toMatch(/data-testid="effort-reset"[^>]*disabled/);
    expect(html).not.toContain("data-top");
  });

  it("takes the provider's colour at the top level only, and the ink for a provider drawn in it", () => {
    const top = card({ level: "max" });
    expect(top).toContain("data-top");
    expect(top).toContain("--ef-brand:#d97757");
    expect(top).toContain('data-brand="colour"');
    const codex = card({ level: "max", brand: brandColour("codex"), mark: { model: "GPT-6", provider: "openai" } });
    expect(codex).toContain("--ef-brand:var(--ink)");
    expect(codex).toContain('data-brand="ink"');
  });

  it("rests on the default while the agent has not said which level runs", () => {
    expect(card({ level: "" })).toMatch(/data-testid="effort-level"[^>]*>Medium effort</);
  });

  it("with no levels: Standard, the reason in the slider's place (with non-empty fallback), and disabled Reset described by why", () => {
    const html = card({ levels: [], level: "" });
    expect(html).toMatch(/data-testid="effort-level"[^>]*>Standard</);
    expect(html).toMatch(/data-testid="effort-none"[^>]*>nothing yet</);
    expect(html).not.toContain('role="slider"');
    expect(html).toMatch(/data-testid="effort-reset"[^>]*disabled|disabled[^>]*data-testid="effort-reset"/);
    expect(html).toMatch(/aria-describedby="[^"]+"[^>]*data-testid="effort-reset"|data-testid="effort-reset"[^>]*aria-describedby="[^"]+"/);

    const blankEmpty = card({ levels: [], level: "", empty: "" });
    expect(blankEmpty).toMatch(/data-testid="effort-none"[^>]*>Nothing to reset because this model has no thinking levels\.</);
  });

  it("omits effort-hint when an agent reports an unrecognized effort level", () => {
    const html = card({ levels: ["turbo"], level: "turbo" });
    expect(html).toMatch(/data-testid="effort-level"[^>]*>Turbo effort</);
    expect(html).not.toContain('data-testid="effort-hint"');
    expect(html).not.toMatch(/role="slider"[^>]*aria-describedby="/);
  });

  it("holds the slider while no level can be picked and shows a visible accessible reason", () => {
    const html = card({ canPick: false });
    expect(html).toMatch(/role="slider"[^>]*tabindex="-1"[^>]*aria-disabled="true"/);
    expect(html).toContain('data-testid="effort-disabled-why"');
    expect(html).toContain("Unavailable right now. Wait for the current reply to finish or start the chat first.");
    expect(html).toMatch(/role="slider"[^>]*aria-describedby="[^"]+"/);
    expect(html).toMatch(/aria-describedby="[^"]+"[^>]*data-testid="effort-reset"|data-testid="effort-reset"[^>]*aria-describedby="[^"]+"/);
  });

  it("draws the Ultrathink row as its state says, with aria-describedby linking the disabled switch to why it is locked", () => {
    const onChange = vi.fn();
    expect(card()).not.toContain("ultrathink-row");
    const off = card({ ultrathink: { row: { kind: "toggle", on: false }, onChange } });
    expect(off).toMatch(/data-testid="ultrathink-row"[^>]*data-state="toggle"/);
    expect(off).toMatch(/role="switch"[^>]*aria-checked="false"/);
    expect(off).toContain("Adds “Ultrathink:” to the top of this message");
    const typed = card({ ultrathink: { row: { kind: "typed" }, onChange } });
    expect(typed).toMatch(/role="switch"[^>]*aria-checked="true"[^>]*aria-describedby="[^"]+"[^>]*disabled|role="switch"[^>]*aria-checked="true"[^>]*disabled[^>]*aria-describedby="[^"]+"/);
    expect(typed).toContain("Delete “ultrathink” from your message to turn this off.");
    const slash = card({ ultrathink: { row: { kind: "slash" }, onChange } });
    expect(slash).toMatch(/role="switch"[^>]*aria-checked="false"[^>]*aria-describedby="[^"]+"[^>]*disabled|role="switch"[^>]*aria-checked="false"[^>]*disabled[^>]*aria-describedby="[^"]+"/);
    expect(slash).toContain("Claude Code ignores ultrathink in a slash command.");
    expect(card({ ultrathink: { row: { kind: "hidden" }, onChange } })).not.toContain("ultrathink-row");
  });
});
