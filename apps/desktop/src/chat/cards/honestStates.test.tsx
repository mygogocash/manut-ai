// @vitest-environment jsdom
// The approval card's honest states (item 363; docs/design/redesign/flows/approvals.md, Answer and Ends):
// Sending... and Still sending after 10 seconds, refused send on the card with Copy the text (and no auto-retry),
// settled timestamps ("Sent · 14:02" / "Approved · 14:02"), Answered on your phone and Answered from a link,
// polite live announcements and focus handoff to the next waiting card (or composer), member and recipient naming
// with middle-clipping, and 44px button hit targets without overlapping pseudo-elements.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayTime } from "../../app/time";
import { setLang } from "../../i18n";
import { getStore, type ApprovalItem, type Store } from "../../state/store";
import { ChangeEditor } from "./AskChange";
import Cards, { clipMiddle, STILL_SENDING_MS } from "./Cards.slot";
import { settleApproval } from "./respond";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = new Date(2026, 10, 22, 14, 2).getTime();
const PHONE = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";

function makeAsk(over: Partial<ApprovalItem> = {}): ApprovalItem {
  return {
    kind: "approval",
    id: "approval-r1",
    ts: Math.floor(AT / 1000),
    request_id: "r1",
    title: "Send a LINE reply",
    command: "Send on LINE: “Your order ships tomorrow.”",
    choices: ["deny", "once"],
    approvalKind: "reply",
    member: "Nam",
    recipient: "Khun Mali",
    copyText: "Your order ships tomorrow.",
    ...over,
  };
}

let host: HTMLDivElement;
let root: Root;

function setupStoreWith(items: ApprovalItem[]): Store {
  const store = getStore();
  store.dispatch({ type: "chat.forget", bot: "buddy" });
  for (const item of items) {
    store.dispatch({
      type: "event",
      now: item.ts * 1000,
      ev: {
        event: "approval.request",
        bot: "buddy",
        request_id: item.request_id,
        title: item.title,
        command: item.command,
        choices: item.choices,
        kind: item.approvalKind,
        member: item.member,
        recipient: item.recipient,
        copy_text: item.copyText,
        ...(item.words !== undefined ? { words: item.words } : {}),
        ...(item.revision !== undefined ? { revision: item.revision } : {}),
      },
    });
  }
  return store;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  setLang("en");
  getStore().dispatch({ type: "chat.forget", bot: "buddy" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  getStore().dispatch({ type: "chat.forget", bot: "buddy" });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Sending… and Still sending after 10 seconds", () => {
  it("shows Sending… with a spinner on the pressed button, disables sibling buttons, and adds Still sending after 10 seconds", async () => {
    let release!: () => void;
    const store = setupStoreWith([makeAsk()]);
    const item = store.getState().chats.buddy.items[0] as ApprovalItem;
    vi.spyOn(store.actions, "respondApproval").mockImplementation(
      () =>
        new Promise((res) => {
          release = () => {
            store.dispatch({ type: "approval.resolved", bot: "buddy", request_id: item.request_id, choice: "once", delivery: "sent", resolvedAt: AT });
            res({ ok: true });
          };
        }),
    );

    act(() => root.render(<Cards bot="buddy" item={item} />));

    const approveBtn = host.querySelector<HTMLButtonElement>('button[data-choice="once"]')!;
    const denyBtn = host.querySelector<HTMLButtonElement>('button[data-choice="deny"]')!;
    expect(approveBtn.textContent).toBe("Send it");

    // Pressing it enters Sending... immediately without resolving yet.
    act(() => approveBtn.click());

    expect(approveBtn.getAttribute("aria-busy")).toBe("true");
    expect(approveBtn.getAttribute("aria-disabled")).toBe("true");
    expect(approveBtn.textContent).toContain("Sending…");
    expect(approveBtn.querySelector(".ui-spin")).not.toBeNull();
    expect(denyBtn.disabled).toBe(true);
    expect(host.querySelector('[data-testid="card-still-sending"]')).toBeNull();

    // Just before 10s, Still sending is not shown yet; at 10s it appears.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STILL_SENDING_MS - 100);
    });
    expect(host.querySelector('[data-testid="card-still-sending"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(host.querySelector('[data-testid="card-still-sending"]')?.textContent).toBe("Still sending. You can leave this page.");

    // Settling clears the busy state and leaves no stray Still sending notice.
    await act(async () => {
      release();
      await Promise.resolve();
      await Promise.resolve();
    });
    const updated = store.getState().chats.buddy.items[0] as ApprovalItem;
    act(() => root.render(<Cards bot="buddy" item={updated} />));
    expect(host.querySelector('[data-testid="card-still-sending"]')).toBeNull();
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain(`Sent · ${dayTime(AT, AT)}`);
  });

  it("clears the 10-second timer cleanly on unmount while in-flight", async () => {
    let release!: () => void;
    const store = setupStoreWith([makeAsk({ id: "approval-r-unmount", request_id: "r-unmount" })]);
    const item = store.getState().chats.buddy.items[0] as ApprovalItem;
    vi.spyOn(store.actions, "respondApproval").mockImplementation(
      () => new Promise((res) => (release = () => res({ ok: false, code: "cancelled" }))),
    );

    act(() => root.render(<Cards bot="buddy" item={item} />));
    const approveBtn = host.querySelector<HTMLButtonElement>('button[data-choice="once"]')!;
    act(() => approveBtn.click());
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    act(() => root.unmount());
    // Advancing past 10s after unmount must not throw or leave live component timers behind.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(STILL_SENDING_MS + 1_000);
    });
    // Release the pending mock promise so respond.ts drops its in-flight reservation cleanly.
    release();
    await Promise.resolve();
    root = createRoot(host);
  });

  it("also shows Still sending after 10 seconds in ChangeEditor while Save and send is in-flight", async () => {
    let release!: () => void;
    const item = makeAsk({ id: "approval-r-change", request_id: "r-change", words: "Your order ships tomorrow.", revision: 1 });
    const store = setupStoreWith([item]);
    vi.spyOn(store.actions, "reviseApproval").mockImplementation(
      () => new Promise((res) => (release = () => res({ ok: false, code: "cancelled" }))),
    );

    act(() => root.render(<ChangeEditor bot="buddy" item={item} draft="Updated words" setDraft={() => {}} onClose={() => {}} />));
    const saveBtn = host.querySelector<HTMLButtonElement>('[data-testid="card-change-save"]')!;
    act(() => saveBtn.click());

    expect(saveBtn.textContent).toContain("Sending…");
    expect(host.querySelector('[data-testid="card-still-sending"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(STILL_SENDING_MS);
    });
    expect(host.querySelector('[data-testid="card-still-sending"]')?.textContent).toBe("Still sending. You can leave this page.");
    await act(async () => {
      release();
      await Promise.resolve();
    });
  });
});

