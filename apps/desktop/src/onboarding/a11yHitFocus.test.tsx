// @vitest-environment jsdom
// Accessibility regressions for UX G07 (#1115):
// - Touch hover hygiene and 44px non-overlapping hit targets across first-run, composer, and review sheets
// - Keyboard focus return when dismissing folder chips or file attachment chips via button activation in Composer
// - Single polite live announcement on NeedsPage across initial failure, retry failure, and empty recovery
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCss, splitSelectors } from "../../../../packages/ui-kit/test/cssRules";
import { clearDrafts } from "../app/drafts";
import { resetDraftShop } from "../app/draftScope";
import { setLang } from "../i18n";
import type { Bot } from "../lib/protocol";
import { Composer } from "../chat/parts/Composer";
import { NeedsView } from "../pages/NeedsPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SRC = resolve(import.meta.dirname, "..");
const readCss = (rel: string) => readFileSync(resolve(SRC, rel), "utf8");
const isHoverMedia = (at: string[]) => at.some((a) => /^@media\s*\(\s*hover\s*:\s*hover\s*\)$/i.test(a));

function hoverProblems(css: string): { ungated: string[]; trapped: string[] } {
  const ungated: string[] = [];
  const trapped: string[] = [];
  for (const r of parseCss(css)) {
    const inHover = isHoverMedia(r.at);
    for (const sel of splitSelectors(r.selector)) {
      const hasHover = /:hover(?![\w-])/.test(sel);
      if (hasHover && !inHover) ungated.push(sel);
      if (!hasHover && inHover) trapped.push(sel);
    }
  }
  return { ungated, trapped };
}

const selectorsSetting = (css: string, prop: string, value: string) =>
  parseCss(css)
    .filter((r) => r.decls.some((d) => d.prop === prop && d.value === value))
    .map((r) => r.selector)
    .join(",");

describe("UX G07 stylesheet hit targets, Thai line-height, focus rings and touch hover hygiene", () => {
  for (const rel of [
    "onboarding/onboarding.css",
    "onboarding/firstRunAsk.css",
    "onboarding/firstrun.css",
    "chat/parts/attach.css",
    "pages/needs.css",
  ] as const) {
    it(`gates every :hover selector inside @media (hover: hover) in ${rel}`, () => {
      const css = readCss(rel);
      expect(hoverProblems(css)).toEqual({ ungated: [], trapped: [] });
    });
  }

  it("gives first-run chips, buttons, links and radios 44px non-overlapping hit areas and Thai-safe line-height", () => {
    const onb = readCss("onboarding/onboarding.css");
    expect(selectorsSetting(onb, "gap", "8px")).toContain(".frun .fchips");
    expect(selectorsSetting(onb, "gap", "8px")).toContain(".frun .langs");
    expect(selectorsSetting(onb, "min-height", "36px")).toContain(".frun .fchip");
    expect(selectorsSetting(onb, "min-height", "36px")).toContain(".frun .btn");
    expect(selectorsSetting(onb, "min-height", "36px")).toContain(".frun .lk");
    expect(selectorsSetting(onb, "min-height", "44px")).toContain(".frun .rad");
    expect(selectorsSetting(onb, "inset", "-4px 0")).toContain(".frun .fchip::after");
    expect(selectorsSetting(onb, "inset", "-4px 0")).toContain(".frun .btn::after");
    expect(selectorsSetting(onb, "inset", "-4px 0")).toContain(".frun .lk::after");
    expect(selectorsSetting(onb, "line-height", "1.4")).toContain(".frun .fchip");

    const ask = readCss("onboarding/firstRunAsk.css");
    expect(selectorsSetting(ask, "gap", "8px")).toContain(".fra-chips");
    expect(selectorsSetting(ask, "min-height", "36px")).toContain(".fra-chip");
    expect(selectorsSetting(ask, "min-height", "36px")).toContain(".fra-skip");
    expect(selectorsSetting(ask, "min-height", "36px")).toContain(".fra-save");
    expect(selectorsSetting(ask, "min-height", "44px")).toContain(".fra-starter");
    expect(selectorsSetting(ask, "inset", "-4px 0")).toContain(".fra-chip::after");
    expect(selectorsSetting(ask, "inset", "-4px 0")).toContain(".fra-skip::after");
    expect(selectorsSetting(ask, "inset", "-4px 0")).toContain(".fra-save::after");
    expect(selectorsSetting(ask, "line-height", "1.4")).toContain(".fra-chip");
  });

  it("gives composer controls 44x44px non-overlapping targets and visible focus rings", () => {
    const attach = readCss("chat/parts/attach.css");
    expect(selectorsSetting(attach, "inset", "-5px")).toContain(".att-plus::after");
    expect(selectorsSetting(attach, "min-height", "44px")).toContain(".att-row");
    expect(selectorsSetting(attach, "outline", "2px solid var(--focus)")).toContain(".att-row:focus-visible");
    expect(selectorsSetting(attach, "width", "28px")).toContain(".att-x");
    expect(selectorsSetting(attach, "height", "28px")).toContain(".att-x");
    expect(selectorsSetting(attach, "inset", "-8px")).toContain(".att-x::after");
    expect(selectorsSetting(attach, "gap", "8px")).toContain(".att-chips");
    expect(selectorsSetting(attach, "min-height", "36px")).toContain(".att-chip");

    const chat = readCss("chat/chat.css");
    expect(selectorsSetting(chat, "gap", "10px")).toContain(".composer-row");
    expect(selectorsSetting(chat, "inset", "-5px")).toContain(".send::after");
    expect(selectorsSetting(chat, "inset", "-8px")).toContain(".reply-chip .rc-x::after");
    expect(selectorsSetting(chat, "inset", "-8px")).toContain(".reply-dest-chip .rc-x::after");
    expect(selectorsSetting(chat, "outline", "2px solid var(--focus)")).toContain(".composer:has(");
  });

  it("keeps NeedsPage headers wrappable and action buttons at 44px with forced-colors support", () => {
    const needs = readCss("pages/needs.css");
    expect(selectorsSetting(needs, "flex-wrap", "wrap")).toContain(".mpage .need-h");
    expect(selectorsSetting(needs, "min-height", "36px")).toContain(".mpage .need-acts .btn");
    expect(selectorsSetting(needs, "inset", "-4px 0")).toContain(".mpage .need-acts .btn::after");
    expect(selectorsSetting(needs, "line-height", "1.4")).toContain(".mpage .need-acts .btn");
    const forced = parseCss(needs).filter((r) => r.at.some((a) => /forced-colors\s*:\s*active/i.test(a)));
    expect(forced.length).toBeGreaterThan(0);
  });
});

