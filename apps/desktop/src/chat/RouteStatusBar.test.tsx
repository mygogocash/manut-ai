// @vitest-environment jsdom
// UX G03 (#1112): pre-send responder/readiness/usage bar, draft retention across every unavailable state,
// zero provider calls for sample, late-response workspace scoping, keyboard focus restoration, and all four locales.
// Item 382d: the line is not drawn while all is well, and a screen reader still hears who answers.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, getDraft, setDraft } from "../app/drafts";
import { setLang, t } from "../i18n";
import type { AgentBox, Bot } from "../lib/protocol";
import type { BuddyMind } from "../runtime/mock/buddy";
import { ChoosingBuddy, KeyBuddy, keysChanged, lastRoute, routeScope, setAiChoice, type OwnKeyHost, type Provider } from "../runtime/ownKey";
import type { AgentInfo } from "../sessions/agents";
import { getStore } from "../state/store";
import * as runtime from "../runtime";
import { threadKey } from "../threads/types";
import { resolveRouteStatus } from "../runtime/providerRoute";
import type { AskRoute } from "../pages/home";
import { Composer } from "./parts/Composer";
import { RouteStatusBar, RouteStatusView, SLOW_CHECK_MS, type RouteProbeHost } from "./RouteStatusBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BUDDY_BOT: Bot = {
  name: "buddy",
  display_name: "Manut",
  is_default: true,
  model: "",
  provider: "",
  description: "Your assistant",
  status: "online",
  running: false,
};

const CLAUDE_READY: AgentInfo = { id: "claude", label: "Claude Code", path: "/usr/local/bin/claude", off: false };
const CODEX_ONLY: AgentInfo = { id: "codex", label: "Codex", path: "/usr/local/bin/codex", off: false };

let el: HTMLDivElement;
let root: Root;

beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  clearDrafts();
  setLang("en");
  setAiChoice({ runtime: "auto", provider: "openai" });
  getStore().dispatch({ type: "shops", list: [], current: "ws-1", left: [] });
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  el.remove();
  clearDrafts();
  setLang("en");
  setAiChoice({ runtime: "auto", provider: "openai" });
});

function renderWithComposer(host: RouteProbeHost) {
  return act(async () => {
    root.render(
      <div className="pane">
        <Composer routeStatus={(attached) => <RouteStatusBar chatKey="buddy" bot={BUDDY_BOT} host={host} toolRequested={attached} />}
          onSendFiles={async () => true} bot={BUDDY_BOT} running={false} offline={false} onSend={() => {}} onStop={() => {}} rows />
      </div>,
    );
  });
}

const text = (testId: string) => el.querySelector(`[data-testid="${testId}"]`)?.textContent ?? "";
const btn = (testId: string) => el.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
const composer = () => el.querySelector<HTMLTextAreaElement>('textarea[data-testid="composer"]');
const line = () => el.querySelector('[data-testid="route-status"]');
/** All is well: no line is drawn, and a screen reader is told who answers. */
const expectQuiet = (responder: string) => {
  expect(line()).toBeNull();
  expect(text("route-live")).toBe(`${responder} is selected. Ready.`);
};

