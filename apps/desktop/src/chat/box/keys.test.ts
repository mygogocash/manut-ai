// The chat box's keys (item 95): what Enter and Cmd+Enter do on Home and in an open chat with an answer running, the two
// choices in Settings that swap them, and the line under the box. The boxes only ask these, so every key in every state
// is pinned here; e2e/chat-keys.spec.ts presses them in the app.
import { afterEach, describe, expect, it } from "vitest";
import { setLang } from "../../i18n";
import {
  AFTER_SEND_KEY,
  FOLLOW_UP_KEY,
  FOLLOW_UP_USUAL,
  POST_IME_WINDOW_MS,
  SEND_MODE_KEY,
  afterSend,
  createPostImeShortcutGuard,
  editShortcutKey,
  enterIntent,
  followUp,
  followUpPlan,
  keysCaption,
  pickedFollowUp,
  reloadBoxKeys,
  sendKey,
  sendMode,
  setAfterSend,
  setFollowUp,
  setSendMode,
  stashKey,
  staysHome,
  whileRunning,
  type KeyLike,
} from "./keys";

const key = (k: string, over: Partial<KeyLike> = {}): KeyLike => ({ key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });

/** A page's storage for the saved choices. */
function withStorage(): Map<string, string> {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
  return m;
}

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  reloadBoxKeys();
  setLang("en");
});

