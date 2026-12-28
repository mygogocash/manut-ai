// @vitest-environment jsdom
// Unit tests for Gemini key tier separation (`"not_sure"` vs `"free"` vs `"paid"`):
// - OneKeyBox emits distinct `keyTier` values and accurate tier notes,
// - TauriHost forwards `keyTier` on `own_key_save_box`,
// - KeyBuddy keeps all free-tier privacy guards active for both `"free"` and `"not_sure"`,
// - OwnKeyLimits & BuddyAiView show accurate cap wording for `"free"`, `"not_sure"`, and `"paid"`.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeGeminiPiiCard, clearFreeGeminiPii } from "../chat/keyBox/FreeGeminiPiiCard";
import { setLang } from "../i18n";
import { KeyBuddy, type KeyEvent, type OwnKeyHost } from "../runtime/ownKey";
import { MockHost } from "../sessions/host.mock";
import { TauriHost } from "../sessions/host.tauri";
import { BuddyAiView, type BuddyAiViewProps } from "./BuddyAiPage";
import { OneKeyBox } from "./OneKeyBox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Assemble the synthetic fixture at runtime so no literal provider-key prefix sits in source.
const GEMINI_AQ = ["AQ", "Ab8RN6TestSample0000000000000000"].join(".");
const words = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const noop = () => {};

function drawView(over: Partial<BuddyAiViewProps> = {}) {
  return renderToString(
    <BuddyAiView
      choice={{ runtime: "own", provider: "gemini" }}
      hostedOn={false}
      kept={{ gemini: true }}
      notes={{}}
      busy={null}
      onRuntime={noop}
      onProvider={noop}
      onTest={noop}
      onRemove={noop}
      onGetKey={noop}
      onSaveLimit={noop}
      {...over}
    />,
  );
}

class RecordingTauriHost extends TauriHost {
  calls: [string, Record<string, unknown> | undefined][] = [];
  protected override async core() {
    const invoke = async (cmd: string, args?: Record<string, unknown>) => {
      this.calls.push([cmd, args]);
      return { kept: true, test: "ok", untested: false };
    };
    class Channel {
      onmessage: (ev: unknown) => void = () => {};
    }
    return { invoke, Channel } as unknown as Awaited<ReturnType<TauriHost["core"]>>;
  }
}

let el: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  setLang("en");
  clearFreeGeminiPii();
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  el.remove();
  clearFreeGeminiPii();
  setLang("en");
});

