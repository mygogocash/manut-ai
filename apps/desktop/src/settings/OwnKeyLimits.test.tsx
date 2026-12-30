// @vitest-environment jsdom
// Unit tests for U11 own-key baht cap integer parsing, static usage bar, and strict spend separation
// between service-paid spend and own-key spend (never added together).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, findProvider } from "@manut/model-catalog";
import { setLang } from "../i18n";
import { MAX_CAP_SATANG, type ConnectionUsageView } from "../runtime/ownKey";
import {
  formatSatangAsBahtInput,
  OwnKeyLimits,
  parseBahtToSatang,
  usageBarPercent,
} from "./OwnKeyLimits";
import { BuddyAiView, OwnKeySpendList } from "./BuddyAiPage";
import { KeyPasteGuard } from "../chat/keyBox/KeyPasteGuard";
import { askFreeGeminiPii, clearFreeGeminiPii, FreeGeminiPiiCard } from "../chat/keyBox/FreeGeminiPiiCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const words = (html: string) =>
  html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const openaiSpec = findProvider("openai", CATALOG)!;

function sampleUsage(overrides: Partial<ConnectionUsageView> = {}): ConnectionUsageView {
  return {
    id: "openai",
    provider: "openai",
    label: "OpenAI",
    freeTier: false,
    limit: { mode: "follow_key" },
    day: "2026-12-28",
    month: "2026-12",
    daySpentSatang: 2500,
    monthSpentSatang: 4200,
    dayMessages: 7,
    heldSatang: 0,
    effectiveDailyCapSatang: 5000,
    effectiveMonthlyCapSatang: null,
    effectiveDailyMessages: null,
    todayBumpSatang: 0,
    nearLimit: false,
    atLimit: false,
    providerLimit: { kind: "unsupported" },
    brakeUsed: 2,
    brakeLimit: 60,
    ...overrides,
  };
}

let el: HTMLDivElement;
let root: Root;

beforeEach(() => {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  setLang("en");
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  el.remove();
  setLang("en");
});

describe("parseBahtToSatang & formatSatangAsBahtInput (integer-only baht math)", () => {
  it("converts whole, decimal, grouped, and currency-prefixed baht strings to exact integer satang without float drift", () => {
    expect(parseBahtToSatang("")).toBeUndefined();
    expect(parseBahtToSatang("   ")).toBeUndefined();
    expect(parseBahtToSatang("0")).toBe(0);
    expect(parseBahtToSatang("0.00")).toBe(0);
    expect(parseBahtToSatang("0.10")).toBe(10);
    expect(parseBahtToSatang("0.29")).toBe(29);
    expect(parseBahtToSatang("19.99")).toBe(1999);
    expect(parseBahtToSatang("15.5")).toBe(1550);
    expect(parseBahtToSatang("50")).toBe(5000);
    expect(parseBahtToSatang("50.00")).toBe(5000);
    expect(parseBahtToSatang("1,000.25")).toBe(100025);
    expect(parseBahtToSatang("฿ 50.00")).toBe(5000);
    expect(parseBahtToSatang("10000000")).toBe(MAX_CAP_SATANG);
  });

  it("rejects negative numbers, more than 2 decimals, trailing dots, bad grouping, non-digits, and amounts above MAX_CAP_SATANG", () => {
    expect(parseBahtToSatang("-1")).toBeNull();
    expect(parseBahtToSatang("1.234")).toBeNull();
    expect(parseBahtToSatang("10.")).toBeNull();
    expect(parseBahtToSatang(".50")).toBeNull();
    expect(parseBahtToSatang("1,23")).toBeNull();
    expect(parseBahtToSatang("1e2")).toBeNull();
    expect(parseBahtToSatang("฿")).toBeNull();
    expect(parseBahtToSatang("abc")).toBeNull();
    expect(parseBahtToSatang("10000000.01")).toBeNull();
  });

  it("formats whole integer satang back to two-decimal baht strings and clamps progress percentages", () => {
    expect(formatSatangAsBahtInput(0)).toBe("0.00");
    expect(formatSatangAsBahtInput(5)).toBe("0.05");
    expect(formatSatangAsBahtInput(1550)).toBe("15.50");
    expect(formatSatangAsBahtInput(5000)).toBe("50.00");
    expect(formatSatangAsBahtInput(-1)).toBe("");

    expect(usageBarPercent(0, 5000)).toBe(0);
    expect(usageBarPercent(2500, 5000)).toBe(50);
    expect(usageBarPercent(4200, 5000)).toBe(84);
    expect(usageBarPercent(7500, 5000)).toBe(100);
  });
});