const bot: Bot = {
  name: "buddy",
  display_name: "Manut",
  is_default: false,
  model: "",
  provider: "",
  description: "",
  status: "online",
  running: false,
};

describe("Composer keyboard focus return on chip dismissal (UX G07)", () => {
  let host: HTMLDivElement;
  let root: Root;

  const draw = (props: Partial<ComponentProps<typeof Composer>> = {}) =>
    act(async () => {
      root.render(
        <Composer
          bot={bot}
          running={false}
          offline={false}
          onSend={() => undefined}
          onStop={() => undefined}
          {...props}
        />,
      );
    });

  beforeEach(() => {
    setLang("en");
    clearDrafts();
    resetDraftShop();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    clearDrafts();
    resetDraftShop();
  });

  it("moves focus to the neighbouring file chip or back to the composer when activating remove", async () => {
    await draw({ onSendFiles: async () => undefined });
    const input = host.querySelector<HTMLInputElement>('[data-testid="attach-file-input"]')!;
    const f1 = new File(["one"], "first.txt", { type: "text/plain", lastModified: 1 });
    const f2 = new File(["two"], "second.txt", { type: "text/plain", lastModified: 2 });
    Object.defineProperty(input, "files", { value: [f1, f2], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const removes = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="attach-remove"]')];
    expect(removes).toHaveLength(2);
    removes[0]!.focus();
    await act(async () => {
      removes[0]!.click();
    });
    const remaining = host.querySelector<HTMLButtonElement>('[data-testid="attach-remove"]')!;
    expect(remaining).not.toBeNull();
    expect(document.activeElement).toBe(remaining);

    await act(async () => {
      remaining.click();
    });
    expect(host.querySelector('[data-testid="attach-remove"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
  });

  it("returns focus to the neighbouring folder chip or composer when removing a folder chip", async () => {
    let pickIndex = 0;
    const picked = ["/tmp/alpha-shop", "/tmp/beta-shop"];
    await draw({
      onFolder: async () => picked[pickIndex++] ?? null,
    });
    const addOne = async () => {
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="attach"]')!.click();
      });
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="attach-folder"]')!.click();
      });
    };
    await addOne();
    await addOne();

    const removes = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="folder-remove"]')];
    expect(removes).toHaveLength(2);
    removes[0]!.focus();
    await act(async () => {
      removes[0]!.click();
    });
    const remaining = host.querySelector<HTMLButtonElement>('[data-testid="folder-remove"]')!;
    expect(remaining).not.toBeNull();
    expect(document.activeElement).toBe(remaining);

    await act(async () => {
      remaining.click();
    });
    expect(host.querySelector('[data-testid="folder-remove"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="composer"]'));
  });
});

describe("NeedsView single polite live announcements (UX G07)", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("announces load failure once on initial error without duplicate status regions", async () => {
    await act(async () => {
      root.render(<NeedsView rows={[]} read="failed" attempt={0} onRetry={() => undefined} />);
    });
    const nonEmptyStatus = [...host.querySelectorAll('[role="status"]')]
      .map((el) => el.textContent?.trim() ?? "")
      .filter(Boolean);
    expect(nonEmptyStatus).toEqual(["Couldn't load what's waiting."]);
  });

  it("announces empty recovery once with no leftover error banner", async () => {
    await act(async () => {
      root.render(<NeedsView rows={[]} read="ready" attempt={0} />);
    });
    const nonEmptyStatus = [...host.querySelectorAll('[role="status"]')]
      .map((el) => el.textContent?.trim() ?? "")
      .filter(Boolean);
    expect(nonEmptyStatus).toEqual(["Nothing needs you"]);
  });
});
