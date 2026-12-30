// The chat box's own parts (item 80), drawn with react-dom/server from props as the + menu's tests draw theirs: what
// Add context puts in a message (context.ts), the approval menu's levels for Buddy and for Kit, and the model button.
// How they behave in a browser is e2e/chat-box.spec.ts's; what the runtime and the shell take is buddy.test.ts's and
// buddy_chat.rs's.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KIT_LEVELS } from "@manut/member-grants";
import { setLang, t } from "../../i18n";
import type { AgentBox } from "../../lib/protocol";
import { modesOf } from "../../sessions/controls";
import { BUDDY_MODES } from "../../runtime/mock/buddy";
import { addAt, folderLabel, matchMembers, mentionAt, putMention, withAction, withFolders } from "./context";
import { ApprovalRows, DialRows } from "./ApprovalMenu";
import { ModelMenu } from "./ModelMenu";
import { boxLabel, boxLevels, boxOn, teammates } from "./AgentBox";

afterEach(() => setLang("en"));

const TEAM = [
  { name: "nam", label: "Nam" },
  { name: "pim", label: "Pim" },
  { name: "kit", label: "Kit" },
];

describe("Add context: a mention, an action, a folder", () => {
  it("opens the @ menu only at a word's start, so an address or a path opens nothing", () => {
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("ask @na", 7)).toEqual({ start: 4, query: "na" });
    expect(mentionAt("mail a@b.com", 8)).toBeNull();
    expect(mentionAt("see ~/x@y", 9)).toBeNull();
    expect(mentionAt("@nam hello", 10)).toBeNull();
  });

  it("matches a teammate by the start of a name first, then anywhere in it, and puts the name a mention is written with", () => {
    expect(matchMembers(TEAM, "")).toEqual(TEAM);
    expect(matchMembers(TEAM, "p").map((m) => m.name)).toEqual(["pim"]);
    expect(matchMembers(TEAM, "i").map((m) => m.name)).toEqual(["pim", "kit"]);
    expect(putMention("ask @na about it", 4, 7, TEAM[0])).toEqual({ text: "ask @nam about it", caret: 9 });
    // the + menu's Mention row: an @ at the caret, after a space when a word ends there
    expect(addAt("", 0)).toEqual({ text: "@", caret: 1 });
    expect(addAt("ask", 3)).toEqual({ text: "ask @", caret: 5 });
    expect(addAt("ask ", 4)).toEqual({ text: "ask @", caret: 5 });
    // the Skills row (item 324): a $ the same way, mid-text too, so the skill list opens as when it is typed
    expect(addAt("", 0, "$")).toEqual({ text: "$", caret: 1 });
    expect(addAt("use  today", 4, "$")).toEqual({ text: "use $ today", caret: 5 });
    expect(addAt("use", 3, "$")).toEqual({ text: "use $", caret: 5 });
  });

  it("puts an action picked from the + in front of what was typed", () => {
    expect(withAction("  the login page", { name: "review", description: "", hint: "", kind: "command", prefix: "/" })).toBe("/review the login page");
  });

  it("names a folder on a line of its own under the text, in the person's language, and never copies it", () => {
    expect(withFolders("what sells best?", [])).toBe("what sells best?");
    expect(withFolders(" what sells best? ", ["/Users/fon/Shop"])).toBe("what sells best?\n\nFolder: /Users/fon/Shop");
    expect(withFolders("", ["/a", "/b"])).toBe("Folder: /a\nFolder: /b");
    setLang("ja");
    expect(withFolders("見て", ["/Users/fon/Shop"])).toBe(`見て\n\n${t("box.folderLine", { path: "/Users/fon/Shop" })}`);
    expect(folderLabel("/Users/fon/Shop/")).toBe("Shop");
    expect(folderLabel("C:\\Users\\fon\\Shop")).toBe("Shop");
  });

  it("offers every teammate but the one whose chat it is", () => {
    const bots = ["buddy", "nam", "pim"].map((name) => ({ name, display_name: name[0].toUpperCase() + name.slice(1), is_default: name === "buddy", model: "", provider: "", description: "", status: "online" as const, running: false }));
    expect(teammates(bots, "buddy")).toEqual([
      { name: "nam", label: "Nam" },
      { name: "pim", label: "Pim" },
    ]);
  });
});