describe("which send key", () => {
  it("Enter, and Command+Enter on a Mac; Shift+Enter is a new line, and an input method's Enter only commits", () => {
    expect(sendKey(key("Enter"), true)).toBe("enter");
    expect(sendKey(key("Enter", { metaKey: true }), true)).toBe("cmd");
    expect(sendKey(key("Enter", { shiftKey: true }), true)).toBeNull();
    expect(sendKey(key("Enter", { altKey: true }), true)).toBeNull();
    expect(sendKey(key("Enter", { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(sendKey(key("Enter", { ctrlKey: true }), true)).toBeNull();
    expect(sendKey(key("Enter", { isComposing: true }), true)).toBeNull();
    expect(sendKey(key("Enter", { keyCode: 229 }), true)).toBeNull();
    expect(sendKey(key("a"), true)).toBeNull();
  });

  it("Ctrl+Enter is the Cmd key off a Mac, where Command (the Windows key) is not", () => {
    expect(sendKey(key("Enter", { ctrlKey: true }), false)).toBe("cmd");
    expect(sendKey(key("Enter", { metaKey: true }), false)).toBeNull();
  });

  it("Cmd+S stashes, on any layout, and not while an input method composes", () => {
    expect(stashKey(key("s", { metaKey: true }), true)).toBe(true);
    expect(stashKey(key("S", { metaKey: true }), true)).toBe(true);
    expect(stashKey(key("ㄴ", { metaKey: true, code: "KeyS" }), true)).toBe(true);
    expect(stashKey(key("s", { ctrlKey: true }), false)).toBe(true);
    expect(stashKey(key("s"), true)).toBe(false);
    expect(stashKey(key("s", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(stashKey(key("s", { metaKey: true, isComposing: true }), true)).toBe(false);
  });
});

describe("Home's box: send and open, or send and stay", () => {
  it("by default Enter opens what it started and Cmd+Enter stays on Home", () => {
    expect(afterSend()).toBe("open");
    expect(staysHome("enter")).toBe(false);
    expect(staysHome("cmd")).toBe(true);
  });

  it("the setting swaps the two", () => {
    expect(staysHome("enter", "stay")).toBe(true);
    expect(staysHome("cmd", "stay")).toBe(false);
  });

  it("is saved on this computer, and only a choice that differs from the default is written", () => {
    const m = withStorage();
    setAfterSend("stay");
    expect(m.get(AFTER_SEND_KEY)).toBe("stay");
    reloadBoxKeys();
    expect(afterSend()).toBe("stay");
    setAfterSend("open");
    expect(m.has(AFTER_SEND_KEY)).toBe(false);
    // anything else saved there reads as the default
    m.set(AFTER_SEND_KEY, "teleport");
    reloadBoxKeys();
    expect(afterSend()).toBe("open");
  });
});

describe("an open chat while its answer runs: wait for it, or add it now", () => {
  it("until the person picks, each kind of chat does what it always did: a team member takes it in now, a coding chat waits", () => {
    withStorage();
    reloadBoxKeys();
    expect(pickedFollowUp()).toBeNull();
    expect(FOLLOW_UP_USUAL).toEqual({ member: "steer", code: "queue" });
    expect(followUp("member")).toBe("steer");
    expect(followUp("code")).toBe("queue");
    // so Enter in a member's chat adds it now and Cmd+Enter waits, and a coding chat is the other way round
    expect(whileRunning("enter", true, followUp("member"))).toBe("steer");
    expect(whileRunning("cmd", true, followUp("member"))).toBe("queue");
    expect(whileRunning("enter", true, followUp("code"))).toBe("queue");
    expect(whileRunning("cmd", true, followUp("code"))).toBe("steer");
  });

  it("a pick in Settings is for both kinds of chat, and Usual gives each its own way back", () => {
    withStorage();
    reloadBoxKeys();
    setFollowUp("queue");
    expect([followUp("member"), followUp("code")]).toEqual(["queue", "queue"]);
    setFollowUp("steer");
    expect([followUp("member"), followUp("code")]).toEqual(["steer", "steer"]);
    setFollowUp(null);
    expect([followUp("member"), followUp("code")]).toEqual(["steer", "queue"]);
  });

  it("the setting swaps the two", () => {
    expect(whileRunning("enter", true, "steer")).toBe("steer");
    expect(whileRunning("cmd", true, "steer")).toBe("queue");
  });

  it("an agent that cannot take a message mid-answer waits with either key, whatever the setting", () => {
    for (const pref of ["queue", "steer"] as const) {
      expect(whileRunning("enter", false, pref)).toBe("queue");
      expect(whileRunning("cmd", false, pref)).toBe("queue");
    }
  });

  it("is saved on this computer", () => {
    const m = withStorage();
    setFollowUp("steer");
    expect(m.get(FOLLOW_UP_KEY)).toBe("steer");
    reloadBoxKeys();
    expect(pickedFollowUp()).toBe("steer");
    // waiting is a pick like any other: it is kept, since it is not what a team member's chat does by itself
    setFollowUp("queue");
    expect(m.get(FOLLOW_UP_KEY)).toBe("queue");
    reloadBoxKeys();
    expect(pickedFollowUp()).toBe("queue");
    setFollowUp(null);
    expect(m.has(FOLLOW_UP_KEY)).toBe(false);
    // anything else saved there reads as no pick
    m.set(FOLLOW_UP_KEY, "interrupt");
    reloadBoxKeys();
    expect(pickedFollowUp()).toBeNull();
  });

  it("the line under the box says what Enter does now, and what Cmd+Enter does instead", () => {
    expect(keysCaption(true, "Kami", "queue", true)).toBe("Enter sends it when this answer is done · ⌘Enter adds it now");
    expect(keysCaption(true, "Kami", "steer", true)).toBe("Enter adds it to this answer now · ⌘Enter waits until it is done");
    expect(keysCaption(false, "Buddy", "steer", true)).toBe("Buddy takes it when this answer is done, with Enter or ⌘Enter");
    expect(keysCaption(true, "Kami", "queue", false)).toBe("Enter sends it when this answer is done · Ctrl+Enter adds it now");
    setLang("ja");
    expect(keysCaption(true, "Kami", "queue", true)).toContain("⌘Enter");
  });

  it("names target, compare option, timing and non-interrupting active-turn effect for defaults and swapped keys (#1122)", () => {
    const q = followUpPlan({ target: "Claude Code", steers: true, pref: "queue", mac: true });
    expect(q.enterMode).toBe("queue");
    expect(q.cmdMode).toBe("steer");
    expect(q.interrupts).toBe(false);
    expect(q.caption).toContain("Claude Code");
    expect(q.caption).toContain("⌘Enter");

    const s = followUpPlan({ target: "Kami", steers: true, pref: "steer", mac: false });
    expect(s.enterMode).toBe("steer");
    expect(s.cmdMode).toBe("queue");
    expect(s.interrupts).toBe(false);
    expect(s.caption).toContain("Kami");
    expect(s.caption).toContain("Ctrl+Enter");

    // Compare-option identity hook for #1124
    const cmp = followUpPlan({ target: "Codex", compareOption: "Option B", steers: true, pref: "queue", mac: true });
    expect(cmp.compareOption).toBe("Option B");
    expect(cmp.caption).toContain("Codex (Option B)");

    // Agent without steer always waits without stopping the active turn
    const noSteer = followUpPlan({ target: "DSH", steers: false, pref: "steer", mac: true });
    expect(noSteer.enterMode).toBe("queue");
    expect(noSteer.cmdMode).toBe("queue");
    expect(noSteer.caption).toContain("DSH");
  });
});

describe("send key preference: Enter to send (default) vs Cmd/Ctrl+Enter to send", () => {
  it("defaults to Enter sending and Shift+Enter inserting a newline", () => {
    withStorage();
    reloadBoxKeys();
    expect(sendMode()).toBe("enter");
    expect(enterIntent(key("Enter"), "enter", true)).toEqual({ kind: "send", key: "enter" });
    expect(enterIntent(key("Enter", { metaKey: true }), "enter", true)).toEqual({ kind: "send", key: "cmd" });
    expect(enterIntent(key("Enter", { shiftKey: true }), "enter", true)).toEqual({ kind: "newline" });
    expect(enterIntent(key("Enter", { altKey: true }), "enter", true)).toBeNull();
    expect(enterIntent(key("Enter", { ctrlKey: true }), "enter", true)).toBeNull();
    expect(enterIntent(key("Enter", { isComposing: true }), "enter", true)).toBeNull();
    expect(enterIntent(key("Enter", { keyCode: 229 }), "enter", true)).toBeNull();
  });

  it("in cmd mode, plain Enter and Shift+Enter insert a newline, Cmd/Ctrl+Enter sends, and Cmd/Ctrl+Shift+Enter does the alternate", () => {
    expect(enterIntent(key("Enter"), "cmd", true)).toEqual({ kind: "newline" });
    expect(enterIntent(key("Enter", { shiftKey: true }), "cmd", true)).toEqual({ kind: "newline" });
    expect(enterIntent(key("Enter", { metaKey: true }), "cmd", true)).toEqual({ kind: "send", key: "enter" });
    expect(enterIntent(key("Enter", { metaKey: true, shiftKey: true }), "cmd", true)).toEqual({ kind: "send", key: "cmd" });
    expect(enterIntent(key("Enter", { ctrlKey: true }), "cmd", true)).toBeNull();
    // Non-Mac uses Ctrl+Enter and Ctrl+Shift+Enter
    expect(enterIntent(key("Enter", { ctrlKey: true }), "cmd", false)).toEqual({ kind: "send", key: "enter" });
    expect(enterIntent(key("Enter", { ctrlKey: true, shiftKey: true }), "cmd", false)).toEqual({ kind: "send", key: "cmd" });
    expect(enterIntent(key("Enter", { metaKey: true }), "cmd", false)).toBeNull();
    // IME composing never submits or triggers newline intent
    expect(enterIntent(key("Enter", { metaKey: true, isComposing: true }), "cmd", true)).toBeNull();
    expect(enterIntent(key("Enter", { keyCode: 229 }), "cmd", true)).toBeNull();
  });

  it("persists cmd mode to storage, removes storage on default, and falls back safely on invalid values", () => {
    const m = withStorage();
    reloadBoxKeys();
    expect(sendMode()).toBe("enter");
    setSendMode("cmd");
    expect(m.get(SEND_MODE_KEY)).toBe("cmd");
    reloadBoxKeys();
    expect(sendMode()).toBe("cmd");
    setSendMode("enter");
    expect(m.has(SEND_MODE_KEY)).toBe(false);
    m.set(SEND_MODE_KEY, "spacebar");
    reloadBoxKeys();
    expect(sendMode()).toBe("enter");
  });

  it("updates running-turn captions when sendMode is cmd across all 5 languages", () => {
    expect(keysCaption(true, "Kami", "queue", true, "cmd")).toBe("⌘Enter sends it when this answer is done · ⌘Shift+Enter adds it now");
    expect(keysCaption(true, "Kami", "steer", true, "cmd")).toBe("⌘Enter adds it to this answer now · ⌘Shift+Enter waits until it is done");
    expect(keysCaption(false, "Buddy", "steer", true, "cmd")).toBe("Buddy takes it when this answer is done, with ⌘Enter");
    expect(keysCaption(true, "Kami", "queue", false, "cmd")).toBe("Ctrl+Enter sends it when this answer is done · Ctrl+Shift+Enter adds it now");

    const plan = followUpPlan({ target: "Claude Code", steers: true, pref: "queue", mac: true, sendMode: "cmd" });
    expect(plan.caption).toContain("⌘Enter");
    expect(plan.caption).toContain("⌘Shift+Enter");
    expect(plan.interrupts).toBe(false);
  });
});

describe("post-IME edit shortcut classification and recovery", () => {
  it("recognizes Cmd/Ctrl+V, A, Z, and Shift+Z across Latin and non-Latin layouts", () => {
    // Mac Command shortcuts on Korean, Thai, and Latin layouts
    expect(editShortcutKey(key("v", { metaKey: true, code: "KeyV" }), true)).toBe("paste");
    expect(editShortcutKey(key("ㅍ", { metaKey: true, code: "KeyV" }), true)).toBe("paste");
    expect(editShortcutKey(key("ฮ", { metaKey: true, code: "KeyV" }), true)).toBe("paste");
    expect(editShortcutKey(key("ㅁ", { metaKey: true, code: "KeyA" }), true)).toBe("selectAll");
    expect(editShortcutKey(key("ฟ", { metaKey: true, code: "KeyA" }), true)).toBe("selectAll");
    expect(editShortcutKey(key("ㅋ", { metaKey: true, code: "KeyZ" }), true)).toBe("undo");
    expect(editShortcutKey(key("ผ", { metaKey: true, code: "KeyZ" }), true)).toBe("undo");
    expect(editShortcutKey(key("ㅋ", { metaKey: true, shiftKey: true, code: "KeyZ" }), true)).toBe("redo");
    // Non-Mac Ctrl shortcuts
    expect(editShortcutKey(key("v", { ctrlKey: true, code: "KeyV" }), false)).toBe("paste");
    expect(editShortcutKey(key("a", { ctrlKey: true, code: "KeyA" }), false)).toBe("selectAll");
    expect(editShortcutKey(key("z", { ctrlKey: true, code: "KeyZ" }), false)).toBe("undo");
    expect(editShortcutKey(key("z", { ctrlKey: true, shiftKey: true, code: "KeyZ" }), false)).toBe("redo");
    // Rejects wrong OS modifier or extra Alt
    expect(editShortcutKey(key("v", { ctrlKey: true, code: "KeyV" }), true)).toBeNull();
    expect(editShortcutKey(key("v", { metaKey: true, code: "KeyV" }), false)).toBeNull();
    expect(editShortcutKey(key("v", { metaKey: true, altKey: true, code: "KeyV" }), true)).toBeNull();
    // Active composition outside recovery window returns null
    expect(editShortcutKey(key("v", { metaKey: true, code: "KeyV", isComposing: true }), true)).toBeNull();
  });

  it("recovers first-press shortcuts immediately after compositionend even with stale keyCode 229 or isComposing", () => {
    let now = 500;
    const guard = createPostImeShortcutGuard(() => now);

    guard.onCompositionStart();
    // Still composing: never fire
    expect(guard.classify(key("v", { metaKey: true, code: "KeyV", isComposing: true }), true)).toBeNull();

    guard.onCompositionEnd();
    // Immediately after compositionend, even stale isComposing / keyCode 229 / Process key recovers on first press
    expect(guard.classify(key("Process", { metaKey: true, code: "KeyV", keyCode: 229, isComposing: true }), true)).toBe("paste");
    expect(guard.classify(key("ㅁ", { metaKey: true, code: "KeyA", keyCode: 229, isComposing: true }), true)).toBe("selectAll");
    expect(guard.classify(key("ㅋ", { metaKey: true, code: "KeyZ", keyCode: 229, isComposing: true }), true)).toBe("undo");

    // Once past POST_IME_WINDOW_MS, a genuine isComposing event is respected again
    now += POST_IME_WINDOW_MS + 10;
    expect(guard.classify(key("v", { metaKey: true, code: "KeyV", isComposing: true }), true)).toBeNull();
    // Non-composing shortcuts still work
    expect(guard.classify(key("v", { metaKey: true, code: "KeyV" }), true)).toBe("paste");
  });
});