describe("OwnKeyLimits baht cap controls & static usage bar", () => {
  it("submits exact integer satang from baht inputs and rejects >2 decimal inputs", async () => {
    const onSaveLimit = vi.fn();
    await act(async () => {
      root.render(
        <OwnKeyLimits
          spec={openaiSpec}
          usage={sampleUsage({ limit: { mode: "custom", dailySatang: 1550, monthlySatang: 100025 } })}
          busy={false}
          onSaveLimit={onSaveLimit}
        />,
      );
    });

    const dayInput = el.querySelector<HTMLInputElement>('[data-testid="bai-limit-day-openai"]')!;
    const monthInput = el.querySelector<HTMLInputElement>('[data-testid="bai-limit-month-openai"]')!;
    expect(dayInput.value).toBe("15.50");
    expect(monthInput.value).toBe("1000.25");

    const bar = el.querySelector('[data-testid="bai-limit-bar-openai"]');
    expect(bar?.getAttribute("role")).toBe("progressbar");
    expect(bar?.getAttribute("aria-valuenow")).toBe("2500");
    expect(bar?.getAttribute("aria-valuemax")).toBe("5000");

    // Change daily cap to "19.99" and monthly cap to "250.5" -> exact integer satang 1999 & 25050.
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(dayInput, "19.99");
      dayInput.dispatchEvent(new Event("input", { bubbles: true }));
      setValue.call(monthInput, "250.5");
      monthInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="bai-limit-save-openai"]')?.click();
    });
    expect(onSaveLimit).toHaveBeenCalledWith({
      mode: "custom",
      dailySatang: 1999,
      monthlySatang: 25050,
    });

    // Rejects three-decimal input without calling onSaveLimit.
    onSaveLimit.mockClear();
    await act(async () => {
      setValue.call(dayInput, "12.345");
      dayInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="bai-limit-save-openai"]')?.click();
    });
    expect(onSaveLimit).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="bai-limit-err-openai"]')?.textContent).toContain("up to two decimals");
  });
});

describe("OwnKeySpendList strict separation from service-paid spend", () => {
  it("lists own-key spend separately with never-summed note and never adds service-paid spend into it", () => {
    const html = renderToString(
      <BuddyAiView
        choice={{ runtime: "own", provider: "openai" }}
        hostedOn={true}
        hostedUse={{
          allowanceSatang: 5000,
          spentSatang: 300,
          byFeature: [{ feature: "manut_chat", spentSatang: 300 }],
          byMember: [{ member: "manut", spentSatang: 300 }],
        }}
        kept={{ openai: true, anthropic: false }}
        usage={{
          openai: sampleUsage({ daySpentSatang: 1200, monthSpentSatang: 4200 }),
        }}
        notes={{}}
        busy={null}
        onRuntime={() => {}}
        onProvider={() => {}}
        onTest={() => {}}
        onRemove={() => {}}
        onGetKey={() => {}}
        onSaveLimit={() => {}}
      />,
    );
    const text = words(html);
    expect(html).toContain('data-testid="bai-spend-section"');
    expect(html).toContain('data-testid="bai-spend-by-key"');
    expect(text).toContain("OpenAI: ฿42 this month (฿12 today)");
    expect(text).toContain("Manut: ฿3");
    expect(text).toContain("Counted separately from Manut AI's service spend and never added together.");
    // Service-paid (฿3) and own-key (฿42 / ฿12) must NEVER be summed to ฿45 or ฿15.
    expect(text).not.toContain("฿45");
    expect(text).not.toContain("฿15");
  });

  it("shows unread wording rather than zero when the own-key usage ledger could not be read", () => {
    const html = renderToString(
      <OwnKeySpendList kept={{ openai: true }} usage={{}} usageError={true} />,
    );
    const text = words(html);
    expect(html).toContain('data-state="unknown"');
    expect(text).toContain("Could not read your own-key usage right now.");
    expect(text).not.toContain("฿0");
    expect(text).not.toContain("No own-key spend recorded");
  });
});

describe("U11 approval-style chat guard cards", () => {
  it("KeyPasteGuard renders masked preview and where-keys-belong facts above action buttons", async () => {
    await act(async () => {
      root.render(
        <KeyPasteGuard
          maskedText="check this ••••"
          onInsertHidden={() => {}}
          onDismiss={() => {}}
          onOpenKeyBox={() => {}}
        />,
      );
    });
    const card = el.querySelector('[data-testid="chat-paste-key-guard"]');
    expect(card?.getAttribute("role")).toBe("alert");
    expect(el.querySelector('[data-testid="paste-guard-preview"]')?.textContent).toBe("check this ••••");
    expect(card?.textContent).toContain("What would go");
    expect(card?.textContent).toContain("Where keys belong");
  });

  it("FreeGeminiPiiCard renders what-would-go and sent-to facts above Cancel and Send anyway", async () => {
    clearFreeGeminiPii();
    await act(async () => {
      root.render(<FreeGeminiPiiCard chatKey="u11-pii" />);
    });
    let decided: boolean | null = null;
    await act(async () => {
      void askFreeGeminiPii("u11-pii", ["phone"]).then((ok) => {
        decided = ok;
      });
    });
    const card = el.querySelector('[data-testid="free-gemini-pii-guard"]');
    expect(card?.getAttribute("role")).toBe("alert");
    expect(card?.textContent).toContain("What would go");
    expect(card?.textContent).toContain("Sent to");
    expect(el.querySelector('[data-testid="free-gemini-pii-to"]')?.textContent).toContain("Google Gemini (free tier)");
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="free-gemini-pii-cancel"]')?.click();
    });
    expect(decided).toBe(false);
    clearFreeGeminiPii();
  });
});