describe("RouteStatusBar pre-send readiness and draft retention (UX G03, #1112)", () => {
  it("retains the unsent draft when switching from missing credentials to Practice sample and moves focus to composer", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    setDraft("buddy", "Keep this unsent draft intact");
    const host: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => ({ openai: false, anthropic: false })),
      agents: vi.fn(async () => []),
    };
    await renderWithComposer(host);

    expect(text("route-workspace")).toBe("Practice");
    expect(text("route-responder")).toContain("OpenAI (your key)");
    expect(text("route-readiness")).toBe("Setup needed");
    expect(text("route-usage")).toContain("cost unknown before sending");
    expect(composer()?.value).toBe("Keep this unsent draft intact");

    const sampleBtn = btn("route-act-use-sample");
    expect(sampleBtn).not.toBeNull();
    await act(async () => {
      sampleBtn!.focus();
      sampleBtn!.click();
    });

    // all is well from here, so the line goes (item 382d)
    expectQuiet("Practice sample");
    // Unsent draft survives route switch intact, and focus returns to composer rather than dropping to body.
    expect(composer()?.value).toBe("Keep this unsent draft intact");
    expect(getDraft("buddy")).toBe("Keep this unsent draft intact");
    expect(document.activeElement).toBe(composer());
  });

  it("contacts zero providers or keychain when Practice sample is selected", async () => {
    setAiChoice({ runtime: "sample", provider: "openai" });
    const host: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => ({ openai: true, anthropic: true })),
      agents: vi.fn(async () => [CLAUDE_READY]),
    };
    await renderWithComposer(host);

    expectQuiet("Practice sample");
    expect(host.ownKeyStatus).not.toHaveBeenCalled();
    expect(host.agents).not.toHaveBeenCalled();
  });

  it("retains the draft across locked keychain, missing credentials, disconnected service, and unsupported tool switches", async () => {
    const draft = "Important draft that must never be lost";
    setDraft("buddy", draft);

    // 1. Locked keychain -> switch to coding agent retains draft.
    setAiChoice({ runtime: "auto", provider: "openai" });
    const lockedHost: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => {
        throw new Error("keychain");
      }),
      agents: vi.fn(async () => [CLAUDE_READY]),
    };
    await renderWithComposer(lockedHost);
    expect(text("route-readiness")).toBe("Keychain locked");
    const retry = btn("route-act-retry")!;
    await act(async () => {
      retry.focus();
      retry.click();
    });
    expect(document.activeElement).toBe(composer());
    expect(lockedHost.ownKeyStatus).toHaveBeenCalledTimes(2);
    expect(composer()?.value).toBe(draft);
    await act(async () => {
      btn("route-act-use-agent")!.click();
    });
    expectQuiet("Claude Code");
    expect(composer()?.value).toBe(draft);

    // 2. A saved OpenAI key without a prior send does not establish a provider change.
    const changedHost: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => ({ openai: true, anthropic: false })),
      agents: vi.fn(async () => []),
    };
    await act(async () => {
      setAiChoice({ runtime: "own", provider: "anthropic" });
    });
    await renderWithComposer(changedHost);
    expect(text("route-readiness")).toBe("Setup needed");
    expect(composer()?.value).toBe(draft);
    await act(async () => {
      btn("route-act-use-openai")!.click();
    });
    expectQuiet("OpenAI (your key)");
    expect(composer()?.value).toBe(draft);

    // 3. Disconnected service (hosted allowance off in Practice) -> switch to Practice sample retains draft.
    await act(async () => {
      setAiChoice({ runtime: "hosted", provider: "openai" });
    });
    await renderWithComposer(changedHost);
    expect(text("route-readiness")).toBe("Service disconnected");
    expect(text("route-usage")).toContain("not assumed free");
    expect(composer()?.value).toBe(draft);
    await act(async () => {
      btn("route-act-use-sample")!.click();
    });
    expectQuiet("Practice sample");
    expect(composer()?.value).toBe(draft);

    // 4. Codex cannot chat yet. A file on the key route has its own, separate warning.
    const unsupportedHost: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => ({ openai: true, anthropic: false })),
      agents: vi.fn(async () => [CODEX_ONLY]),
    };
    await act(async () => {
      setAiChoice({ runtime: "agent", provider: "openai" });
    });
    await renderWithComposer(unsupportedHost);
    expect(text("route-readiness")).toBe("Unavailable for chat");
    expect(text("route-detail")).toContain("Codex");
    expect(composer()?.value).toBe(draft);
    await act(async () => {
      btn("route-act-use-openai")!.click();
    });
    expectQuiet("OpenAI (your key)");
    expect(composer()?.value).toBe(draft);

    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["hello"], "report.txt", { type: "text/plain" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(text("route-readiness")).toBe("Unsupported tool");
    await act(async () => { btn("attach-remove")!.click(); });
    expectQuiet("OpenAI (your key)");
    expect(composer()?.value).toBe(draft);
  });

  it("probes once per mount, then on key changes, without polling on navigation", async () => {
    const host = { ownKeyStatus: vi.fn(async () => ({ openai: true, anthropic: false })), agents: async () => [] };
    await renderWithComposer(host);
    await act(async () => { getStore().actions.openPage("code"); });
    expect(host.ownKeyStatus).toHaveBeenCalledTimes(1);
    await act(async () => { keysChanged(); });
    expect(host.ownKeyStatus).toHaveBeenCalledTimes(2);
  });

  it("uses the Connected thread model before the main chat model", async () => {
    vi.spyOn(runtime, "runtimeKind").mockReturnValue("http");
    const chatKey = threadKey("buddy", "t1");
    for (const [bot, model] of [["buddy", "main-model"], [chatKey, "thread-model"]] as const) {
      getStore().dispatch({ type: "chat.opened", bot, res: { session_id: bot, messages: [], running: false, model, provider: "", reasoning: "" }, now: 1 });
    }
    // connected, so there is nothing to draw and who answers is what a screen reader is told
    const before = getStore().getState().conn;
    getStore().dispatch({ type: "conn", status: "open" });
    await act(async () => { root.render(<RouteStatusBar chatKey={chatKey} bot={BUDDY_BOT} />); });
    expect(line()).toBeNull();
    expect(text("route-live")).toContain("thread-model");
    expect(text("route-live")).not.toContain("main-model");
    await act(async () => { getStore().dispatch({ type: "conn", status: before }); });
  });

  it("leaves budget changes and service trouble out of the live announcement", async () => {
    const draw = async (spentSatang: number, trouble = false) => {
      const started = { mode: "connected" as const, origin: "https://dev.manut.xyz" };
      const status = resolveRouteStatus({
        runtimeKind: "http", started, saved: started, bot: "buddy", choice: { runtime: "auto", provider: "openai" },
        keys: { state: "loading" }, agents: { state: "loading" }, link: "open", showingCache: false,
        conn: { open: !trouble, offline: false, trouble, away: trouble ? "trouble" : false },
        budget: { spentSatang, capSatang: 30000 },
      });
      await act(async () => { root.render(<RouteStatusView status={status} onAction={() => {}} />); });
    };
    await draw(100);
    const live = text("route-live");
    expect(live).toContain("Ready");
    await draw(200);
    expect(text("route-live")).toBe(live);
    await draw(200, true);
    expect(btn("route-workspace")?.dataset.tone).toBe("idle");
    expect(text("route-live")).toBe("");
  });

  it("drops a stale keychain probe that finishes after a workspace switch (CodeRabbit rules 1 and 5)", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    const resolves: Array<(v: Record<Provider, boolean>) => void> = [];
    const host: RouteProbeHost = {
      ownKeyStatus: vi.fn(() => new Promise<Record<Provider, boolean>>((r) => resolves.push(r))),
      agents: vi.fn(async () => []),
    };
    await renderWithComposer(host);
    expect(resolves).toHaveLength(1);

    // Switch workspace before the first probe finishes.
    await act(async () => {
      getStore().dispatch({ type: "shops", list: [], current: "ws-2", left: [] });
    });
    expect(resolves).toHaveLength(2);

    // Workspace 2 settles first (key missing); then workspace 1 settles late (key present) and must be ignored.
    await act(async () => {
      resolves[1]({ openai: false, anthropic: false });
    });
    expect(text("route-readiness")).toBe("Setup needed");

    await act(async () => {
      resolves[0]({ openai: true, anthropic: false });
    });
    expect(text("route-readiness")).toBe("Setup needed");
  });

  it("announces state in one polite live region and renders in all four locales", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    const host: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => ({ openai: false, anthropic: false })),
      agents: vi.fn(async () => []),
    };
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      await renderWithComposer(host);
      expect(el.querySelectorAll('[data-testid="route-live"][role="status"][aria-live="polite"]')).toHaveLength(1);
      expect(text("route-live")).toContain(t("chat.route.state.missing"));
      expect(text("route-workspace")).toBe(t("chat.route.workspace.practice"));
      expect(btn("route-act-use-sample")?.textContent).toBe(t("chat.route.act.useSample"));
    }
  });

  it("handles null or malformed probe responses from minimal shell stubs without crashing", async () => {
    setAiChoice({ runtime: "auto", provider: "openai" });
    const nullHost: RouteProbeHost = {
      ownKeyStatus: vi.fn(async () => null as unknown as Record<Provider, boolean>),
      agents: vi.fn(async () => null as unknown as AgentInfo[]),
    };
    await renderWithComposer(nullHost);
    expect(text("route-workspace")).toBe("Practice");
    expect(text("route-readiness")).toBe("Key status unknown");
  });

  it("recognizes catalog providers (Gemini, DeepSeek, OpenRouter) as previous routes when switching away (item 396)", async () => {
    const nobody = {
      who: () => ({ model: "", provider: "" }),
      onWho: () => () => {},
      onBox: () => () => {},
      ready: async () => {},
      close: () => {},
      closeAll: () => {},
      box: () => ({}) as AgentBox,
    } as unknown as BuddyMind;
    const shop = "ws-1";
    for (const [provider, label] of [
      ["gemini", "Google Gemini"],
      ["deepseek", "DeepSeek"],
      ["openrouter", "OpenRouter"],
    ] as const) {
      const keyed = {
        ownKeyStatus: async () => ({ [provider]: true }),
        ownKeyChat: async () => 1,
        ownKeyStop: async () => {},
      } as unknown as OwnKeyHost;
      const mind = new ChoosingBuddy(nobody, new KeyBuddy(() => keyed), {
        choice: () => ({ runtime: "own", provider }),
        keys: async () => ({ [provider]: true }),
        hosted: async () => false,
      });
      try {
        mind.send(
          { key: "buddy", text: "hi", before: [], prompt: "", routeScope: routeScope(shop, "buddy") },
          { step: () => {}, say: () => {}, ask: () => {}, question: () => {}, withdrawn: () => {}, end: () => {} },
        );
        await vi.waitFor(() => expect(lastRoute(routeScope(shop, "buddy"))).toBe(provider));
        await act(async () => {
          setAiChoice({ runtime: "sample", provider });
        });
        await renderWithComposer({ ownKeyStatus: async () => ({ [provider]: true }), agents: async () => [] });
        expect(text("route-detail")).toBe(`Responder changed from ${label} (your key) to Practice sample. Review before sending.`);
      } finally {
        await act(async () => {
          mind.closeAll();
        });
      }
    }
  });
});

