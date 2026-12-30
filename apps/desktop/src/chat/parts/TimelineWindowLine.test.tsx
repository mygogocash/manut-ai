// @vitest-environment jsdom
// Own-key long-chat window boundary divider in Timeline: shown right above the exact first kept message
// for own-key chats past SEND_BYTES, and never shown for short chats, Connected chats, or coding sessions.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { Bot, ChatOpenResult } from "../../lib/protocol";
import * as runtime from "../../runtime";
import { SEND_BYTES, setAiChoice } from "../../runtime/ownKey";
import { getStore } from "../../state/store";
import { Timeline } from "./Timeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 29, 9, 0);
const S = NOW / 1000;

type Row = ChatOpenResult["messages"][number];
const userRow = (id: string, text: string, n: number): Row => ({ id, role: "user", text, ts: S + n });
const botRow = (id: string, text: string, n: number): Row => ({ id, role: "assistant", text, ts: S + n });

const makeBot = (name: string, provider: string): Bot => ({
  name,
  display_name: name === "buddy" || name.startsWith("fold:buddy:") ? "Manut" : name,
  description: "",
  is_default: name === "buddy",
  model: "m",
  provider,
  status: "online",
  running: false,
});

/** Builds a long conversation whose budget break lands before an assistant message (`a2`) so leading-user alignment
 *  trims `a2` as well, leaving `u3` as the exact first kept message in `linesFor`. */
function longMessages(): Row[] {
  const chunk50 = "a".repeat(50_000);
  const chunk40 = "b".repeat(40_000);
  return [
    userRow("u1", chunk50, 1),
    botRow("a1", chunk50, 2),
    userRow("u2", chunk50, 3),
    botRow("a2", chunk40, 4),
    userRow("u3", chunk40, 5),
    botRow("a3", chunk40, 6),
  ];
}

describe("Timeline own-key history boundary line", () => {
  let host: HTMLDivElement;
  let root: Root;
  const dispatch = getStore().dispatch;

  const openChat = (botKey: string, messages: Row[], provider: string) => {
    act(() =>
      dispatch({
        type: "chat.opened",
        bot: botKey,
        res: { session_id: `s-${botKey}`, messages, running: false, model: "m", provider, reasoning: "" },
        now: NOW,
      }),
    );
  };

  beforeEach(() => {
    setLang("en");
    localStorage.clear();
    setAiChoice({ runtime: "auto", provider: "openai" });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    dispatch({ type: "conn", status: "open" });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    for (const k of ["buddy", "fold:buddy:t1", "agent:s1", "nam"]) {
      dispatch({ type: "chat.forget", bot: k });
    }
    dispatch({ type: "bots", bots: [] });
    setAiChoice({ runtime: "auto", provider: "openai" });
    setLang("en");
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders a quiet accessible divider directly above the exact first kept user message in long own-key chats across all 5 locales", () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "own", provider: "openai" });
    const bot = makeBot("buddy", "openai");
    dispatch({ type: "bots", bots: [bot] });
    openChat("buddy", longMessages(), "openai");

    act(() => root.render(<Timeline bot={bot} />));

    const line = host.querySelector<HTMLElement>('[data-testid="own-key-window-line"]');
    expect(line).not.toBeNull();
    expect(line!.getAttribute("role")).toBe("separator");
    expect(line!.textContent).toBe(t("tl.readFromHere"));

    // Must sit immediately before the exact cutoff row (`u3`), after `a2`.
    expect(line!.nextElementSibling?.getAttribute("data-row")).toBe("u3");
    expect(line!.previousElementSibling?.getAttribute("data-row")).toBe("a2");

    // Verify all 5 locales render non-empty localized copy (and Thai has no polite particles or em-dash).
    for (const lang of ["en", "th", "ja", "ko", "zh"] as const) {
      setLang(lang);
      act(() => root.render(<Timeline bot={bot} />));
      const text = host.querySelector<HTMLElement>('[data-testid="own-key-window-line"]')!.textContent;
      expect(text.trim().length, lang).toBeGreaterThan(0);
      expect(text, lang).toContain("Manut");
      if (lang === "th") {
        expect(text).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        expect(text).not.toContain("—");
      }
    }
  });

  it("renders the boundary divider in long own-key threads (fold:buddy:*) as well", () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "auto", provider: "anthropic" });
    const threadBot = makeBot("fold:buddy:t1", "anthropic");
    dispatch({ type: "bots", bots: [makeBot("buddy", "anthropic")] });
    openChat("fold:buddy:t1", longMessages(), "anthropic");

    act(() => root.render(<Timeline bot={threadBot} />));

    const line = host.querySelector<HTMLElement>('[data-testid="own-key-window-line"]');
    expect(line).not.toBeNull();
    expect(line!.nextElementSibling?.getAttribute("data-row")).toBe("u3");
  });

  it("never renders the divider for short own-key chats (even starting with an assistant greeting)", () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("mock");
    setAiChoice({ runtime: "own", provider: "openai" });
    const bot = makeBot("buddy", "openai");
    dispatch({ type: "bots", bots: [bot] });
    const short: Row[] = [
      botRow("seed-buddy-0", "Hello! How can I help?", 1),
      userRow("u1", "Short question", 2),
      botRow("a1", "Short answer", 3),
    ];
    expect(short.reduce((n, m) => n + m.text.length, 0)).toBeLessThan(SEND_BYTES);
    openChat("buddy", short, "openai");

    act(() => root.render(<Timeline bot={bot} />));
    expect(host.querySelector('[data-testid="own-key-window-line"]')).toBeNull();
  });

  it("never renders the divider for Connected hosted chats, coding sessions, non-own-key Buddy routes, or other team members", () => {
    const msgs = longMessages();

    // 1. Connected hosted chat (runtimeKind === "http").
    const kindSpy = vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
    setAiChoice({ runtime: "own", provider: "openai" });
    const connectedBot = makeBot("buddy", "openai");
    dispatch({ type: "bots", bots: [connectedBot] });
    openChat("buddy", msgs, "openai");
    act(() => root.render(<Timeline bot={connectedBot} />));
    expect(host.querySelector('[data-testid="own-key-window-line"]')).toBeNull();

    // 2. Coding agent session (agent:s1).
    kindSpy.mockReturnValue("mock");
    const sessionBot = makeBot("agent:s1", "claude");
    openChat("agent:s1", msgs, "claude");
    act(() => root.render(<Timeline bot={sessionBot} />));
    expect(host.querySelector('[data-testid="own-key-window-line"]')).toBeNull();

    // 3. Practice Buddy routed to coding agent (claude), Practice sample (sample), or hosted allowance (manut).
    for (const [rt, prov] of [
      ["agent", "claude"],
      ["sample", "sample"],
      ["hosted", "manut"],
      ["auto", "claude"],
      ["auto", "sample"],
      ["auto", "manut"],
    ] as const) {
      setAiChoice({ runtime: rt, provider: "openai" });
      const b = makeBot("buddy", prov);
      dispatch({ type: "bots", bots: [b] });
      openChat("buddy", msgs, prov);
      act(() => root.render(<Timeline bot={b} />));
      expect(host.querySelector('[data-testid="own-key-window-line"]'), `${rt}/${prov}`).toBeNull();
    }

    // 4. Non-Buddy Practice team member (nam).
    setAiChoice({ runtime: "own", provider: "openai" });
    const nam = makeBot("nam", "openai");
    dispatch({ type: "bots", bots: [nam] });
    openChat("nam", msgs, "openai");
    act(() => root.render(<Timeline bot={nam} />));
    expect(host.querySelector('[data-testid="own-key-window-line"]')).toBeNull();
  });
});
