// @vitest-environment jsdom
// Item 361: a draft in the box stays with its workspace (docs/design/redesign/flows/account.md, "Switch workspace"). A member's key
// ("buddy", Manut's own chat) is the same in every workspace, so the box is the same box after a switch and showed the words typed in
// the other workspace. These drive the real box and the store's own `shops` change, which is what the switcher ends in.
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { DRAFT_CAP } from "../../app/draftCut";
import { draftShop } from "../../app/draftScope";
import { clearDrafts, draftLeftOut, getDraft, leftOfDraft, markLeftOut, setDraft } from "../../app/drafts";
import { clearHalfDone } from "../../app/signOutClear";
import { handLoose, intoChat, reloadStash, setDraftFiles, STASH_KEY, stashDraft, stashed, takeDraft, takeHanded, takeLoose } from "../../app/stash";
import { getStore, type OutFile } from "../../state/store";
import { MAX_BYTES } from "./attachFiles";
import { carry, forgetCarried, getCarried, noteChip } from "../box/carry";
import { refText, THREAD_DRAG } from "../box/threadContext";
import { handReturned, handSpent, handWords } from "./boxWords";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (name: string): Bot => ({ name, display_name: name, is_default: false, model: "", provider: "", description: "", status: "online", running: false });
/** What the app does when the runtime says which workspace every page shows (`loadShops`), which a switch ends in. */
const inShop = (current: string | null) => act(async () => getStore().dispatch({ type: "shops", list: [], current, left: [] }));

