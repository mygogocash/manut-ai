// Open-lane Simple / Developer switch tests (UX G05 #1113): inline segmented switch with Mac user account scope,
// narrow overflow menu keyboard navigation and focus restoration, blocked unsafe transitions with plain-language
// reasons, localStorage error recovery with retry, and all four locales.
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { CODE_VIEW_KEY, codeView, resetCodeView, setCodeView } from "./codeView";
import { LaneViewSwitch } from "./CodeViewSwitch";
import { resetLaneViewHolds, setLaneFileActionHold, setLaneReviewHold } from "./laneViewHold";

let saved: Map<string, string>;
let refuseWrites = false;

function mount(node: React.ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(node));
  return {
    host,
    rerender(next: React.ReactElement) {
      act(() => root.render(next));
    },
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

function key(el: HTMLElement, k: string) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
}

function click(el: HTMLElement) {
  act(() => {
    el.click();
  });
}

beforeEach(() => {
  saved = new Map([[CODE_VIEW_KEY, "owner"]]);
  refuseWrites = false;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refuseWrites) throw new Error("QuotaExceededError");
      saved.set(k, v);
    },
    removeItem: (k: string) => void saved.delete(k),
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setLang("en");
  resetCodeView();
  resetLaneViewHolds();
});

afterEach(() => {
  vi.unstubAllGlobals();
  setLang("en");
  resetCodeView();
  resetLaneViewHolds();
});

