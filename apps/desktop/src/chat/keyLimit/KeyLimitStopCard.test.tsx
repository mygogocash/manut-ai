// @vitest-environment jsdom
// Tests for K3's per-chat own-key warning and stop card (item 395).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KeyLimitStopCard, BUMP_TODAY_SATANG } from "./KeyLimitStopCard";
import {
  clearAllKeyLimitNotices,
  getKeyLimitNotice,
  reportKeyLimitStop,
  reportKeyLimitWarning,
} from "./keyLimitState";
import { aiChoice, MAX_CAP_SATANG, setAiChoice, type OwnKeyHost } from "../../runtime/ownKey";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeHost(overrides: Partial<OwnKeyHost> = {}): OwnKeyHost {
  return {
    ownKeyStatus: vi.fn().mockResolvedValue({ openai: true, anthropic: true }),
    ownKeyConnections: vi.fn().mockResolvedValue([
      {
        id: "openai",
        provider: "openai",
        label: "OpenAI",
        freeTier: false,
        addedAt: "2026-12-27T00:00:00Z",
        limit: { mode: "follow_key" },
        tryout: null,
        kept: true,
      },
      {
        id: "anthropic",
        provider: "anthropic",
        label: "Anthropic",
        freeTier: false,
        addedAt: "2026-12-27T00:00:00Z",
        limit: { mode: "follow_key" },
        tryout: null,
        kept: true,
      },
    ]),
    ownKeySave: vi.fn().mockResolvedValue(undefined),
    ownKeyClear: vi.fn().mockResolvedValue(undefined),
    ownKeyTest: vi.fn().mockResolvedValue("ok"),
    ownKeyChat: vi.fn().mockResolvedValue(1),
    ownKeyStop: vi.fn().mockResolvedValue(undefined),
    ownKeyBumpToday: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

let el: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("KeyLimitStopCard", () => {
  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    clearAllKeyLimitNotices();
    setAiChoice({ runtime: "own", provider: "openai" });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    el.remove();
    clearAllKeyLimitNotices();
  });

  it("shows an 80% warning banner with honest label and dismisses cleanly", async () => {
    reportKeyLimitWarning("buddy", "openai");
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={fakeHost()} />);
    });
    const banner = el.querySelector('[data-testid="key-limit-warn-banner"]');
    expect(banner?.textContent).toContain("80%");
    expect(banner?.textContent).toContain("Counts only what Manut used");
    const dismiss = el.querySelector<HTMLButtonElement>('[data-testid="key-limit-warn-dismiss"]');
    await act(async () => {
      dismiss?.click();
    });
    expect(el.querySelector('[data-testid="key-limit-warn-banner"]')).toBeNull();
  });

  it("offers raise cap for today, another saved connection, provider limit link, or wait on cap_reached", async () => {
    const host = fakeHost();
    reportKeyLimitStop("buddy", "openai", "cap_reached");
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={host} />);
    });
    await flush();

    const card = el.querySelector('[data-testid="key-limit-stop-card"]');
    expect(card?.getAttribute("data-reason")).toBe("cap_reached");
    expect(card?.textContent).toContain("Counts only what Manut used");

    // Never switches provider automatically on stop: OpenAI stays selected until the person clicks.
    expect(aiChoice().provider).toBe("openai");
    expect(el.querySelector('[data-testid="key-limit-switch-anthropic"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="key-limit-provider-page"]')).not.toBeNull();

    const raiseBtn = el.querySelector<HTMLButtonElement>('[data-testid="key-limit-raise-today"]');
    await act(async () => {
      raiseBtn?.click();
    });
    await flush();
    expect(host.ownKeyBumpToday).toHaveBeenCalledWith("openai", BUMP_TODAY_SATANG, 20);
    expect(el.querySelector('[data-testid="key-limit-stop-card"]')).toBeNull();
  });

  it("switches to another connection only when the person explicitly clicks its button", async () => {
    const host = fakeHost();
    reportKeyLimitStop("buddy", "openai", "no_credit");
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={host} />);
    });
    await flush();

    // Provider-side no_credit does not offer raising Manut's cap.
    expect(el.querySelector('[data-testid="key-limit-raise-today"]')).toBeNull();
    const switchBtn = el.querySelector<HTMLButtonElement>('[data-testid="key-limit-switch-anthropic"]');
    expect(switchBtn).not.toBeNull();
    expect(aiChoice().provider).toBe("openai");

    await act(async () => {
      switchBtn?.click();
    });
    expect(aiChoice().provider).toBe("anthropic");
    expect(aiChoice().runtime).toBe("own");
    expect(el.querySelector('[data-testid="key-limit-stop-card"]')).toBeNull();
  });

  it("lets the person choose Wait without changing connection or limits", async () => {
    const host = fakeHost();
    reportKeyLimitStop("buddy", "openai", "rate_brake");
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={host} />);
    });
    await flush();

    expect(el.querySelector('[data-testid="key-limit-stop-card"]')?.getAttribute("data-reason")).toBe("rate_brake");
    const waitBtn = el.querySelector<HTMLButtonElement>('[data-testid="key-limit-wait"]');
    await act(async () => {
      waitBtn?.click();
    });
    expect(el.querySelector('[data-testid="key-limit-stop-card"]')).toBeNull();
    expect(aiChoice().provider).toBe("openai");
    expect(host.ownKeyBumpToday).not.toHaveBeenCalled();
  });

  it("offers another kept connection of the same provider when connection ids differ", async () => {
    const host = fakeHost({
      ownKeyConnections: vi.fn().mockResolvedValue([
        {
          id: "openai",
          provider: "openai",
          label: "OpenAI personal",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
        {
          id: "openai-work",
          provider: "openai",
          label: "OpenAI work",
          freeTier: false,
          addedAt: "2026-12-27T00:00:00Z",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
      ]),
    });
    reportKeyLimitStop("buddy", "openai", "cap_reached");
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={host} />);
    });
    await flush();

    const alt = el.querySelector<HTMLButtonElement>('[data-testid="key-limit-switch-openai-work"]');
    expect(alt).not.toBeNull();
    await act(async () => {
      alt?.click();
    });
    expect(aiChoice()).toEqual({ runtime: "own", provider: "openai", connectionId: "openai-work" });
  });

  it("uses estimatedRemainingSatang when valid, falls back to ฿50 otherwise, and never claims auto-resume or LINE", async () => {
    const host = fakeHost();
    reportKeyLimitStop("buddy", "openai", "cap_reached", 1000);
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={host} />);
    });
    await flush();

    const card = el.querySelector('[data-testid="key-limit-stop-card"]');
    const raiseBtn = el.querySelector<HTMLButtonElement>('[data-testid="key-limit-raise-today"]');
    expect(raiseBtn?.textContent).toContain("฿10");
    expect(card?.textContent).toContain("00:00 Bangkok time");
    expect(card?.textContent).toContain("Choosing Wait only closes this notice.");
    expect(card?.textContent).not.toContain("00:05");
    expect(card?.textContent).not.toContain("LINE");

    await act(async () => {
      raiseBtn?.click();
    });
    await flush();
    expect(host.ownKeyBumpToday).toHaveBeenCalledWith("openai", 1000, 20);

    // Invalid (non-integer or above MAX_CAP_SATANG) estimate is dropped in state and falls back safely to BUMP_TODAY_SATANG (฿50).
    reportKeyLimitStop("buddy", "openai", "cap_reached", MAX_CAP_SATANG + 1);
    expect(getKeyLimitNotice("buddy")).toEqual({ kind: "stop", provider: "openai", reason: "cap_reached" });
    reportKeyLimitStop("buddy", "openai", "cap_reached", 12.5);
    await act(async () => {
      root.render(<KeyLimitStopCard chatKey="buddy" host={host} />);
    });
    await flush();
    expect(el.querySelector('[data-testid="key-limit-raise-today"]')?.textContent).toContain("฿50");
  });
});
