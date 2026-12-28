// @vitest-environment jsdom
// Bypass's card for a chat with Buddy (item 356, call 3), drawn as AgentBox.tsx draws it: it names the folder the agent works in and
// each MCP server connected to the chat, says their tools then run unasked, and starts on Cancel. Cancel, Esc and Enter on Cancel
// leave the level as it was; only Turn on confirms. Tab and Shift+Tab stay inside it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { AgentBox } from "../../lib/protocol";
import { SkipCard } from "./SkipCard";
import { ChatSkipLines } from "./AgentBox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOX: AgentBox = { agent: "claude", label: "Claude Code", models: [], model: "", running: "", efforts: [], effort: "", approvals: ["default", "plan", "auto", "bypassPermissions"], approval: "auto" };

describe("Bypass's card in a chat with Buddy", () => {
  let host: HTMLDivElement;
  let root: Root;
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  const draw = (box: AgentBox, home = "/Users/you") =>
    act(async () => {
      root.render(
        <SkipCard agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
          <ChatSkipLines box={box} home={home} />
        </SkipCard>,
      );
    });
  const card = () => document.querySelector<HTMLElement>('[data-testid="skip-card"]')!;
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? "";
  const key = (k: string, shift = false) => act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true })));

  beforeEach(() => {
    setLang("en");
    onCancel.mockReset();
    onConfirm.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("names the folder, each connected server and that their tools then run unasked, and that computer use is off", async () => {
    await draw({ ...BOX, servers: { names: ["github", "notion"], more: false } });
    expect(card().textContent).toContain("Turn on Bypass for this chat?");
    expect(text("skip-card-folder")).toBe("It works in /Users/you/.manut/buddy/chat, and can reach your other files from there.");
    expect(text("skip-card-servers")).toBe("Services connected to this chat through MCP: github and notion. They also act without asking, including to send messages, post or pay.");
    expect(card().textContent).toContain("Manut's computer use is turned off while Bypass is on.");
    expect(card().textContent).toContain("Manut's own approvals still ask: sending, posting, paying and deleting.");
    expect(card().textContent).toContain("Asked once for this chat. A new chat, and this chat after the app restarts, start in Ask.");
  });

  it("says when there are more servers than it names, none at all, or none known yet", async () => {
    await draw({ ...BOX, servers: { names: ["a"], more: true } });
    expect(text("skip-card-servers")).toMatch(/: a, and others\. They also act/);
    await draw({ ...BOX, servers: { names: [], more: false } });
    expect(text("skip-card-servers")).toBe("No service of yours is connected to this chat through MCP.");
    await draw({ ...BOX, servers: null });
    expect(text("skip-card-servers")).toMatch(/^Manut has not seen yet which services this chat connects to through MCP\. Any you set up in Claude Code also act without asking, including to send/);
    await draw(BOX, "");
    expect(text("skip-card-folder")).toMatch(/a folder of Manut's own in your home folder/);
  });

  it("starts on Cancel, keeps Tab inside, and leaves the level as it was on Esc or Enter on Cancel", async () => {
    await draw({ ...BOX, servers: { names: ["github"], more: false } });
    const cancel = document.querySelector<HTMLButtonElement>('[data-testid="skip-card-cancel"]')!;
    const on = document.querySelector<HTMLButtonElement>('[data-testid="skip-card-on"]')!;
    expect(document.activeElement).toBe(cancel);
    // the browser moves between the two itself; the card wraps at each end (jsdom does not move the focus on a plain Tab)
    await key("Tab", true);
    expect(document.activeElement).toBe(on);
    await key("Tab");
    expect(document.activeElement).toBe(cancel);
    // the focus that wanders out comes back to Cancel
    await act(async () => {
      document.body.querySelector<HTMLElement>("div")?.focus();
    });
    await act(async () => void document.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
    expect(document.activeElement).toBe(cancel);
    await act(async () => cancel.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
    // Same-open duplicate cancel or Escape does not fire again.
    await key("Escape");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    // Closing and reopening resets the single-answer guard so Escape cancels once.
    await act(async () => {
      root.render(
        <SkipCard open={false} agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
          <ChatSkipLines box={{ ...BOX, servers: { names: ["github"], more: false } }} home="/Users/you" />
        </SkipCard>,
      );
    });
    await act(async () => {
      root.render(
        <SkipCard open agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
          <ChatSkipLines box={{ ...BOX, servers: { names: ["github"], more: false } }} home="/Users/you" />
        </SkipCard>,
      );
    });
    await key("Escape");
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();

    // Reopening again allows Turn on to confirm once, ignoring a second click in the same tick.
    await act(async () => {
      root.render(
        <SkipCard open={false} agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
          <ChatSkipLines box={{ ...BOX, servers: { names: ["github"], more: false } }} home="/Users/you" />
        </SkipCard>,
      );
    });
    await act(async () => {
      root.render(
        <SkipCard open agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
          <ChatSkipLines box={{ ...BOX, servers: { names: ["github"], more: false } }} home="/Users/you" />
        </SkipCard>,
      );
    });
    await act(async () => {
      const btn = document.querySelector<HTMLButtonElement>('[data-testid="skip-card-on"]')!;
      btn.click();
      btn.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("answers once on same-tick double click, ignores presses while leaving, and resets cleanly when reopened", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    try {
      await act(async () => {
        root.render(
          <SkipCard open agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      await act(async () => {
        const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="skip-card-on"]')!;
        const cancelBtn = document.querySelector<HTMLButtonElement>('[data-testid="skip-card-cancel"]')!;
        confirmBtn.click();
        confirmBtn.click();
        cancelBtn.click();
      });
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onCancel).not.toHaveBeenCalled();

      // Transition to leaving: presses on the fading dialog do nothing.
      await act(async () => {
        root.render(
          <SkipCard open={false} agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="skip-card-on"]')?.click();
        document.querySelector<HTMLButtonElement>('[data-testid="skip-card-cancel"]')?.click();
      });
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onCancel).not.toHaveBeenCalled();

      // Reopen mid-fade: single-answer guard resets so Cancel answers once.
      await act(async () => {
        vi.advanceTimersByTime(50);
      });
      await act(async () => {
        root.render(
          <SkipCard open agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      await act(async () => {
        const cancelBtn = document.querySelector<HTMLButtonElement>('[data-testid="skip-card-cancel"]')!;
        cancelBtn.click();
        cancelBtn.click();
      });
      expect(onCancel).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("fades inert for 150ms when closed with open={false}, releases focus and Escape at once, reopens cleanly, and skips fade under reduced motion", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    try {
      const opener = document.createElement("button");
      opener.type = "button";
      document.body.append(opener);
      opener.focus();

      await act(async () => {
        root.render(
          <SkipCard open agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      expect(document.activeElement).toBe(document.querySelector('[data-testid="skip-card-cancel"]'));

      // Closing returns focus immediately while keeping the inert leaving ghost for 150ms.
      await act(async () => {
        root.render(
          <SkipCard open={false} agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      expect(document.activeElement).toBe(opener);
      expect(document.querySelector('[data-testid="skip-card"]')).toBeNull();
      const leaving = document.querySelector<HTMLElement>('[data-testid="skip-card-leaving"]');
      expect(leaving?.hasAttribute("data-leaving")).toBe(true);
      await key("Escape");
      expect(onCancel).not.toHaveBeenCalled();

      // Reopen while still fading: mounts fresh without being removed by the old timer.
      await act(async () => {
        vi.advanceTimersByTime(60);
      });
      await act(async () => {
        root.render(
          <SkipCard open agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      expect(document.querySelector('[data-testid="skip-card"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="skip-card-leaving"]')).toBeNull();
      await act(async () => {
        vi.advanceTimersByTime(300);
      });
      expect(document.querySelector('[data-testid="skip-card"]')).not.toBeNull();

      // Reduced motion removes immediately on close.
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(prefers-reduced-motion: reduce)" }));
      await act(async () => {
        root.render(
          <SkipCard open={false} agent="claude" mode="bypassPermissions" scope="chat" onCancel={onCancel} onConfirm={onConfirm}>
            <ChatSkipLines box={BOX} home="/Users/you" />
          </SkipCard>,
        );
      });
      expect(document.querySelector('[data-testid="skip-card"]')).toBeNull();
      expect(document.querySelector('[data-testid="skip-card-leaving"]')).toBeNull();
      opener.remove();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