describe("Gemini key tier separation (not_sure vs free vs paid)", () => {
  it("OneKeyBox defaults Gemini to not_sure, submits distinct keyTier values, and forwards keyTier via TauriHost", async () => {
    const submitted = vi.fn();
    await act(async () => {
      root.render(
        <OneKeyBox
          draft={GEMINI_AQ}
          consents={[]}
          status={{ kind: "idle" }}
          onDraft={noop}
          onSubmit={submitted}
        />,
      );
    });

    expect(el.querySelector('[data-testid="one-key-tier-unsure"]')?.getAttribute("aria-checked")).toBe("true");
    const unsureNote = el.querySelector('[data-testid="one-key-tier-free-note"]')?.textContent ?? "";
    expect(unsureNote).toContain("daily spending cap");
    expect(unsureNote).toContain("workspace memory");

    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="one-key-box-save"]')?.click();
    });
    expect(submitted).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "gemini", keyTier: "not_sure" }),
    );

    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="one-key-tier-free"]')?.click();
    });
    const freeNote = el.querySelector('[data-testid="one-key-tier-free-note"]')?.textContent ?? "";
    expect(freeNote).not.toContain("daily spending cap");
    expect(freeNote).toContain("workspace memory");
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="one-key-box-save"]')?.click();
    });
    expect(submitted).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: "gemini", freeTier: true, keyTier: "free" }),
    );

    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="one-key-tier-paid"]')?.click();
    });
    expect(el.querySelector('[data-testid="one-key-tier-free-note"]')).toBeNull();
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="one-key-box-save"]')?.click();
    });
    expect(submitted).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: "gemini", freeTier: false, keyTier: "paid" }),
    );

    const tauri = new RecordingTauriHost();
    await tauri.ownKeySaveBox("gemini", GEMINI_AQ, true, "Words go to Google Gemini.", "not_sure");
    expect(tauri.calls[0]).toEqual([
      "own_key_save_box",
      {
        provider: "gemini",
        key: GEMINI_AQ,
        freeTier: true,
        keyTier: "not_sure",
        consentWords: "Words go to Google Gemini.",
      },
    ]);

    // MockHost keeps not_sure distinct from free with 50 baht daily cap for not_sure and null baht cap for free.
    const mock = new MockHost();
    await mock.ownKeySaveBox("gemini", GEMINI_AQ, true, "Words go to Google Gemini.", "not_sure");
    expect((await mock.ownKeyConnections())[0]).toMatchObject({ id: "gemini", freeTier: false, keyTier: "not_sure" });
    expect((await mock.ownKeyUsage())[0]).toMatchObject({
      id: "gemini",
      freeTier: false,
      keyTier: "not_sure",
      effectiveDailyCapSatang: 5000,
    });
    await mock.ownKeySaveBox("gemini", GEMINI_AQ, true, undefined, "free");
    expect((await mock.ownKeyConnections())[0]).toMatchObject({ id: "gemini", freeTier: true, keyTier: "free" });
    expect((await mock.ownKeyUsage())[0]).toMatchObject({
      id: "gemini",
      freeTier: true,
      keyTier: "free",
      effectiveDailyCapSatang: null,
    });
  });

  it("KeyBuddy keeps all free-tier privacy checks active for not_sure Gemini keys (while freeTier is false)", async () => {
    const sentPrompts: string[] = [];
    const host: OwnKeyHost = {
      ownKeyStatus: async () => ({ gemini: true }),
      ownKeyConnections: async () => [
        {
          id: "gemini",
          provider: "gemini",
          label: "Google Gemini",
          freeTier: false,
          keyTier: "not_sure",
          addedAt: "2026-12-28T00:00:00Z",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
      ],
      ownKeySave: async () => {},
      ownKeyClear: async () => {},
      ownKeyTest: async () => "ok",
      ownKeyChat: async (_p, sys, _lines, onEvent: (ev: KeyEvent) => void) => {
        sentPrompts.push(sys);
        queueMicrotask(() => {
          onEvent({ event: "delta", text: "ok" });
          onEvent({ event: "done" });
        });
        return 1;
      },
      ownKeyStop: async () => {},
    };

    await act(async () => {
      root.render(<FreeGeminiPiiCard chatKey="buddy" />);
    });

    const buddy = new KeyBuddy(() => host, "gemini");

    // 1. Cancel blocks the send when PII is present on a not_sure Gemini key.
    let end1 = "";
    const done1 = new Promise<void>((resolve) => {
      buddy.send(
        {
          key: "buddy",
          text: "Call customer at 081-234-5678",
          before: [],
          prompt: "Core rules.\n<workspace_memory>Secret workspace note</workspace_memory>",
        },
        { step: noop, say: noop, ask: noop, question: noop, withdrawn: noop, end: (s) => { end1 = s; resolve(); } },
      );
    });
    await flush();
    expect(el.querySelector('[data-testid="free-gemini-pii-guard"]')).not.toBeNull();
    expect(sentPrompts).toHaveLength(0);
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="free-gemini-pii-cancel"]')?.click();
    });
    await done1;
    expect(end1).toBe("done");
    expect(sentPrompts).toHaveLength(0);

    // 2. Confirming "Send anyway" sends with workspace memory stripped.
    const done2 = new Promise<void>((resolve) => {
      buddy.send(
        {
          key: "buddy",
          text: "Email nok@example.test",
          before: [],
          prompt: "Core rules.\n<workspace_memory>Secret workspace note</workspace_memory>",
        },
        { step: noop, say: noop, ask: noop, question: noop, withdrawn: noop, end: () => resolve() },
      );
    });
    await flush();
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="free-gemini-pii-send"]')?.click();
    });
    await done2;
    expect(sentPrompts).toHaveLength(1);
    expect(sentPrompts[0]).toContain("Core rules.");
    expect(sentPrompts[0]).not.toContain("Secret workspace note");
  });

  it("OwnKeyLimits and BuddyAiView show accurate cap wording for explicit free, not_sure, and paid Gemini keys", () => {
    const baseUsage = {
      id: "gemini",
      provider: "gemini",
      label: "Google Gemini",
      limit: { mode: "follow_key" as const },
      day: "2026-12-28",
      month: "2026-12",
      daySpentSatang: 1200,
      monthSpentSatang: 1200,
      dayMessages: 4,
      heldSatang: 0,
      effectiveMonthlyCapSatang: null,
      effectiveDailyMessages: null,
      defaultDailyCapSatang: 5000,
      todayBumpSatang: 0,
      nearLimit: false,
      atLimit: false,
      providerLimit: { kind: "unsupported" as const },
      brakeUsed: 1,
      brakeLimit: 60,
    };

    // 1. Explicitly free: no misleading "uses Manut's daily cap" wording; shows message count and Free tier tag.
    const freeHtml = drawView({
      connections: {
        gemini: {
          id: "gemini",
          provider: "gemini",
          label: "Google Gemini",
          freeTier: true,
          keyTier: "free",
          addedAt: "2026-12-28T00:00:00Z",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
      },
      usage: {
        gemini: {
          ...baseUsage,
          freeTier: true,
          keyTier: "free",
          effectiveDailyCapSatang: null,
        },
      },
    });
    const freeText = words(freeHtml);
    expect(freeHtml).toContain('data-testid="bai-free-gemini"');
    expect(freeHtml).not.toContain('data-testid="bai-unsure-gemini"');
    expect(freeText).toContain("Used in Manut: 4 messages today.");
    expect(freeText).toContain("Google Gemini does not report a daily limit for free keys.");
    expect(freeText).not.toContain("uses Manut's daily cap");

    // Legacy free record without `keyTier` also avoids the misleading daily-cap wording.
    const legacyFreeHtml = drawView({
      usage: {
        gemini: {
          ...baseUsage,
          freeTier: true,
          effectiveDailyCapSatang: null,
        },
      },
    });
    expect(words(legacyFreeHtml)).not.toContain("uses Manut's daily cap");

    // 2. "not_sure": shows Tier not sure tag, baht spend, and accurate Manut ฿50 daily cap wording.
    const unsureHtml = drawView({
      connections: {
        gemini: {
          id: "gemini",
          provider: "gemini",
          label: "Google Gemini",
          freeTier: false,
          keyTier: "not_sure",
          addedAt: "2026-12-28T00:00:00Z",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
      },
      usage: {
        gemini: {
          ...baseUsage,
          freeTier: false,
          keyTier: "not_sure",
          effectiveDailyCapSatang: 5000,
        },
      },
    });
    const unsureText = words(unsureHtml);
    expect(unsureHtml).toContain('data-testid="bai-unsure-gemini"');
    expect(unsureHtml).not.toContain('data-testid="bai-free-gemini"');
    expect(unsureText).toContain("Tier not sure");
    expect(unsureText).toContain("Used in Manut: ฿12 today, ฿12 this month.");
    expect(unsureText).toContain("Google Gemini does not report a spending limit for normal keys, so Follow key uses Manut's daily cap (฿50).");

    // 3. "paid": shows no free/unsure tag, baht spend, and accurate Manut ฿50 daily cap wording.
    const paidHtml = drawView({
      connections: {
        gemini: {
          id: "gemini",
          provider: "gemini",
          label: "Google Gemini",
          freeTier: false,
          keyTier: "paid",
          addedAt: "2026-12-28T00:00:00Z",
          limit: { mode: "follow_key" },
          tryout: null,
          kept: true,
        },
      },
      usage: {
        gemini: {
          ...baseUsage,
          freeTier: false,
          keyTier: "paid",
          effectiveDailyCapSatang: 5000,
        },
      },
    });
    const paidText = words(paidHtml);
    expect(paidHtml).not.toContain('data-testid="bai-free-gemini"');
    expect(paidHtml).not.toContain('data-testid="bai-unsure-gemini"');
    expect(paidText).toContain("Used in Manut: ฿12 today, ฿12 this month.");
    expect(paidText).toContain("Google Gemini does not report a spending limit for normal keys, so Follow key uses Manut's daily cap (฿50).");
  });
});