describe("refused send on the card with Copy the text", () => {
  it("shows the refusal reason, the unsent text, and Copy the text with no approval buttons", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    const failed = makeAsk({
      resolved: "once",
      delivery: "failed",
      sendFailed: "Didn't send. LINE refused it. Nothing was sent.",
      resolvedAt: AT,
    });
    setupStoreWith([]);
    act(() => root.render(<Cards bot="buddy" item={failed} />));

    const card = host.querySelector('[data-testid="card-send-failed"]');
    expect(card).not.toBeNull();
    expect(host.querySelector('[data-choice]')).toBeNull();
    expect(host.querySelector('[data-testid="card-send-failed-reason"]')?.getAttribute("role")).toBe("alert");
    expect(host.querySelector('[data-testid="card-send-failed-reason"]')?.textContent).toContain("Didn't send. LINE refused it. Nothing was sent.");
    expect(host.querySelector('[data-testid="card-send-failed-reason"]')?.textContent).toContain(dayTime(AT, AT));
    // the unsent words are still a message, not a command (item 380b)
    expect(host.querySelector('[data-testid="card-message-words"]')?.textContent).toBe("Your order ships tomorrow.");
    expect(host.querySelector('[data-testid="card-command"]')).toBeNull();

    const copyBtn = host.querySelector<HTMLButtonElement>('[data-testid="card-copy-text"]')!;
    expect(copyBtn.textContent).toBe("Copy the text");

    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("Your order ships tomorrow.");
    expect(copyBtn.textContent).toBe("Copied");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(copyBtn.textContent).toBe("Copy the text");
  });

  it("tells the person to select the text when the clipboard refuses, and masks secrets when falling back to command", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });

    const failed = makeAsk({
      copyText: undefined,
      command: "API_KEY=sk-live-secret1234567890 send",
      resolved: "once",
      delivery: "failed",
      sendFailed: "Didn't send. It was refused.",
    });
    setupStoreWith([]);
    act(() => root.render(<Cards bot="buddy" item={failed} />));

    expect(host.querySelector('[data-testid="card-command"]')?.textContent).not.toContain("sk-live-secret1234567890");
    const copyBtn = host.querySelector<HTMLButtonElement>('[data-testid="card-copy-text"]')!;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(copyBtn.textContent).toBe("Select the text to copy");
  });

  it("shows and copies revised words instead of stale copyText when a send fails after Change", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

    const store = setupStoreWith([
      makeAsk({
        id: "approval-r-rev",
        request_id: "r-rev",
        words: "Old pre-edit words.",
        copyText: "Old pre-edit words.",
        revision: 1,
      }),
    ]);

    store.dispatch({
      type: "approval.revised",
      bot: "buddy",
      request_id: "r-rev",
      revision: 2,
      words: "Revised owner-approved words.",
      command: "Send on LINE: “Revised owner-approved words.”",
    });
    store.dispatch({
      type: "approval.resolved",
      bot: "buddy",
      request_id: "r-rev",
      choice: "once",
      delivery: "failed",
      sendFailed: "Didn't send. LINE refused it. Nothing was sent.",
      resolvedAt: AT,
    });

    const settledItem = store.getState().chats.buddy.items[0] as ApprovalItem;
    expect(settledItem.copyText).toBe("Revised owner-approved words.");

    act(() => root.render(<Cards bot="buddy" item={settledItem} />));
    expect(host.querySelector('[data-testid="card-message-words"]')?.textContent).toBe("Revised owner-approved words.");
    expect(host.textContent).not.toContain("Old pre-edit words.");

    const copyBtn = host.querySelector<HTMLButtonElement>('[data-testid="card-copy-text"]')!;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith("Revised owner-approved words.");
  });
});

