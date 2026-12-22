// Component tests for MenuPriceReview (UX D02, #1159).
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { MenuPriceReview } from "./MenuPriceReview";
import { bumpMenuSourceVersion, createSyntheticMenuReviewState, SYNTHETIC_SOURCE_V1 } from "./menuPriceCheck";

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

describe("MenuPriceReview (#1159)", () => {
  it("renders all five rows in deterministic DOM order with satang totals and restores focus to the exact row on return", () => {
    const state = createSyntheticMenuReviewState("shop-a");
    const el = mount(<MenuPriceReview state={state} authorized />);

    const rows = [...el.querySelectorAll<HTMLLIElement>('[data-testid="mpr-row"]')];
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.getAttribute("data-order"))).toEqual(["0", "1", "2", "3", "4"]);
    expect(rows.map((r) => r.getAttribute("data-status"))).toEqual([
      "unchanged",
      "changed",
      "changed",
      "unchanged",
      "unresolved",
    ]);

    // Visible totals match fixture satang sums (฿310.50 -> ฿396, +฿15.50).
    const totalsText = el.querySelector('[data-testid="mpr-totals"]')?.textContent ?? "";
    expect(totalsText).toContain("฿310.50");
    expect(totalsText).toContain("฿396");
    expect(totalsText).toContain("+฿15.50");

    // Fractional baht displayed cleanly in row 2 and row 3.
    expect(rows[1]?.textContent).toContain("฿55.50");
    expect(rows[1]?.textContent).toContain("฿60.50");
    expect(rows[2]?.textContent).toContain("฿105.50");

    // Unresolved row 5 cannot be marked checked.
    const row5Verify = rows[4]?.querySelector<HTMLButtonElement>('[data-testid="mpr-verify-btn"]');
    expect(row5Verify?.disabled).toBe(true);

    // Open source on row 2, verify original source value shown, click Return to row -> focus returns to row 2's button.
    const row2OpenBtn = rows[1]?.querySelector<HTMLButtonElement>('[data-testid="mpr-open-source"]');
    act(() => {
      row2OpenBtn?.click();
    });
    const drawer = el.querySelector('[data-testid="mpr-source-drawer"]');
    expect(drawer?.getAttribute("data-row-id")).toBe("menu-2");
    expect(el.querySelector('[data-testid="mpr-source-value"]')?.textContent).toContain("฿55.50");

    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="mpr-return-row"]')?.click();
    });
    expect(el.querySelector('[data-testid="mpr-source-drawer"]')).toBeNull();
    expect(document.activeElement).toBe(row2OpenBtn);
  });

  it("shows invalidated evidence with prior authorized source on version bump and hides details on permission loss", () => {
    const initial = createSyntheticMenuReviewState("shop-a");
    const bumped = bumpMenuSourceVersion(initial, {
      nextSourceVersion: 2,
      nextSourceRows: SYNTHETIC_SOURCE_V1.map((s) => ({ ...s, sourceVersion: 2 })),
      authorized: true,
    });

    const el = mount(<MenuPriceReview state={bumped} authorized />);
    const row2Btn = el.querySelectorAll<HTMLButtonElement>('[data-testid="mpr-open-source"]')[1];
    act(() => {
      row2Btn?.click();
    });
    expect(el.querySelector('[data-testid="mpr-evidence-invalidated"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="mpr-prior-source"]')?.textContent).toContain("฿55.50");

    // Permission loss hides source evidence and disables every Mark checked button.
    act(() => {
      root!.render(<MenuPriceReview state={bumped} authorized={false} />);
    });
    expect(el.querySelector('[data-testid="mpr-source-restricted"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="mpr-source-value"]')).toBeNull();
    expect(el.querySelector('[data-testid="mpr-prior-source"]')).toBeNull();
    const allVerifyBtns = [...el.querySelectorAll<HTMLButtonElement>('[data-testid="mpr-verify-btn"]')];
    expect(allVerifyBtns.every((b) => b.disabled)).toBe(true);
  });
});
