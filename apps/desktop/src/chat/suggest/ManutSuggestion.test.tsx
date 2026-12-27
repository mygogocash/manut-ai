// @vitest-environment jsdom
// Manut's proactive job suggestion inside Manut's main chat (item 383e).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { JobSuggestion } from "../../lib/protocol";
import { getStore } from "../../state/store";
import { ManutSuggestion, type SuggestionCalls } from "./ManutSuggestion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const link = vi.hoisted(() => ({ offline: false }));
vi.mock("../../runtime/link", async (original) => ({ ...(await original<object>()), useShowingCache: () => link.offline }));

const SEASON: JobSuggestion = {
  key: "season:new_year:2027",
  reason: "upcoming_date",
  event: "new_year",
  daysUntil: 12,
  job: { kind: "post", member: "pim" },
};

const SALES: JobSuggestion = {
  key: "daily_summary:2026-12-19",
  reason: "yesterday_sales",
  day: "2026-12-19",
  job: { kind: "daily_summary", member: "ton" },
};

const WAITING: JobSuggestion = {
  key: "reply:msg-1",
  reason: "waiting_customer",
  waitingCount: 2,
  customerName: "Khun Ploy",
  job: { kind: "reply", member: "nam" },
};

let host: HTMLDivElement;
let root: Root;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>(`[data-testid="${id}"]`);

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function setupStore(opts: { role?: "owner" | "helper"; shop?: string; pimName?: string } = {}) {
  const shop = opts.shop ?? "pilot:northlight";
  const role = opts.role ?? "owner";
  const store = getStore();
  store.dispatch({ type: "chat.forget", bot: "buddy" });
  store.dispatch({ type: "conn", status: "open" });
  store.dispatch({
    type: "bots",
    bots: [
      { name: "buddy", display_name: "Manut", is_default: true, model: "m", provider: "p", description: "", status: "online", running: false },
      { name: "nam", display_name: "Nam", is_default: false, model: "m", provider: "p", description: "", status: "online", running: false },
      { name: "pim", display_name: opts.pimName ?? "Pim", is_default: false, model: "m", provider: "p", description: "", status: "online", running: false },
      { name: "ton", display_name: "Ton", is_default: false, model: "m", provider: "p", description: "", status: "online", running: false },
    ],
  });
  store.dispatch({
    type: "shops",
    current: shop,
    list: [{ id: shop, name: "Ban Khanom", owner: "Fon", role }],
    left: [],
  });
  return store;
}

beforeEach(() => {
  setLang("en");
  link.offline = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  getStore().dispatch({ type: "chat.forget", bot: "buddy" });
  vi.restoreAllMocks();
});

