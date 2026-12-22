// @vitest-environment jsdom
// Item 377: a sign-out the person chose leaves nothing half done on this computer, and nothing comes back afterwards. These drive the real
// box through the cleanup a deliberate sign-out runs (app/signOutClear.ts `clearHalfDone`): what an open box shows goes, a box opened later
// reads nothing, and a send, a Set aside or a draft's file read that began before the sign-out and ends after it puts nothing back, in the
// box that is open by then, in the next one, or in the draft, with and without a switch of workspace before it.
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { clearDrafts, getDraft, unsentWordsOf } from "../../app/drafts";
import { clearHalfDone } from "../../app/signOutClear";
import { intoChat, reloadStash, setDraftFiles, stashDraft, stashed, takeDraft, takeHanded, takeLoose } from "../../app/stash";
import { carry, getCarried, noteChip } from "../box/carry";
import { getStore, type OutFile } from "../../state/store";
import { snapshotAnsweredForTests } from "../../computer/snapshot";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The shell's side of a sign-out, for the one test that runs as the desktop app does (`__TAURI_INTERNALS__`): it gives each sign-out a
 *  number above the page's, as it does a page whose storage refused an earlier sign-out's (snap.rs `Snap::signed_out`), and each answer
 *  waits for the test. Every other command answers nothing. */
const shell = vi.hoisted(() => ({ held: [] as (() => void)[], asked: [] as (() => void)[] }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: async (command: string, args?: Record<string, unknown>) => {
    if (command !== "snapshot_cleared") return null;
    const page = typeof args?.cleared === "number" ? args.cleared : 0;
    const answer = new Promise((resolve) => shell.held.push(() => resolve(page + 1)));
    for (const told of shell.asked.splice(0)) told();
    return answer;
  },
}));
/** Resolves once the shell holds an answer to a sign-out. */
const shellAsked = () => new Promise<void>((resolve) => (shell.held.length ? resolve() : shell.asked.push(resolve)));

const bot = (name: string): Bot => ({ name, display_name: name, is_default: false, model: "", provider: "", description: "", status: "online", running: false });
/** What the app does when the runtime says which workspace every page shows (`loadShops`): a switch, a sign-out (none) and a sign-in. */
const inShop = (current: string | null) => act(async () => getStore().dispatch({ type: "shops", list: [], current, left: [] }));
/** The cleanup a deliberate sign-out runs, from whatever screen (runtime/http/session.ts `onSignOut`). */
const signOut = () => act(async () => clearHalfDone());
const outFile = (name: string, text: string): OutFile => ({ name, size: text.length, kind: "file", url: null, attach: "file", read: async () => btoa(text) });

