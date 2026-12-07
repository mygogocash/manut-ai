// @vitest-environment jsdom
// A History hit on an older page of a conversation (item 302c): the chat reads the pages before its newest one until the message is
// drawn, instead of opening at its newest messages. The store is a stand-in with pages of ten messages, so the reads are counted.
import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearJump, jumpTo, wantedJump } from "../chat/parts/jump";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = "fold:buddy:c1";
const item = (n: number) => ({ id: `m${n}`, kind: "user" });
/** The fake conversation: the newest ten messages (91..100) shown, and 90 older ones behind pages of ten. */
let chat: { loaded: boolean; older?: string; items: { id: string; kind: string }[] };
let reads: number;
let fail: boolean;
let render: () => void;

vi.mock("../state/store", () => ({
  useStore: () => ({ chats: { [KEY]: chat } }),
  getStore: () => ({
    actions: {
      threadOlder: async () => {
        reads += 1;
        await Promise.resolve();
        if (fail) throw new Error("Offline");
        const first = Number(chat.items[0].id.slice(1));
        const page = Array.from({ length: 10 }, (_, i) => item(first - 10 + i));
        chat = { loaded: true, ...(first - 10 > 1 ? { older: "x" } : {}), items: [...page, ...chat.items] };
        render();
      },
    },
  }),
}));

import { ShowOlderMessages } from "./ShowOlderMessages";

let root: Root | null = null;
beforeEach(() => {
  reads = 0;
  fail = false;
  chat = { loaded: true, older: "x", items: Array.from({ length: 10 }, (_, i) => item(91 + i)) };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  render = () => act(() => root?.render(h(ShowOlderMessages, { bot: "buddy", thread: "c1" })));
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  clearJump();
});

const settle = async () => {
  for (let i = 0; i < 60; i++) await act(async () => Promise.resolve());
};

describe("a hit on an older page", () => {
  it("reads pages until the message is drawn, and no more", async () => {
    jumpTo(KEY, "m55");
    render();
    await settle();
    // 91 -> 81 -> 71 -> 61 -> 51 holds m55: four pages
    expect(reads).toBe(4);
    expect(chat.items.some((i) => i.id === "m55")).toBe(true);
    expect(wantedJump(KEY)).toBe("m55");
  });

  it("reads nothing when the message is already on the newest page", async () => {
    jumpTo(KEY, "m95");
    render();
    await settle();
    expect(reads).toBe(0);
  });

  it("reads nothing for an ask that is for another conversation", async () => {
    jumpTo("fold:buddy:other", "m5");
    render();
    await settle();
    expect(reads).toBe(0);
  });

  it("stops at a page that cannot be read, says why, and keeps the chat as it was", async () => {
    fail = true;
    jumpTo(KEY, "m55");
    render();
    await settle();
    expect(reads).toBe(1);
    expect(chat.items).toHaveLength(10);
    expect(document.querySelector('[data-testid="chat-older"]')?.getAttribute("data-state")).toBe("failed");
  });

  it("stops where the pages run out when the message is not in the conversation", async () => {
    jumpTo(KEY, "gone");
    render();
    await settle();
    expect(reads).toBe(9);
    expect(chat.older).toBeUndefined();
  });

  it("reads nothing with no ask, so Show older stays the person's to press", async () => {
    render();
    await settle();
    expect(reads).toBe(0);
  });
});
