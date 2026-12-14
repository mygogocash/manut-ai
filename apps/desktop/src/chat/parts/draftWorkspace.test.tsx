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
import { clearDrafts, getDraft, leftOfDraft, setDraft } from "../../app/drafts";
import { handLoose, intoChat, reloadStash, setDraftFiles, stashDraft, stashed, takeDraft } from "../../app/stash";
import { getStore, type OutFile } from "../../state/store";
import { handSpent, handWords } from "./boxWords";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (name: string): Bot => ({ name, display_name: name, is_default: false, model: "", provider: "", description: "", status: "online", running: false });
/** What the app does when the runtime says which workspace every page shows (`loadShops`), which a switch ends in. */
const inShop = (current: string | null) => act(async () => getStore().dispatch({ type: "shops", list: [], current, left: [] }));

describe("a draft in the box stays with its workspace", () => {
  let host: HTMLDivElement;
  let root: Root;
  // Chat.tsx keys the box by the member's name, so another member is a new box and the same member stays one box across a switch.
  const draw = (name = "buddy", more: Partial<Pick<ComponentProps<typeof Composer>, "history" | "maxChars" | "onSend" | "onSendFiles">> = {}) =>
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
    // the Drafts list is kept in storage, and a test that sets a draft aside leaves it there
    localStorage.clear();
    reloadStash();
    setDraftFiles(null);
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
      await draw();
      await type("Translate a message");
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

    it("does not take it twice from a draft the sender has already cleared itself, as Home's send does when it ends", async () => {
      let end: (went: boolean) => void = () => undefined;
      // Home's send clears its own draft as it ends, as its box may be gone by then (pages/HomeBox.tsx `go`)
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

  // A draft taken into a chat (Home's Drafts, "Open in chat") hands its files to the chat's box, which reads them back from their saved copies
  // and then lets the copies go (app/stash.ts). The box may be gone before the read ends.
  describe("files taken into the box from a draft", () => {
    const outFile = (name: string, text: string): OutFile => ({ name, size: text.length, kind: "file", url: null, attach: "file", read: async () => btoa(text) });

    /** A host whose first read waits for the test (`open`), and the folders it was told to remove. */
    const slowHost = () => {
      let open: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (open = resolve));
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
          if (reads === 1) await gate;
          const bytes = disk.get(path);
          if (!bytes) throw new Error("not a file Manut AI saved");
          return bytes;
        },
        removeFiles: async (folder) => void removed.push(folder),
      }));
      return { open: () => open(), removed };
    };
    const chips = () => [...host.querySelectorAll('[data-testid="attach-chip"]')].map((c) => c.getAttribute("data-name"));
    /** Takes a draft with one file into the chat `buddy` of the open workspace, as Open in chat does, while its box is open. */
    const takeIn = async () => {
      const kept = (await stashDraft({ text: "price list", files: [outFile("prices.txt", "hello")], from: "home" }))!;
      await act(async () => intoChat(getStore(), "buddy", takeDraft(kept.id)!));
      return kept;
    };

    it("come to the box that opens next when the box that began reading them has gone before the read ends, and the copies stay until then", async () => {
      const disk = slowHost();
      await inShop("shop-a");
      await draw();
      const kept = await takeIn();
      expect(box().value).toBe("price list");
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
  });
});
