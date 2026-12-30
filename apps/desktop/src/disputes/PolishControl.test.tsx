// @vitest-environment jsdom
// UI tests for S5 PolishControl ("Improve the wording" via own API key): visibility, confirmation, hallucination
// refusal, mid-flight fact-change cancellation, Stop, unmount, case switch, sign-out, and locked keychain (item 391).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHalfDone } from "../app/signOutClear";
import { setLang } from "../i18n";
import { failureSaid, type KeyEvent, type Provider } from "../runtime/ownKey";
import { getStore } from "../state/store";
import { beginDisputeSession, resetDisputeSessionForTest } from "./host";
import { PolishControl, type DisputeOwnKeyHost } from "./PolishControl";
import type { DisputeCase } from "./types";

function sampleCase(id = "dc-p1"): DisputeCase {
  return {
    version: 1,
    id,
    marketplace: "shopee",
    step: "shopee_return_decision",
    orderNumber: "SHP-SECRET-8888",
    reason: "wrong_item",
    requestAt: "2026-12-26T09:00",
    noticeAt: null,
    refundAt: null,
    returnSentAt: null,
    returnArrivedAt: "2026-12-26T10:00",
    staffAskedAt: null,
    manualDeadline: null,
    outcome: "open",
    outcomeAt: null,
    amountSatang: 50_000,
    notes: "Somchai 089-555-0199 private note",
    reminded: { deadlineIso: null, buckets: [] },
    evidence: [],
    tickedFacts: ["returned_item_differs_from_sent"],
    factValues: {},
    retentionDismissedAt: null,
    createdAt: "2026-12-26T02:00:00Z",
    updatedAt: "2026-12-26T02:00:00Z",
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactNode): HTMLDivElement {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

beforeEach(() => {
  setLang("en");
  localStorage.clear();
  resetDisputeSessionForTest();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  resetDisputeSessionForTest();
  vi.restoreAllMocks();
});

describe("PolishControl", () => {
  it("hides the button completely when no own key is set", async () => {
    const noKeyHost: DisputeOwnKeyHost = {
      async ownKeyStatus() {
        return { openai: false, anthropic: false };
      },
      async ownKeyChat() {
        throw new Error("must not be called");
      },
      async ownKeyStop() {},
    };
    const el = mount(
      <PolishControl
        item={sampleCase()}
        baseStatement="สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป"
        factSentences={["สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป"]}
        fileSentences={[]}
        hasContent={true}
        polishedText={null}
        onApplyPolished={() => {}}
        onResetPolished={() => {}}
        ownKeyHost={noKeyHost}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(el.querySelector('[data-testid="dispute-polish-btn"]')).toBeNull();
  });

  it("shows confirmation naming the AI company, re-appends file lines unchanged, rejects invented numbers, and maps locked keychain errors", async () => {
    let nextReply = "สินค้าคืนไม่ตรงและหายไป 7 ชิ้น";
    let rejectWith: string | null = null;
    const calls: { provider: Provider; text: string }[] = [];
    const ownHost: DisputeOwnKeyHost = {
      async ownKeyStatus() {
        return { openai: false, anthropic: true };
      },
      async ownKeyChat(provider, _system, lines, onEvent: (ev: KeyEvent) => void) {
        if (rejectWith) throw new Error(rejectWith);
        calls.push({ provider, text: lines.map((l) => l.text).join("\n") });
        const reply = nextReply;
        queueMicrotask(() => {
          onEvent({ event: "delta", text: reply });
          onEvent({ event: "done" });
        });
        return 1;
      },
      async ownKeyStop() {},
    };

    const applied: string[] = [];
    const fact = "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป";
    const fileLine = "แนบหลักฐานที่ 1: ภาพสินค้าที่ได้รับคืน (ขนาด 1.2 MB)";
    const el = mount(
      <PolishControl
        item={sampleCase()}
        baseStatement={`${fact}\n${fileLine}`}
        factSentences={[fact]}
        fileSentences={[fileLine]}
        hasContent={true}
        polishedText={null}
        onApplyPolished={(t) => applied.push(t)}
        onResetPolished={() => {}}
        ownKeyHost={ownHost}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });

    const btn = el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!;
    expect(btn).toBeTruthy();

    // Clicking opens confirm dialog naming Anthropic, with Cancel focused; Escape closes with zero send.
    act(() => {
      btn.click();
    });
    const ask = el.querySelector('[data-testid="dispute-polish-ask"]')!;
    expect(ask.textContent).toContain("Anthropic");
    expect(ask.textContent).toContain("No files, file metadata, order number or names are sent");
    const cancelBtn = el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-no"]')!;
    expect(document.activeElement).toBe(cancelBtn);
    act(() => {
      cancelBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(calls).toHaveLength(0);
    expect(document.activeElement).toBe(el.querySelector('[data-testid="dispute-polish-btn"]'));

    // Confirm with fabricated number -> rejected, template kept, and file lines/order number/notes were NEVER sent!
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].provider).toBe("anthropic");
    expect(calls[0].text).not.toContain("SHP-SECRET-8888");
    expect(calls[0].text).not.toContain("Somchai");
    expect(calls[0].text).not.toContain("แนบหลักฐาน");
    expect(applied).toEqual([]);
    expect(el.querySelector('[data-testid="dispute-polish-error"]')?.textContent).toContain("number or date");

    // Confirm with faithful rewrite -> accepted and deterministic file lines are appended unchanged!
    nextReply = "สินค้าที่ได้รับส่งคืนไม่ตรงกับรายการที่จัดส่ง";
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(applied).toEqual([`${nextReply}\n${fileLine}`]);

    // Locked keychain error ("keychain") maps to the locked-keychain message instead of generic failure.
    rejectWith = "keychain";
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(el.querySelector('[data-testid="dispute-polish-error"]')?.textContent?.toLowerCase()).toContain("keychain");
  });

  it("cancels and discards a late reply when facts change mid-flight, on Stop, on case switch, and on sign-out", async () => {
    const emitters: ((ev: KeyEvent) => void)[] = [];
    const stopped: number[] = [];
    let nextId = 10;
    const slowHost: DisputeOwnKeyHost = {
      async ownKeyStatus() {
        return { openai: true, anthropic: false };
      },
      async ownKeyChat(_p, _s, _l, onEvent) {
        emitters.push(onEvent);
        return ++nextId;
      },
      async ownKeyStop(id) {
        stopped.push(id);
      },
    };

    const applied: string[] = [];
    let resets = 0;
    const oldFact = "น้ำหนักพัสดุตอนจัดส่ง 520 กรัม และน้ำหนักพัสดุที่ได้รับคืน 110 กรัม";
    const newFact = "น้ำหนักพัสดุตอนจัดส่ง 250 กรัม และน้ำหนักพัสดุที่ได้รับคืน 110 กรัม";

    const renderWith = (c: DisputeCase, facts: string[]) => (
      <PolishControl
        item={c}
        baseStatement={facts.join("\n")}
        factSentences={facts}
        fileSentences={[]}
        hasContent={true}
        polishedText={null}
        onApplyPolished={(t) => applied.push(t)}
        onResetPolished={() => {
          resets += 1;
        }}
        ownKeyHost={slowHost}
      />
    );

    const el = mount(renderWith(sampleCase("dc-1"), [oldFact]));
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Mid-flight weight edit cancels run and ignores late reply carrying old 520g!
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
    });
    expect(emitters).toHaveLength(1);
    act(() => {
      root!.render(renderWith(sampleCase("dc-1"), [newFact]));
    });
    await act(async () => {
      emitters[0]({ event: "delta", text: oldFact });
      emitters[0]({ event: "done" });
      await Promise.resolve();
    });
    expect(stopped).toContain(11);
    expect(applied).toEqual([]);

    // 2. Stop button stops active run.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
    });
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-stop"]')!.click();
    });
    expect(stopped).toContain(12);

    // 3. Case switch cancels active run immediately.
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
    });
    act(() => {
      root!.render(renderWith(sampleCase("dc-2"), [newFact]));
    });
    expect(stopped).toContain(13);

    // 4. Sign-out cancels active run, drops a late reply completely, resets polished state, and shows nothing!
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
    });
    await act(async () => {
      el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
      await Promise.resolve();
    });
    const signOutEmitter = emitters[emitters.length - 1];
    await act(async () => {
      clearHalfDone(getStore());
      await Promise.resolve();
    });
    expect(stopped).toContain(14);
    expect(resets).toBeGreaterThanOrEqual(1);
    expect(el.querySelector('[data-testid="dispute-polish-area"]')).toBeNull();
    expect(el.querySelector('[data-testid="dispute-polish-btn"]')).toBeNull();
    // Even if the provider still delivers a valid rewrite after sign-out, it is dropped and nothing appears!
    await act(async () => {
      signOutEmitter({ event: "delta", text: newFact });
      signOutEmitter({ event: "done" });
      await Promise.resolve();
    });
    expect(applied).toEqual([]);
    expect(el.querySelector('[data-testid="dispute-polish-area"]')).toBeNull();

    // After a fresh authenticated session begins, the control can show again.
    await act(async () => {
      beginDisputeSession();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(el.querySelector('[data-testid="dispute-polish-btn"]')).toBeTruthy();
  });

  it("maps spending-cap, runaway-brake, consent, and reply-limit failure codes through failureSaid", async () => {
    const fact = "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป";
    const cases: readonly (
      | "cap_reached"
      | "rate_brake"
      | "chat_busy"
      | "consent_required"
      | "declined"
      | "cut"
      | "prompt_too_long"
      | "old_version"
    )[] = [
      "cap_reached",
      "rate_brake",
      "chat_busy",
      "consent_required",
      "declined",
      "cut",
      "prompt_too_long",
      "old_version",
    ];

    for (const code of cases) {
      const errHost: DisputeOwnKeyHost = {
        async ownKeyStatus() {
          return { openai: false, anthropic: false, gemini: true };
        },
        async ownKeyChat(_p, _s, _l, onEvent) {
          if (code === "consent_required") {
            throw new Error(code);
          }
          queueMicrotask(() => onEvent({ event: "error", kind: code }));
          return 99;
        },
        async ownKeyStop() {},
      };

      const el = mount(
        <PolishControl
          item={sampleCase(`dc-err-${code}`)}
          baseStatement={fact}
          factSentences={[fact]}
          fileSentences={[]}
          hasContent={true}
          polishedText={null}
          onApplyPolished={() => {}}
          onResetPolished={() => {}}
          ownKeyHost={errHost}
        />,
      );
      await act(async () => {
        await Promise.resolve();
      });
      act(() => {
        el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
      });
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      const shown = el.querySelector('[data-testid="dispute-polish-error"]')?.textContent ?? "";
      expect(shown).toBe(failureSaid(code, "gemini"));
      expect(shown).not.toBe(failureSaid("failed", "gemini"));

      act(() => {
        root?.unmount();
      });
      root = null;
      container?.remove();
      container = null;
    }
  });

  it("shows original beside AI-rewritten wording standalone, avoids duplicate comparison when host renders it, and rejects altered facts, bare URLs, circled digits, and bidi chars", async () => {
    const fact = "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป";
    const rewritten = "ขอชี้แจงว่าสินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป";
    let nextReply = "สินค้าที่ได้รับคืนตรงกับรายการสินค้าที่จัดส่งออกไป";
    const host: DisputeOwnKeyHost = {
      async ownKeyStatus() {
        return { openai: true, anthropic: false };
      },
      async ownKeyChat(_p, _s, _l, onEvent) {
        const reply = nextReply;
        queueMicrotask(() => {
          onEvent({ event: "delta", text: reply });
          onEvent({ event: "done" });
        });
        return 55;
      },
      async ownKeyStop() {},
    };

    const applied: string[] = [];
    const el = mount(
      <PolishControl
        item={sampleCase("dc-cmp")}
        baseStatement={fact}
        factSentences={[fact]}
        fileSentences={[]}
        hasContent={true}
        polishedText={rewritten}
        onApplyPolished={(t) => applied.push(t)}
        onResetPolished={() => {}}
        ownKeyHost={host}
      />,
    );
    await act(async () => {
      await Promise.resolve();
    });

    // Standalone PolishControl shows original statement side-by-side with rewritten wording.
    expect(el.querySelector('[data-testid="dispute-polish-compare"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="dispute-polish-original"]')?.textContent).toBe(fact);
    expect(el.querySelector('[data-testid="dispute-polish-rewritten"]')?.textContent).toBe(rewritten);

    // When parent EvidencePanel already shows side-by-side comparison (`comparisonShown`), no duplicate is rendered.
    act(() => {
      root!.render(
        <PolishControl
          item={sampleCase("dc-cmp")}
          baseStatement={fact}
          factSentences={[fact]}
          fileSentences={[]}
          hasContent={true}
          polishedText={rewritten}
          comparisonShown={true}
          onApplyPolished={(t) => applied.push(t)}
          onResetPolished={() => {}}
          ownKeyHost={host}
        />,
      );
    });
    expect(el.querySelector('[data-testid="dispute-polish-compare"]')).toBeNull();

    // Model replies with inverted fact, bare URL, circled digit, or hidden bidi char are rejected fail-closed.
    for (const bad of [
      "สินค้าที่ได้รับคืนตรงกับรายการสินค้าที่จัดส่งออกไป",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป example.com/foo",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ③",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u202E",
    ]) {
      nextReply = bad;
      act(() => {
        el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-btn"]')!.click();
      });
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="dispute-polish-yes"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(applied, bad).toEqual([]);
      expect(el.querySelector('[data-testid="dispute-polish-error"]'), bad).toBeTruthy();
    }
  });
});
