// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { PlanPageView } from "./PlanPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PlanPageView", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setLang("en");
  });

  it("shows workspace mode and team count with zero invented prices and links to Manut's AI", () => {
    const onOpenAi = vi.fn();
    act(() => {
      root.render(
        <PlanPageView
          workspaceName="Northlight Studio"
          mode="practice"
          memberCount={3}
          onOpenAi={onOpenAi}
        />,
      );
    });

    const text = host.textContent ?? "";
    expect(text).toContain("Northlight Studio");
    expect(text).toContain("3 members");
    expect(text).toContain("Paid plans are not on sale yet");
    expect(text).toContain("Nothing bills automatically.");
    // Never invent prices or currency amounts.
    expect(text).not.toMatch(/฿|\$|USD|THB|\/\s*mo|per month/i);

    const openAi = host.querySelector<HTMLButtonElement>('[data-testid="plan-open-ai"]')!;
    act(() => openAi.click());
    expect(onOpenAi).toHaveBeenCalledTimes(1);
  });

  it("renders cleanly in all five locales without Buddy or Thai polite particles", () => {
    for (const lang of LANGS) {
      setLang(lang);
      act(() => {
        root.render(
          <PlanPageView
            workspaceName="Northlight Studio"
            mode="connected"
            memberCount={1}
            onOpenAi={() => {}}
          />,
        );
      });
      const text = host.textContent ?? "";
      expect(text, lang).toContain(t("set.plan.notOnSaleTitle"));
      expect(text, lang).toContain(t("set.plan.members1"));
      expect(text, lang).not.toMatch(/buddy/i);
      expect(text, lang).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
    }
  });
});
