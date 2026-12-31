// @vitest-environment jsdom
// "Continue" after Stop on desktop assistant bubbles and Timeline: rendered right beside "Try again" when
// partial === "stopped", sends explicit localized continuation prompt on click (never auto-sent), disabled while
// another turn is active or chat is offline, preserves Try again + 1/N answer-version flipping, and covers all 5 locales.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import * as runtimeLink from "../../runtime/link";
import { getStore } from "../../state/store";
import { ThreadChat } from "../../threads/ThreadChat";
import { Chat } from "../Chat";
import { forgetAllChats } from "./answerVersions";
import { Bubble } from "./Bubble";
import { Timeline } from "./Timeline";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.UTC(2026, 11, 31, 10, 0);

const stoppedAnswer = { kind: "assistant" as const, id: "a-stop", text: "Step one is done.", partial: "stopped" as const };
const failedAnswer = { kind: "assistant" as const, id: "a-fail", text: "Step one is done.", partial: "failed" as const };
const wholeAnswer = { kind: "assistant" as const, id: "a-whole", text: "All steps are done." };

const makeBot = (status: Bot["status"] = "online"): Bot => ({
  name: "buddy",
  display_name: "Manut",
  description: "",
  is_default: true,
  model: "gpt-4.1",
  provider: "openai",
  status,
  running: false,
});

afterEach(() => setLang("en"));

describe("Continue button on stopped assistant bubbles", () => {
  it("renders Continue right beside Try again only when partial === 'stopped' and not streaming/stopping", () => {
    const out = renderToStaticMarkup(
      <Bubble item={stoppedAnswer} bot="buddy" onRegenerate={() => {}} onContinue={() => {}} />,
    );
    expect(out).toContain('data-testid="bubble-regenerate"');
    expect(out).toContain(">Try again<");
    expect(out).toContain('data-testid="bubble-continue"');
    expect(out).toContain(">Continue<");
    // Placed right beside Try again inside answer-acts
    expect(out.indexOf('data-testid="bubble-regenerate"')).toBeLessThan(out.indexOf('data-testid="bubble-continue"'));

    // Never rendered on whole answers, failed answers, streaming answers, or while Stop replaces Try again
    expect(renderToStaticMarkup(<Bubble item={wholeAnswer} bot="buddy" onRegenerate={() => {}} onContinue={() => {}} />)).not.toContain("bubble-continue");
    expect(renderToStaticMarkup(<Bubble item={failedAnswer} bot="buddy" onRegenerate={() => {}} onContinue={() => {}} />)).not.toContain("bubble-continue");
    expect(renderToStaticMarkup(<Bubble item={stoppedAnswer} bot="buddy" streaming onRegenerate={() => {}} onContinue={() => {}} />)).not.toContain("bubble-continue");
    expect(renderToStaticMarkup(<Bubble item={stoppedAnswer} bot="buddy" onRegenerate={() => {}} onStop={() => {}} onContinue={() => {}} />)).not.toContain("bubble-continue");
  });

  it("disables Continue with an accessible reason when continueDisabled is set", () => {
    const out = renderToStaticMarkup(
      <Bubble
        item={stoppedAnswer}
        bot="buddy"
        onRegenerate={() => {}}
        onContinue={() => {}}
        continueDisabled="Wait for the current answer to finish."
      />,
    );
    const btnTag = /<button[^>]*data-testid="bubble-continue"[^>]*>/.exec(out)?.[0] ?? "";
    expect(btnTag).toContain("disabled");
    expect(btnTag).toContain("aria-describedby=");
    expect(out).toContain("Wait for the current answer to finish.");
  });

  it("speaks all 5 locales with plain words, zero Thai particles, and zero em-dashes", () => {
    const expected = {
      en: "Continue",
      th: "ทำต่อ",
      ja: "続ける",
      ko: "계속하기",
      zh: "继续",
    } as const;
    for (const [lang, label] of Object.entries(expected) as [keyof typeof expected, string][]) {
      setLang(lang);
      const out = renderToStaticMarkup(
        <Bubble item={stoppedAnswer} bot="buddy" onRegenerate={() => {}} onContinue={() => {}} />,
      );
      expect(out, lang).toContain(`>${label}<`);
      const prompt = t("ans.continuePrompt");
      expect(prompt.trim().length, lang).toBeGreaterThan(0);
      expect(prompt, lang).not.toContain("\u2014");
      if (lang === "th") {
        expect(prompt).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        expect(t("ans.continueBusy")).not.toMatch(/(ค่ะ|คะ|ครับ)/);
        expect(t("ans.continueOffline")).not.toMatch(/(ค่ะ|คะ|ครับ)/);
      }
    }
  });
});

