// @vitest-environment jsdom
// Composer + ChatFind integration tests for UX U03 (#1131):
// - `./chat` precedence over active `replyDest` (matching Send, preserving un-trimmed text on chip removal)
// - Async send capturing `sentDest` so newer or restored destinations are not consumed on settle
// - Set aside (Cmd+S) and Send at reset (`limit.onWait`) consuming only the saved/queued destination
// - External "Reply there" restore guarded by `!reply` (never overwriting a newer Reply-there chip)
// - No late focus theft when `replyDest` changes externally
// - ChatFind hiding Reply in read-only panes without a composer (SideBySide LaneChat) and respecting shopOf() on away sign-out
import { act, createRef, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDrafts } from "../../app/drafts";
import { resetDraftShop, setDraftShop, shopOf } from "../../app/draftScope";
import { reloadStash, setDraftFiles } from "../../app/stash";
import { setLang } from "../../i18n";
import type { Bot } from "../../lib/protocol";
import { getStore, type ReplyChip } from "../../state/store";
import { forgetReplyDestinations, getReplyDestination, setReplyDestination } from "../box/replyDestination";
import { ChatFind } from "../find/ChatFind";
import { openChatFind } from "../find/host";
import { Composer } from "./Composer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (name = "buddy", display = "Manut"): Bot => ({
  name,
  display_name: display,
  is_default: false,
  model: "",
  provider: "",
  description: "",
  status: "online",
  running: false,
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("Composer reply destination behaviour (UX U03, #1131)", () => {
  let host: HTMLDivElement;
  let root: Root;

  const draw = (props: Partial<ComponentProps<typeof Composer>> = {}) =>
    act(async () => {
      root.render(
        <Composer
          key={props.bot?.name ?? "buddy"}
          bot={props.bot ?? bot()}
          running={false}
          offline={false}
          onSend={() => undefined}
          onStop={() => undefined}
          {...props}
        />,
      );
    });

  const box = () => host.querySelector<HTMLTextAreaElement>('[data-testid="composer"]')!;
  const chip = () => host.querySelector<HTMLElement>('[data-testid="reply-dest-chip"]');
  const removeBtn = () => host.querySelector<HTMLButtonElement>('[data-testid="reply-dest-remove"]');
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), words);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = (key: string, init: Partial<KeyboardEventInit> = {}) =>
    act(async () => {
      box().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
    });

  beforeEach(() => {
    setLang("en");
    resetDraftShop();
    setDraftShop("shop-a");
    clearDrafts();
    forgetReplyDestinations();
    getStore().dispatch({ type: "shops", list: [], current: "shop-a", left: [] });
    getStore().actions.setReplyTo(null, "buddy");
    setDraftFiles(() => ({
      saveFile: async (_folder, name) => `/saved/${name}`,
      readFile: async () => new Uint8Array(),
      removeFiles: async () => undefined,
    }));
    reloadStash();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearDrafts();
    forgetReplyDestinations();
    resetDraftShop();
  });

  it("shows ./chat chip and placeholder ahead of replyDest to match Send, and removing ./chat preserves un-trimmed text", async () => {
    setReplyDestination("buddy", {
      destination: "Order Policy",
      targetChat: "buddy",
      excerpt: "Deposit is 30%.",
    });
    const onNewThread = vi.fn();
    const onSend = vi.fn();
    await draw({ onNewThread, onSend });

    expect(chip()?.getAttribute("data-kind")).toBe("match");
    expect(box().placeholder).toBe("Reply in Order Policy");

    // Typing `./chat` overrides both the visible destination chip and placeholder to match what Send routes to.
    await type("./chat   keep   spaces  ");
    expect(chip()?.getAttribute("data-kind")).toBe("new-thread");
    expect(chip()?.textContent).toContain("New chat with Manut");
    expect(box().placeholder).toBe("New chat with Manut");

    // Removing the ./chat chip strips only `./chat ` without trimming surrounding spaces, revealing the underlying Find chip.
    await act(async () => {
      removeBtn()!.click();
    });
    expect(box().value).toBe("  keep   spaces  ");
    expect(chip()?.getAttribute("data-kind")).toBe("match");
    expect(document.activeElement).toBe(box());

    // Typing `./chat` again and sending routes to onNewThread without quoting or dropping replyDest.
    await type("./chat Fresh topic");
    await press("Enter");
    expect(onNewThread).toHaveBeenCalledWith("Fresh topic");
    expect(onSend).not.toHaveBeenCalled();
    expect(getReplyDestination("buddy", "shop-a")?.excerpt).toBe("Deposit is 30%.");
  });

  it("consumes only the captured destination id during an async send, keeping a newer destination or restored prior chip", async () => {
    const first = setReplyDestination("buddy", {
      destination: "Order Policy",
      targetChat: "buddy",
      excerpt: "First match",
    })!;
    const sendGate = deferred<boolean | void>();
    const sentBodies: string[] = [];
    await draw({
      onSend: (body) => {
        sentBodies.push(body);
        return sendGate.promise;
      },
    });

    await type("Replying to first");
    await press("Enter");
    expect(sentBodies).toEqual(["> First match\n\nReplying to first"]);

    // While the first send is in flight, pick a new destination for the next message.
    const second = setReplyDestination("buddy", {
      destination: "Order Policy",
      targetChat: "buddy",
      excerpt: "Second match",
    })!;
    await act(async () => {
      sendGate.resolve(true);
      await sendGate.promise;
    });

    // The newly picked second destination survives settle.
    expect(getReplyDestination("buddy", "shop-a")?.id).toBe(second.id);
    expect(getReplyDestination("buddy", "shop-a")?.previous).toBeNull();
    expect(first.id).not.toBe(second.id);

    // Next: start an async send with `third`, remove `third` mid-flight (restoring `second`), then settle.
    const third = setReplyDestination("buddy", {
      destination: "Order Policy",
      targetChat: "buddy",
      excerpt: "Third match",
    })!;
    const sendGate2 = deferred<boolean | void>();
    await draw({
      onSend: () => sendGate2.promise,
    });
    await type("Replying to third");
    await press("Enter");
    await act(async () => {
      removeBtn()!.click();
    });
    expect(getReplyDestination("buddy", "shop-a")?.id).toBe(second.id);
    expect(third.id).not.toBe(second.id);

    await act(async () => {
      sendGate2.resolve(true);
      await sendGate2.promise;
    });
    expect(getReplyDestination("buddy", "shop-a")?.id).toBe(second.id);
  });

  it("consumes the destination on Send at reset (limit.onWait) and on Set aside (Cmd+S)", async () => {
    setReplyDestination("buddy", {
      destination: "Order Policy",
      targetChat: "buddy",
      excerpt: "Deposit is 30%.",
    });
    const queued: string[] = [];
    await draw({
      limit: {
        until: "18:00",
        onWait: (text) => {
          queued.push(text);
          return true;
        },
      },
    });

    await type("Send this at reset");
    const waitBtn = host.querySelector<HTMLButtonElement>('[data-testid="composer-wait"]')!;
    await act(async () => {
      waitBtn.click();
    });
    expect(queued).toEqual(["> Deposit is 30%.\n\nSend this at reset"]);
    expect(getReplyDestination("buddy", "shop-a")).toBeNull();
    expect(chip()).toBeNull();

    // Set aside (Cmd+S / Ctrl+S) also consumes the saved destination.
    setReplyDestination("buddy", {
      destination: "Order Policy",
      targetChat: "buddy",
      excerpt: "Refund window is 14 days.",
    });
    await draw({});
    await type("Draft to set aside");
    await press("s", { ctrlKey: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(getReplyDestination("buddy", "shop-a")).toBeNull();
  });

  it("restores superseded Reply-there chip on clear unless a newer Reply-there chip is already active", async () => {
    const oldSlack: ReplyChip = { session_id: "slack-old", source: "slack", place: "#old", kind: "thread" };
    const newSlack: ReplyChip = { session_id: "slack-new", source: "slack", place: "#new", kind: "thread" };

    setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: "Found line",
      previousReply: oldSlack,
    });

    // With no newer Reply-there chip set, removing replyDest restores oldSlack.
    await draw({ reply: null });
    await act(async () => {
      removeBtn()!.click();
    });
    expect(getStore().getState().replyTo.buddy).toEqual(oldSlack);

    // When a newer Reply-there chip is already active, clearing replyDest must NOT overwrite it with oldSlack.
    getStore().actions.setReplyTo(newSlack, "buddy");
    setReplyDestination("buddy", {
      destination: "Manut",
      targetChat: "buddy",
      excerpt: "Another found line",
      previousReply: oldSlack,
    });
    await draw({ reply: newSlack });
    await act(async () => {
      removeBtn()!.click();
    });
    expect(getStore().getState().replyTo.buddy).toEqual(newSlack);
  });

  it("does not steal focus from another control when replyDest updates externally", async () => {
    const outside = document.body.appendChild(document.createElement("button"));
    outside.textContent = "Outside";
    await draw({ autoFocus: true });
    outside.focus();
    expect(document.activeElement).toBe(outside);

    await act(async () => {
      setReplyDestination("buddy", {
        destination: "Manut",
        targetChat: "buddy",
        excerpt: "External update",
      });
    });
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("ChatFind hides Reply in read-only panes without a composer and writes to shopOf() after away sign-out", async () => {
    // jsdom lacks Range layout geometry used by paint.ts's box fallback.
    const rect = { x: 0, y: 0, top: 0, left: 0, bottom: 20, right: 100, width: 100, height: 20, toJSON: () => ({}) } as DOMRect;
    const origRangeRect = Range.prototype.getBoundingClientRect;
    const origRangeRects = Range.prototype.getClientRects;
    Range.prototype.getBoundingClientRect = () => rect;
    Range.prototype.getClientRects = () => [rect] as unknown as DOMRectList;
    try {
      // 1. Read-only pane (no composer, like SideBySide LaneChat): Reply button is absent.
      const scroller = createRef<HTMLDivElement>();
      await act(async () => {
        root.render(
          <div className="pane">
            <div ref={scroller} data-testid="timeline">
              <div data-row="m1">Matched text in read-only lane</div>
            </div>
            <ChatFind chat="agent:lane-1" scroller={scroller} />
          </div>,
        );
      });
      vi.spyOn(scroller.current!.parentElement!, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList);
      await act(async () => {
        expect(openChatFind(scroller.current)).toBe(true);
        await Promise.resolve();
      });
      const findInput = host.querySelector<HTMLInputElement>('[data-testid="chat-find-input"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(findInput, "Matched");
        findInput.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
      });
      expect(host.querySelector('[data-testid="chat-find-count"]')?.textContent).toBe("1 of 1");
      expect(host.querySelector('[data-testid="chat-find-reply"]')).toBeNull();

      // 2. Pane with a composer after switching to shop-b and signing out while away (shops.current === null):
      // clicking Reply must save under shop-b (shopOf()), never leaking into shop-a (adoptedBy).
      setDraftShop("shop-b");
      getStore().dispatch({ type: "shops", list: [], current: null, left: [] });
      expect(shopOf()).toBe("shop-b");
      const scroller2 = createRef<HTMLDivElement>();
      await act(async () => {
        root.render(
          <div className="pane">
            <div ref={scroller2} data-testid="timeline">
              <div data-row="m2">Away match in shop B</div>
            </div>
            <ChatFind chat="buddy" scroller={scroller2} />
            <textarea data-testid="composer" />
          </div>,
        );
      });
      vi.spyOn(scroller2.current!.parentElement!, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList);
      await act(async () => {
        expect(openChatFind(scroller2.current)).toBe(true);
        await Promise.resolve();
      });
      const findInput2 = host.querySelector<HTMLInputElement>('[data-testid="chat-find-input"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(findInput2, "Away match");
        findInput2.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
      });
      const replyBtn = host.querySelector<HTMLButtonElement>('[data-testid="chat-find-reply"]')!;
      expect(replyBtn).not.toBeNull();
      await act(async () => {
        replyBtn.click();
      });
      expect(getReplyDestination("buddy", "shop-b")?.excerpt).toBe("Away match in shop B");
      expect(getReplyDestination("buddy", "shop-a")).toBeNull();
    } finally {
      Range.prototype.getBoundingClientRect = origRangeRect;
      Range.prototype.getClientRects = origRangeRects;
    }
  });
});
