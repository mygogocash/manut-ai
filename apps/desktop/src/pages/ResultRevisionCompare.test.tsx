// Component tests for ResultRevisionCompare (UX D01, #1158).
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { MadeItem } from "../runtime/made";
import { ResultRevisionCompare } from "./ResultRevisionCompare";
import { applyRevisionResponse, createInitialRevisionThread } from "./resultRevisions";

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);

const ITEM: MadeItem = {
  id: "price-list:0",
  kind: "sheet",
  title: "Design packages",
  who: "ton",
  at: Math.floor(NOW / 1000) - 600,
  status: "draft",
  body: { format: "text", text: "Logo: 18,500" },
  chat: { bot: "ton", job: "price-list" },
};

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(node);
  });
  return host;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLang("en");
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  host?.remove();
  host = null;
});

describe("ResultRevisionCompare (#1158)", () => {
  it("renders versions, compare panel, review history, and boundary note, and triggers request/accept callbacks", () => {
    const t0 = createInitialRevisionThread("shop-a", ITEM, "Ton", { nowMs: NOW });
    const v2 = applyRevisionResponse(t0, {
      shopId: "shop-a",
      rev: 2,
      summary: "Added turnaround days",
      previewText: "Logo: 18,500 (5 days)",
      author: "Ton",
      at: NOW + 1000,
    });
    const onRequestChange = vi.fn();
    const onAccept = vi.fn();
    const onOpenCompare = vi.fn();
    const onCloseCompare = vi.fn();
    const onReturnSource = vi.fn();

    const el = mount(
      <ResultRevisionCompare
        thread={v2.state}
        nowMs={NOW + 2000}
        authorized
        comparePair={{ leftRev: 1, rightRev: 2 }}
        onRequestChange={onRequestChange}
        onAccept={onAccept}
        onOpenCompare={onOpenCompare}
        onCloseCompare={onCloseCompare}
        onReturnSource={onReturnSource}
      />,
    );

    expect(el.querySelector('[data-testid="made-rev-pill-1"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="made-rev-pill-2"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="made-rev-compare"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="made-rev-boundary"]')?.textContent).toContain("never shares, publishes, or turns on a routine");

    // Accept v2 from compare bar passes targetRev=2 and seenLatestRev=2.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="made-rev-compare-accept"]')?.click();
    });
    expect(onAccept).toHaveBeenCalledWith(2, 2);

    // Open change request form and submit a change.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="made-rev-request-btn"]')?.click();
    });
    const textarea = el.querySelector<HTMLTextAreaElement>('[data-testid="made-rev-input"]');
    expect(textarea).not.toBeNull();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(textarea, "Shorten intro");
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      el.querySelector<HTMLFormElement>('[data-testid="made-rev-form"]')?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(onRequestChange).toHaveBeenCalledWith("Shorten intro");

    // Toggle review history list.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="made-rev-history-toggle"]')?.click();
    });
    expect(el.querySelector('[data-testid="made-rev-history"]')?.querySelectorAll("li").length).toBeGreaterThanOrEqual(2);
  });

  it("explains restricted or unavailable sources without rendering restricted content and gates write controls fail-closed", () => {
    const t0 = createInitialRevisionThread("shop-a", ITEM, "Ton", { nowMs: NOW });
    const v2 = applyRevisionResponse(t0, {
      shopId: "shop-a",
      rev: 2,
      summary: "Unaccepted v2 draft",
      previewText: "Logo: 18,500 (5 days)",
      author: "Ton",
      at: NOW + 10,
    });
    const onRequestChange = vi.fn();
    const onAccept = vi.fn();
    const el = mount(
      <ResultRevisionCompare
        thread={v2.state}
        nowMs={NOW + 1000}
        authorized={false}
        comparePair={{ leftRev: 1, rightRev: 2 }}
        onRequestChange={onRequestChange}
        onAccept={onAccept}
        onOpenCompare={() => {}}
        onCloseCompare={() => {}}
        onReturnSource={() => {}}
      />,
    );

    expect(el.querySelector('[data-testid="made-rev-return-btn"]')).toBeNull();
    const gap = el.querySelector('[data-testid="made-rev-source-gap"]');
    expect(gap?.getAttribute("data-status")).toBe("restricted");
    expect(gap?.textContent).toContain("restricted");
    // Unaccepted draft with authorized=false: both Request change and Accept are disabled, and compare-accept is hidden.
    const acceptBtn = el.querySelector<HTMLButtonElement>('[data-testid="made-rev-accept-btn"]');
    const reqBtn = el.querySelector<HTMLButtonElement>('[data-testid="made-rev-request-btn"]');
    expect(acceptBtn?.disabled).toBe(true);
    expect(reqBtn?.disabled).toBe(true);
    expect(el.querySelector('[data-testid="made-rev-compare-accept"]')).toBeNull();

    act(() => {
      acceptBtn?.click();
      reqBtn?.click();
    });
    expect(onAccept).not.toHaveBeenCalled();
    expect(onRequestChange).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="made-rev-form"]')).toBeNull();
  });
});