describe("the box and a deliberate sign-out", () => {
  let host: HTMLDivElement;
  let root: Root;
  const draw = (name = "buddy", more: Partial<Pick<ComponentProps<typeof Composer>, "maxChars" | "onSend" | "onSendFiles">> = {}) =>
    act(async () => {
      root.render(<Composer key={name} bot={bot(name)} running={false} offline={false} onSend={() => undefined} onStop={() => undefined} {...more} />);
    });
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = (key: string, ctrlKey = false) =>
    act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
    });
  const paste = (...files: File[]) =>
    act(async () => {
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: { files } });
      box().dispatchEvent(event);
    });
  const chips = () => [...host.querySelectorAll('[data-testid="attach-chip"]')].map((c) => c.getAttribute("data-name"));
  const carried = () => host.querySelectorAll('[data-testid="carry-chip"]').length;

  /** A disk for Drafts' saved copies whose first save and first read wait for the test, and the folders it was told to remove. */
  const slowDisk = () => {
    let openSave: () => void = () => undefined;
    let openRead: () => void = () => undefined;
    const saveGate = new Promise<void>((resolve) => (openSave = resolve));
    const readGate = new Promise<void>((resolve) => (openRead = resolve));
    let saveBegan: () => void = () => undefined;
    let readBegan: () => void = () => undefined;
    const saving = new Promise<void>((resolve) => (saveBegan = resolve));
    const reading = new Promise<void>((resolve) => (readBegan = resolve));
    const saved = new Map<string, Uint8Array>();
    const removed: string[] = [];
    let holdSaves = false;
    let reads = 0;
    setDraftFiles(() => ({
      saveFile: async (folder, name, data) => {
        if (holdSaves) {
          saveBegan();
          await saveGate;
        }
        const path = `/saved/${folder}/${name}`;
        saved.set(path, data);
        return path;
      },
      readFile: async (path) => {
        reads += 1;
        if (reads === 1) {
          readBegan();
          await readGate;
        }
        const bytes = saved.get(path);
        if (!bytes) throw new Error("not a file Manut AI saved");
        return bytes;
      },
      removeFiles: async (folder) => void removed.push(folder),
    }));
    return {
      removed,
      saving,
      reading,
      holdSaves: () => (holdSaves = true),
      openSave: () => act(async () => openSave()),
      openRead: () => act(async () => openRead()),
    };
  };

  /** Each file is asked for a byte first (`probe`), which jsdom cannot answer: a stand-in answers at once, or once `open` is called. */
  let slice: { mockRestore(): void } | null = null;
  const probing = (held = false) => {
    let open: () => void = () => undefined;
    const gate = held ? new Promise<void>((resolve) => (open = resolve)) : Promise.resolve();
    slice = vi.spyOn(Blob.prototype, "slice").mockImplementation(function () {
      return { arrayBuffer: async () => (await gate, new ArrayBuffer(1)) } as unknown as Blob;
    });
    return { open: () => act(async () => open()) };
  };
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
    return { onSendFiles, end: (went: boolean) => act(async () => end(went)), fail: (m: string) => act(async () => fail(new Error(m))), called: () => vi.waitFor(() => expect(onSendFiles).toHaveBeenCalledTimes(1)) };
  };
  type Sender = ReturnType<typeof sender>;
  /** The box of `buddy` in shop-a holds a file and "see attached", and Enter is pressed. */
  const sendWithFile = async (onSendFiles: Sender["onSendFiles"]) => {
    await inShop("shop-a");
    await draw("buddy", { onSendFiles });
    await paste(new File(["hello"], "notes.txt"));
    await type("see attached");
    await press("Enter");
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
    slice?.mockRestore();
    slice = null;
    clearDrafts();
    localStorage.clear();
    reloadStash();
    setDraftFiles(null);
  });

  it("empties the box that is open: its words, its files, its folders and its chips, and keeps none of them when it is left", async () => {
    await inShop("shop-a");
    await draw("buddy", { onSendFiles: async () => true });
    await type("half a message");
    await paste(new File(["hello"], "notes.txt"));
    await act(async () => void carry("buddy", noteChip("a quoted line", "my note", {})!));
    expect(chips()).toEqual(["notes.txt"]);
    expect(carried()).toBe(1);
    await signOut();
    expect(box().value).toBe("");
    expect(chips()).toEqual([]);
    expect(carried()).toBe(0);
    expect(getDraft("buddy")).toBe("");
    // the box the sign-out made again is the next person's: what is typed in it is kept as ever
    await type("the next person's words");
    expect(getDraft("buddy")).toBe("the next person's words");
    await type("");
    // leaving the chat, the box writes nothing of the old one, and no file waits for the next box
    await draw("kami");
    await draw("buddy");
    expect(box().value).toBe("");
    expect(chips()).toEqual([]);
  });

  it("keeps none of the words of a file Attach as file made in the box that was open: the box that goes writes no draft", async () => {
    await inShop("shop-a");
    await draw("buddy", { onSendFiles: async () => true, maxChars: 50 });
    await type("w".repeat(60));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
    });
    await type("and a line typed after");
    expect(chips()).toHaveLength(1);
    await signOut();
    // a box that is left puts such a file's words back as the draft; the one the sign-out took away puts back none
    expect(getDraft("buddy")).toBe("");
    expect(unsentWordsOf("buddy")).toBe("");
    await draw("kami");
    await draw("buddy");
    expect(box().value).toBe("");
  });

  it("shows nothing in a box opened after the sign-out, for a member's chat, a coding chat and Home", async () => {
    await inShop("shop-a");
    for (const name of ["buddy", "agent:s1", "home"]) {
      await draw(name);
      await type(`typed in ${name}`);
    }
    await draw("kami");
    await signOut();
    for (const name of ["buddy", "agent:s1", "home"]) {
      await draw(name);
      expect(box().value, name).toBe("");
    }
  });

  it("empties a coding chat's box that is open, which a switch of workspace never makes again", async () => {
    await inShop("shop-a");
    await draw("agent:s1");
    await type("fix the failing test");
    await signOut();
    expect(box().value).toBe("");
    expect(getDraft("agent:s1")).toBe("");
  });

  it("shows empty boxes after signing in again, to the same account or to another", async () => {
    await inShop("shop-a");
    await draw();
    await type("a half-typed message");
    await inShop("shop-b");
    await type("words in the other workspace");
    await signOut();
    // the session ends: the store is told no workspace, and a sign-in tells one again
    await inShop(null);
    await inShop("shop-a");
    expect(box().value).toBe("");
    await inShop("shop-b");
    expect(box().value).toBe("");
    // another account's workspace
    await inShop("shop-c");
    expect(box().value).toBe("");
  });

  describe("a send with files that does not go after the sign-out", () => {
    const refusals: [string, (s: Sender) => Promise<void>][] = [
      ["answers false", (s) => s.end(false)],
      ["throws", (s) => s.fail("could not attach")],
    ];
    describe.each(refusals)("a sender that %s", (_way, refuse) => {
      it("gives nothing back to the box open for the chat", async () => {
        probing();
        const send = sender();
        await sendWithFile(send.onSendFiles);
        await send.called();
        await signOut();
        await refuse(send);
        expect(chips()).toEqual([]);
        expect(box().value).toBe("");
        expect(getDraft("buddy")).toBe("");
        expect(unsentWordsOf("buddy")).toBe("");
      });

      it("gives nothing back to the next box of the chat, opened after it ends, when the box had been left before the sign-out", async () => {
        // A box left for another chat keeps no files, as ever; what such a send gives back then is the words of a file Attach as file made,
        // as the draft the next box reads.
        probing();
        const send = sender();
        await inShop("shop-a");
        await draw("buddy", { onSendFiles: send.onSendFiles, maxChars: 50 });
        await type("w".repeat(60));
        await act(async () => {
          host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
        });
        await paste(new File(["hello"], "notes.txt"));
        await type("Hi");
        await press("Enter");
        await send.called();
        await draw("kami");
        await signOut();
        await refuse(send);
        expect(getDraft("buddy")).toBe("");
        await draw("buddy", { onSendFiles: send.onSendFiles, maxChars: 50 });
        expect(chips()).toEqual([]);
        expect(box().value).toBe("");
      });

      it("gives nothing back after a switch of workspace took the box before the sign-out, here or in the workspace it began in", async () => {
        probing();
        const send = sender();
        await sendWithFile(send.onSendFiles);
        await send.called();
        await inShop("shop-b");
        await signOut();
        await refuse(send);
        expect(chips()).toEqual([]);
        expect(takeLoose("buddy", "shop-a")).toEqual([]);
        await inShop("shop-a");
        expect(chips()).toEqual([]);
        expect(box().value).toBe("");
      });

      it("gives back none of the words of a file Attach as file made, as the draft or to the box open now", async () => {
        probing();
        const send = sender();
        await inShop("shop-a");
        await draw("buddy", { onSendFiles: send.onSendFiles, maxChars: 50 });
        await type("w".repeat(60));
        await act(async () => {
          host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
        });
        await type("Hi");
        await press("Enter");
        await send.called();
        await draw("kami");
        await signOut();
        await draw("buddy", { onSendFiles: send.onSendFiles, maxChars: 50 });
        await refuse(send);
        expect(box().value).toBe("");
        expect(getDraft("buddy")).toBe("");
      });
    });

    it("does not go at all when the sign-out comes while its files are still checked", async () => {
      const probe = probing(true);
      const send = sender();
      await sendWithFile(send.onSendFiles);
      await signOut();
      await probe.open();
      expect(send.onSendFiles).not.toHaveBeenCalled();
      expect(chips()).toEqual([]);
      expect(box().value).toBe("");
    });

    it("leaves no words of a file Attach as file made for a restart, while the send that has it is still checking its files", async () => {
      // Until a send is given its files, the words of one Attach as file made are kept for a restart under the box's own name (`checking`
      // in the box's leave); the box made after the sign-out has another name and would never take that entry back.
      const probe = probing(true);
      const send = sender();
      await inShop("shop-a");
      await draw("buddy", { onSendFiles: send.onSendFiles, maxChars: 50 });
      await type("w".repeat(60));
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="composer-as-file"]')!.click();
      });
      await type("Hi");
      await press("Enter");
      await signOut();
      expect(unsentWordsOf("buddy")).toBe("");
      expect(getDraft("buddy")).toBe("");
      await probe.open();
      expect(send.onSendFiles).not.toHaveBeenCalled();
      expect(unsentWordsOf("buddy")).toBe("");
    });
  });

  // CodeRabbit on #1180, its fourth round: the shell's number for a sign-out can be above the page's own count (a page loaded again after a
  // sign-out its storage refused). The snapshots take it up alone (computer/snapshot.ts `fence`), so the box the cleanup made again is not
  // made once more when that number comes: a file attached to it meanwhile keeps its chip, and goes with the message.
  it("keeps a file attached after the sign-out when the shell's own number for it comes, above the page's", async () => {
    probing();
    const onSendFiles = vi.fn(async (_text: string, _files: OutFile[]) => true);
    const app = window as { __TAURI_INTERNALS__?: unknown };
    app.__TAURI_INTERNALS__ = {};
    try {
      await inShop("shop-a");
      await draw("buddy", { onSendFiles });
      await signOut();
      await shellAsked();
      await paste(new File(["hello"], "notes.txt"));
      expect(chips()).toEqual(["notes.txt"]);
      await act(async () => {
        for (const answer of shell.held.splice(0)) answer();
        await snapshotAnsweredForTests();
      });
      expect(chips()).toEqual(["notes.txt"]);
      await type("see attached");
      await press("Enter");
      expect(onSendFiles).toHaveBeenCalledTimes(1);
      const [text, files] = onSendFiles.mock.calls[0]!;
      expect(text).toBe("see attached");
      expect(files.map((f) => f.name)).toEqual(["notes.txt"]);
    } finally {
      delete app.__TAURI_INTERNALS__;
    }
  });

  it("takes nothing out of the box made after the sign-out when a send that began before it ends", async () => {
    let went: (ok: boolean) => void = () => undefined;
    const onSend = vi.fn(() => new Promise<boolean>((resolve) => (went = resolve)));
    await inShop("shop-a");
    await draw("buddy", { onSend });
    await type("hello");
    await press("Enter");
    expect(onSend).toHaveBeenCalledTimes(1);
    await signOut();
    // the next person happens to begin with the same word
    await type("hello again");
    await act(async () => went(true));
    expect(box().value).toBe("hello again");
    expect(getDraft("buddy")).toBe("hello again");
  });

  it("keeps nothing of a Set aside whose files were still saved at the sign-out: no row in Drafts, nothing back in the box", async () => {
    const disk = slowDisk();
    disk.holdSaves();
    await inShop("shop-a");
    await draw("buddy", { onSendFiles: async () => true });
    await type("a thought for later");
    await paste(new File(["hello"], "notes.txt"));
    await press("s", true);
    await disk.saving;
    await signOut();
    await disk.openSave();
    await vi.waitFor(() => expect(disk.removed).toHaveLength(1));
    expect(stashed()).toEqual([]);
    expect(box().value).toBe("");
    expect(chips()).toEqual([]);
    expect(host.querySelector('[data-testid="composer-stashed"]')).toBeNull();
  });

  describe("files taken into the box from a draft, still read at the sign-out", () => {
    const takeIn = async () => {
      const kept = (await stashDraft({ text: "price list", files: [outFile("prices.txt", "hello")], from: "home" }))!;
      await act(async () => intoChat(getStore(), "buddy", takeDraft(kept.id)!));
      return kept;
    };

    it("join no box, the one open then or the next, and their saved copies go", async () => {
      const disk = slowDisk();
      await inShop("shop-a");
      await draw();
      const kept = await takeIn();
      await disk.reading;
      await signOut();
      expect(box().value).toBe("");
      await disk.openRead();
      await vi.waitFor(() => expect(disk.removed).toContain(kept.folder));
      expect(chips()).toEqual([]);
      expect(takeHanded("buddy", "shop-a")).toBeNull();
      await draw("kami");
      await draw("buddy");
      expect(chips()).toEqual([]);
      expect(box().value).toBe("");
    });

    it("wait for no box when the box that began reading them had been left before the sign-out", async () => {
      const disk = slowDisk();
      await inShop("shop-a");
      await draw();
      const kept = await takeIn();
      await disk.reading;
      await draw("kami");
      await signOut();
      await disk.openRead();
      await vi.waitFor(() => expect(disk.removed).toContain(kept.folder));
      expect(takeHanded("buddy", "shop-a")).toBeNull();
      await draw("buddy");
      expect(chips()).toEqual([]);
      expect(getCarried("buddy")).toEqual([]);
    });
  });
});
