// @vitest-environment jsdom
// Add a team member from one sentence (item 386b): two-step sentence -> structured preview -> explicit owner confirm,
// strict [Asks first, Never] write radiogroups with keyboard navigation, zero controls on read powers, honest talk-only
// preview when a sentence asks for an unsupported action, approval-weakening refusal, Thai locale hygiene, and CSS hygiene.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CharacterProfile } from "@manut/character-agents";
import { setLang } from "../i18n";
import { msent as thMsent } from "../i18n/th/msent";
import { listCharacters } from "../runtime/characters";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { AddFromSentenceCard } = await import("./AddFromSentence");

const flush = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });

function setValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  setLang("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  setLang("en");
});

describe("AddFromSentenceCard (item 386b)", () => {
  it("shapes one sentence into a structured preview with strict [Asks first, Never] controls and saves only after confirm", async () => {
    const created: CharacterProfile[] = [];
    const onClose = vi.fn();
    act(() =>
      root.render(
        <AddFromSentenceCard
          shopId="shop-386b"
          existingNames={["Nam", "Pim"]}
          onClose={onClose}
          onCreated={(c) => created.push(c)}
        />,
      ),
    );

    const input = host.querySelector<HTMLTextAreaElement>('[data-testid="afs-input"]')!;
    act(() => setValue(input, "Name: Mali. Draft warm replies to customers on LINE."));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-preview-btn"]')!.click());

    // Step 2 preview is shown, and NOTHING has been persisted before confirmation.
    expect(host.querySelector('[data-testid="afs-preview"]')).not.toBeNull();
    expect(created).toHaveLength(0);
    expect(await listCharacters("shop-386b")).toHaveLength(0);

    expect(host.querySelector<HTMLInputElement>('[data-testid="afs-name"]')?.value).toBe("Mali");
    expect(host.querySelector<HTMLSelectElement>('[data-testid="afs-job-select"]')?.value).toBe("reply");

    // Read powers have ZERO controls; write power offers strictly Asks first and Never (never Allowed).
    for (const readId of ["read_orders", "order_status"]) {
      const row = host.querySelector(`[data-testid="afs-power-${readId}"]`)!;
      expect(row.getAttribute("data-access")).toBe("read");
      expect(row.querySelectorAll('button, select, input, [role="radio"], [role="radiogroup"]')).toHaveLength(0);
    }

    const replyGroup = host.querySelector<HTMLDivElement>('[data-testid="afs-power-reply_customers-control"]')!;
    expect(replyGroup.getAttribute("role")).toBe("radiogroup");
    const radios = [...replyGroup.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    expect(radios.map((r) => [r.dataset.choice, r.textContent?.trim()])).toEqual([
      ["ask", "Asks first"],
      ["never", "Never"],
    ]);
    expect(replyGroup.textContent).not.toContain("Allowed");

    // Keyboard ArrowRight switches from Asks first to Never cleanly.
    const askBtn = host.querySelector<HTMLButtonElement>('[data-testid="afs-power-reply_customers-ask"]')!;
    const neverBtn = host.querySelector<HTMLButtonElement>('[data-testid="afs-power-reply_customers-never"]')!;
    expect(askBtn.getAttribute("aria-checked")).toBe("true");
    askBtn.focus();
    act(() => {
      replyGroup.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(neverBtn.getAttribute("aria-checked")).toBe("true");
    expect(askBtn.getAttribute("aria-checked")).toBe("false");

    // Confirming persists the custom member with jobKind, sentence, and neverPowers.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-confirm"]')!.click());
    await flush();

    expect(created).toHaveLength(1);
    expect(created[0].name).toBe("Mali");
    expect(created[0].jobKind).toBe("reply");
    expect(created[0].neverPowers).toEqual(["reply_customers"]);
    expect(created[0].powers).toEqual({
      externalWrites: "never",
      shellCommands: "never",
      spendMoney: "never",
    });
    expect(created[0].sentence).toContain("Mali");
  });

  it("honestly previews talk-only with zero fake powers when the sentence asks for an unsupported action", async () => {
    const created: CharacterProfile[] = [];
    act(() =>
      root.render(
        <AddFromSentenceCard
          shopId="shop-386b"
          existingNames={[]}
          onClose={() => {}}
          onCreated={(c) => created.push(c)}
        />,
      ),
    );

    const input = host.querySelector<HTMLTextAreaElement>('[data-testid="afs-input"]')!;
    act(() => setValue(input, "Pay my electricity bills every month"));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-preview-btn"]')!.click());

    expect(host.querySelector('[data-testid="afs-preview"]')).not.toBeNull();
    expect(host.querySelector<HTMLSelectElement>('[data-testid="afs-job-select"]')?.value).toBe("");
    expect(host.querySelector('[data-testid="afs-unsupported-note"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="afs-talk-only-note"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="afs-powers-list"]')).toBeNull();

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-confirm"]')!.click());
    await flush();

    expect(created).toHaveLength(1);
    expect(created[0].jobKind).toBeUndefined();
    expect(created[0].powers.externalWrites).toBe("never");
  });

  it("refuses approval-weakening sentences and stays on step 1 without saving", async () => {
    const onCreated = vi.fn();
    act(() =>
      root.render(
        <AddFromSentenceCard
          shopId="shop-386b"
          existingNames={[]}
          onClose={() => {}}
          onCreated={onCreated}
        />,
      ),
    );

    const input = host.querySelector<HTMLTextAreaElement>('[data-testid="afs-input"]')!;
    act(() => setValue(input, "Send replies to customers without asking me first"));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-preview-btn"]')!.click());

    expect(host.querySelector('[data-testid="afs-preview"]')).toBeNull();
    expect(host.querySelector('[data-testid="afs-error"]')?.textContent).toContain("approvals");
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("meets Thai copy hygiene and dark-first CSS token hygiene", () => {
    // Thai hygiene: zero polite particles, zero Buddy, zero ร้าน, zero em-dashes, uses แชต.
    const allThai = Object.values(thMsent).join("\n");
    expect(allThai).not.toMatch(/(ครับ|ค่ะ|คะ)(?![\u0E00-\u0E7F])/);
    expect(allThai).not.toMatch(/buddy/i);
    expect(allThai).not.toContain("ร้าน");
    expect(allThai).not.toContain("\u2014");
    expect(allThai).toContain("แชต");

    // CSS hygiene: zero rgba(, zero px border-radius, zero <13px fonts, line-height >= 1.4.
    const css = readFileSync(resolve(__dirname, "./addFromSentence.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toContain("rgba(");
    expect(css).not.toMatch(/border-radius:\s*\d+px/);
    const pxFonts = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    expect(pxFonts.filter((n) => n < 13)).toEqual([]);
    const lineHeights = [...css.matchAll(/line-height:\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
    expect(lineHeights.length).toBeGreaterThan(0);
    expect(lineHeights.every((lh) => lh >= 1.4)).toBe(true);
  });

  it("refreshes soul/skills when changing job in step 2, shows draftOnlyNote, links textarea aria-describedby, and resets on shop change", async () => {
    const created: CharacterProfile[] = [];
    act(() =>
      root.render(
        <AddFromSentenceCard
          shopId="shop-a"
          existingNames={[]}
          onClose={() => {}}
          onCreated={(c) => created.push(c)}
        />,
      ),
    );

    const input = host.querySelector<HTMLTextAreaElement>('[data-testid="afs-input"]')!;
    expect(input.getAttribute("aria-describedby")).toBeTruthy();

    // Draft-only reply sentence shows honest draft-only note and keeps reply drafting usable.
    act(() => setValue(input, "Named Kanya, draft replies to customers on LINE, draft only and never send"));
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-preview-btn"]')!.click());
    expect(host.querySelector('[data-testid="afs-draft-only-note"]')).not.toBeNull();

    // Clearing Name updates confirm button cleanly to "Add member" instead of stale proposal name.
    const nameInput = host.querySelector<HTMLInputElement>('[data-testid="afs-name"]')!;
    act(() => setValue(nameInput, ""));
    const blankBtnText = host.querySelector('[data-testid="afs-confirm"]')?.textContent ?? "";
    expect(blankBtnText).toContain("Add member");
    expect(blankBtnText).not.toContain("Kanya");
    act(() => setValue(nameInput, "Kanya"));

    // Switching job from reply -> price_sheet updates soul/skills so no stale reply skills persist.
    const jobSel = host.querySelector<HTMLSelectElement>('[data-testid="afs-job-select"]')!;
    act(() => setValue(jobSel, "price_sheet"));
    expect(host.querySelector('[data-testid="afs-draft-only-note"]')).toBeNull();

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="afs-confirm"]')!.click());
    await flush();

    expect(created).toHaveLength(1);
    expect(created[0].jobKind).toBe("price_sheet");
    expect(created[0].skills).toContain("Price lists");
    expect(created[0].skills).not.toContain("Customer replies");
    expect(created[0].soul.boundaries).not.toContain("before replying to any customer");

    // Switching shopId while on Step 2 resets cleanly back to Step 1.
    act(() =>
      root.render(
        <AddFromSentenceCard
          shopId="shop-b"
          existingNames={[]}
          onClose={() => {}}
          onCreated={() => {}}
        />,
      ),
    );
    expect(host.querySelector('[data-testid="afs-preview"]')).toBeNull();
    expect(host.querySelector('[data-testid="afs-input"]')).not.toBeNull();
  });
});