describe("settled timestamps and phone or link wording", () => {
  it("shows Sent · time for confirmed delivery, Approved · time otherwise, Not approved · time for deny, and unconfirmed honestly", () => {
    setupStoreWith([]);
    const time = dayTime(AT, AT);

    act(() => root.render(<Cards bot="buddy" item={makeAsk({ resolved: "once", delivery: "sent", resolvedAt: AT })} />));
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain(`Sent · ${time}`);

    act(() => root.render(<Cards bot="buddy" item={makeAsk({ resolved: "once", resolvedAt: AT })} />));
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain(`Approved · ${time}`);

    act(() => root.render(<Cards bot="buddy" item={makeAsk({ resolved: "deny", resolvedAt: AT })} />));
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain(`Not approved · ${time}`);

    act(() => root.render(<Cards bot="buddy" item={makeAsk({ resolved: "once", delivery: "unknown", resolvedAt: AT })} />));
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain(`Approved, delivery not confirmed · ${time}`);
  });

  it("shows Answered on your phone and returns that wording on a losing click when settled from a paired phone", async () => {
    const store = setupStoreWith([makeAsk()]);
    const item = store.getState().chats.buddy.items[0] as ApprovalItem;
    // Settle through the store as a paired phone (passing `by`).
    store.dispatch({ type: "approval.resolved", bot: "buddy", request_id: item.request_id, choice: "once", by: PHONE, via: "phone", resolvedAt: AT });
    const settledItem = store.getState().chats.buddy.items[0] as ApprovalItem;

    act(() => root.render(<Cards bot="buddy" item={settledItem} />));
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain("Answered on your phone");
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain(dayTime(AT, AT));

    // A late click on the desktop card is refused with "Answered on your phone".
    expect(await settleApproval(store, "buddy", item, "once", undefined, { from: "card" })).toBe("Answered on your phone");
  });

  it("shows Answered from a link when expired with decidedVia link and no runtime note", async () => {
    const store = setupStoreWith([makeAsk()]);
    const item = store.getState().chats.buddy.items[0] as ApprovalItem;
    store.dispatch({ type: "event", now: AT, ev: { event: "prompt.expired", bot: "buddy", request_id: item.request_id, reason: "resolved", via: "link" } });
    const expiredItem = store.getState().chats.buddy.items[0] as ApprovalItem;

    act(() => root.render(<Cards bot="buddy" item={expiredItem} />));
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).toContain("Answered from a link");
    expect(host.querySelector('[data-testid="card-line"]')?.textContent).not.toContain("Answered elsewhere");
    expect(await settleApproval(store, "buddy", item, "once", undefined, { from: "card" })).toBe("Answered from a link");
  });
});