describe("a draft in the box stays with its workspace", () => {
  let host: HTMLDivElement;
  let root: Root;
  // Chat.tsx keys the box by the member's name, so another member is a new box and the same member stays one box across a switch.
  const draw = (name = "buddy", more: Partial<Pick<ComponentProps<typeof Composer>, "autoFocus" | "history" | "maxChars" | "onSend" | "onSendFiles">> = {}) =>
    act(async () => {
      root.render(<Composer key={name} bot={bot(name)} running={false} offline={false} onSend={() => undefined} onStop={() => undefined} {...more} />);
    });
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const enter = () =>
    act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
  /** Pastes files into the box, as the clipboard hands them over (a box with no way to send files takes none). */
  const paste = (...files: File[]) =>
    act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { files } });
      box().dispatchEvent(event);
    });
  const chips = () => [...host.querySelectorAll('[data-testid="attach-chip"]')].map((c) => c.getAttribute("data-name"));
  const outFile = (name: string, text: string): OutFile => ({ name, size: text.length, kind: "file", url: null, attach: "file", read: async () => btoa(text) });

  /** A host whose first read waits for the test (`open`), and the folders it was told to remove. `readStarted` is told when the first read
   *  begins, which is when the box that took the draft has asked for its files. */
  const slowHost = () => {
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let began: () => void = () => undefined;
    const readStarted = new Promise<void>((resolve) => (began = resolve));
    const disk = new Map<string, Uint8Array>();
    const removed: string[] = [];
    let reads = 0;
    setDraftFiles(() => ({
      saveFile: async (folder, name, data) => {
        const path = `/saved/${folder}/${name}`;
        disk.set(path, data);
        return path;
      },
      readFile: async (path) => {
        reads += 1;
        if (reads === 1) {
          began();
          await gate;
        }
        const bytes = disk.get(path);
        if (!bytes) throw new Error("not a file Manut AI saved");
        return bytes;
      },
      removeFiles: async (folder) => void removed.push(folder),
    }));
    return { open: () => open(), readStarted, removed };
  };
  /** Takes a draft with one file into the chat `buddy` of the open workspace, as Open in chat does, while its box is open. */
  const takeIn = async (text = "price list", file = outFile("prices.txt", "hello")) => {
    const kept = (await stashDraft({ text, files: [file], from: "home" }))!;
    await act(async () => intoChat(getStore(), "buddy", takeDraft(kept.id)!));
    return kept;
  };

  beforeEach(() => {
    setLang("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearDrafts();
    forgetCarried();
    // the Drafts list is kept in storage, and a test that sets a draft aside leaves it there
    localStorage.clear();
    reloadStash();
    setDraftFiles(null);
  });

  it("shows the shortened draft warning on opening a joined draft, until the next edit", async () => {
    setDraft("buddy", "xy");
    setDraft("buddy", "a".repeat(DRAFT_CAP - 3), "shop-a");
    await inShop("shop-a");
    await draw();
    expect(host.querySelector('[data-testid="composer-left-out"]')?.getAttribute("role")).toBe("alert");
    await type("new text");
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
  });

  it("reconciles a joined truncated draft and shows its alert while the box stays mounted, until the next edit", async () => {
    const own = "a".repeat(DRAFT_CAP - 3);
    setDraft("buddy", own, "shop-a");
    setDraft("buddy", "xy");
    await draw();
    const before = box();
    expect(before.value).toBe("xy");
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
    await inShop("shop-a");
    expect(box()).toBe(before);
    expect(box().value).toBe(`${own}\n\nx`);
    expect(getDraft("buddy", "shop-a")).toBe(`${own}\n\nx`);
    expect(draftLeftOut("buddy", "shop-a")).toBe(true);
    expect(host.querySelector('[data-testid="composer-left-out"]')?.getAttribute("role")).toBe("alert");
    await type("edited");
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
    expect(draftLeftOut("buddy", "shop-a")).toBe(false);
  });

  it("reconciles a non-truncating adopted draft while the box stays mounted without an alert", async () => {
    setDraft("buddy", "own words", "shop-a");
    setDraft("buddy", "xy");
    await draw();
    const before = box();
    await inShop("shop-a");
    expect(box()).toBe(before);
    expect(box().value).toBe("own words\n\nxy");
    expect(getDraft("buddy", "shop-a")).toBe("own words\n\nxy");
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
  });

  it("shows a pre-existing workspace draft and its left-out alert when an empty mounted box adopts it", async () => {
    setDraft("buddy", "earlier words", "shop-a");
    markLeftOut("buddy", "shop-a");
    await draw();
    const before = box();
    expect(before.value).toBe("");
    await inShop("shop-a");
    expect(box()).toBe(before);
    expect(box().value).toBe("earlier words");
    expect(draftLeftOut("buddy", "shop-a")).toBe(true);
    expect(host.querySelector('[data-testid="composer-left-out"]')?.getAttribute("role")).toBe("alert");
  });

  it("preserves an unflushed edit when the first workspace arrives in the same act", async () => {
    setDraft("buddy", "own", "shop-a");
    await draw();
    const before = box();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "xyz");
      box().dispatchEvent(new Event("input", { bubbles: true }));
      getStore().dispatch({ type: "shops", list: [], current: "shop-a", left: [] });
    });
    expect(box()).toBe(before);
    expect(box().value).toBe("own\n\nxyz");
    expect(getDraft("buddy", "shop-a")).toBe("own\n\nxyz");
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
  });

  it("keeps a paste longer than the draft cap whole when adopting a workspace with no draft of its own", async () => {
    const huge = "p".repeat(DRAFT_CAP + 5);
    await draw();
    const before = box();
    await type(huge);
    expect(before.value).toHaveLength(DRAFT_CAP + 5);
    await inShop("shop-a");
    expect(box()).toBe(before);
    expect(box().value).toBe(huge);
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
  });

  it("clears a stale left-out mark when an unflushed shrink fits exactly on adoption, even after remounting", async () => {
    const own = "a".repeat(DRAFT_CAP - 3);
    setDraft("buddy", own, "shop-a");
    setDraft("buddy", "xy");
    await draw();
    const before = box();
    expect(before.value).toBe("xy");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), "x");
      box().dispatchEvent(new Event("input", { bubbles: true }));
      getStore().dispatch({ type: "shops", list: [], current: "shop-a", left: [] });
    });
    expect(box()).toBe(before);
    expect(box().value).toBe(`${own}\n\nx`);
    expect(draftLeftOut("buddy", "shop-a")).toBe(false);
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
    // Remounting the box must not resurrect a stale left-out alert from the store.
    await inShop("shop-b");
    await inShop("shop-a");
    expect(box().value).toBe(`${own}\n\nx`);
    expect(draftLeftOut("buddy", "shop-a")).toBe(false);
    expect(host.querySelector('[data-testid="composer-left-out"]')).toBeNull();
  });

  describe("pending send and Set aside across first-workspace adoption", () => {
    it.each([
      { label: "plain workspace draft", own: "own", sent: "Hi", appended: "", expected: "own" },
      { label: "workspace draft starting with the sent words plus appended text", own: "Hi from a", sent: "Hi", appended: " there", expected: "Hi from a\n\nthere" },
      { label: "truncated adopted draft", own: "a".repeat(DRAFT_CAP - 3), sent: "xy", appended: "", expected: "a".repeat(DRAFT_CAP - 3) },
    ])("settles a pending send started before adoption ($label)", async ({ own, sent, appended, expected }) => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      setDraft("buddy", own, "shop-a");
      await draw("buddy", { onSend });
      await type(sent);
      await enter();
      await inShop("shop-a");
      if (appended) await type(`${box().value}${appended}`);
      await act(async () => {
        end(true);
      });
      expect(box().value).toBe(expected);
      expect(getDraft("buddy", "shop-a")).toBe(expected);
    });

    it("settles a pending send started before adoption when the person switches away before it finishes", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      setDraft("buddy", "own", "shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      await inShop("shop-b");
      await act(async () => {
        end(true);
      });
      expect(getDraft("buddy", "shop-a")).toBe("own");
    });

    it("settles a pending Set aside started before adoption while keeping the adopted workspace draft", async () => {
      let saved: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (saved = resolve));
      setDraftFiles(() => ({
        saveFile: async (folder, name) => {
          await gate;
          return `/saved/${folder}/${name}`;
        },
        readFile: async () => new Uint8Array(),
        removeFiles: async () => undefined,
      }));
      setDraft("buddy", "own", "shop-a");
      handLoose("buddy", [new File(["hello"], "notes.txt")]);
      await draw("buddy", { onSendFiles: async () => true });
      await type("Hi");
      await act(async () => {
        box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      await act(async () => {
        saved();
      });
      await vi.waitFor(() => expect(box().value).toBe("own"));
      expect(getDraft("buddy", "shop-a")).toBe("own");
    });

    it("settles a pending pre-adoption send in a reopened box after adoption, preserves appended words, and keeps retyped text whole", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      // Plain reopen after adoption: settles to "own"
      setDraft("buddy", "own", "shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      await inShop("shop-b");
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      await act(async () => {
        end(true);
      });
      expect(box().value).toBe("own");
      expect(getDraft("buddy", "shop-a")).toBe("own");

      // Reopened box with appended words: removes "Hi " and keeps "own\n\nthere"
      clearDrafts();
      setDraft("buddy", "own", "shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-a");
      await inShop("shop-b");
      await inShop("shop-a");
      await type("own\n\nHi there");
      await act(async () => {
        end(true);
      });
      expect(box().value).toBe("own\n\nthere");
      expect(getDraft("buddy", "shop-a")).toBe("own\n\nthere");

      // Reopened box cleared and retyped to "own\n\nHi": keeps new text whole
      clearDrafts();
      setDraft("buddy", "own", "shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-a");
      await inShop("shop-b");
      await inShop("shop-a");
      await type("");
      await type("own\n\nHi");
      await act(async () => {
        end(true);
      });
      expect(box().value).toBe("own\n\nHi");
      expect(getDraft("buddy", "shop-a")).toBe("own\n\nHi");
    });

    it("settles a pending pre-adoption send when the workspace draft is pure whitespace up to DRAFT_CAP", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      const spaces = " ".repeat(DRAFT_CAP);
      setDraft("buddy", spaces, "shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-a");
      expect(box().value).toBe(`${spaces}Hi`);
      await act(async () => {
        end(true);
      });
      expect(box().value).toBe(spaces);
      expect(getDraft("buddy", "shop-a")).toBe(spaces);
    });

    it.each([
      { how: "ui.draft", mode: "mounted" },
      { how: "ui.draft", mode: "closed" },
      { how: "ui.draft", mode: "reopened" },
      { how: "paste", mode: "mounted" },
      { how: "paste", mode: "closed" },
      { how: "paste", mode: "reopened" },
    ] as const)("keeps identical replacement text after adoption intact ($how, $mode) for send", async ({ how, mode }) => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      setDraft("buddy", "own", "shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      if (how === "ui.draft") {
        await act(async () => {
          getStore().dispatch({ type: "ui.draft", bot: "buddy", text: "own\n\nHi" });
        });
      } else {
        await act(async () => {
          const el = box();
          el.setSelectionRange(0, el.value.length);
          el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true, cancelable: true }));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "own\n\nHi");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
      if (mode === "closed") {
        await inShop("shop-b");
      } else if (mode === "reopened") {
        await inShop("shop-b");
        await inShop("shop-a");
      }
      await act(async () => {
        end(true);
      });
      if (mode !== "closed") expect(box().value).toBe("own\n\nHi");
      expect(getDraft("buddy", "shop-a")).toBe("own\n\nHi");
    });

    it("keeps identical replacement text after adoption intact across reopen for Set aside", async () => {
      let saved: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (saved = resolve));
      setDraftFiles(() => ({
        saveFile: async (folder, name) => {
          await gate;
          return `/saved/${folder}/${name}`;
        },
        readFile: async () => new Uint8Array(),
        removeFiles: async () => undefined,
      }));
      setDraft("buddy", "own", "shop-a");
      handLoose("buddy", [new File(["hello"], "notes.txt")]);
      await draw("buddy", { onSendFiles: async () => true });
      await type("Hi");
      await act(async () => {
        box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      await act(async () => {
        getStore().dispatch({ type: "ui.draft", bot: "buddy", text: "own\n\nHi" });
      });
      await inShop("shop-b");
      await inShop("shop-a");
      await act(async () => {
        saved();
      });
      expect(box().value).toBe("own\n\nHi");
      expect(getDraft("buddy", "shop-a")).toBe("own\n\nHi");
    });

    it.each(["mounted", "closed", "reopened"] as const)("keeps identical paste replacement after adoption intact ($0) for Set aside", async (mode) => {
      let saved: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (saved = resolve));
      setDraftFiles(() => ({
        saveFile: async (folder, name) => {
          await gate;
          return `/saved/${folder}/${name}`;
        },
        readFile: async () => new Uint8Array(),
        removeFiles: async () => undefined,
      }));
      setDraft("buddy", "own", "shop-a");
      handLoose("buddy", [new File(["hello"], "notes.txt")]);
      await draw("buddy", { onSendFiles: async () => true });
      await type("Hi");
      await act(async () => {
        box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      await inShop("shop-a");
      expect(box().value).toBe("own\n\nHi");
      await act(async () => {
        const el = box();
        el.setSelectionRange(0, el.value.length);
        el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true, cancelable: true }));
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "own\n\nHi");
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      if (mode === "closed") {
        await inShop("shop-b");
      } else if (mode === "reopened") {
        await inShop("shop-b");
        await inShop("shop-a");
      }
      await act(async () => {
        saved();
      });
      if (mode !== "closed") expect(box().value).toBe("own\n\nHi");
      expect(getDraft("buddy", "shop-a")).toBe("own\n\nHi");
    });
  });

  describe("non-adopted pending operation ownership", () => {
    const replaceHi = async (how: "ui.draft" | "paste" | "backspace-retype") => {
      if (how === "ui.draft") {
        await act(async () => {
          getStore().dispatch({ type: "ui.draft", bot: "buddy", text: "Hi" });
        });
      } else if (how === "paste") {
        await act(async () => {
          const el = box();
          el.setSelectionRange(0, el.value.length);
          el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", bubbles: true, cancelable: true }));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "Hi");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
      } else {
        await act(async () => {
          const el = box();
          el.setSelectionRange(2, 2);
          el.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", bubbles: true, cancelable: true }));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "H");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
          const el = box();
          el.setSelectionRange(1, 1);
          el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "i", bubbles: true, cancelable: true }));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "Hi");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    };

    it.each([
      { how: "ui.draft", mode: "open" },
      { how: "ui.draft", mode: "closed" },
      { how: "ui.draft", mode: "reopened" },
      { how: "paste", mode: "open" },
      { how: "paste", mode: "closed" },
      { how: "paste", mode: "reopened" },
      { how: "backspace-retype", mode: "open" },
      { how: "backspace-retype", mode: "closed" },
      { how: "backspace-retype", mode: "reopened" },
    ] as const)("keeps replaced text whole for pending send without adoption ($how, $mode)", async ({ how, mode }) => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await replaceHi(how);
      if (mode === "closed") {
        await inShop("shop-b");
      } else if (mode === "reopened") {
        await inShop("shop-b");
        await inShop("shop-a");
      }
      await act(async () => {
        end(true);
      });
      if (mode !== "closed") expect(box().value).toBe("Hi");
      expect(getDraft("buddy", "shop-a")).toBe("Hi");
    });

    it.each([
      { how: "ui.draft", mode: "open" },
      { how: "ui.draft", mode: "closed" },
      { how: "ui.draft", mode: "reopened" },
      { how: "paste", mode: "open" },
      { how: "paste", mode: "closed" },
      { how: "paste", mode: "reopened" },
      { how: "backspace-retype", mode: "open" },
      { how: "backspace-retype", mode: "closed" },
      { how: "backspace-retype", mode: "reopened" },
    ] as const)("keeps replaced text whole for pending Set aside without adoption ($how, $mode)", async ({ how, mode }) => {
      let saved: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (saved = resolve));
      setDraftFiles(() => ({
        saveFile: async (folder, name) => {
          await gate;
          return `/saved/${folder}/${name}`;
        },
        readFile: async () => new Uint8Array(),
        removeFiles: async () => undefined,
      }));
      await inShop("shop-a");
      handLoose("buddy", [new File(["hello"], "notes.txt")], "shop-a");
      await draw("buddy", { onSendFiles: async () => true });
      await type("Hi");
      await act(async () => {
        box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      await replaceHi(how);
      if (mode === "closed") {
        await inShop("shop-b");
      } else if (mode === "reopened") {
        await inShop("shop-b");
        await inShop("shop-a");
      }
      await act(async () => {
        saved();
      });
      if (mode !== "closed") expect(box().value).toBe("Hi");
      expect(getDraft("buddy", "shop-a")).toBe("Hi");
    });
  });

  it("removes sent chips only in the workspace of a slow send, even with the same id elsewhere", async () => {
    let finish!: (ok: boolean) => void;
    await inShop("shop-a");
    carry("buddy", noteChip("first", "", {}, "same")!);
    await draw("buddy", { onSend: () => new Promise<boolean>((resolve) => (finish = resolve)) });
    await enter();
    await inShop("shop-b");
    expect(host.querySelector('[data-testid="carry-chip"]')).toBeNull();
    const second = noteChip("second", "", {}, "same")!;
    await act(async () => { carry("buddy", second); });
    await act(async () => finish(true));
    expect(getCarried("buddy")).toEqual([second]);
    await inShop("shop-a");
    expect(getCarried("buddy")).toEqual([]);
  });

  // Each test starts with no workspace known (`clearDrafts`, in the cleanup above, forgets the one it was told of).
  it("keeps the box, and its words, when the first workspace is learnt: a draft from before drafts knew their workspace goes to it", async () => {
    setDraft("buddy", "typed before the workspace was known");
    await draw();
    const before = box();
    expect(before.value).toBe("typed before the workspace was known");
    await inShop("shop-a");
    // the same box: it was open, and the person may be typing in it
    expect(box()).toBe(before);
    expect(box().value).toBe("typed before the workspace was known");
    await type("typed before the workspace was known, and more");
    expect(getDraft("buddy")).toBe("typed before the workspace was known, and more");
    // it is shop-a's from here on, not shop-b's
    await inShop("shop-b");
    expect(box().value).toBe("");
    await inShop("shop-a");
    expect(box().value).toBe("typed before the workspace was known, and more");
  });

  it("shows an empty box for the same member in the other workspace, and the draft again on the way back", async () => {
    await inShop("shop-a");
    await draw();
    await type("a half-typed message");
    expect(getDraft("buddy")).toBe("a half-typed message");

    await inShop("shop-b");
    expect(box().value).toBe("");
    expect(getDraft("buddy")).toBe("");

    // what is typed there stays there
    await type("shop b's own words");
    await inShop("shop-a");
    expect(box().value).toBe("a half-typed message");
    expect(getDraft("buddy")).toBe("a half-typed message");
    await inShop("shop-b");
    expect(box().value).toBe("shop b's own words");
  });

  it("shows nothing of one workspace's draft in the other's box even when the other has none and the box is never typed in", async () => {
    await inShop("shop-a");
    setDraft("buddy", "kept in a");
    await draw();
    expect(box().value).toBe("kept in a");
    await inShop("shop-b");
    expect(box().value).toBe("");
    // another member's draft is its own too
    await draw("kami");
    await type("for kami in b");
    await inShop("shop-a");
    expect(box().value).toBe("");
    await draw("buddy");
    expect(box().value).toBe("kept in a");
  });

  it("does not move a coding chat's words: it belongs to no workspace", async () => {
    await inShop("shop-a");
    await draw("agent:s1");
    await type("fix the failing test");
    const before = box();
    await inShop("shop-b");
    expect(box()).toBe(before);
    expect(box().value).toBe("fix the failing test");
    expect(getDraft("agent:s1")).toBe("fix the failing test");
  });

  it("keeps the words when the person is signed out, which tells no workspace: the draft is saved and the box still shows it", async () => {
    await inShop("shop-a");
    await draw();
    await type("typed while still signed in");
    const before = box();
    await inShop(null);
    expect(box()).toBe(before);
    expect(box().value).toBe("typed while still signed in");
    await inShop("shop-a");
    expect(box().value).toBe("typed while still signed in");
  });

  // The box that a switch leaves writes as it goes, and by then the open workspace is already the other one: what it writes names the workspace
  // it was opened in. Walking through earlier prompts is the case that writes as it is left: the prompt on show is the draft while the walk
  // lasts, and the words typed before the walk are put back as the draft when the box is left in it.
  it("puts the words typed before a walk through earlier prompts back in the workspace the box was opened in when a switch leaves it mid-walk", async () => {
    await inShop("shop-a");
    await draw("buddy", { history: ["an earlier prompt"] });
    await type("words typed before the walk");
    await act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    });
    // the walk has begun: the earlier prompt is on show and is the draft for now
    expect(box().value).toBe("an earlier prompt");
    expect(getDraft("buddy", "shop-a")).toBe("an earlier prompt");

    await inShop("shop-b");
    // the other workspace's box has nothing of the first's, and the first has the words it was typed with, not the prompt on show
    expect(box().value).toBe("");
    expect(getDraft("buddy", "shop-b")).toBe("");
    expect(getDraft("buddy", "shop-a")).toBe("words typed before the walk");
    await inShop("shop-a");
    expect(box().value).toBe("words typed before the walk");
  });

  it("sets a draft aside under the workspace the box is in: that workspace's Drafts have it, and the other's have none", async () => {
    await inShop("shop-a");
    await draw();
    await type("a thought to keep for later");
    // Cmd+S (Ctrl+S off a Mac, which is what jsdom is): the draft leaves the box for Drafts on Home
    await act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(stashed().map((e) => e.text)).toEqual(["a thought to keep for later"]));
    expect(box().value).toBe("");
    await inShop("shop-b");
    expect(stashed()).toEqual([]);
    await inShop("shop-a");
    expect(stashed().map((e) => e.shop)).toEqual(["shop-a"]);
  });

  // Words handed between the boxes of a chat (boxWords.ts): a send that failed after its box had gone gives back what Attach as file made
  // to the box open for that chat now, and a send that took the words tells that box what it took. The sender names the chat by its key,
  // as it always has, and the box was opened in the workspace that is shown.
  describe("words handed to the box of its chat", () => {
    it("takes the words a failed send gives back, named by the chat's key, in front of what was typed", async () => {
      await inShop("shop-a");
      await draw();
      await type("Summarise it");
      let took = false;
      await act(async () => {
        took = handWords("buddy", ["Words that came back"]);
      });
      expect(took).toBe(true);
      expect(box().value).toBe("Words that came back\n\nSummarise it");
    });

    it("takes out of what it holds the words a send took, named by the chat's key", async () => {
      await inShop("shop-a");
      setDraft("buddy", "Translate a message");
      await draw();
      expect(box().value).toBe("Translate a message");
      let took = false;
      await act(async () => {
        took = handSpent("buddy", "Translate a message");
      });
      expect(took).toBe(true);
      expect(box().value).toBe("");
    });

    it("is not handed what a send that began in the other workspace ends with: the box open now is not that send's to change", async () => {
      await inShop("shop-a");
      await draw();
      await type("typed in a");
      await inShop("shop-b");
      await type("typed in b");
      let lateWords = true;
      let lateSpent = true;
      await act(async () => {
        // a send that began in shop-a and ends after the switch names the workspace its box was opened in
        lateWords = handWords("buddy", ["words of a send from a"], "shop-a");
        lateSpent = handSpent("buddy", "typed in b", "shop-a");
      });
      // nothing was taken, so the sender keeps its words as shop-a's draft, and the box here is as it was
      expect(lateWords).toBe(false);
      expect(lateSpent).toBe(false);
      expect(box().value).toBe("typed in b");
      // the box takes what names its own workspace
      let here = false;
      await act(async () => {
        here = handWords("buddy", ["for b"], "shop-b");
      });
      expect(here).toBe(true);
      expect(box().value).toBe("for b\n\ntyped in b");
    });

    it("is the box of the first workspace learnt when it was opened before one was known, however the words are addressed", async () => {
      // a precondition, so that this cannot pass in a run where a workspace was already known
      expect(draftShop()).toBe("");
      await draw();
      await type("typed before the workspace was known");
      await inShop("shop-a");
      let took = false;
      // a sender that names no workspace means the one that is open
      await act(async () => {
        took = handWords("buddy", ["open one"]);
      });
      expect(took).toBe(true);
      // a send from this very box that ends now names the workspace it was opened in, which was none
      await act(async () => {
        took = handWords("buddy", ["from this box"], "");
      });
      expect(took).toBe(true);
      expect(box().value).toBe("from this box\n\nopen one\n\ntyped before the workspace was known");
      // and not another workspace's
      await act(async () => {
        took = handWords("buddy", ["other"], "shop-b");
      });
      expect(took).toBe(false);
    });

    it("tells no box of the open workspace what a send took when the send began in the other and ends after the switch", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { onSend });
      await type("Translate a message");
      await enter();
      // the send is on its way (Home makes a thread first), and the person switches and types the same words in the other workspace
      await inShop("shop-b");
      await type("Translate a message");
      await act(async () => {
        end(true);
      });
      // the send took shop-a's words and no box of shop-a is open to tell, so shop-b's box holds what it held
      expect(box().value).toBe("Translate a message");
      expect(getDraft("buddy", "shop-b")).toBe("Translate a message");
    });

    it("gives the words of a send that failed after the switch back to the draft of the workspace it began in, and none to the box open now", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSendFiles = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { maxChars: 100, onSendFiles });
      // a paste past the limit goes as a file, and a few words are typed after it
      await type("a".repeat(101));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      expect(box().value).toBe("");
      await type("Hi");
      await enter();
      await inShop("shop-b");
      await type("typed in b");
      await act(async () => {
        end(false);
      });
      // nothing went: the words are shop-a's draft again, in front of what was typed there, and shop-b's box took none of them
      expect(box().value).toBe("typed in b");
      expect(getDraft("buddy", "shop-b")).toBe("typed in b");
      expect(getDraft("buddy", "shop-a")).toBe(`${"a".repeat(101)}\n\nHi`);
    });

    it("reaches a coding chat's box whichever workspace is open, as its words are the same in every one", async () => {
      await inShop("shop-a");
      await draw("agent:s1");
      await type("fix the failing test");
      await inShop("shop-b");
      let took = false;
      await act(async () => {
        took = handWords("agent:s1", ["words that came back"]);
      });
      expect(took).toBe(true);
      expect(box().value).toBe("words that came back\n\nfix the failing test");
    });

    it("reaches the box this chat opens again once the first workspace is learnt, when its send began before any was known", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSendFiles = () => new Promise<boolean>((resolve) => (end = resolve));
      // a precondition, so that this cannot pass in a run where a workspace was already known
      expect(draftShop()).toBe("");
      await draw("buddy", { maxChars: 100, onSendFiles });
      await type("a".repeat(101));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      await type("Hi");
      await enter();
      // the person leaves the chat while the file is on its way, and then the runtime says which workspace is shown: the draft left under
      // none goes to it, and the chat is opened again in it
      await act(async () => root.render(<div />));
      await inShop("shop-a");
      await draw("buddy", { maxChars: 100, onSendFiles });
      expect(box().value).toBe("Hi");
      await act(async () => {
        end(false);
      });
      // nothing went: the box open now is of the workspace the first was opened in, though it names another key than it did, so it is handed the words
      expect(box().value).toBe(`${"a".repeat(101)}\n\nHi`);
    });
  });

  // A send, or a Set aside, that ends after its box has gone (the person left the chat or switched workspace while it was on its way) took
  // words out of that box's chat. No box of it may be open to be told (`handSpent`), and then the draft is what is left to settle: the words
  // that went must not come back from it, in the workspace the box was opened in, however late the send ends (CodeRabbit standard, rules 1
  // and 5). A draft that was changed since the box left is not the box's to change, and a draft the sender has already cleared is not cleared twice.
  describe("a send or a Set aside that ends after its box has gone", () => {
    it("takes what a send took out of the draft of the workspace it began in, and nothing of the one shown now", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { onSend });
      await type("Translate a message");
      await enter();
      await inShop("shop-b");
      await type("typed in b");
      await act(async () => {
        end(true);
      });
      // it went, so the box does not offer it again when the person comes back to the workspace it began in
      expect(getDraft("buddy", "shop-a")).toBe("");
      expect(getDraft("buddy", "shop-b")).toBe("typed in b");
      expect(box().value).toBe("typed in b");
      await inShop("shop-a");
      expect(box().value).toBe("");
    });

    it("keeps what was typed after the send began, as an open box does", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { onSend });
      await type("Translate a message");
      await enter();
      // the box stays open while a send is slow: this is the next message's
      await type("Translate a message and then some");
      await inShop("shop-b");
      await act(async () => {
        end(true);
      });
      expect(getDraft("buddy", "shop-a")).toBe("and then some");
      await inShop("shop-a");
      expect(box().value).toBe("and then some");
    });

    it("takes all of what it took from a draft that holds less of it, as a draft is kept to its limit and the box is not", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { onSend });
      // one more than a draft holds: the box keeps the paste whole, and the draft is cut (app/draftCut.ts)
      await type("x".repeat(DRAFT_CAP + 1));
      expect(getDraft("buddy", "shop-a")).toHaveLength(DRAFT_CAP);
      await enter();
      await inShop("shop-b");
      await act(async () => {
        end(true);
      });
      expect(getDraft("buddy", "shop-a")).toBe("");
    });

    it("does not take it twice from a draft the sender has already settled itself, as a sender that writes its own copy does when it ends", async () => {
      let end: (went: boolean) => void = () => undefined;
      // a sender that settles its own copy of the draft as it ends: its write is a new one, so the box's settling finds another draft than it left
      const onSend = () =>
        new Promise<boolean>((resolve) => {
          end = (went) => {
            setDraft("buddy", leftOfDraft("Hi", getDraft("buddy", "shop-a")), "shop-a");
            resolve(went);
          };
        });
      await inShop("shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      // the same words are typed again while the send is slow, and then the person switches
      await type("Hi Hi");
      await inShop("shop-b");
      await act(async () => {
        end(true);
      });
      // the sender took the first "Hi" out of the draft; a second taking would take the one typed since, which is the next message
      expect(getDraft("buddy", "shop-a")).toBe("Hi");
    });

    // A sender that cannot wait for the send to return, because what it does next leaves the page and the page's leave keeps the draft in
    // Drafts (Home opens the chat it started), is given a `settle` to call at the moment the send has gone. It is the box's own settling, so it
    // is bound to the draft the box left as any is, and it happens once, however many times it is asked for.
    describe("a sender that settles early, through the `settle` it is given", () => {
      type Settle = () => void;
      let settleNow: Settle = () => undefined;
      let end: (went: boolean) => void = () => undefined;
      const onSend = (_text: string, _how?: unknown, _key?: unknown, _shop?: string, settle?: Settle) =>
        new Promise<boolean>((resolve) => {
          settleNow = () => settle?.();
          end = resolve;
        });

      it("has the draft hold only what was typed after the words that went, at once, and not as the box next draws", async () => {
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type("Hi");
        await enter();
        let atSettle = "not read";
        await act(async () => {
          settleNow();
          // read in the task that settled, as a page left in that task would be: the draft is what Drafts would keep
          atSettle = getDraft("buddy", "shop-a");
        });
        expect(atSettle).toBe("");
        expect(box().value).toBe("");
      });

      it("settles once: the same words typed again after it are not taken by the settling the box does when the send returns", async () => {
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type("Hi");
        await enter();
        await act(async () => {
          settleNow();
        });
        expect(box().value).toBe("");
        // the same words are typed again before the send returns, which is the next message
        await type("Hi");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi");
        expect(getDraft("buddy", "shop-a")).toBe("Hi");
      });

      it("takes the words out of the box that opened again, once, and leaves the same words typed in it after that", async () => {
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type("Hi");
        await enter();
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi");
        await act(async () => {
          settleNow();
        });
        expect(box().value).toBe("");
        await type("Hi");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi");
      });
    });

    it("leaves a draft that another box of the chat wrote after this one was left: it is the person's words, whatever the send took", async () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      await inShop("shop-a");
      await draw("buddy", { onSend });
      await type("Hi");
      await enter();
      await inShop("shop-b");
      // the person comes back, writes more, and leaves again before the send has ended: the box that opens reads what was left, and none
      // is open when the send ends to be told what it took
      await inShop("shop-a");
      await type("Hi again, and a longer one");
      await inShop("shop-b");
      await act(async () => {
        end(true);
      });
      expect(getDraft("buddy", "shop-a")).toBe("Hi again, and a longer one");
    });

    // A draft is the send's to settle only while nothing has written it since the box that began the send left it (`draftRev`). What the draft
    // holds says nothing of that: a draft typed anew can be the very same words, or a message that begins with them. A box that is open
    // again reads the draft with the words in it, so it takes them out of what it holds by their text, as whole words (`leftOfReopened`).
    describe("settles only the draft its box left, which a draft written since is not", () => {
      let end: (went: boolean) => void = () => undefined;
      const onSend = () => new Promise<boolean>((resolve) => (end = resolve));
      /** "Hi" is sent from the box of shop-a, which is left and opened again while the send is slow: the box that opens reads "Hi". */
      const sentAndBack = async (more: Partial<Pick<ComponentProps<typeof Composer>, "maxChars">> = {}) => {
        await inShop("shop-a");
        await draw("buddy", { onSend, ...more });
        await type("Hi");
        await enter();
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi");
      };
      const editWithBeforeInput = (start: number, endPos: number, inputType: string, nextValue: string) =>
        act(async () => {
          const el = box();
          el.setSelectionRange(start, endPos);
          const ev = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
          el.dispatchEvent(ev);
          if (!ev.defaultPrevented) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, nextValue);
            el.dispatchEvent(new Event("input", { bubbles: true }));
          }
        });

      it.each(["Hi again", "Hi"])("keeps %s whole when replaced in a single edit over the sent prefix", async (fresh) => {
        await sentAndBack();
        await editWithBeforeInput(0, 2, "insertFromPaste", fresh);
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe(fresh);
        expect(getDraft("buddy", "shop-a")).toBe(fresh);
      });

      it("keeps Hi Hi whole when inserting before the sent prefix in a reopened box", async () => {
        await sentAndBack();
        await editWithBeforeInput(0, 0, "insertText", "Hi Hi");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi Hi");
        expect(getDraft("buddy", "shop-a")).toBe("Hi Hi");
      });

      it("still strips the sent prefix when appending after it in a reopened box", async () => {
        await sentAndBack();
        await editWithBeforeInput(2, 2, "insertText", "Hi again");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("again");
        expect(getDraft("buddy", "shop-a")).toBe("again");
      });

      it("does not clear the inherited prefix when beforeinput is prevented at maxChars", async () => {
        await sentAndBack({ maxChars: 2 });
        let prevented = false;
        await act(async () => {
          const el = box();
          el.setSelectionRange(0, 0);
          const ev = new InputEvent("beforeinput", { inputType: "insertText", data: "x", bubbles: true, cancelable: true });
          el.dispatchEvent(ev);
          prevented = ev.defaultPrevented;
        });
        expect(prevented).toBe(true);
        // A later input without another beforeinput must not think the prevented edit touched the prefix.
        await type("Hi again");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("again");
        expect(getDraft("buddy", "shop-a")).toBe("again");
      });

      it("keeps a there when Backspace at 1..1 deletes the sent character in a reopened box holding aa there", async () => {
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type("a");
        await enter();
        await type("aa there");
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("aa there");
        await editWithBeforeInput(1, 1, "deleteContentBackward", "a there");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("a there");
        expect(getDraft("buddy", "shop-a")).toBe("a there");
      });

      it("keeps Hi there when deleteWordBackward at 3..3 removes the sent word in a reopened box holding Hi Hi there", async () => {
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type("Hi");
        await enter();
        await type("Hi Hi there");
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi Hi there");
        await editWithBeforeInput(3, 3, "deleteWordBackward", "Hi there");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi there");
        expect(getDraft("buddy", "shop-a")).toBe("Hi there");
      });

      it("keeps Hi there when typing i there after Hi and deleting the last inherited character with Backspace at 2..2", async () => {
        await sentAndBack();
        await editWithBeforeInput(2, 2, "insertText", "Hii there");
        await editWithBeforeInput(2, 2, "deleteContentBackward", "Hi there");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi there");
        expect(getDraft("buddy", "shop-a")).toBe("Hi there");
      });

      it("still strips Hi when Backspace only deletes after the inherited prefix", async () => {
        await sentAndBack();
        await editWithBeforeInput(2, 2, "insertText", "Hi there");
        await editWithBeforeInput(8, 8, "deleteContentBackward", "Hi ther");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("ther");
        expect(getDraft("buddy", "shop-a")).toBe("ther");
      });

      it("keeps replacement text whole when insertReplacementText runs with caret inside the inherited prefix", async () => {
        await sentAndBack();
        await editWithBeforeInput(1, 1, "insertReplacementText", "Hi again");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi again");
        expect(getDraft("buddy", "shop-a")).toBe("Hi again");
      });

      it("keeps H again whole when insertReplacementText runs at 1..1 inside an inherited word starting with H", async () => {
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type("H");
        await enter();
        await type("Hi");
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi");
        await editWithBeforeInput(1, 1, "insertReplacementText", "H again");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("H again");
        expect(getDraft("buddy", "shop-a")).toBe("H again");
      });

      it.each(["Hi", "Hi again"])("keeps %s whole in a third box after clearing and retyping in the second box", async (fresh) => {
        await sentAndBack();
        await type("");
        await type(fresh);
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe(fresh);
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe(fresh);
        expect(getDraft("buddy", "shop-a")).toBe(fresh);
      });

      it("still clears an unedited draft in a third box when the draft revision matches the send", async () => {
        await sentAndBack();
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("");
        expect(getDraft("buddy", "shop-a")).toBe("");
      });

      it("keeps identically replaced text whole across another reopen and when settling a closed box", async () => {
        await sentAndBack();
        await editWithBeforeInput(0, 2, "insertFromPaste", "Hi");
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi");
        expect(getDraft("buddy", "shop-a")).toBe("Hi");

        // Partial identical replacement (1..2 "i" -> "Hi") also survives a third box.
        clearDrafts();
        await sentAndBack();
        await editWithBeforeInput(1, 2, "insertFromPaste", "Hi");
        await inShop("shop-b");
        await inShop("shop-a");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi");
        expect(getDraft("buddy", "shop-a")).toBe("Hi");

        // Staying in shop-b after identical replacement leaves the closed draft whole via settleSent.
        clearDrafts();
        await sentAndBack();
        await editWithBeforeInput(0, 2, "insertFromPaste", "Hi");
        await inShop("shop-b");
        await act(async () => {
          end(true);
        });
        expect(getDraft("buddy", "shop-a")).toBe("Hi");
      });

      it("strips the sent prefix in a third box after appending in the second box", async () => {
        await sentAndBack();
        await editWithBeforeInput(2, 2, "insertText", "Hi again");
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi again");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("again");
        expect(getDraft("buddy", "shop-a")).toBe("again");
      });

      it("keeps identical text put back via ui.draft whole across another reopen and when settling a closed box", async () => {
        await sentAndBack();
        await act(async () => {
          getStore().dispatch({ type: "ui.draft", bot: "buddy", text: "Hi" });
        });
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("Hi");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("Hi");
        expect(getDraft("buddy", "shop-a")).toBe("Hi");

        // Staying in shop-b after ui.draft sets identical "Hi" also leaves the closed draft whole via settleSent.
        clearDrafts();
        await sentAndBack();
        await act(async () => {
          getStore().dispatch({ type: "ui.draft", bot: "buddy", text: "Hi" });
        });
        await inShop("shop-b");
        await act(async () => {
          end(true);
        });
        expect(getDraft("buddy", "shop-a")).toBe("Hi");
      });

      it("clears a reopened box when the pending send exceeded DRAFT_CAP, and preserves words appended after it", async () => {
        const longText = "x".repeat(DRAFT_CAP + 5);
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type(longText);
        await enter();
        await inShop("shop-b");
        await inShop("shop-a");
        expect(box().value).toBe("x".repeat(DRAFT_CAP));
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("");
        expect(getDraft("buddy", "shop-a")).toBe("");

        // With words appended after the cut draft in the reopened box, only the cut sent prefix leaves.
        clearDrafts();
        await inShop("shop-a");
        await draw("buddy", { onSend });
        await type(longText);
        await enter();
        await inShop("shop-b");
        await inShop("shop-a");
        await editWithBeforeInput(DRAFT_CAP, DRAFT_CAP, "insertText", `${"x".repeat(DRAFT_CAP)} next`);
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("next");
        expect(getDraft("buddy", "shop-a")).toBe("next");
      });

      it("still strips the sent prefix after more than 20 reopen-and-append cycles while the send is pending", async () => {
        await sentAndBack();
        let current = "Hi";
        for (let i = 1; i <= 21; i += 1) {
          const next = `${current} w${i}`;
          await editWithBeforeInput(current.length, current.length, "insertText", next);
          current = next;
          await inShop("shop-b");
          await inShop("shop-a");
        }
        expect(box().value).toBe(current);
        await act(async () => {
          end(true);
        });
        const expected = current.slice("Hi ".length);
        expect(box().value).toBe(expected);
        expect(getDraft("buddy", "shop-a")).toBe(expected);
      });

      it("leaves a message written over the words that went in the box that opened again, though it begins with the same letters", async () => {
        await sentAndBack();
        await type("High priority");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("High priority");
        expect(getDraft("buddy", "shop-a")).toBe("High priority");
      });

      it("takes the words that went out of the box that opened again and was typed in after them, and keeps what was typed", async () => {
        await sentAndBack();
        await type("Hi there");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("there");
        expect(getDraft("buddy", "shop-a")).toBe("there");
      });

      it("takes them as well when what was typed after them began on a new line", async () => {
        await sentAndBack();
        await type("Hi\nthere");
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("there");
        expect(getDraft("buddy", "shop-a")).toBe("there");
      });

      it.each(["Hi", "Hi again"])("keeps %s typed anew after clearing the reopened box", async (fresh) => {
        await sentAndBack();
        await type("");
        await type(fresh);
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe(fresh);
        expect(getDraft("buddy", "shop-a")).toBe(fresh);
      });

      it("leaves a draft typed anew to the very words that went when no box is open to be told", async () => {
        await sentAndBack();
        await type("");
        await type("Hi");
        await inShop("shop-b");
        await act(async () => {
          end(true);
        });
        expect(getDraft("buddy", "shop-a")).toBe("Hi");
      });

      it("takes the words out of a box that opened again and was not typed in, as it does from a draft nobody wrote since", async () => {
        await sentAndBack();
        await act(async () => {
          end(true);
        });
        expect(box().value).toBe("");
        expect(getDraft("buddy", "shop-a")).toBe("");
      });

      it("holds for a Set aside as for a send: the words typed anew while its files were saved are not taken", async () => {
        let saved: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => (saved = resolve));
        setDraftFiles(() => ({
          saveFile: async (folder, name) => {
            await gate;
            return `/saved/${folder}/${name}`;
          },
          readFile: async () => new Uint8Array(),
          removeFiles: async () => undefined,
        }));
        await inShop("shop-a");
        handLoose("buddy", [new File(["hello"], "notes.txt")], "shop-a");
        await draw();
        await type("a thought to keep for later");
        await act(async () => {
          box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
        });
        await inShop("shop-b");
        await inShop("shop-a");
        await type("");
        await type("a thought to keep for later");
        await inShop("shop-b");
        await act(async () => {
          saved();
        });
        // the draft is in Drafts (kept to storage as it is made), and no box of shop-a is open to be told what the save took
        await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(STASH_KEY) ?? "[]")).toHaveLength(1));
        expect(getDraft("buddy", "shop-a")).toBe("a thought to keep for later");
      });
    });

    it("takes what a Set aside took out of the draft of the workspace it began in when its files are saved after a switch, and lists the draft there", async () => {
      // the host saves each file when the test lets it
      let saved: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (saved = resolve));
      setDraftFiles(() => ({
        saveFile: async (folder, name) => {
          await gate;
          return `/saved/${folder}/${name}`;
        },
        readFile: async () => new Uint8Array(),
        removeFiles: async () => undefined,
      }));
      await inShop("shop-a");
      handLoose("buddy", [new File(["hello"], "notes.txt")], "shop-a");
      await draw();
      await type("a thought to keep for later");
      await act(async () => {
        box().dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
      });
      await inShop("shop-b");
      await act(async () => {
        saved();
      });
      await inShop("shop-a");
      await vi.waitFor(() => expect(stashed().map((e) => [e.shop, e.text])).toEqual([["shop-a", "a thought to keep for later"]]));
      // the draft is in shop-a's Drafts now, so the box does not hold it as well
      expect(getDraft("buddy", "shop-a")).toBe("");
      expect(box().value).toBe("");
    });

    it("names the workspace its box was opened in when it hands a send with files on, however long the files took to check", async () => {
      // each file is asked for a byte first: hold that until the person has switched
      let checked: () => void = () => undefined;
      const gate = new Promise<ArrayBuffer>((resolve) => (checked = () => resolve(new ArrayBuffer(1))));
      const slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(() => ({ arrayBuffer: () => gate }) as unknown as Blob);
      const onSendFiles = vi.fn(async (..._args: unknown[]) => true);
      try {
        await inShop("shop-a");
        handLoose("buddy", [new File(["hello"], "notes.txt")], "shop-a");
        await draw("buddy", { onSendFiles });
        await type("see attached");
        await enter();
        await inShop("shop-b");
        await act(async () => {
          checked();
        });
        expect(onSendFiles).toHaveBeenCalledTimes(1);
        // text, files, how, key, what the box took, and the workspace it was opened in
        expect(onSendFiles.mock.calls[0]![4]).toBe("see attached");
        expect(onSendFiles.mock.calls[0]![5]).toBe("shop-a");
      } finally {
        slice.mockRestore();
      }
    });
  });

  // A file is part of the message a person has half written, so it stays with its workspace and chat as the words do (CodeRabbit on #1096). The
  // box is made again when another workspace is shown, and what it held as chips is not in its draft: the files are kept for the box that
  // opens in the same workspace for the same chat, and for no other.
  describe("a file attached and not yet sent", () => {
    const onSendFiles = async () => true;

    it("is in the box of its own workspace again when the person comes back, once, and in the box of no other", async () => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      await paste(new File(["hello"], "notes.txt"));
      expect(chips()).toEqual(["notes.txt"]);
      await inShop("shop-b");
      expect(chips()).toEqual([]);
      await inShop("shop-a");
      expect(chips()).toEqual(["notes.txt"]);
      // each way back carries the same file, and none is added: the box that took it let go of what was kept
      await inShop("shop-b");
      await inShop("shop-a");
      expect(chips()).toEqual(["notes.txt"]);
    });

    it("keeps each workspace's files apart: the same chat in each has its own", async () => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      await paste(new File(["a"], "from-a.txt"));
      await inShop("shop-b");
      await paste(new File(["b"], "from-b.txt"));
      expect(chips()).toEqual(["from-b.txt"]);
      await inShop("shop-a");
      expect(chips()).toEqual(["from-a.txt"]);
      await inShop("shop-b");
      expect(chips()).toEqual(["from-b.txt"]);
    });

    it("is not taken by the box of another chat in the same workspace", async () => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      await paste(new File(["a"], "notes.txt"));
      await inShop("shop-b");
      await draw("friren", { onSendFiles });
      await inShop("shop-a");
      expect(chips()).toEqual([]);
      await draw("buddy", { onSendFiles });
      expect(chips()).toEqual(["notes.txt"]);
    });

    it("stays with a send that has it while the send is on its way, and a send that went leaves none in the box that opened again", async () => {
      // each file is asked for a byte first, which a stand-in answers at once
      const slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(() => ({ arrayBuffer: async () => new ArrayBuffer(1) }) as unknown as Blob);
      let end: (went: boolean) => void = () => undefined;
      const sending = vi.fn(() => new Promise<boolean>((resolve) => (end = resolve)));
      try {
        await inShop("shop-a");
        await draw("buddy", { onSendFiles: sending });
        await paste(new File(["hello"], "notes.txt"));
        await type("see attached");
        await enter();
        await vi.waitFor(() => expect(sending).toHaveBeenCalledTimes(1));
        await inShop("shop-b");
        await inShop("shop-a");
        expect(chips()).toEqual([]);
        await act(async () => {
          end(true);
        });
        // the files went with the message, so they are not a second copy in the box (a send that did not go gives them back: the tests below)
        expect(chips()).toEqual([]);
      } finally {
        slice.mockRestore();
      }
    });

    it("is kept when it came from Drafts and the box already let go of its saved copy, as that copy is not there to read again", async () => {
      const disk = slowHost();
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      const kept = await takeIn();
      await disk.readStarted;
      await act(async () => {
        disk.open();
      });
      await vi.waitFor(() => expect(chips()).toEqual(["prices.txt"]));
      await vi.waitFor(() => expect(disk.removed).toEqual([kept.folder]));
      await inShop("shop-b");
      await inShop("shop-a");
      expect(chips()).toEqual(["prices.txt"]);
      // the saved copy went once, when the box held the file, and is not read or removed again
      expect(disk.removed).toEqual([kept.folder]);
    });

    it("is not a second copy of what Attach as file made: those words come back as the draft, and the file does not", async () => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles, maxChars: 50 });
      await type("w".repeat(60));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      expect(box().value).toBe("");
      expect(chips()).toHaveLength(1);
      await inShop("shop-b");
      await inShop("shop-a");
      expect(box().value).toBe("w".repeat(60));
      expect(chips()).toEqual([]);
    });

    it("is not carried when it was turned away: a red chip was never going to be sent, and the files that can go come back without it", async () => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      const huge = new File(["x"], "huge.bin");
      // past what one file may be (attachFiles.ts MAX_BYTES), without holding that much
      Object.defineProperty(huge, "size", { value: MAX_BYTES + 1 });
      await paste(new File(["hello"], "notes.txt"), huge);
      expect(chips()).toEqual(["notes.txt", "huge.bin"]);
      await inShop("shop-b");
      await inShop("shop-a");
      expect(chips()).toEqual(["notes.txt"]);
    });

    it("is kept for a Home box too: the box that Home draws is made again by a switch as any member's is", async () => {
      await inShop("shop-a");
      await draw("home", { onSendFiles });
      await paste(new File(["hello"], "notes.txt"));
      await inShop("shop-b");
      expect(chips()).toEqual([]);
      await inShop("shop-a");
      expect(chips()).toEqual(["notes.txt"]);
    });

    it("is not kept when the person only leaves the chat: a box's files are not kept then, as ever", async () => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      await paste(new File(["hello"], "notes.txt"));
      await draw("friren", { onSendFiles });
      await draw("buddy", { onSendFiles });
      expect(chips()).toEqual([]);
    });

    it("is not kept for a coding chat, whose box a switch does not make again and which belongs to no workspace", async () => {
      await inShop("shop-a");
      await draw("agent:s1", { onSendFiles });
      await paste(new File(["hello"], "notes.txt"));
      await inShop("shop-b");
      // the same box, with the file still in it: nothing was handed on, so nothing is added a second time when the person comes back
      expect(chips()).toEqual(["notes.txt"]);
      await inShop("shop-a");
      expect(chips()).toEqual(["notes.txt"]);
      // and leaving that chat after a switch is leaving a chat like any other: its files are not kept
      await draw("friren", { onSendFiles });
      await draw("agent:s1", { onSendFiles });
      expect(chips()).toEqual([]);
    });
  });

  // The files a send has are the send's and not the box's, so a box that a switch makes again hands on none of them (above), and a send that
  // does not go gives them back itself: to the box of that chat in the workspace its box was opened in, the one open there now or the next
  // to open, as a box that stayed open keeps its chips when a send is refused (CodeRabbit on #1096, `Composer.tsx:1079`). A send is refused
  // in three ways: its sender answers false, it throws, or a file cannot be read when its first byte is asked for.
  describe("the files of a send that does not go after a switch took the box that began it", () => {
    /** Each file is asked for a byte first (`probe`), which jsdom cannot answer: a stand-in answers at once, or once `open` is called, and
     *  refuses for the names in `gone`. */
    let slice: { mockRestore(): void } | null = null;
    const probing = (gone: string[] = [], held = false) => {
      let open: () => void = () => undefined;
      const gate = held ? new Promise<void>((resolve) => (open = resolve)) : Promise.resolve();
      slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(function (this: Blob) {
        const name = (this as File).name;
        return {
          arrayBuffer: async () => {
            await gate;
            if (gone.includes(name)) throw new Error("gone");
            return new ArrayBuffer(1);
          },
        } as unknown as Blob;
      });
      return { open: () => act(async () => open()) };
    };
    afterEach(() => {
      slice?.mockRestore();
      slice = null;
    });
    /** A sender that is given its files and then waits: `end` answers it, and `fail` makes it throw. */
    const sender = () => {
      let end: (went: boolean) => void = () => undefined;
      let fail: (e: Error) => void = () => undefined;
      const onSendFiles = vi.fn(
        () =>
          new Promise<boolean>((resolve, reject) => {
            end = resolve;
            fail = reject;
          }),
      );
      return {
        onSendFiles,
        end: (went: boolean) => act(async () => end(went)),
        fail: (message: string) => act(async () => fail(new Error(message))),
        called: () => vi.waitFor(() => expect(onSendFiles).toHaveBeenCalledTimes(1)),
      };
    };
    type Sender = ReturnType<typeof sender>;
    /** The box of `buddy` in `shop-a` holds the files and "see attached", and Enter is pressed. */
    const press = async (onSendFiles: ComponentProps<typeof Composer>["onSendFiles"], files: File[] = [new File(["hello"], "notes.txt")]) => {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      await paste(...files);
      await type("see attached");
      await enter();
    };

    const refusals: [string, (s: Sender) => Promise<void>][] = [
      ["answers false", (s) => s.end(false)],
      ["throws", (s) => s.fail("could not attach")],
    ];
    describe.each(refusals)("a sender that %s", (_way, refuse) => {
      it("gives the file back to the box open for the chat again now, and the draft is as the box left it", async () => {
        probing();
        const send = sender();
        await press(send.onSendFiles);
        await send.called();
        await inShop("shop-b");
        await inShop("shop-a");
        // the send has the file while it is on its way
        expect(chips()).toEqual([]);
        await refuse(send);
        expect(chips()).toEqual(["notes.txt"]);
        expect(box().value).toBe("see attached");
      });

      it("keeps it for the next box of that chat in that workspace when the person has not come back, and gives it to no other", async () => {
        probing();
        const send = sender();
        await press(send.onSendFiles);
        await send.called();
        await inShop("shop-b");
        await refuse(send);
        // shop-b's box for the same member is not this send's to give files to
        expect(chips()).toEqual([]);
        // Count before the box can hide a second hand-off by removing duplicates.
        const waiting = takeLoose("buddy", "shop-a");
        expect(waiting.map((f) => f.name)).toEqual(["notes.txt"]);
        expect(takeLoose("buddy", "shop-a")).toEqual([]);
        handLoose("buddy", waiting, "shop-a");
        await inShop("shop-a");
        expect(chips()).toEqual(["notes.txt"]);
        // once: the box that took it carries its own file on the next way round, and no second copy is added
        await inShop("shop-b");
        await inShop("shop-a");
        expect(chips()).toEqual(["notes.txt"]);
      });

      it("gives back the files that were chosen and not the one Attach as file made, whose words come back as the draft", async () => {
        probing();
        const send = sender();
        await inShop("shop-a");
        await draw("buddy", { onSendFiles: send.onSendFiles, maxChars: 50 });
        await type("w".repeat(60));
        await act(async () => {
          host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
        });
        await paste(new File(["hello"], "notes.txt"));
        expect(chips()).toHaveLength(2);
        await type("Hi");
        await enter();
        await send.called();
        await inShop("shop-b");
        await inShop("shop-a");
        await refuse(send);
        expect(chips()).toEqual(["notes.txt"]);
        expect(box().value).toBe(`${"w".repeat(60)}\n\nHi`);
      });

      it("gives back none of them when the box was only left for another chat: that is not a switch, as a box's files are not kept then", async () => {
        probing();
        const send = sender();
        await press(send.onSendFiles);
        await send.called();
        await draw("friren", { onSendFiles: send.onSendFiles });
        await draw("buddy", { onSendFiles: send.onSendFiles });
        await refuse(send);
        expect(chips()).toEqual([]);
        // nor does one wait for the next box
        await inShop("shop-b");
        await inShop("shop-a");
        expect(chips()).toEqual([]);
      });

      it("gives back none of them when the box of a coding chat is left for another chat after a switch, which did not take that box", async () => {
        probing();
        const send = sender();
        await inShop("shop-a");
        await draw("agent:s1", { onSendFiles: send.onSendFiles });
        await paste(new File(["hello"], "notes.txt"));
        await type("see attached");
        await enter();
        await send.called();
        // a coding chat's box stays through the switch, and leaving the chat afterwards is leaving a chat like any other
        await inShop("shop-b");
        await draw("friren", { onSendFiles: send.onSendFiles });
        await draw("agent:s1", { onSendFiles: send.onSendFiles });
        await refuse(send);
        expect(chips()).toEqual([]);
      });

      it("gives a Home box its files back as it does a member's", async () => {
        probing();
        const send = sender();
        await inShop("shop-a");
        await draw("home", { onSendFiles: send.onSendFiles });
        await paste(new File(["hello"], "notes.txt"));
        await type("see attached");
        await enter();
        await send.called();
        await inShop("shop-b");
        await inShop("shop-a");
        await refuse(send);
        expect(chips()).toEqual(["notes.txt"]);
      });
    });

    it("gives back none of the files of a send that went", async () => {
      probing();
      const send = sender();
      await press(send.onSendFiles);
      await send.called();
      await inShop("shop-b");
      await inShop("shop-a");
      await send.end(true);
      expect(chips()).toEqual([]);
      await inShop("shop-b");
      await inShop("shop-a");
      expect(chips()).toEqual([]);
    });

    it("gives back none of a send that said it had gone, files or the words of a file Attach as file made, though a step after it throws", async () => {
      probing();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const began = vi.fn();
      // Home's send says it has gone as soon as the ask is taken, and then opens the chat, which may fail
      const onSendFiles = async (_text: string, _files: OutFile[], _how?: unknown, _key?: "enter" | "cmd", _taken?: string, _shop?: string, settle?: () => void): Promise<boolean> => {
        began();
        await gate;
        settle?.();
        throw new Error("the chat did not open");
      };
      await inShop("shop-a");
      await draw("buddy", { onSendFiles, maxChars: 50 });
      await type("w".repeat(60));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      await paste(new File(["hello"], "notes.txt"));
      await type("Hi");
      await enter();
      await vi.waitFor(() => expect(began).toHaveBeenCalledTimes(1));
      await inShop("shop-b");
      await inShop("shop-a");
      await act(async () => release());
      expect(chips()).toEqual([]);
      // what went is out of the box that opened again, as for any send that went, and the words of the file went with it
      expect(box().value).toBe("");
      await inShop("shop-b");
      await inShop("shop-a");
      expect(chips()).toEqual([]);
      expect(box().value).toBe("");
    });

    it("keeps focus outside the box when a refused file returns", async () => {
      probing();
      const send = sender();
      await press(send.onSendFiles);
      await send.called();
      await inShop("shop-b");
      await inShop("shop-a");
      host.tabIndex = 0;
      await act(async () => host.focus());
      await send.end(false);
      expect(chips()).toEqual(["notes.txt"]);
      expect(document.activeElement).toBe(host);
    });

    it("drops only the files already sent when opening the chat fails with the same box open", async () => {
      probing();
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => (finish = resolve));
      await press(async (_text, _files, _how, _key, _taken, _shop, settle) => {
        await gate;
        settle?.();
        throw new Error("could not open");
      });
      await paste(new File(["x"], "next.txt"));
      await act(async () => finish());
      expect(chips()).toEqual(["next.txt"]);
      expect(host.textContent).toContain("could not open");
      await inShop("shop-b");
      await inShop("shop-a");
      expect(chips()).toEqual(["next.txt"]);
    });

    it("does not return a file that passed its probe but failed its full read after switching", async () => {
      probing();
      const read = vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementationOnce(() => {
        throw new Error("gone");
      });
      try {
        let finish!: () => void;
        const gate = new Promise<void>((resolve) => (finish = resolve));
        await press(async (_text, files) => {
          await gate;
          await files[1].read();
        }, [new File(["a"], "kept.txt"), new File(["b"], "gone.txt")]);
        await inShop("shop-b");
        await act(async () => finish());
        expect(read).toHaveBeenCalledOnce();
        expect(chips()).toEqual([]);
        await inShop("shop-a");
        expect(chips()).toEqual(["kept.txt"]);
      } finally {
        read.mockRestore();
      }
    });

    it("marks a file red and revokes its object URL when its full read throws while the box stays open", async () => {
      probing();
      let urls = 0;
      const origCreate = URL.createObjectURL;
      const origRevoke = URL.revokeObjectURL;
      const revoke = vi.fn();
      URL.createObjectURL = vi.fn(() => `blob:test-${++urls}`);
      URL.revokeObjectURL = revoke;
      const read = vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementationOnce(() => {
        throw new Error("gone");
      });
      try {
        let finish!: () => void;
        const gate = new Promise<void>((resolve) => (finish = resolve));
        await press(async (_text, files) => {
          await gate;
          await files[1].read();
        }, [new File(["a"], "kept.png", { type: "image/png" }), new File(["b"], "gone.png", { type: "image/png" })]);
        await act(async () => finish());
        expect(read).toHaveBeenCalledOnce();
        const kept = host.querySelector<HTMLElement>('[data-testid="attach-chip"][data-name="kept.png"]')!;
        const gone = host.querySelector<HTMLElement>('[data-testid="attach-chip"][data-name="gone.png"]')!;
        expect(gone.dataset.broken).toBe("true");
        expect(gone.classList.contains("bad")).toBe(true);
        expect(kept.dataset.broken).toBeUndefined();
        expect(kept.classList.contains("bad")).toBe(false);
        expect(revoke).toHaveBeenCalledTimes(1);
        expect(revoke).toHaveBeenCalledWith("blob:test-2");
        expect(revoke).not.toHaveBeenCalledWith("blob:test-1");
      } finally {
        act(() => root.unmount());
        read.mockRestore();
        URL.createObjectURL = origCreate;
        URL.revokeObjectURL = origRevoke;
      }
    });

    it("does not steal focus on mount when returning loose files with autoFocus off", async () => {
      await inShop("shop-a");
      handLoose("buddy", [new File(["hello"], "notes.txt")], "shop-a");
      host.tabIndex = 0;
      await act(async () => host.focus());
      await draw("buddy", { autoFocus: false, onSendFiles: async () => undefined });
      expect(chips()).toEqual(["notes.txt"]);
      expect(document.activeElement).toBe(host);
    });

    it("drops a late failed Bring without showing an error or stealing focus after a workspace switch or sign-out", async () => {
      const store = getStore();
      await act(async () => {
        store.dispatch({
          type: "threads",
          bot: "kami",
          threads: [{ thread: "t1", title: "Chat with kami", cwd: "", started_at: 1, running: false, needs: false, message_count: 1 }],
        });
      });
      const dropRef = () =>
        act(async () => {
          const event = new Event("drop", { bubbles: true, cancelable: true });
          const raw = refText({ kind: "thread", bot: "kami", thread: "t1" });
          Object.defineProperty(event, "dataTransfer", { value: { getData: (type: string) => (type === THREAD_DRAG ? raw : "") } });
          host.querySelector('[data-testid="composer-box"]')!.dispatchEvent(event);
        });
      let fail!: (e: Error) => void;
      const readThread = vi.spyOn(store.actions, "readThread").mockImplementation(
        () => new Promise((_resolve, reject) => (fail = reject)),
      );
      try {
        // Coding chat stays mounted across a workspace switch, so an unguarded Bring would both set an error and steal focus.
        await inShop("shop-a");
        await draw("agent:s1");
        await dropRef();
        await vi.waitFor(() => expect(readThread).toHaveBeenCalledTimes(1));
        await inShop("shop-b");
        host.tabIndex = 0;
        await act(async () => host.focus());
        await act(async () => fail(new Error("offline")));
        expect(host.querySelector('[data-testid="attach-error"]')).toBeNull();
        expect(document.activeElement).toBe(host);
        expect(getCarried("agent:s1")).toEqual([]);

        // Sign-out while a Bring read is pending also drops any late error and keeps focus where it is.
        await draw("buddy");
        await dropRef();
        await vi.waitFor(() => expect(readThread).toHaveBeenCalledTimes(2));
        await act(async () => clearHalfDone());
        await act(async () => host.focus());
        await act(async () => fail(new Error("offline")));
        expect(host.querySelector('[data-testid="attach-error"]')).toBeNull();
        expect(document.activeElement).toBe(host);
        expect(getCarried("buddy")).toEqual([]);
      } finally {
        readThread.mockRestore();
        await act(async () => {
          store.dispatch({ type: "threads", bot: "kami", threads: [] });
        });
      }
    });

    describe("a file that cannot be read when its first byte is asked for", () => {
      it("is not given back, and the files that can be read are, to the box open for the chat again now: nothing was sent", async () => {
        const probe = probing(["gone.txt"], true);
        const send = sender();
        await press(send.onSendFiles, [new File(["a"], "kept.txt"), new File(["b"], "gone.txt")]);
        await inShop("shop-b");
        await inShop("shop-a");
        expect(chips()).toEqual([]);
        await probe.open();
        await vi.waitFor(() => expect(chips()).toEqual(["kept.txt"]));
        expect(send.onSendFiles).not.toHaveBeenCalled();
        expect(box().value).toBe("see attached");
      });

      it("is not given back, and the files that can be read wait for the next box of that chat in that workspace", async () => {
        const probe = probing(["gone.txt"], true);
        const send = sender();
        await press(send.onSendFiles, [new File(["a"], "kept.txt"), new File(["b"], "gone.txt")]);
        await inShop("shop-b");
        await probe.open();
        // the answer to the probe comes through the promises, so what waits is read off the files waiting and not off a box
        const waiting: string[] = [];
        await vi.waitFor(() => {
          waiting.push(...takeLoose("buddy", "shop-a").map((f) => f.name));
          expect(waiting).toEqual(["kept.txt"]);
        });
        // none went to the box open in shop-b, and the sender was never asked to send
        expect(takeLoose("buddy", "shop-b")).toEqual([]);
        expect(chips()).toEqual([]);
        expect(send.onSendFiles).not.toHaveBeenCalled();
      });
    });

    it("hands returned files to the box of the workspace named and to no other", async () => {
      await inShop("shop-a");
      await draw();
      let took = true;
      await act(async () => {
        took = handReturned("buddy", [new File(["x"], "x.txt")], "shop-b");
      });
      expect(took).toBe(false);
      expect(chips()).toEqual([]);
      await act(async () => {
        took = handReturned("buddy", [new File(["x"], "x.txt")], "shop-a");
      });
      expect(took).toBe(true);
      expect(chips()).toEqual(["x.txt"]);
    });
  });

  // A draft taken into a chat (Home's Drafts, "Open in chat") hands its files to the chat's box, which reads them back from their saved copies
  // and then lets the copies go (app/stash.ts). The box may be gone before the read ends.
  describe("files taken into the box from a draft", () => {
    it("come to the box that opens next when the box that began reading them has gone before the read ends, and the copies stay until then", async () => {
      const disk = slowHost();
      await inShop("shop-a");
      await draw();
      const kept = await takeIn();
      expect(box().value).toBe("price list");
      // The box that took the draft has asked for its files: only a read that began in that box is one that ends after it has gone. A box
      // that took the draft only when it opened (`takeHanded` run on mount alone) would pass the rest of this test without ever being late.
      await disk.readStarted;
      // the person switches, and the read ends in the other workspace
      await inShop("shop-b");
      await act(async () => {
        disk.open();
      });
      // nobody took the files, so the copies are still there for the box that comes next
      expect(disk.removed).toEqual([]);
      expect(chips()).toEqual([]);
      await inShop("shop-a");
      await vi.waitFor(() => expect(chips()).toEqual(["prices.txt"]));
      expect(box().value).toBe("price list");
      // and they go once a box has them
      await vi.waitFor(() => expect(disk.removed).toEqual([kept.folder]));
    });

    it("go on to the box this chat has open when the read ends, if the person was back in the workspace by then", async () => {
      const disk = slowHost();
      await inShop("shop-a");
      await draw();
      const kept = await takeIn();
      // the read began in the box that is about to be left, and waits for the gate until the person is back
      await disk.readStarted;
      await inShop("shop-b");
      // the box that opens again finds nothing to take, as the first took the draft
      await inShop("shop-a");
      expect(chips()).toEqual([]);
      await act(async () => {
        disk.open();
      });
      await vi.waitFor(() => expect(chips()).toEqual(["prices.txt"]));
      await vi.waitFor(() => expect(disk.removed).toEqual([kept.folder]));
    });

    // Two drafts taken into one chat in turn: a box takes one draft at a time, so the one handed last keeps its place and the older one's
    // copies are let go (docs/decisions/361-drafts-by-workspace.md), whether the newer one is still waiting for a box or a box has taken it.
    it("do not go to a box a newer draft has taken: the newer draft keeps its place and the older one's copies go", async () => {
      const disk = slowHost();
      await inShop("shop-a");
      await draw();
      const older = await takeIn();
      await disk.readStarted;
      await inShop("shop-b");
      await inShop("shop-a");
      // a second draft is taken into the chat while the first read waits, and the box open now holds its file (only the first read waits)
      const newer = await takeIn("second list", outFile("new.txt", "fresh"));
      await vi.waitFor(() => expect(chips()).toEqual(["new.txt"]));
      await vi.waitFor(() => expect(disk.removed).toEqual([newer.folder]));
      // the first read ends now, in a box that has gone
      await act(async () => {
        disk.open();
      });
      await vi.waitFor(() => expect(disk.removed).toEqual([newer.folder, older.folder]));
      expect(chips()).toEqual(["new.txt"]);
      // and nothing is left waiting for a box to open next
      expect(takeHanded("buddy", "shop-a")).toBeNull();
    });
  });
});
