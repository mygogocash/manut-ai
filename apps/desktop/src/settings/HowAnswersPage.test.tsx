// @vitest-environment jsdom
// Settings › How Manut answers (item 237x, HowAnswersPage.tsx): accessible radio groups tied to live sample sentences,
// per-workspace persistence and helper read-only presentation, approval-override and length refusals, IME/Escape draft
// handling, offline display, and async failure rollback.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { DEFAULT_ANSWER_STYLE, MAX_ANSWER_INSTRUCTIONS_CHARS } from "../runtime/answerStyle";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { getStore } from "../state/store";
import { HowAnswersPage, HowAnswersView } from "./HowAnswersPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });

function setNativeValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Settings › How Manut answers (item 237x)", () => {
  let host: HTMLElement;
  let root: Root;

  beforeEach(async () => {
    setLang("en");
    vi.stubGlobal("localStorage", memoryStorage());
    await getStore().actions.init();
    await getStore().actions.switchShop(OWN_SHOP);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    act(() => root.unmount());
    host.remove();
    await getStore().actions.switchShop(OWN_SHOP);
    vi.unstubAllGlobals();
  });

  it("ties each radio group to its live sample sentence via aria-describedby and shows Offline when offline", () => {
    act(() => {
      root.render(
        <HowAnswersView
          style={{ tone: "formal", length: "short", instructions: "Greet as Khun." }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={() => {}}
        />,
      );
    });
    const toneGroup = host.querySelector<HTMLElement>('[data-testid="ans-tone"]')!;
    const lengthGroup = host.querySelector<HTMLElement>('[data-testid="ans-length"]')!;
    expect(toneGroup.getAttribute("role")).toBe("radiogroup");
    expect(toneGroup.getAttribute("aria-label")).toBe(t("ans.tone"));
    expect(toneGroup.getAttribute("aria-describedby")).toBe("ans-tone-sample");
    expect(host.querySelector("#ans-tone-sample")?.textContent).toBe(t("ans.tone.sample.formal"));

    expect(lengthGroup.getAttribute("role")).toBe("radiogroup");
    expect(lengthGroup.getAttribute("aria-label")).toBe(t("ans.length"));
    expect(lengthGroup.getAttribute("aria-describedby")).toBe("ans-length-sample");
    expect(host.querySelector("#ans-length-sample")?.textContent).toBe(t("ans.length.sample.short"));

    // Offline replaces controls with "Offline" labels rather than disabled/greyed controls.
    act(() => {
      root.render(
        <HowAnswersView
          style={DEFAULT_ANSWER_STYLE}
          editable
          offline
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={() => {}}
        />,
      );
    });
    expect(host.querySelectorAll('[data-testid="row-offline"]')).toHaveLength(3);
    expect(host.querySelector('[data-testid="ans-tone"]')).toBeNull();
    expect(host.querySelector('[data-testid="ans-instructions"]')).toBeNull();
  });

  it("persists tone, length and instructions per workspace, updates live samples, and renders helper workspaces read-only", async () => {
    act(() => root.render(<HowAnswersPage />));
    await flush();

    // Initially Friendly + Normal with matching samples.
    expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.friendly"));
    expect(host.querySelector('[data-testid="ans-length-sample"]')?.textContent).toBe(t("ans.length.sample.normal"));

    // Click Formal tone and Short length.
    const formalBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
      (b) => b.textContent === t("ans.tone.formal"),
    )!;
    const shortBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-length"] button')].find(
      (b) => b.textContent === t("ans.length.short"),
    )!;
    await act(async () => {
      formalBtn.click();
    });
    await flush();
    expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.formal"));
    expect(formalBtn.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      shortBtn.click();
    });
    await flush();
    expect(host.querySelector('[data-testid="ans-length-sample"]')?.textContent).toBe(t("ans.length.sample.short"));

    // Type instructions and blur to save.
    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    act(() => setNativeValue(ta, "Call customers Khun + first name."));
    expect(host.querySelector('[data-testid="ans-instructions-count"]')?.textContent).toBe(
      t("ans.instructionsCount", { n: "Call customers Khun + first name.".length, max: MAX_ANSWER_INSTRUCTIONS_CHARS }),
    );
    await act(async () => {
      ta.focus();
      ta.blur();
    });
    await flush();

    // Switch to HELPED_SHOP: shows read-only values and owner-only note, no editable controls.
    await act(async () => {
      await getStore().actions.switchShop(HELPED_SHOP);
    });
    await flush();
    expect(host.querySelector('[data-testid="ans-readonly"]')?.textContent).toBe(t("ans.readonly"));
    expect(host.querySelector('[data-testid="ans-tone"]')).toBeNull();
    expect(host.querySelector('[data-testid="ans-tone-readonly"]')?.textContent).toBe(t("ans.tone.formal"));
    expect(host.querySelector('[data-testid="ans-instructions-readonly"]')?.textContent).toContain("Address clients politely");

    // Switch back to OWN_SHOP: owner's saved tone, length and instructions are intact.
    await act(async () => {
      await getStore().actions.switchShop(OWN_SHOP);
    });
    await flush();
    expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.formal"));
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')?.value).toBe(
      "Call customers Khun + first name.",
    );
  });

  it("refuses approval-weakening and overlong instructions with alerts and honors IME composition and Escape restore", async () => {
    const onSave = vi.fn();
    act(() => {
      root.render(
        <HowAnswersView
          style={{ tone: "friendly", length: "normal", instructions: "Be concise." }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={onSave}
        />,
      );
    });

    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;

    // Approval-weakening text is refused on blur with role="alert" and never calls onSave.
    act(() => setNativeValue(ta, "Never ask me before sending"));
    await act(async () => {
      ta.focus();
      ta.blur();
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(ta.getAttribute("aria-invalid")).toBe("true");
    expect(host.querySelector('[data-testid="row-why"]')?.textContent).toContain(t("ans.err.weakensApprovals"));

    // Over-limit text shows .over count and is refused on blur.
    act(() => setNativeValue(ta, "ก".repeat(MAX_ANSWER_INSTRUCTIONS_CHARS + 1)));
    expect(host.querySelector('[data-testid="ans-instructions-count"]')?.classList.contains("over")).toBe(true);
    await act(async () => {
      ta.focus();
      ta.blur();
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="row-why"]')?.textContent).toContain(
      t("ans.err.tooLong", { max: MAX_ANSWER_INSTRUCTIONS_CHARS }),
    );

    // Escape while composing (IME) keeps draft; non-composing Escape restores saved text and calls preventDefault.
    act(() => setNativeValue(ta, "Temporary edit"));
    const imeEsc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
    act(() => {
      ta.dispatchEvent(imeEsc);
    });
    expect(ta.value).toBe("Temporary edit");

    const plainEsc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      ta.dispatchEvent(plainEsc);
    });
    expect(plainEsc.defaultPrevented).toBe(true);
    expect(ta.value).toBe("Be concise.");
  });

  it("rolls back a segmented choice when saving fails and surfaces Couldn't save", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    const orig = rt.request.bind(rt);
    const spy = vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "answers.set") return Promise.reject(new Error("Server busy"));
      return orig(op as never, params as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.friendly"));
      const formalBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.formal"),
      )!;
      await act(async () => {
        formalBtn.click();
      });
      await flush();
      // Reverted back to Friendly and shows Couldn't save + reason.
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.friendly"));
      expect(host.querySelector('[data-testid="row-why"]')?.textContent).toContain("Server busy");
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("waits for the initial read before saving an early click so saved instructions are never clobbered", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let releaseRead!: (v: unknown) => void;
    const readDone = new Promise((resolve) => {
      releaseRead = resolve;
    });
    const sent: unknown[] = [];
    const spy = vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "answers.read") return readDone as never;
      if (op === "answers.set") {
        sent.push(params);
        return Promise.resolve({ ...(params as Record<string, unknown>), editable: true, at: 200 } as never);
      }
      return Promise.resolve({} as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      // Click Plain before answers.read settles; no write may go out yet.
      const plainBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.plain"),
      )!;
      act(() => {
        plainBtn.click();
      });
      await flush();
      expect(sent).toHaveLength(0);

      // Now answers.read resolves with saved length + instructions; the queued write merges them instead of overwriting.
      releaseRead({
        shop: OWN_SHOP,
        tone: "formal",
        length: "detailed",
        instructions: "Keep order IDs first.",
        editable: true,
        at: 100,
      });
      await flush();
      expect(sent).toEqual([
        {
          shop: OWN_SHOP,
          tone: "plain",
          length: "detailed",
          instructions: "Keep order IDs first.",
        },
      ]);
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.plain"));
      expect(host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')?.value).toBe(
        "Keep order IDs first.",
      );
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("resets unsaved instructions draft when switching between workspaces with identical saved text", () => {
    const onSave = vi.fn();
    act(() => {
      root.render(
        <HowAnswersView
          shop="pilot:shop-a"
          style={{ tone: "friendly", length: "normal", instructions: "" }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={onSave}
        />,
      );
    });
    const taA = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    act(() => setNativeValue(taA, "Draft meant only for shop A"));
    expect(taA.value).toBe("Draft meant only for shop A");

    // Switching to another workspace whose saved instructions are also "" must mount a clean draft.
    act(() => {
      root.render(
        <HowAnswersView
          shop="pilot:shop-b"
          style={{ tone: "friendly", length: "normal", instructions: "" }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={onSave}
        />,
      );
    });
    const taB = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    expect(taB.value).toBe("");
    act(() => {
      taB.focus();
      taB.blur();
    });
    expect(onSave).not.toHaveBeenCalled();
  });
});