describe("Timeline Continue wiring, disabled states, and 1/N version flipping", () => {
  let host: HTMLDivElement;
  let root: Root;
  const store = getStore();

  beforeEach(() => {
    setLang("en");
    forgetAllChats();
    localStorage.clear();
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    store.dispatch({ type: "conn", status: "open" });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    store.dispatch({ type: "chat.forget", bot: "buddy" });
    store.dispatch({ type: "bots", bots: [] });
    forgetAllChats();
    setLang("en");
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setupStoppedTurn() {
    const bot = makeBot("online");
    act(() => {
      store.dispatch({ type: "bots", bots: [bot] });
      store.dispatch({
        type: "chat.opened",
        bot: "buddy",
        res: { session_id: "s-buddy", messages: [], running: false, model: "gpt-4.1", provider: "openai", reasoning: "" },
        now: NOW,
      });
      store.dispatch({ type: "local.user", bot: "buddy", id: "u1", text: "Draft a weekly summary", now: NOW + 1_000 });
      store.dispatch({ type: "event", now: NOW + 2_000, ev: { event: "turn.start", bot: "buddy" } });
      store.dispatch({ type: "event", now: NOW + 3_000, ev: { event: "delta", bot: "buddy", text: "Part one is ready.\nPart two half" } });
      store.dispatch({ type: "event", now: NOW + 4_000, ev: { event: "turn.end", bot: "buddy", outcome: "interrupted" } });
    });
    return bot;
  }

  it("never auto-sends Continue, sends explicit localized continuation prompt on click, and disables when offline", () => {
    const bot = setupStoppedTurn();
    const onRegenerate = vi.fn();
    const onContinue = vi.fn();

    act(() => root.render(<Timeline bot={bot} onRegenerate={onRegenerate} onContinue={onContinue} />));
    const continueBtn = host.querySelector<HTMLButtonElement>('[data-testid="bubble-continue"]');
    const regenBtn = host.querySelector<HTMLButtonElement>('[data-testid="bubble-regenerate"]');
    expect(continueBtn).not.toBeNull();
    expect(regenBtn).not.toBeNull();
    expect(continueBtn!.disabled).toBe(false);
    expect(onContinue).not.toHaveBeenCalled();

    act(() => continueBtn!.click());
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onRegenerate).not.toHaveBeenCalled();

    // When offline, Continue is disabled and clicking does nothing
    const offlineBot = makeBot("offline");
    act(() =>
      root.render(
        <Timeline
          bot={offlineBot}
          onRegenerate={onRegenerate}
          onContinue={onContinue}
          continueDisabled={t("ans.continueOffline")}
        />,
      ),
    );
    const disabledBtn = host.querySelector<HTMLButtonElement>('[data-testid="bubble-continue"]');
    expect(disabledBtn).not.toBeNull();
    expect(disabledBtn!.disabled).toBe(true);
    act(() => disabledBtn!.click());
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("keeps Try again and 1/N answer-version flipping working cleanly alongside Continue", () => {
    const bot = setupStoppedTurn();
    const onRegenerate = vi.fn((text: string) => {
      act(() => {
        store.dispatch({ type: "local.user", bot: "buddy", id: "u2", text, now: NOW + 10_000 });
        store.dispatch({ type: "event", now: NOW + 11_000, ev: { event: "turn.start", bot: "buddy" } });
        store.dispatch({ type: "event", now: NOW + 12_000, ev: { event: "message", bot: "buddy", id: "a2", text: "Complete regenerated weekly summary." } });
        store.dispatch({ type: "event", now: NOW + 13_000, ev: { event: "turn.end", bot: "buddy", outcome: "done" } });
      });
    });
    const onContinue = vi.fn();

    act(() => root.render(<Timeline bot={bot} onRegenerate={onRegenerate} onContinue={onContinue} />));
    // Press Try again on the stopped answer -> produces version 2/2
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="bubble-regenerate"]')!.click());
    expect(onRegenerate).toHaveBeenCalledWith("Draft a weekly summary");
    act(() => root.render(<Timeline bot={bot} onRegenerate={onRegenerate} onContinue={onContinue} />));

    const flipAt = host.querySelector('[data-testid="answer-flip-at"]');
    expect(flipAt?.textContent).toBe("2 / 2");
    // Flip back to version 1/2 (the stopped answer) and forward again
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="answer-flip-prev"]')!.click());
    expect(host.querySelector('[data-testid="answer-flip-at"]')?.textContent).toBe("1 / 2");
    expect(host.textContent).toContain("Part one is ready.");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="answer-flip-next"]')!.click());
    expect(host.querySelector('[data-testid="answer-flip-at"]')?.textContent).toBe("2 / 2");
    expect(host.textContent).toContain("Complete regenerated weekly summary.");
  });

  it("hides Continue once a newer user message exists and blocks rapid same-tick double-clicks", async () => {
    const bot = setupStoppedTurn();
    let releaseSend!: () => void;
    const onContinue = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseSend = resolve;
        }),
    );

    act(() => root.render(<Timeline bot={bot} onRegenerate={vi.fn()} onContinue={onContinue} />));
    const btn = host.querySelector<HTMLButtonElement>('[data-testid="bubble-continue"]')!;
    expect(btn).not.toBeNull();

    // Two synchronous clicks in the same tick must only send once.
    act(() => {
      btn.click();
      btn.click();
    });
    expect(onContinue).toHaveBeenCalledTimes(1);
    await act(async () => {
      releaseSend();
      await Promise.resolve();
    });

    // Adding a newer user message after the stopped assistant turn must hide Continue on the stale turn.
    act(() => {
      store.dispatch({ type: "local.user", bot: "buddy", id: "u-next", text: "Actually do something else", now: NOW + 9_000 });
    });
    act(() => root.render(<Timeline bot={bot} onRegenerate={vi.fn()} onContinue={onContinue} />));
    expect(host.querySelector('[data-testid="bubble-continue"]')).toBeNull();
  });

  it("disables Continue in both Chat and ThreadChat when useShowingCache() is true (offline cached view)", () => {
    vi.spyOn(runtimeLink, "useShowingCache").mockReturnValue(true);
    const bot = setupStoppedTurn();
    act(() => {
      store.dispatch({ type: "select", bot: "buddy" });
    });
    act(() => root.render(<Chat />));
    const chatContinue = host.querySelector<HTMLButtonElement>('[data-testid="bubble-continue"]');
    expect(chatContinue).not.toBeNull();
    expect(chatContinue!.disabled).toBe(true);
    expect(chatContinue!.title).toBe(t("ans.continueOffline"));

    // Same check for ThreadChat
    act(() => {
      store.dispatch({
        type: "threads",
        bot: "buddy",
        threads: [{ thread: "t-cached", title: "Cached thread", cwd: "", started_at: NOW / 1000, last: NOW / 1000, running: false, needs: false, message_count: 2, kind: "chat" }],
      });
      store.dispatch({
        type: "chat.opened",
        bot: "fold:buddy:t-cached",
        res: { session_id: "t-cached", messages: [], running: false, model: "gpt-4.1", provider: "openai", reasoning: "" },
        now: NOW,
      });
      store.dispatch({ type: "local.user", bot: "fold:buddy:t-cached", id: "tu1", text: "Draft", now: NOW + 1_000 });
      store.dispatch({ type: "event", now: NOW + 2_000, ev: { event: "turn.start", bot: "buddy", session: "t-cached" } });
      store.dispatch({ type: "event", now: NOW + 3_000, ev: { event: "delta", bot: "buddy", session: "t-cached", text: "Halfway answer.\nCut" } });
      store.dispatch({ type: "event", now: NOW + 4_000, ev: { event: "turn.end", bot: "buddy", session: "t-cached", outcome: "interrupted" } });
    });
    act(() => root.render(<ThreadChat bot={bot} thread="t-cached" />));
    const threadContinue = host.querySelector<HTMLButtonElement>('[data-testid="bubble-continue"]');
    expect(threadContinue).not.toBeNull();
    expect(threadContinue!.disabled).toBe(true);
    expect(threadContinue!.title).toBe(t("ans.continueOffline"));
    store.dispatch({ type: "chat.forget", bot: "fold:buddy:t-cached" });
  });

  it("moves keyboard focus to the enabled composer BEFORE calling onContinue and hides Continue on older flipped answer versions", () => {
    const bot = setupStoppedTurn();

    // 1. Thread #8: focused Continue button moves focus to the enabled composer in the pane BEFORE onContinue runs.
    let activeDuringSend: Element | null = null;
    const onContinue = vi.fn(() => {
      activeDuringSend = document.activeElement;
    });
    act(() =>
      root.render(
        <div className="pane" data-pane="buddy">
          <Timeline bot={bot} onRegenerate={vi.fn()} onContinue={onContinue} />
          <textarea data-testid="composer" />
        </div>,
      ),
    );
    const composer = host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
    const continueBtn = host.querySelector<HTMLButtonElement>('[data-testid="bubble-continue"]')!;
    continueBtn.focus();
    expect(document.activeElement).toBe(continueBtn);
    act(() => continueBtn.click());
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(activeDuringSend).toBe(composer);
    expect(document.activeElement).toBe(composer);

    // 2. Thread #9: with two stopped versions (1/2 and 2/2) created cleanly via Try again so this test passes in isolation,
    // Continue shows on 2/2 (latest) and is hidden on 1/2!
    const onRegenerate = vi.fn((text: string) => {
      act(() => {
        store.dispatch({ type: "local.user", bot: "buddy", id: "u2", text, now: NOW + 10_000 });
        store.dispatch({ type: "event", now: NOW + 11_000, ev: { event: "turn.start", bot: "buddy" } });
        store.dispatch({ type: "event", now: NOW + 12_000, ev: { event: "delta", bot: "buddy", text: "Second stopped attempt.\nHalf" } });
        store.dispatch({ type: "event", now: NOW + 13_000, ev: { event: "turn.end", bot: "buddy", outcome: "interrupted" } });
      });
    });
    act(() => root.render(<Timeline bot={bot} onRegenerate={onRegenerate} onContinue={vi.fn()} />));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="bubble-regenerate"]')!.click());
    expect(onRegenerate).toHaveBeenCalledWith("Draft a weekly summary");
    act(() => root.render(<Timeline bot={bot} onRegenerate={onRegenerate} onContinue={vi.fn()} />));
    expect(host.querySelector('[data-testid="answer-flip-at"]')?.textContent).toBe("2 / 2");
    expect(host.querySelector('[data-testid="bubble-continue"]')).not.toBeNull();

    // Flip back to version 1 / 2 -> Continue MUST be hidden on older version!
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="answer-flip-prev"]')!.click());
    expect(host.querySelector('[data-testid="answer-flip-at"]')?.textContent).toBe("1 / 2");
    expect(host.querySelector('[data-testid="bubble-continue"]')).toBeNull();

    // Flip forward to version 2 / 2 -> Continue appears again!
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="answer-flip-next"]')!.click());
    expect(host.querySelector('[data-testid="answer-flip-at"]')?.textContent).toBe("2 / 2");
    expect(host.querySelector('[data-testid="bubble-continue"]')).not.toBeNull();
  });
});