describe("the approval menu", () => {
  const rows = (html: string, id: string) => [...html.matchAll(new RegExp(`data-testid="${id}-opt" data-mode="([^"]+)"`, "g"))].map((m) => m[1]);

  /** Buddy's menu as AgentBox.tsx draws it: the agent named, its own plain words under each level. */
  const buddyRows = (modes: readonly string[]) =>
    renderToString(
      createElement(ApprovalRows, {
        modes,
        agent: "claude",
        current: "default",
        live: true,
        onPick: vi.fn(),
        hint: (m: string) => t(({ default: "box.hint.ask", plan: "box.hint.plan", auto: "box.hint.auto", bypassPermissions: "box.hint.bypass" } as const)[m as "plan"]),
        foot: t("box.buddyFoot", { agent: "Claude Code" }),
        testId: "box-approval",
      }),
    );

  it("item 356: offers Buddy Ask, Plan, Auto and Bypass in plain words, Bypass with the warning mark, and never Accept edits", () => {
    expect(BUDDY_MODES).toEqual(["default", "plan", "auto", "bypassPermissions"]);
    const html = buddyRows(BUDDY_MODES);
    expect(rows(html, "box-approval")).toEqual(["default", "plan", "auto", "bypassPermissions"]);
    for (const words of ["Ask", "Plan", "Auto", "Bypass", "Asks you before it changes, sends or runs anything", "changes nothing until you say yes", "Does what it thinks is safe without asking. Asks you about the rest", "Asks nothing: commands, files, the internet and connected services all run", "At Ask and Plan, Claude Code asks before it acts"]) expect(html).toContain(words);
    expect(html).toMatch(/ss-mode-row skip"[^>]*data-mode="bypassPermissions"/);
    expect(html).not.toMatch(/acceptEdits|Accept edits|danger|dontAsk|skip-permissions/i);
  });

  it("item 356: names the four levels in every language, the modes' names kept in English", () => {
    const hints: Record<string, string[]> = {
      ja: ["安全だと思うことは確認せずに行い", "何も確認しません"],
      ko: ["안전하다고 생각하는 것은 묻지 않고", "아무것도 묻지 않습니다"],
      zh: ["它认为安全的操作直接做", "什么都不问"],
    };
    for (const [lang, words] of Object.entries(hints)) {
      setLang(lang as "ja");
      const html = buddyRows(BUDDY_MODES);
      expect(rows(html, "box-approval")).toEqual(["default", "plan", "auto", "bypassPermissions"]);
      for (const w of [...words, "Ask", "Plan", "Auto", "Bypass"]) expect(html, lang).toContain(w);
    }
  });

  it("item 356: Home's box, for a chat it has not made yet, never offers Bypass", () => {
    expect(boxLevels(BUDDY_MODES, true)).toEqual(["default", "plan", "auto"]);
    expect(boxLevels(BUDDY_MODES, false)).toEqual(["default", "plan", "auto", "bypassPermissions"]);
  });

  it("offers Kit the agent's own presets, then the dial for the project, where going live asks at every level", () => {
    const html = renderToString(
      createElement(ApprovalRows, {
        modes: modesOf("claude"),
        current: "default",
        live: true,
        onPick: vi.fn(),
        testId: "session-mode",
        extra: createElement(DialRows<(typeof KIT_LEVELS)[number]>, {
          title: `${t("kit.dial")} · shop`,
          levels: KIT_LEVELS,
          level: "edits_alone",
          label: (l) => t(`kit.level.${l}`),
          line: t("kit.line.edits_alone"),
          note: t("kit.live"),
          onLevel: vi.fn(),
          testId: "kit-box-level",
        }),
      }),
    );
    expect(rows(html, "session-mode")).toEqual(["default", "plan", "acceptEdits", "auto", "bypassPermissions"]);
    for (const l of KIT_LEVELS) expect(html).toContain(`data-testid="kit-box-level-${l}"`);
    expect(html).toMatch(/data-testid="kit-box-level-edits_alone"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="kit-box-level-edits_alone"/);
    for (const words of ["How much Kit does alone · shop", "Kit edits files alone.", "Going live always asks, at every level."]) expect(html).toContain(words);
    // Bypass is on offer since item 355, its own line saying what it does; nothing names Claude Code's own flags or dontAsk
    expect(html).toContain("Asks nothing: commands, pushes and anything online all run");
    expect(html).not.toMatch(/danger|dontAsk|skip-permissions/i);
  });
  it("item 355: with the agent named, Claude Code's Auto is its own and Bypass leads with the warning mark", () => {
    const html = renderToString(createElement(ApprovalRows, { modes: modesOf("claude"), agent: "claude", current: "default", live: true, onPick: vi.fn(), testId: "session-mode" }));
    expect(html).toContain("Runs what it thinks is safe; asks you about the rest");
    expect(html).not.toContain("Auto in folder");
    expect(html).toMatch(/class="ss-item ss-mode-row skip"[^>]*data-mode="bypassPermissions"/);
    expect(html.match(/ss-mode-row skip/g)).toHaveLength(1);
  });
});

describe("the model button", () => {
  const box: AgentBox = {
    agent: "claude",
    label: "Claude Code",
    models: [
      { id: "default", label: "Default (recommended)" },
      { id: "opus", label: "Opus" },
    ],
    model: "",
    running: "",
    efforts: ["low", "high"],
    effort: "high",
    approvals: ["default", "plan"],
    approval: "default",
  };

  it("names a model the chat picked, else what the agent runs, else the agent", () => {
    expect(boxLabel(box)).toBe("Claude Code");
    expect(boxLabel({ ...box, running: "Fable 5.2" })).toBe("Fable 5.2");
    expect(boxLabel({ ...box, running: "Fable 5.2", model: "opus" })).toBe("Opus");
    expect(boxLabel({ ...box, running: "Fable 5.2", model: "default" })).toBe("Fable 5.2");
    // the agent's own default row is on until the chat picks another
    expect(boxOn(box)).toBe("default");
    expect(boxOn({ ...box, model: "opus" })).toBe("opus");
    expect(boxOn({ ...box, models: [{ id: "opus", label: "Opus" }] })).toBe("");
  });

  it("shows the model and its effort beside it, quietly, in the box", () => {
    const html = renderToString(
      createElement(ModelMenu, { label: "Opus", mark: { model: "Opus", provider: "claude" }, live: true, options: box.models, isOn: () => false, onPick: async () => {}, canPick: true, efforts: box.efforts, effort: "high", onEffort: vi.fn(), empty: "", foot: "" }),
    );
    expect(html).toContain('data-testid="model-pill"');
    expect(html).toMatch(/data-testid="model-label"[^>]*>Opus</);
    // the level by GoSpark's title for it (item 132), as the effort card names it
    expect(html).toMatch(/data-testid="reasoning-label"[^>]*>High effort</);
    expect(html).toContain("bx-pick");
    // its wrapper is the one box.css anchors the fit menu to; the older picker's `bx-w` wrapper is not marked, so it stays put
    expect(html).toContain('class="bx-w bx-fit"');
    // no effort shown when the agent offers none
    expect(renderToString(createElement(ModelMenu, { label: "Claude Code", mark: { model: "", provider: "claude" }, live: false, options: [], isOn: () => false, onPick: async () => {}, canPick: false, efforts: [], effort: "", onEffort: vi.fn(), empty: "", foot: "" }))).not.toContain("reasoning-label");
  });
});
