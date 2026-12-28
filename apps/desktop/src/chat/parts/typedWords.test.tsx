// @vitest-environment jsdom
// Item 383c3c: words a person typed to Manut may be read as a request that starts a member's work, so a chat's box says of each message whether
// that is all it holds. A box can bring in other words with them: the quote of a message that was found, a note on a selection, another chat's
// context, a folder's name. None of those was asked for by the person, and one alone can be sent without a word typed.
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../../app/drafts";
import { resetDraftShop, setDraftShop } from "../../app/draftScope";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { getStore } from "../../state/store";
import { type Carried, getCarried, noteChip, setCarried, type ThreadChip } from "../box/carry";
import { forgetReplyDestinations, setReplyDestination } from "../box/replyDestination";
import { buildContext } from "../box/threadContext";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the box gave its voice: voice mode sends what was said by this, and no engine listens in a test. */
const voice = vi.hoisted(() => ({ send: null as null | ((said: string) => void) }));
vi.mock("../box/Voice", async (orig) => {
  const real = await orig<typeof import("../box/Voice")>();
  return {
    ...real,
    useBoxVoice: (o: Parameters<typeof real.useBoxVoice>[0]) => {
      voice.send = o.send;
      return real.useBoxVoice(o);
    },
  };
});
vi.mock("../../computer/folderRead", async (orig) => ({ ...(await orig<typeof import("../../computer/folderRead")>()), probeFolder: async () => "read" }));

const KEY = "buddy";
const SHOP = "shop-a";
const HERE = { shop: SHOP };
const ASKED = "Write a post about our rain jackets";
/** Another chat's context, as Bring context from… puts it in a box: what was asked there is words someone typed, somewhere else. */
const other: ThreadChip = { kind: "thread", id: "other-1", ref: "thread:nam:t1", title: "Prices", scope: HERE, text: buildContext({ title: "Prices", first: "Write a post about the summer sale" }) };
const bot: Bot = { name: KEY, display_name: "Manut", is_default: true, model: "", provider: "", description: "", status: "online", running: false };

describe("whether a message is only what the person typed", () => {
  let host: HTMLDivElement;
  let root: Root;
  /** Each message that went: its text, and what the box said of it. */
  let sent: [string, boolean | undefined][];

  const draw = (props: Partial<ComponentProps<typeof Composer>> = {}) =>
    act(async () => {
      root.render(
        <Composer
          bot={bot}
          running={false}
          offline={false}
          scope={HERE}
          onSend={(text, _how, _key, _shop, _settle, typed) => void sent.push([text, typed])}
          onStop={() => undefined}
          {...props}
        />,
      );
    });
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const enter = () => act(async () => void box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
  const bring = (...chips: (Carried | null)[]) => act(async () => setCarried(KEY, chips.filter((c) => c !== null), SHOP));

  beforeEach(() => {
    setLang("en");
    resetDraftShop();
    setDraftShop(SHOP);
    clearDrafts();
    forgetReplyDestinations();
    getStore().dispatch({ type: "shops", list: [], current: SHOP, left: [] });
    setCarried(KEY, [], SHOP);
    sent = [];
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setCarried(KEY, [], SHOP);
    clearDrafts();
    forgetReplyDestinations();
    resetDraftShop();
  });

  it("says so of typed words, also with spaces and lines around them, and of what was said to it", async () => {
    await draw();
    await type(ASKED);
    await enter();
    await type(`  \n${ASKED}\n\nIt is for our members  \n`);
    await enter();
    act(() => voice.send!(ASKED));
    expect(sent).toEqual([[ASKED, true], [`${ASKED}\n\nIt is for our members`, true], [ASKED, true]]);
  });

  it("does not say it of words that go with the quote of a message that was found, and does again of the next ones", async () => {
    await draw();
    act(() => void setReplyDestination(KEY, { destination: "Prices", targetChat: KEY, excerpt: "Write a post about the summer sale" }, SHOP));
    await type("What did we say here?");
    await enter();
    await type(ASKED);
    await enter();
    expect(sent).toEqual([["> Write a post about the summer sale\n\nWhat did we say here?", false], [ASKED, true]]);
  });

  it("does not say it of words that go with a note or with another chat's context, nor of either alone", async () => {
    const note = noteChip("Write a post about the summer sale", "Is this right?", HERE);
    await draw();
    for (const chips of [[note], [other], [note, other]]) {
      for (const words of ["Have a look", ""]) {
        await bring(...chips);
        await type(words);
        await enter();
        const [text, typed] = sent.pop() ?? [];
        expect(text, `${chips.length} ${words}`).toContain("Write a post about the summer sale");
        expect(typed, `${chips.length} ${words}`).toBe(false);
      }
    }
    expect(sent).toEqual([]);
  });

  it("says it of words beside a note of another workspace, which stays in the box and does not go", async () => {
    await draw();
    await bring(noteChip("Write a post about the summer sale", "Is this right?", { shop: "shop-b" }));
    await type(ASKED);
    await enter();
    expect(sent).toEqual([[ASKED, true]]);
    expect(getCarried(KEY, SHOP)).toHaveLength(1);
  });

  it("does not say it of words that go with a folder", async () => {
    await draw({ onFolder: async () => "/Users/fon/Write a post" });
    await act(async () => host.querySelector<HTMLElement>('[data-testid="attach"]')!.click());
    await act(async () => host.querySelector<HTMLElement>('[data-testid="attach-folder"]')!.click());
    await type(ASKED);
    await enter();
    expect(sent.map(([, typed]) => typed)).toEqual([false]);
    expect(sent[0][0]).toContain("/Users/fon/Write a post");
  });

  // A message that did not go is put back in the box as it went (Timeline.tsx, Try again), and so is one that is edited or found with the up
  // arrow: what the box had brought in is text in it by then.
  it("does not say it of a message that is back in the box with what it carried", async () => {
    await draw();
    const quoted = `> Write a post about the summer sale\n\n${ASKED}`;
    for (const back of [quoted, `${other.text}\n\n${ASKED}`, other.text]) {
      await act(async () => getStore().dispatch({ type: "ui.draft", bot: KEY, text: back }));
      expect(box().value).toBe(back);
      await enter();
      expect(sent.pop()).toEqual([back, false]);
    }
    // a typed message comes back as typed
    await act(async () => getStore().dispatch({ type: "ui.draft", bot: KEY, text: ASKED }));
    await enter();
    expect(sent).toEqual([[ASKED, true]]);
  });
});
