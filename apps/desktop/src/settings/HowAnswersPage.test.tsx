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

  it("preserves newer typing while an earlier Mod+Enter save resolves", async () => {
    let resolveSave!: () => void;
    const onSave = vi.fn(() => new Promise<void>((resolve) => {
      resolveSave = resolve;
    }));
    const renderWith = (instructions: string) =>
      root.render(
        <HowAnswersView
          shop="pilot:shop-a"
          style={{ tone: "friendly", length: "normal", instructions }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={onSave}
        />,
      );
    act(() => renderWith(""));
    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    act(() => setNativeValue(ta, "Hello"));
    act(() => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
    });
    expect(onSave).toHaveBeenCalledWith("Hello");

    // User keeps typing before the save response updates `saved`.
    act(() => setNativeValue(ta, "Hello again"));
    await act(async () => {
      resolveSave();
      renderWith("Hello");
    });
    expect(ta.value).toBe("Hello again");
  });

  it("evicts a failed queued write so a subsequent successful write never re-displays the failed choice", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let call = 0;
    const resolvers: Array<() => void> = [];
    const spy = vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "answers.read") {
        return Promise.resolve({ shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: true, at: null } as never);
      }
      if (op === "answers.set") {
        const index = ++call;
        const p = params as { shop: string; tone: string; length: string; instructions: string };
        return new Promise((resolve, reject) => {
          resolvers.push(() => {
            if (index === 1 || index === 3) reject(new Error(`fail-${index}`));
            else resolve({ ...p, editable: true, at: 200 } as never);
          });
        }) as never;
      }
      return Promise.resolve({} as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();

      const formalBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.formal"),
      )!;
      const shortBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-length"] button')].find(
        (b) => b.textContent === t("ans.length.short"),
      )!;
      const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;

      // Queue tone (will fail), length (will succeed), and instructions (will fail).
      act(() => {
        formalBtn.click();
        shortBtn.click();
        setNativeValue(ta, "Draft note");
        ta.focus();
        ta.blur();
      });
      await flush();
      expect(resolvers).toHaveLength(1);
      // Settle #1 (tone fails): tone reverts to friendly while queued length stays short.
      await act(async () => resolvers[0]!());
      await flush();
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.friendly"));
      expect(host.querySelector('[data-testid="ans-length-sample"]')?.textContent).toBe(t("ans.length.sample.short"));

      // Settle #2 (length succeeds): tone must STILL be friendly (never re-displaying failed formal).
      await act(async () => resolvers[1]!());
      await flush();
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.friendly"));
      expect(host.querySelector('[data-testid="ans-length-sample"]')?.textContent).toBe(t("ans.length.sample.short"));

      // Settle #3 (instructions fails): tone stays friendly and length stays short.
      await act(async () => resolvers[2]!());
      await flush();
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.friendly"));
      expect(host.querySelector('[data-testid="ans-length-sample"]')?.textContent).toBe(t("ans.length.sample.short"));
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("retries after a transient load failure and preserves keyboard focus when a save transitions to Offline", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let reads = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op === "answers.read") {
        reads += 1;
        if (reads === 1) return Promise.reject({ code: "unavailable", message: "Temporary hiccup" });
        return Promise.resolve({ shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: true, at: null } as never);
      }
      if (op === "answers.set") {
        return Promise.reject({ code: "offline", message: t("rt.offline") });
      }
      return Promise.resolve({} as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      expect(host.querySelector('[data-testid="ans-load-error"]')?.textContent).toContain("Temporary hiccup");
      const retryBtn = host.querySelector<HTMLButtonElement>('[data-testid="ans-retry"]')!;
      act(() => retryBtn.focus());
      await act(async () => {
        retryBtn.click();
      });
      // The Retry button is gone after the reload, so focus must already sit on the page container, not on body.
      expect(document.activeElement).toBe(host.querySelector('[data-testid="how-answers-page"]'));
      await flush();
      expect(host.querySelector('[data-testid="ans-load-error"]')).toBeNull();

      // Focus a radio button and trigger a save that rejects with offline: focus moves to the page container, not body.
      const formalBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.formal"),
      )!;
      act(() => {
        formalBtn.focus();
      });
      expect(document.activeElement).toBe(formalBtn);
      await act(async () => {
        formalBtn.click();
      });
      await flush();
      expect(host.querySelectorAll('[data-testid="row-offline"]')).toHaveLength(3);
      expect(document.activeElement).toBe(host.querySelector('[data-testid="how-answers-page"]'));
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("reloads from the runtime's own open status event after an offline load failure", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    const handlers: Array<(s: "connecting" | "open" | "closed") => void> = [];
    const statusSpy = vi.spyOn(rt, "onStatus").mockImplementation((h) => {
      handlers.push(h);
      return () => {};
    });
    let reads = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op === "answers.read") {
        reads += 1;
        if (reads === 1) return Promise.reject({ code: "offline", message: t("rt.offline") });
        return Promise.resolve({ shop: OWN_SHOP, tone: "plain", length: "normal", instructions: "", editable: true, at: null } as never);
      }
      return Promise.resolve({} as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      expect(host.querySelectorAll('[data-testid="row-offline"]')).toHaveLength(3);
      expect(reads).toBe(1);
      // The runtime reports closed then open in one burst: the rendered connection never changes, only this event shows it.
      await act(async () => {
        for (const h of handlers) {
          h("closed");
          h("open");
        }
      });
      await flush();
      expect(reads).toBeGreaterThanOrEqual(2);
      expect(host.querySelectorAll('[data-testid="row-offline"]')).toHaveLength(0);
    } finally {
      spy.mockRestore();
      statusSpy.mockRestore();
      rt.close();
    }
  });
});