describe("polite live region and focus handoff", () => {
  it("announces arriving cards politely without interrupting typing, and stays silent for already-settled cards", () => {
    const store = setupStoreWith([makeAsk()]);
    const openItem = store.getState().chats.buddy.items[0] as ApprovalItem;
    act(() => root.render(<Cards bot="buddy" item={openItem} />));

    const live = host.querySelector('[data-testid="card-live"]')!;
    expect(live).not.toBeNull();
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(live.getAttribute("role")).toBe("status");
    expect(live.textContent).toContain("Nam");
    expect(live.textContent).toContain("Khun Mali");

    // Historical settled cards mounted directly do not announce themselves.
    const settledHost = document.createElement("div");
    document.body.append(settledHost);
    const settledRoot = createRoot(settledHost);
    act(() => settledRoot.render(<Cards bot="buddy" item={makeAsk({ id: "approval-old", request_id: "old", resolved: "once", resolvedAt: AT })} />));
    expect(settledHost.querySelector('[data-testid="card-live"]')?.textContent).toBe("");
    act(() => settledRoot.unmount());
    settledHost.remove();
  });

  it("moves focus to the next waiting card when a focused card settles, else to the composer, and never steals focus held elsewhere", () => {
    const first = makeAsk({ id: "approval-r1", request_id: "r1", title: "First ask" });
    const second = makeAsk({ id: "approval-r2", request_id: "r2", title: "Second ask" });
    const store = setupStoreWith([first, second]);

    const pane = document.createElement("div");
    pane.className = "pane";
    const timeline = document.createElement("div");
    timeline.dataset.testid = "timeline";
    const composer = document.createElement("textarea");
    composer.dataset.testid = "composer";
    const other = document.createElement("input");
    pane.append(timeline, composer);
    host.append(pane, other);
    const tlRoot = createRoot(timeline);

    const renderBoth = () => {
      const items = store.getState().chats.buddy.items as ApprovalItem[];
      act(() =>
        tlRoot.render(
          <>
            {items.map((it) => (
              <div key={it.id} className="row">
                <Cards bot="buddy" item={it} />
              </div>
            ))}
          </>,
        ),
      );
    };

    renderBoth();
    const cards = timeline.querySelectorAll<HTMLElement>('[data-testid="card-approval"]');
    expect(cards).toHaveLength(2);

    // Focus the first card's Approve button, then settle the first card: focus moves to the second waiting card.
    const firstApprove = cards[0].querySelector<HTMLButtonElement>('button[data-choice="once"]')!;
    firstApprove.focus();
    expect(document.activeElement).toBe(firstApprove);

    act(() => store.dispatch({ type: "approval.resolved", bot: "buddy", request_id: "r1", choice: "once", delivery: "sent", resolvedAt: AT }));
    renderBoth();

    const remaining = timeline.querySelector<HTMLElement>('[data-testid="card-approval"]')!;
    expect(document.activeElement).toBe(remaining);
    expect(timeline.querySelector('[data-testid="card-live"]')?.textContent).toContain("Sent");

    // Now focus the second card and settle it with no waiting cards left: focus moves to the composer.
    const secondApprove = remaining.querySelector<HTMLButtonElement>('button[data-choice="once"]')!;
    secondApprove.focus();
    expect(document.activeElement).toBe(secondApprove);

    act(() => store.dispatch({ type: "approval.resolved", bot: "buddy", request_id: "r2", choice: "deny", resolvedAt: AT }));
    renderBoth();
    expect(document.activeElement).toBe(composer);

    // Background settlement while user focuses an unrelated control must NEVER steal focus.
    const third = makeAsk({ id: "approval-r3", request_id: "r3", title: "Third ask" });
    act(() =>
      store.dispatch({
        type: "event",
        now: AT,
        ev: { event: "approval.request", bot: "buddy", request_id: third.request_id, title: third.title, command: third.command, choices: third.choices },
      }),
    );
    renderBoth();
    other.focus();
    expect(document.activeElement).toBe(other);
    act(() => store.dispatch({ type: "approval.resolved", bot: "buddy", request_id: "r3", choice: "once", resolvedAt: AT }));
    renderBoth();
    expect(document.activeElement).toBe(other);

    act(() => tlRoot.unmount());
  });
});