describe("LaneViewSwitch in an open lane", () => {
  it("explains the Mac user account scope and switches both ways with keyboard and pointer while keeping focus", () => {
    const view = mount(<LaneViewSwitch laneId="l1" chatKey="agent:l1" laneDir="/lane/a" />);
    try {
      const simple = view.host.querySelector<HTMLButtonElement>('[data-testid="code-view-simple"]')!;
      const developer = view.host.querySelector<HTMLButtonElement>('[data-testid="code-view-developer"]')!;
      expect(simple.getAttribute("aria-checked")).toBe("true");
      expect(simple.title).toContain("this Mac user account");
      expect(developer.title).toContain("this Mac user account");
      expect(simple.getAttribute("aria-describedby")).toBe("code-view-scope");
      expect(view.host.querySelector("#code-view-scope")?.textContent).toBe(t("lane.viewSwitch.scope"));

      // Keyboard round trip: ArrowRight to Developer, ArrowLeft back to Simple, preserving focus on the chosen option.
      act(() => simple.focus());
      key(simple, "ArrowRight");
      expect(codeView()).toBe("developer");
      expect(developer.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(developer);
      expect(view.host.querySelector('[data-testid="lane-view-live"]')?.textContent).toBe(t("lane.viewSwitch.switchedDeveloper"));

      key(developer, "ArrowLeft");
      expect(codeView()).toBe("owner");
      expect(simple.getAttribute("aria-checked")).toBe("true");
      expect(document.activeElement).toBe(simple);
      expect(view.host.querySelector('[data-testid="lane-view-live"]')?.textContent).toBe(t("lane.viewSwitch.switchedSimple"));

      // Pointer switch keeps focus when focused.
      act(() => developer.focus());
      click(developer);
      expect(codeView()).toBe("developer");
      expect(document.activeElement).toBe(developer);
    } finally {
      view.unmount();
    }
  });

  it("supports keyboard-only operation of the narrow overflow menu, restores focus on Escape and pick, and shows scope", () => {
    const view = mount(<LaneViewSwitch laneId="l1" chatKey="agent:l1" laneDir="/lane/a" />);
    try {
      const trigger = view.host.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow"]')!;
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      act(() => trigger.focus());

      // Open with Enter; focus lands on the currently checked option (Simple).
      key(trigger, "Enter");
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      const menu = view.host.querySelector<HTMLElement>('[data-testid="lane-view-overflow-menu"]')!;
      expect(menu).not.toBeNull();
      expect(menu.querySelector('[data-testid="lane-view-overflow-scope"]')?.textContent).toBe(t("lane.viewSwitch.scope"));

      const simpleItem = menu.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-simple"]')!;
      expect(document.activeElement).toBe(simpleItem);

      // Escape closes the menu and returns focus to the trigger without changing view.
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(trigger);
      expect(codeView()).toBe("owner");

      // Reopen with ArrowDown, move to Developer with ArrowDown, activate, and verify focus returns to trigger.
      key(trigger, "ArrowDown");
      const menu2 = view.host.querySelector<HTMLElement>('[data-testid="lane-view-overflow-menu"]')!;
      const devItem2 = menu2.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-developer"]')!;
      key(menu2.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-simple"]')!, "ArrowDown");
      expect(document.activeElement).toBe(devItem2);
      click(devItem2);
      expect(codeView()).toBe("developer");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(trigger);
      expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
    } finally {
      view.unmount();
    }
  });

  it("blocks unsafe transitions with a plain-language reason in both inline and overflow switches, then unblocks cleanly", () => {
    setCodeView("developer");
    const view = mount(<LaneViewSwitch laneId="l1" chatKey="agent:l1" laneDir="/lane/a" />);
    try {
      act(() => setLaneFileActionHold("/lane/a", true));
      const simple = view.host.querySelector<HTMLButtonElement>('[data-testid="code-view-simple"]')!;
      const developer = view.host.querySelector<HTMLButtonElement>('[data-testid="code-view-developer"]')!;
      expect(simple.getAttribute("aria-disabled")).toBe("true");
      expect(simple.title).toBe(t("lane.viewSwitch.holdFileAction"));

      // Clicking or arrowing while held leaves view unchanged and announces the reason.
      click(simple);
      expect(codeView()).toBe("developer");
      expect(view.host.querySelector('[data-testid="lane-view-live"]')?.textContent).toBe(t("lane.viewSwitch.holdFileAction"));

      key(developer, "ArrowLeft");
      expect(codeView()).toBe("developer");

      // Overflow menu shows the hold reason and refuses selection.
      const trigger = view.host.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow"]')!;
      click(trigger);
      const holdNote = view.host.querySelector('[data-testid="lane-view-overflow-hold"]');
      expect(holdNote?.textContent).toBe(t("lane.viewSwitch.holdFileAction"));
      click(view.host.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-simple"]')!);
      expect(codeView()).toBe("developer");

      // Clearing the hold unlocks switching immediately.
      act(() => setLaneFileActionHold("/lane/a", false));
      expect(simple.getAttribute("aria-disabled")).toBeNull();
      click(simple);
      expect(codeView()).toBe("owner");

      // Review hold also blocks switching from Simple -> Developer.
      act(() => setLaneReviewHold("agent:l1", true));
      expect(developer.getAttribute("aria-disabled")).toBe("true");
      expect(developer.title).toBe(t("lane.viewSwitch.holdReview"));
      click(developer);
      expect(codeView()).toBe("owner");
    } finally {
      view.unmount();
    }
  });

  it("recovers when localStorage refuses to save the preference, exposes failure context, and restores focus on inline and overflow retry", () => {
    const view = mount(<LaneViewSwitch laneId="l1" chatKey="agent:l1" laneDir="/lane/a" />);
    try {
      refuseWrites = true;
      const developer = view.host.querySelector<HTMLButtonElement>('[data-testid="code-view-developer"]')!;
      click(developer);
      // View switches for this run, error recovery control appears with accessible failure context, and live region reports the failure.
      expect(codeView()).toBe("developer");
      expect(saved.get(CODE_VIEW_KEY)).toBe("owner");
      expect(view.host.querySelector('[data-testid="lane-view-live"]')?.textContent).toBe(t("lane.viewSwitch.saveFailed"));
      const retry = view.host.querySelector<HTMLButtonElement>('[data-testid="lane-view-retry"]')!;
      expect(retry).not.toBeNull();
      const descId = retry.getAttribute("aria-describedby");
      expect(descId).toBeTruthy();
      expect(view.host.querySelector(`#${CSS.escape(descId!)}`)?.textContent).toBe(t("lane.viewSwitch.saveFailed"));

      // Storage recovers and clicking focused inline Retry persists the preference, clears the error control, and moves focus to the checked inline radio.
      act(() => retry.focus());
      expect(document.activeElement).toBe(retry);
      refuseWrites = false;
      click(retry);
      expect(saved.get(CODE_VIEW_KEY)).toBe("developer");
      expect(view.host.querySelector('[data-testid="lane-view-unkept"]')).toBeNull();
      expect(view.host.querySelector('[data-testid="lane-view-live"]')?.textContent).toBe(t("lane.viewSwitch.saved"));
      expect(document.activeElement).toBe(developer);

      // Now trigger a save failure switching back to Simple and verify keyboard-only navigation and focus return for overflow Retry.
      refuseWrites = true;
      const simple = view.host.querySelector<HTMLButtonElement>('[data-testid="code-view-simple"]')!;
      click(simple);
      expect(codeView()).toBe("owner");
      expect(saved.get(CODE_VIEW_KEY)).toBe("developer");

      const trigger = view.host.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow"]')!;
      act(() => trigger.focus());
      key(trigger, "ArrowDown");
      const menu = view.host.querySelector<HTMLElement>('[data-testid="lane-view-overflow-menu"]')!;
      const simpleItem = menu.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-simple"]')!;
      const devItem = menu.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-developer"]')!;
      const overflowRetry = menu.querySelector<HTMLButtonElement>('[data-testid="lane-view-overflow-retry"]')!;
      expect(overflowRetry.getAttribute("role")).toBe("menuitem");
      expect(overflowRetry.tabIndex).toBe(-1);

      // ArrowDown walks Simple -> Developer -> Retry without closing the menu.
      expect(document.activeElement).toBe(simpleItem);
      key(simpleItem, "ArrowDown");
      expect(document.activeElement).toBe(devItem);
      key(devItem, "ArrowDown");
      expect(document.activeElement).toBe(overflowRetry);

      // Failed overflow retry keeps menu open and focus on Retry.
      click(overflowRetry);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(overflowRetry);

      // Successful overflow retry persists preference, closes menu, and restores focus to trigger.
      refuseWrites = false;
      click(overflowRetry);
      expect(saved.get(CODE_VIEW_KEY)).toBe("owner");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(trigger);
      expect(view.host.querySelector('[data-testid="lane-view-live"]')?.textContent).toBe(t("lane.viewSwitch.saved"));
    } finally {
      view.unmount();
    }
  });

  it("renders distinct localized copy in all four supported locales", () => {
    const scopes = LANGS.map((lang) => {
      setLang(lang);
      const view = mount(<LaneViewSwitch laneId="l1" chatKey="agent:l1" laneDir="/lane/a" />);
      try {
        const scope = view.host.querySelector("#code-view-scope")?.textContent ?? "";
        const overflowLabel = view.host.querySelector('[data-testid="lane-view-overflow"]')?.getAttribute("aria-label") ?? "";
        expect(scope, lang).toBeTruthy();
        expect(overflowLabel, lang).toBeTruthy();
        return `${scope}|${overflowLabel}`;
      } finally {
        view.unmount();
      }
    });
    expect(new Set(scopes).size).toBe(LANGS.length);
  });
});
