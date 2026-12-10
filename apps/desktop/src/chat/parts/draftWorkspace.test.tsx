// @vitest-environment jsdom
// Item 361: a draft in the box stays with its workspace (docs/design/redesign/flows/account.md, "Switch workspace"). A member's key
// ("buddy", Manut's own chat) is the same in every workspace, so the box is the same box after a switch and showed the words typed in
// the other workspace. These drive the real box and the store's own `shops` change, which is what the switcher ends in.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { clearDrafts, getDraft, setDraft } from "../../app/drafts";
import { reloadStash, stashed } from "../../app/stash";
import { getStore } from "../../state/store";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (name: string): Bot => ({ name, display_name: name, is_default: false, model: "", provider: "", description: "", status: "online", running: false });
/** What the app does when the runtime says which workspace every page shows (`loadShops`), which a switch ends in. */
const inShop = (current: string | null) => act(async () => getStore().dispatch({ type: "shops", list: [], current, left: [] }));

describe("a draft in the box stays with its workspace", () => {
  let host: HTMLDivElement;
  let root: Root;
  // Chat.tsx keys the box by the member's name, so another member is a new box and the same member stays one box across a switch.
  const draw = (name = "buddy", more: { history?: string[] } = {}) =>
    act(async () => {
      root.render(<Composer key={name} bot={bot(name)} running={false} offline={false} onSend={() => undefined} onStop={() => undefined} {...more} />);
    });
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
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
  });

  // This is first on purpose: the store keeps the workspace it was told of, so a later test cannot go back to a time when none was known.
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
});
