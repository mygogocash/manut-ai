// @vitest-environment jsdom
// UX G03 (#1112): pre-send responder/readiness/usage bar, draft retention across every unavailable state,
// zero provider calls for sample, late-response workspace scoping, keyboard focus restoration, and all four locales.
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
import { Composer } from "./parts/Composer";
import { RouteStatusBar, RouteStatusView, type RouteProbeHost } from "./RouteStatusBar";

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

    expect(text("route-responder")).toContain("Practice sample");
    expect(text("route-readiness")).toBe("Ready");
    expect(text("route-usage")).toContain("no provider contacted");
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

    expect(text("route-responder")).toContain("Practice sample");
    expect(text("route-readiness")).toBe("Ready");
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
    expect(text("route-responder")).toContain("Claude Code");
    expect(text("route-readiness")).toBe("Ready");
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
    expect(text("route-responder")).toContain("OpenAI (your key)");
    expect(text("route-readiness")).toBe("Ready");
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
    expect(text("route-readiness")).toBe("Ready");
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
    expect(text("route-readiness")).toBe("Ready");
    expect(composer()?.value).toBe(draft);

    const input = el.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["hello"], "report.txt", { type: "text/plain" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(text("route-readiness")).toBe("Unsupported tool");
    await act(async () => { btn("attach-remove")!.click(); });
    expect(text("route-readiness")).toBe("Ready");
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
    await act(async () => { root.render(<RouteStatusBar chatKey={chatKey} bot={BUDDY_BOT} />); });
    expect(text("route-responder")).toContain("thread-model");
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
    expect(btn("route-workspace")?.dataset.tone).toBe("idle");
    const live = text("route-live");
    expect(live).toContain("Ready");
    await draw(200);
    expect(text("route-live")).toBe(live);
    await draw(200, true);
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