describe("the line stands only while it has something to say (item 382d)", () => {
  /** A host whose answers wait for the test: the keychain's comes when `answer` says so, for each check in turn. */
  const waiting = () => {
    const answers: Array<(kept: Record<Provider, boolean>) => void> = [];
    const host: RouteProbeHost = {
      ownKeyStatus: vi.fn(() => new Promise<Record<Provider, boolean>>((yes) => answers.push(yes))),
      agents: vi.fn(async () => []),
    };
    return { host, answer: (check: number, openai: boolean) => act(async () => answers[check]({ openai, anthropic: false })) };
  };
  afterEach(() => vi.useRealTimers());

  it("is drawn for a route that is ready and has something to say, and goes once that is said", async () => {
    const started = { mode: "practice" as const };
    const draw = async (previous: { routeKind: "own_key"; responder: string } | null) => {
      const status = resolveRouteStatus({
        runtimeKind: "mock", started, saved: started, bot: "buddy", choice: { runtime: "sample", provider: "openai" },
        keys: { state: "loading" }, agents: { state: "loading" }, link: null, showingCache: false,
        conn: { open: true, offline: false, trouble: false, away: false }, previous,
      });
      await act(async () => { root.render(<RouteStatusView status={status} onAction={() => {}} />); });
    };
    await draw({ routeKind: "own_key", responder: "OpenAI (your key)" });
    expect(text("route-readiness")).toBe("Ready");
    expect(text("route-detail")).toBe("Responder changed from OpenAI (your key) to Practice sample. Review before sending.");
    expect(btn("route-act-setup-ai")?.textContent).toBe("Change route");
    await draw(null);
    expectQuiet("Practice sample");
  });

  it("on Home, says that who answers has changed only where the words go to a chat that has had an answer, not of one not made yet (item 383c4b)", async () => {
    // Manut's main chat was answered through the person's own key, and Settings says the sample now
    const nobody = { who: () => ({ model: "", provider: "" }), onWho: () => () => {}, onBox: () => () => {}, ready: async () => {}, close: () => {}, closeAll: () => {}, box: () => ({}) as AgentBox } as unknown as BuddyMind;
    const keyed = { ownKeyStatus: async () => ({ openai: true, anthropic: false }), ownKeyChat: async () => 1, ownKeyStop: async () => {} } as unknown as OwnKeyHost;
    const mind = new ChoosingBuddy(nobody, new KeyBuddy(() => keyed), { choice: () => ({ runtime: "own", provider: "openai" }), keys: async () => ({ openai: true, anthropic: false }), hosted: async () => false });
    mind.send({ key: "buddy", text: "hi", before: [], prompt: "", routeScope: routeScope("ws-1", "buddy") }, { step: () => {}, say: () => {}, ask: () => {}, question: () => {}, withdrawn: () => {}, end: () => {} });
    await vi.waitFor(() => expect(lastRoute(routeScope("ws-1", "buddy"))).toBe("openai"));
    setAiChoice({ runtime: "sample", provider: "openai" });
    const onHome = (homeRoute: AskRoute) => act(async () => root.render(<RouteStatusBar chatKey="home" bot={BUDDY_BOT} homeRoute={homeRoute} />));
    try {
      await onHome({ to: "main", bot: "buddy" });
      expect(text("route-detail")).toBe("Responder changed from OpenAI (your key) to Practice sample. Review before sending.");
      await onHome({ to: "thread", bot: "buddy" });
      expectQuiet("Practice sample");
    } finally {
      // it forgets who answered, which every other test's chats start without
      mind.closeAll();
    }
  });

  it("says nothing of a check that is over in a moment, so a chat that opens does not make the box jump", async () => {
    vi.useFakeTimers();
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host, answer } = waiting();
    await renderWithComposer(host);
    expect(line()).toBeNull();
    // nor does it say who answers before that is known
    expect(text("route-live")).toBe("");
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS - 1));
    expect(line()).toBeNull();
    await answer(0, true);
    expectQuiet("OpenAI (your key)");
    // the check that ended says nothing of itself later, and the time since is not the next one's
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS * 2));
    expect(line()).toBeNull();
    await act(async () => { keysChanged(); });
    expect(line()).toBeNull();
  });

  it("shows a check that hangs, as one that waits for the keychain's password does, until it answers", async () => {
    vi.useFakeTimers();
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host, answer } = waiting();
    await renderWithComposer(host);
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS));
    expect(text("route-readiness")).toBe("Checking…");
    expect(text("route-responder")).toBe("Answers via OpenAI (your key)");
    await answer(0, true);
    expectQuiet("OpenAI (your key)");
    // the next check starts its own wait
    await act(async () => { keysChanged(); });
    expect(line()).toBeNull();
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS - 1));
    expect(line()).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(text("route-readiness")).toBe("Checking…");
  });

  it("gives a check that takes another's place its own wait", async () => {
    // CodeRabbit on #1318: the second one's line came with what was left of the first one's four seconds
    vi.useFakeTimers();
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host } = waiting();
    await renderWithComposer(host);
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS - 1_000));
    await act(async () => { setAiChoice({ runtime: "own", provider: "anthropic" }); });
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS - 1));
    expect(line()).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(text("route-responder")).toBe("Answers via Anthropic (your key)");
    expect(text("route-readiness")).toBe("Checking…");

    // and the line that says a check is slow goes with that check
    await act(async () => { setAiChoice({ runtime: "own", provider: "openai" }); });
    expect(line()).toBeNull();
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS));
    expect(text("route-responder")).toBe("Answers via OpenAI (your key)");
  });

  it("counts the wait from the start of the check, whichever part of it has answered since", async () => {
    vi.useFakeTimers();
    setAiChoice({ runtime: "auto", provider: "openai" });
    const { host, answer } = waiting();
    // the keychain answers after three seconds that there is no key, and the coding agents do not answer
    await renderWithComposer({ ...host, agents: vi.fn(() => new Promise<AgentInfo[]>(() => {})) });
    await act(async () => vi.advanceTimersByTime(SLOW_CHECK_MS - 1_000));
    await answer(0, false);
    await act(async () => vi.advanceTimersByTime(999));
    expect(line()).toBeNull();
    await act(async () => vi.advanceTimersByTime(1));
    expect(text("route-readiness")).toBe("Checking…");
  });

  it("keeps a line that stood while it is checked again, so Retry does not make it blink", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host, answer } = waiting();
    await renderWithComposer(host);
    await answer(0, false);
    expect(text("route-readiness")).toBe("Setup needed");
    // a key saved elsewhere has it checked again: the line stands meanwhile, and says what it is doing
    await act(async () => { keysChanged(); });
    expect(text("route-readiness")).toBe("Checking…");
    await answer(1, true);
    expectQuiet("OpenAI (your key)");
  });

  it("speaks from one place that never leaves the page, so a screen reader hears the change as the line comes and goes", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host, answer } = waiting();
    await renderWithComposer(host);
    const live = btn("route-live");
    expect(live).not.toBeNull();
    await answer(0, false);
    expect(btn("route-live")).toBe(live);
    expect(live!.textContent).toBe("OpenAI (your key) is selected. Setup needed.");
    expect(line()!.contains(live)).toBe(false);
    await act(async () => { btn("route-act-use-sample")!.click(); });
    expect(btn("route-live")).toBe(live);
    expectQuiet("Practice sample");
  });

  it("hands the keyboard to the box when it goes from under it, and leaves a keyboard that is elsewhere", async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host, answer } = waiting();
    await renderWithComposer(host);
    await answer(0, false);
    // the person stands on Set up AI as the key they saved in the other window is found
    btn("route-act-setup-ai")!.focus();
    await act(async () => { keysChanged(); });
    await answer(1, true);
    expect(line()).toBeNull();
    expect(document.activeElement).toBe(composer());

    // and with the keyboard on the box's own +, the next time it goes changes nothing
    await act(async () => { keysChanged(); });
    await answer(2, false);
    expect(line()).not.toBeNull();
    btn("attach")!.focus();
    await act(async () => { keysChanged(); });
    await answer(3, true);
    expect(line()).toBeNull();
    expect(document.activeElement).toBe(btn("attach"));
  });

  /** The line stands with Set up AI on it, and the keyboard is nowhere: the box, which had it as the chat opened, has let it go. */
  const setUp = async () => {
    setAiChoice({ runtime: "own", provider: "openai" });
    const { host, answer } = waiting();
    await renderWithComposer(host);
    await answer(0, false);
    expect(btn("route-act-setup-ai")).not.toBeNull();
    composer()!.blur();
    expect(document.activeElement).toBe(document.body);
    /** The key is found, so the line goes. */
    const found = async () => {
      await act(async () => { keysChanged(); });
      await answer(1, true);
      expect(line()).toBeNull();
    };
    return { host, found };
  };

  it("takes the keyboard for the box from nobody who had not put it on the line", async () => {
    const { found } = await setUp();
    await found();
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves the keyboard on its own button while that button stands", async () => {
    const { host } = await setUp();
    btn("route-act-setup-ai")!.focus();
    await renderWithComposer(host);
    expect(document.activeElement).toBe(btn("route-act-setup-ai"));
  });

  it("does not bring back a keyboard that had left the line before it went", async () => {
    const { found } = await setUp();
    btn("route-act-setup-ai")!.focus();
    btn("attach")!.focus();
    btn("attach")!.blur();
    expect(document.activeElement).toBe(document.body);
    await found();
    expect(document.activeElement).toBe(document.body);
  });

  it("hands the keyboard on also when another app was in front as the line went", async () => {
    const { found } = await setUp();
    btn("route-act-setup-ai")!.focus();
    // the window loses the keyboard: the button hears it, and is still the page's active element
    await act(async () => { btn("route-act-setup-ai")!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    expect(document.activeElement).toBe(btn("route-act-setup-ai"));
    await found();
    expect(document.activeElement).toBe(composer());
  });
});