describe("member and recipient naming and middle clipping", () => {
  it("renders the requesting member and recipient, middle-clipping long recipients with full title", () => {
    const longRecipient = "Khun Mali Phrommachart Wholesale Customer Account 99887766";
    const store = setupStoreWith([makeAsk({ member: "Nong Nam", recipient: longRecipient })]);
    const item = store.getState().chats.buddy.items[0] as ApprovalItem;

    act(() => root.render(<Cards bot="buddy" item={item} />));

    expect(host.querySelector('[data-testid="card-member"]')?.textContent).toBe("From Nong Nam");
    const recEl = host.querySelector<HTMLElement>('[data-testid="card-recipient"]')!;
    expect(recEl).not.toBeNull();
    expect(recEl.title).toBe(longRecipient);
    expect(recEl.textContent).toContain("…");
    expect(recEl.textContent).toContain("Khun Mali");
    expect(recEl.textContent).toContain("99887766");
  });

  it("clips long strings in the middle without splitting multi-byte characters and leaves short strings intact", () => {
    expect(clipMiddle("Khun Mali", 36)).toBe("Khun Mali");
    const clipped = clipMiddle("คุณมะลิ พรหมชาติ ร้านกาแฟสาขาหลัก เชียงใหม่ 99887766", 20);
    expect(clipped).toContain("…");
    expect(Array.from(clipped).length).toBeLessThanOrEqual(20);
    expect(clipped.startsWith("คุณมะลิ")).toBe(true);
    expect(clipped.endsWith("99887766")).toBe(true);
  });

  it("masks secrets in member and recipient across display text, title tooltip, and polite live announcements", () => {
    const secret = "sk-live-secret9876543210abcdef";
    const store = setupStoreWith([
      makeAsk({
        id: "approval-r-sec",
        request_id: "r-sec",
        member: `Nam token=${secret}`,
        recipient: `https://hook.example.com/?token=${secret}`,
      }),
    ]);
    const item = store.getState().chats.buddy.items[0] as ApprovalItem;

    act(() => root.render(<Cards bot="buddy" item={item} />));

    const memberEl = host.querySelector<HTMLElement>('[data-testid="card-member"]')!;
    const recEl = host.querySelector<HTMLElement>('[data-testid="card-recipient"]')!;
    const liveEl = host.querySelector<HTMLElement>('[data-testid="card-live"]')!;
    expect(memberEl.textContent).not.toContain(secret);
    expect(recEl.textContent).not.toContain(secret);
    expect(recEl.title).not.toContain(secret);
    expect(liveEl.textContent).not.toContain(secret);

    // Settlement liveSentTo announcement also masks secrets in the recipient.
    const sentItem: ApprovalItem = { ...item, resolved: "once", delivery: "sent", resolvedAt: AT };
    act(() => root.render(<Cards bot="buddy" item={sentItem} />));
    expect(host.querySelector<HTMLElement>('[data-testid="card-live"]')!.textContent).not.toContain(secret);

    // RefusedSendCard also masks secrets in member, recipient, title, and reason.
    const failedItem: ApprovalItem = {
      ...item,
      resolved: "once",
      delivery: "failed",
      sendFailed: `Didn't send. Refused token=${secret}`,
      resolvedAt: AT,
    };
    act(() => root.render(<Cards bot="buddy" item={failedItem} />));
    expect(host.querySelector<HTMLElement>('[data-testid="card-member"]')!.textContent).not.toContain(secret);
    expect(host.querySelector<HTMLElement>('[data-testid="card-recipient"]')!.textContent).not.toContain(secret);
    expect(host.querySelector<HTMLElement>('[data-testid="card-recipient"]')!.title).not.toContain(secret);
    expect(host.querySelector<HTMLElement>('[data-testid="card-send-failed-reason"]')!.textContent).not.toContain(secret);

    // Clearing optional metadata on a re-emitted open non-shop approval drops prior stale fields.
    act(() =>
      store.dispatch({
        type: "event",
        now: AT + 1_000,
        ev: {
          event: "approval.request",
          bot: "buddy",
          request_id: "r-sec",
          title: item.title,
          command: item.command,
          choices: item.choices,
        },
      }),
    );
    const updated = store.getState().chats.buddy.items[0] as ApprovalItem;
    expect(updated.member).toBeUndefined();
    expect(updated.recipient).toBeUndefined();
    expect(updated.copyText).toBeUndefined();
  });
});

describe("card button accessibility target size (SW1a boundary)", () => {
  it("sets card buttons to at least 44px height with keyboard focus-visible and no overlapping pseudo-element overhang", () => {
    const css = readFileSync(resolve(__dirname, "cards.css"), "utf8");
    const btnBlock = /\.card-btn\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
    expect(btnBlock).toMatch(/min-height:\s*44px/);
    expect(css).toMatch(/\.card-btn:focus-visible\s*\{[^}]*outline:/);
    expect(css).not.toMatch(/\.card-btn::after\s*\{[^}]*inset:\s*-/);
  });
});
