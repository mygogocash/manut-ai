// @vitest-environment jsdom
// Settings › How Manut answers (item 237x, HowAnswersPage.tsx): accessible radio groups tied to live sample sentences,
// per-workspace persistence and helper read-only presentation, approval-override and length refusals, IME/Escape draft
// handling, offline display, and async failure rollback.
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { DEFAULT_ANSWER_STYLE, MAX_ANSWER_INSTRUCTIONS_CHARS } from "../runtime/answerStyle";
import { HELPED_SHOP, OWN_SHOP } from "../runtime/mock/shops";
import { getStore, useStore } from "../state/store";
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

/** Records what both displays hold in the very commit where the workspace changes, before any effect or later read can
 *  replace it. A layout effect of a sibling runs after the page's DOM is updated in the same commit, so a transient view of
 *  another workspace cannot hide behind a microtask the way it can from a MutationObserver. */
function FirstCommitProbe({ host, seen }: { host: HTMLElement; seen: Map<string | null, string[]> }) {
  const shop = useStore().shops.current;
  useLayoutEffect(() => {
    const text =
      host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')?.value ??
      host.querySelector('[data-testid="ans-instructions-readonly"]')?.textContent ??
      "";
    seen.set(shop, [...(seen.get(shop) ?? []), `${text}|${host.textContent}`]);
  }, [shop, host, seen]);
  return null;
}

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
        // The server merges the patch into its stored record and answers the whole record.
        return Promise.resolve({
          tone: "formal",
          length: "detailed",
          instructions: "Keep order IDs first.",
          ...(params as Record<string, unknown>),
          editable: true,
          at: 200,
        } as never);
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
      // Only the field the person changed goes out: the saved length and instructions stay the server's to keep.
      expect(sent).toEqual([{ shop: OWN_SHOP, tone: "plain" }]);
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
    let stored: Record<string, unknown> = { tone: "friendly", length: "normal", instructions: "" };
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
            else {
              // Like the server, merge the patch into the stored record and answer the whole record.
              stored = { ...stored, ...p };
              resolve({ ...stored, editable: true, at: 200 } as never);
            }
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
        // The one reload a failed save starts (the runtime is open) finds the API still unreachable, so the rows stay Offline.
        if (reads >= 3) return Promise.reject({ code: "offline", message: t("rt.offline") });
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
    // The runtime is not open while the read fails, so only its later `open` event can wake the page.
    rt.status = "closed";
    const connectSpy = vi.spyOn(rt, "connect").mockResolvedValue();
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
      connectSpy.mockRestore();
      rt.close();
    }
  });

  it("sends nothing for a save whose workspace was left while the connection opened, and drops one that settles after a switch", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let releaseSet!: (v: unknown) => void;
    const sets: Array<Record<string, unknown>> = [];
    let reads = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "answers.read") {
        reads += 1;
        return Promise.resolve(
          (reads === 1
            ? { shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: true, at: null }
            : { shop: HELPED_SHOP, tone: "plain", length: "detailed", instructions: "Helped text.", editable: false, at: 5 }) as never,
        );
      }
      if (op === "answers.set") {
        sets.push(params as Record<string, unknown>);
        return new Promise((resolve) => {
          releaseSet = resolve;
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
      await act(async () => {
        formalBtn.click();
      });
      await flush();
      expect(sets).toEqual([{ shop: OWN_SHOP, tone: "formal" }]);
      await act(async () => {
        await getStore().actions.switchShop(HELPED_SHOP);
      });
      await flush();
      const shown = () => ({
        tone: host.querySelector('[data-testid="ans-tone-readonly"]')?.textContent,
        length: host.querySelector('[data-testid="ans-length-readonly"]')?.textContent,
        instructions: host.querySelector('[data-testid="ans-instructions-readonly"]')?.textContent,
        modes: host.querySelectorAll('[data-testid="ans-tone"]').length,
      });
      const before = shown();
      expect(before).toEqual({
        tone: t("ans.tone.plain"),
        length: t("ans.length.detailed"),
        instructions: "Helped text.",
        modes: 0,
      });
      // The first workspace's write settles late: nothing of it reaches the second workspace.
      await act(async () => {
        releaseSet({ shop: OWN_SHOP, tone: "formal", length: "normal", instructions: "", editable: true, at: 9 });
      });
      await flush();
      expect(shown()).toEqual(before);
      expect(sets.every((p) => p.shop === OWN_SHOP)).toBe(true);
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("does not show the previous workspace's settings for the first render after a switch", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let reads = 0;
    let releaseHelped!: () => void;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op !== "answers.read") return Promise.resolve({} as never);
      reads += 1;
      if (reads === 1) {
        return Promise.resolve({ shop: OWN_SHOP, tone: "formal", length: "short", instructions: "Owner text.", editable: true, at: 1 } as never);
      }
      return new Promise((resolve) => {
        releaseHelped = () => resolve({ shop: HELPED_SHOP, tone: "plain", length: "detailed", instructions: "Helped text.", editable: false, at: 2 } as never);
      }) as never;
    });
    // Both the editable field and the read-only display, so a regression that hands the owner's text to the helper's view fails too.
    const shownText = () =>
      host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')?.value ??
      host.querySelector('[data-testid="ans-instructions-readonly"]')?.textContent;
    const seen = new Map<string | null, string[]>();
    try {
      act(() =>
        root.render(
          <>
            <HowAnswersPage client={rt} />
            <FirstCommitProbe host={host} seen={seen} />
          </>,
        ),
      );
      await flush();
      expect(shownText()).toBe("Owner text.");
      await act(async () => {
        await getStore().actions.switchShop(HELPED_SHOP);
      });
      await flush();
      // The first committed view of the second workspace, taken before its read is released, holds none of the first's text.
      expect(host.textContent).not.toContain("Owner text.");
      expect(shownText()).not.toBe("Owner text.");
      await act(async () => releaseHelped());
      await flush();
      expect(shownText()).toBe("Helped text.");
      // Every commit made for the second workspace, the first one included, held none of the first workspace's text.
      expect(seen.get(HELPED_SHOP)?.length).toBeGreaterThan(0);
      expect(seen.get(HELPED_SHOP)?.some((frame) => frame.includes("Owner text."))).toBe(false);
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("queues a submit of the old text behind a pending different submit instead of treating it as no change", async () => {
    const saves: string[] = [];
    const onSave = vi.fn((text: string) => {
      saves.push(text);
      return new Promise<void>(() => {});
    });
    act(() =>
      root.render(
        <HowAnswersView
          shop="pilot:shop-a"
          style={{ tone: "friendly", length: "normal", instructions: "Use bullets." }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={onSave}
        />,
      ),
    );
    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    const submit = () =>
      act(() => {
        ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
      });
    act(() => setNativeValue(ta, "Use paragraphs."));
    submit();
    // The first write has not returned, so the confirmed text is still "Use bullets.": asking for it again is a change.
    act(() => setNativeValue(ta, "Use bullets."));
    submit();
    expect(saves).toEqual(["Use paragraphs.", "Use bullets."]);
  });

  it("reloads once when the read fails offline after the runtime already reported open", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    expect(rt.status).toBe("open");
    let reads = 0;
    let rejectFirst!: (e: unknown) => void;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op !== "answers.read") return Promise.resolve({} as never);
      reads += 1;
      if (reads === 1) {
        return new Promise((_resolve, reject) => {
          rejectFirst = reject;
        }) as never;
      }
      return Promise.resolve({ shop: OWN_SHOP, tone: "plain", length: "normal", instructions: "", editable: true, at: null } as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      expect(reads).toBe(1);
      // The `open` event came while the read was pending; only now does the read fail, with nothing left to wake it.
      await act(async () => {
        rejectFirst({ code: "offline", message: t("rt.offline") });
      });
      await flush();
      expect(reads).toBe(2);
      expect(host.querySelectorAll('[data-testid="row-offline"]')).toHaveLength(0);
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("does not reload in a loop when the runtime is open but every read still fails offline", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let reads = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op !== "answers.read") return Promise.resolve({} as never);
      reads += 1;
      return Promise.reject({ code: "offline", message: t("rt.offline") });
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      await flush();
      expect(reads).toBe(2);
      expect(host.querySelectorAll('[data-testid="row-offline"]').length).toBe(3);
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("sends nothing for a save still waiting to connect when the workspace is switched", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let status: "open" | "closed" = "closed";
    const statusSpy = vi.spyOn(rt, "status", "get").mockImplementation(() => status);
    let connects = 0;
    // The new workspace's own load opens the connection too, so every held connect is kept and all are released at the end.
    const releases: Array<() => void> = [];
    const connectSpy = vi.spyOn(rt, "connect").mockImplementation(() => {
      connects += 1;
      if (connects === 1) {
        status = "open";
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        releases.push(() => {
          status = "open";
          resolve();
        });
      });
    });
    const sets: Array<Record<string, unknown>> = [];
    let reads = 0;
    const reqSpy = vi.spyOn(rt, "request").mockImplementation((op, params) => {
      if (op === "answers.read") {
        reads += 1;
        return Promise.resolve(
          (reads === 1
            ? { shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: true, at: null }
            : { shop: HELPED_SHOP, tone: "plain", length: "detailed", instructions: "Helped text.", editable: false, at: 5 }) as never,
        );
      }
      if (op === "answers.set") sets.push(params as Record<string, unknown>);
      return Promise.resolve({} as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      expect(connects).toBe(1);
      // The connection dropped after the read: the save has to open it again, and that is held.
      status = "closed";
      const formalBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.formal"),
      )!;
      await act(async () => {
        formalBtn.click();
      });
      await flush();
      expect(connects).toBe(2);
      await act(async () => {
        await getStore().actions.switchShop(HELPED_SHOP);
      });
      await flush();
      await act(async () => releases.forEach((release) => release()));
      await flush();
      expect(sets).toEqual([]);
    } finally {
      reqSpy.mockRestore();
      connectSpy.mockRestore();
      statusSpy.mockRestore();
      rt.close();
    }
  });

  it("does not show Saved on the new workspace for a save that settles after a switch", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let releaseSet!: (v: unknown) => void;
    let reads = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op === "answers.read") {
        reads += 1;
        return Promise.resolve(
          (reads === 1
            ? { shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: true, at: null }
            : { shop: HELPED_SHOP, tone: "plain", length: "detailed", instructions: "Helped text.", editable: false, at: 5 }) as never,
        );
      }
      if (op === "answers.set") {
        return new Promise((resolve) => {
          releaseSet = resolve;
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
      await act(async () => {
        formalBtn.click();
      });
      await flush();
      await act(async () => {
        await getStore().actions.switchShop(HELPED_SHOP);
      });
      await flush();
      await act(async () => {
        releaseSet({ shop: OWN_SHOP, tone: "formal", length: "normal", instructions: "", editable: true, at: 9 });
      });
      await flush();
      const phases = [...host.querySelectorAll('[data-testid="row-save"]')].map((el) => el.getAttribute("data-phase"));
      expect(phases).not.toContain("saved");
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("shows nothing and keeps edits off when the runtime answers for a workspace the store has not confirmed", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    const spy = vi.spyOn(rt, "request").mockImplementation((op) =>
      Promise.resolve(
        (op === "answers.read"
          ? { shop: HELPED_SHOP, tone: "plain", length: "detailed", instructions: "Other workspace text.", editable: true, at: 2 }
          : {}) as never,
      ),
    );
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      expect(host.textContent).not.toContain("Other workspace text.");
      expect(host.querySelector('[data-testid="ans-load-error"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="ans-instructions"]')).toBeNull();
      expect(host.querySelector('[data-testid="ans-tone"]')).toBeNull();
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("reloads the stored settings, without sending the save again, when a save fails offline after the runtime reported open", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let reads = 0;
    let sets = 0;
    let rejectSet!: (e: unknown) => void;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op === "answers.read") {
        reads += 1;
        // The server applied Formal before the reply was lost, so the reload must show it.
        const tone = reads === 1 ? "friendly" : "formal";
        return Promise.resolve({ shop: OWN_SHOP, tone, length: "normal", instructions: "", editable: true, at: null } as never);
      }
      if (op === "answers.set") {
        sets += 1;
        return new Promise((_resolve, reject) => {
          rejectSet = reject;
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
      await act(async () => {
        formalBtn.click();
      });
      await flush();
      expect(sets).toBe(1);
      expect(reads).toBe(1);
      await act(async () => {
        rejectSet({ code: "offline", message: t("rt.offline") });
      });
      await flush();
      await flush();
      expect(reads).toBe(2);
      expect(sets).toBe(1);
      expect(host.querySelectorAll('[data-testid="row-offline"]')).toHaveLength(0);
      // The page shows what the reload returned, not the value from before the save.
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.formal"));
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("drops a read of the first workspace that finishes after the second is active", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let releaseOwn!: () => void;
    let reads = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op !== "answers.read") return Promise.resolve({} as never);
      // The read names no workspace, so the first one is the first workspace's, held until after the switch.
      reads += 1;
      if (reads === 1) {
        return new Promise((resolve) => {
          releaseOwn = () =>
            resolve({ shop: OWN_SHOP, tone: "formal", length: "short", instructions: "Late owner text.", editable: true, at: 1 } as never);
        }) as never;
      }
      return Promise.resolve({ shop: HELPED_SHOP, tone: "plain", length: "detailed", instructions: "Helped text.", editable: false, at: 2 } as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      await act(async () => {
        await getStore().actions.switchShop(HELPED_SHOP);
      });
      await flush();
      expect(host.querySelector('[data-testid="ans-instructions-readonly"]')?.textContent).toBe("Helped text.");
      await act(async () => releaseOwn());
      await flush();
      expect(host.querySelector('[data-testid="ans-instructions-readonly"]')?.textContent).toBe("Helped text.");
      expect(host.querySelector('[data-testid="ans-instructions"]')).toBeNull();
      expect(host.textContent).not.toContain("Late owner text.");
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("keeps the latest submitted instructions when an earlier save finishes first, and Escape restores the latest", async () => {
    const resolvers: Array<() => void> = [];
    const onSave = vi.fn(() => new Promise<void>((resolve) => void resolvers.push(resolve)));
    const render = (instructions: string) =>
      act(() =>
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
        ),
      );
    render("");
    const ta = () => host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    const submit = () =>
      act(() => {
        ta().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
      });
    act(() => setNativeValue(ta(), "B text."));
    submit();
    act(() => setNativeValue(ta(), "C text."));
    submit();
    expect(onSave).toHaveBeenCalledTimes(2);
    // B settles first, so the confirmed text becomes B while C is still queued.
    await act(async () => resolvers[0]!());
    render("B text.");
    expect(ta().value).toBe("C text.");
    act(() => setNativeValue(ta(), "typing"));
    act(() => {
      ta().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(ta().value).toBe("C text.");
    // C settles: with nothing else queued the draft takes the confirmed text.
    await act(async () => resolvers[1]!());
    render("C text.");
    expect(ta().value).toBe("C text.");
  });

  it("lets the same valid text be sent again after its write failed behind a newer local validation error", async () => {
    let rejectFirst!: (e: unknown) => void;
    const onSave = vi.fn(() => new Promise<void>((_resolve, reject) => void (rejectFirst = reject)));
    act(() =>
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
      ),
    );
    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    const submit = () =>
      act(() => {
        ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
      });
    act(() => setNativeValue(ta, "Valid text."));
    submit();
    act(() => setNativeValue(ta, "x".repeat(MAX_ANSWER_INSTRUCTIONS_CHARS + 1)));
    submit();
    await act(async () => rejectFirst(new Error("no")));
    await flush();
    act(() => setNativeValue(ta, "Valid text."));
    submit();
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it("does not submit an instructions draft on the blur of a focus move the page makes, but does on the person's own blur", async () => {
    const onSave = vi.fn();
    act(() =>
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
      ),
    );
    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    const page = host.querySelector<HTMLElement>('[data-testid="how-answers-page"]')!;
    act(() => setNativeValue(ta, "Draft that was never submitted."));
    // The page marks its own focus move (enterOffline and Retry do) so the blur it causes is not a save gesture.
    page.setAttribute("data-moving-focus", "");
    await act(async () => {
      ta.focus();
      page.focus();
    });
    page.removeAttribute("data-moving-focus");
    expect(onSave).not.toHaveBeenCalled();
    await act(async () => {
      ta.focus();
      ta.blur();
    });
    expect(onSave).toHaveBeenCalledWith("Draft that was never submitted.");
  });

  it("re-reads without resending when a save fails with an unknown outcome, and shows what was stored", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let reads = 0;
    let sets = 0;
    const spy = vi.spyOn(rt, "request").mockImplementation((op) => {
      if (op === "answers.read") {
        reads += 1;
        const tone = reads === 1 ? "friendly" : "formal";
        return Promise.resolve({ shop: OWN_SHOP, tone, length: "normal", instructions: "", editable: true, at: null } as never);
      }
      if (op === "answers.set") {
        sets += 1;
        return Promise.reject({ code: "unavailable", message: t("ans.err.unavailable") }) as never;
      }
      return Promise.resolve({} as never);
    });
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      const formalBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.formal"),
      )!;
      await act(async () => formalBtn.click());
      await flush();
      await flush();
      expect(sets).toBe(1);
      expect(reads).toBe(2);
      expect(host.querySelector('[data-testid="ans-tone-sample"]')?.textContent).toBe(t("ans.tone.sample.formal"));
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("still sends a queued write after a same-workspace recovery read, so it is never dropped while the row says Saved", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let reads = 0;
    const sent: Array<Record<string, unknown>> = [];
    let releaseLength: () => void = () => {};
    const spy = vi.spyOn(rt, "request").mockImplementation(((op: string, args: Record<string, unknown>) => {
      if (op === "answers.read") {
        reads += 1;
        return Promise.resolve({ shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: true, at: null });
      }
      if (op === "answers.set") {
        sent.push(args);
        if (sent.length === 1) return Promise.reject({ code: "unavailable", message: t("ans.err.unavailable") });
        const done = { shop: OWN_SHOP, tone: "friendly", length: "short", instructions: "", editable: true, at: 1 };
        // The second write (length) is held until the recovery read has run, as a slow request is.
        return sent.length === 2 ? new Promise((resolve) => (releaseLength = () => resolve(done))) : Promise.resolve(done);
      }
      return Promise.resolve({});
    }) as never);
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      const pick = (group: string, label: string) =>
        [...host.querySelectorAll<HTMLButtonElement>(`[data-testid="${group}"] button`)].find((b) => b.textContent === label)!;
      // The length and second tone clicks are queued behind the tone write, which fails with an unknown outcome and triggers the re-read.
      await act(async () => {
        pick("ans-tone", t("ans.tone.formal")).click();
        pick("ans-length", t("ans.length.short")).click();
        pick("ans-tone", t("ans.tone.plain")).click();
      });
      await flush();
      await flush();
      // The recovery read has run while the length write is still in flight; the third write must wait for it, then go.
      expect(reads).toBe(2);
      await act(async () => releaseLength());
      await flush();
      await flush();
      expect(sent).toEqual([
        expect.objectContaining({ tone: "formal" }),
        expect.objectContaining({ length: "short" }),
        expect.objectContaining({ tone: "plain" }),
      ]);
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("keeps the page read-only when an owner's save answers after the same workspace became read-only", async () => {
    const { createRuntime } = await import("../runtime");
    const rt = createRuntime();
    await rt.connect();
    let releaseSet: () => void = () => {};
    let ownerRead = true;
    const spy = vi.spyOn(rt, "request").mockImplementation(((op: string) => {
      if (op === "answers.read") {
        return Promise.resolve({ shop: OWN_SHOP, tone: "friendly", length: "normal", instructions: "", editable: ownerRead, at: null });
      }
      if (op === "answers.set") {
        const done = { shop: OWN_SHOP, tone: "formal", length: "normal", instructions: "", editable: true, at: 1 };
        return new Promise((resolve) => (releaseSet = () => resolve(done)));
      }
      return Promise.resolve({});
    }) as never);
    try {
      act(() => root.render(<HowAnswersPage client={rt} />));
      await flush();
      const tone = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="ans-tone"] button')].find(
        (b) => b.textContent === t("ans.tone.formal"),
      )!;
      await act(async () => tone.click());
      await flush();
      // The member's role in the same workspace drops to helper while the write is in flight; the re-read says read-only.
      ownerRead = false;
      const st = getStore().getState();
      await act(async () => {
        getStore().dispatch({
          type: "shops",
          list: st.shops.list.map((r) => (r.id === OWN_SHOP ? { ...r, role: "helper" } : r)),
          current: st.shops.current,
          left: st.shops.left,
        });
      });
      await flush();
      expect(host.querySelector('[data-testid="ans-instructions"]')).toBeNull();
      // The late owner answer still says editable: it describes the old role and must not bring the controls back.
      await act(async () => releaseSet());
      await flush();
      expect(host.querySelector('[data-testid="ans-instructions"]')).toBeNull();
      expect(host.querySelector('[data-testid="ans-instructions-readonly"]')).not.toBeNull();
    } finally {
      spy.mockRestore();
      rt.close();
    }
  });

  it("does not let Escape queue a reversal of a save still pending, but a typed return to the old text still does", async () => {
    const saves: string[] = [];
    const onSave = vi.fn((text: string) => {
      saves.push(text);
      return new Promise<void>(() => {});
    });
    act(() =>
      root.render(
        <HowAnswersView
          shop="pilot:shop-a"
          style={{ tone: "friendly", length: "normal", instructions: "Use bullets." }}
          editable
          offline={false}
          loadError={null}
          onTone={() => {}}
          onLength={() => {}}
          onInstructions={onSave}
        />,
      ),
    );
    const ta = host.querySelector<HTMLTextAreaElement>('[data-testid="ans-instructions"]')!;
    act(() => ta.focus());
    act(() => setNativeValue(ta, "Use paragraphs."));
    act(() => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
    });
    act(() => setNativeValue(ta, "Use paragraphs. And more."));
    act(() => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(ta.value).toBe("Use paragraphs.");
    act(() => ta.blur());
    expect(saves).toEqual(["Use paragraphs."]);
  });
});