describe("ManutSuggestion", () => {
  it("renders one suggestion using the member's display name, formats dates cleanly, uses a black button, and hides when running, cached offline, or for helpers", async () => {
    setupStore({ pimName: "Pim Studio" });
    const calls: SuggestionCalls = {
      read: vi.fn(async (shop) => ({ shop, suggestion: SEASON })),
      dismiss: vi.fn(async (_s, key) => ({ ok: true as const, key })),
      accept: vi.fn(),
    };

    act(() => root.render(<ManutSuggestion running={false} calls={calls} />));
    await flush();

    expect(byId("manut-suggestion")).not.toBeNull();
    expect(byId("manut-suggestion-text")?.textContent).toBe(
      "New Year is 12 days away. Shall I ask Pim Studio to prepare a post?",
    );
    const yes = byId("manut-suggestion-yes")!;
    expect(yes.textContent).toBe("Yes, ask Pim Studio to prepare it");
    expect(yes.classList.contains("yes")).toBe(false);
    expect(yes.classList.contains("suggest-yes")).toBe(true);
    expect(byId("manut-suggestion-not-yet")?.textContent).toBe("Not yet");

    // Yesterday's sales formats the ISO date rather than showing raw "2026-12-19".
    act(() => root.render(<div />));
    act(() => root.render(<ManutSuggestion running={false} calls={{ ...calls, read: vi.fn(async (shop) => ({ shop, suggestion: SALES })) }} />));
    await flush();
    expect(byId("manut-suggestion-text")?.textContent).not.toContain("2026-12-19");
    expect(byId("manut-suggestion-text")?.textContent).toContain("Dec 19, 2026");

    // Hides while Manut is actively answering a turn.
    act(() => root.render(<ManutSuggestion running={true} calls={calls} />));
    expect(byId("manut-suggestion")).toBeNull();

    // Hides while showing offline cache.
    link.offline = true;
    act(() => root.render(<ManutSuggestion running={false} calls={calls} />));
    expect(byId("manut-suggestion")).toBeNull();
    link.offline = false;

    // Helper role never sees or fetches a suggestion.
    act(() => root.render(<div />));
    setupStore({ role: "helper" });
    const helperRead = vi.fn(async (shop) => ({ shop, suggestion: SEASON }));
    act(() => root.render(<ManutSuggestion running={false} calls={{ ...calls, read: helperRead }} />));
    await flush();
    expect(helperRead).not.toHaveBeenCalled();
    expect(byId("manut-suggestion")).toBeNull();
  });

  it("persists Not yet, hands focus to the composer only if focus stayed in the card, and never steals focus moved elsewhere", async () => {
    setupStore();
    let resolveDismiss!: (v: { ok: true; key: string }) => void;
    const dismiss = vi.fn(() => new Promise<{ ok: true; key: string }>((r) => { resolveDismiss = r; }));
    const calls: SuggestionCalls = {
      read: vi.fn(async (shop) => ({ shop, suggestion: WAITING })),
      dismiss,
      accept: vi.fn(),
    };

    act(() =>
      root.render(
        <div className="pane" data-pane="buddy">
          <button type="button" data-testid="other-control">Other</button>
          <ManutSuggestion running={false} calls={calls} />
          <textarea aria-label="Reply to Manut" />
        </div>,
      ),
    );
    await flush();
    expect(byId("manut-suggestion-text")?.textContent).toContain("2 customers are waiting, starting with Khun Ploy.");

    // Clicking Not yet keeps focus on the button via aria-disabled (never drops to <body>), and hands to composer on resolve.
    const notYet = byId("manut-suggestion-not-yet")!;
    notYet.focus();
    await act(async () => {
      notYet.click();
    });
    expect(notYet.getAttribute("aria-disabled")).toBe("true");
    expect(notYet.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(notYet);

    await act(async () => {
      resolveDismiss({ ok: true, key: "reply:msg-1" });
    });
    await flush();

    expect(byId("manut-suggestion")).toBeNull();
    expect(dismiss).toHaveBeenCalledWith("pilot:northlight", "reply:msg-1");
    expect(document.activeElement).toBe(host.querySelector("textarea"));

    // If focus moved outside the suggestion block before dismiss resolves, do NOT steal focus!
    act(() => root.render(<div />));
    let resolveLate!: (v: { ok: true; key: string }) => void;
    const lateDismiss = vi.fn(() => new Promise<{ ok: true; key: string }>((r) => { resolveLate = r; }));
    act(() =>
      root.render(
        <div className="pane" data-pane="buddy">
          <button type="button" data-testid="other-control">Other</button>
          <ManutSuggestion running={false} calls={{ ...calls, dismiss: lateDismiss }} />
          <textarea aria-label="Reply to Manut" />
        </div>,
      ),
    );
    await flush();
    byId("manut-suggestion-not-yet")!.focus();
    await act(async () => {
      byId("manut-suggestion-not-yet")!.click();
    });
    const other = byId("other-control")!;
    other.focus();
    await act(async () => {
      resolveLate({ ok: true, key: "reply:msg-1" });
    });
    await flush();
    expect(byId("manut-suggestion")).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it("handles plain HttpRuntime { code, message } refusals without dropping focus, reuses requestId on retry, and opens the created thread on accept", async () => {
    const store = setupStore();
    const openSpy = vi.spyOn(store.actions, "openThread").mockResolvedValue(true);
    let attempt = 0;
    const seenReqIds: string[] = [];
    const accept = vi.fn(async (shop: string, _key: string, requestId: string) => {
      seenReqIds.push(requestId);
      attempt += 1;
      // Plain { code, message } object as real HttpRuntime throws (NOT OpError instance!).
      if (attempt === 1) throw { code: "team_paused", message: "The team is paused." };
      return {
        shop,
        job: { kind: "post", member: "pim" },
        task_id: "worker-task-9",
        thread_id: "t-sug-9",
        user: { id: "t-sug-9/m-1", text: "New Year 2027 post", ts: 1_766_200_000 },
        given: {
          line: {
            id: "t-sug-9/m-2",
            role: "assistant" as const,
            text: "",
            ts: 1_766_200_001,
            job: { id: "worker-task-9", draft: false },
            given: { kind: "post", member: "pim" },
          },
        },
      };
    });
    const calls: SuggestionCalls = {
      read: vi.fn(async (shop) => ({ shop, suggestion: SEASON })),
      dismiss: vi.fn(),
      accept,
    };

    act(() =>
      root.render(
        <div className="pane" data-pane="buddy">
          <ManutSuggestion running={false} calls={calls} />
          <textarea aria-label="Reply to Manut" />
        </div>,
      ),
    );
    await flush();

    // First click hits plain { code: "team_paused", message } -> shows exact error and keeps focus on Yes (not <body>!).
    const yesBtn = byId("manut-suggestion-yes")!;
    yesBtn.focus();
    await act(async () => {
      yesBtn.click();
    });
    await flush();
    expect(byId("manut-suggestion-error")?.textContent).toBe("The team is paused.");
    expect(document.activeElement).toBe(yesBtn);

    // Second click reuses the exact same request_id and opens the new thread.
    await act(async () => {
      yesBtn.click();
    });
    await flush();
    expect(byId("manut-suggestion")).toBeNull();
    expect(seenReqIds).toHaveLength(2);
    expect(seenReqIds[0]).toBe(seenReqIds[1]);
    expect(openSpy).toHaveBeenCalledWith("buddy", "t-sug-9");
  });

  it("drops a late read response after switching workspaces and hides stale plain-object refusal locally", async () => {
    const store = setupStore({ shop: "pilot:shop-a" });
    let resolveA!: (v: { shop: string | null; suggestion: JobSuggestion | null }) => void;
    const read = vi.fn((shop: string) => {
      if (shop === "pilot:shop-a") {
        return new Promise<{ shop: string | null; suggestion: JobSuggestion | null }>((r) => {
          resolveA = r;
        });
      }
      return Promise.resolve({ shop, suggestion: null });
    });
    const dismiss = vi.fn(async (_s: string, key: string) => ({ ok: true as const, key }));
    const calls: SuggestionCalls = { read, dismiss, accept: vi.fn() };

    act(() => root.render(<ManutSuggestion running={false} calls={calls} />));
    await flush();
    expect(read).toHaveBeenCalledWith("pilot:shop-a");

    // Switch to shop B before shop A's suggestion resolves.
    act(() => {
      store.dispatch({
        type: "shops",
        current: "pilot:shop-b",
        list: [
          { id: "pilot:shop-a", name: "Shop A", owner: "Fon", role: "owner" },
          { id: "pilot:shop-b", name: "Shop B", owner: "Fon", role: "owner" },
        ],
        left: [],
      });
    });
    await act(async () => {
      resolveA({ shop: "pilot:shop-a", suggestion: SEASON });
      await Promise.resolve();
    });
    await flush();
    expect(byId("manut-suggestion")).toBeNull();

    // Plain { code: "suggestion_stale", message } disables Yes and lets Not yet hide locally without a server call.
    act(() => root.render(<div />));
    setupStore();
    const staleCalls: SuggestionCalls = {
      read: vi.fn(async (shop) => ({ shop, suggestion: SEASON })),
      dismiss,
      accept: vi.fn(async () => {
        throw { code: "suggestion_stale", message: "This suggestion is no longer current." };
      }),
    };
    act(() => root.render(<ManutSuggestion running={false} calls={staleCalls} />));
    await flush();
    await act(async () => {
      byId("manut-suggestion-yes")!.click();
    });
    await flush();
    expect(byId("manut-suggestion-error")?.textContent).toBe("This suggestion is no longer current.");
    expect(byId("manut-suggestion-yes")).toBeNull();
    await act(async () => {
      byId("manut-suggestion-not-yet")!.click();
    });
    expect(byId("manut-suggestion")).toBeNull();
    expect(dismiss).not.toHaveBeenCalled();
  });
});
