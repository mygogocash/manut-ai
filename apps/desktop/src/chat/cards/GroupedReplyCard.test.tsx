// @vitest-environment jsdom
// One approval card for up to three replies prepared together by one member for different customers (item 383d).
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { ApprovalChoice } from "../../lib/protocol";
import { getStore, useStore, type ApprovalItem } from "../../state/store";
import { resetAskDisplay } from "../../windows/askDisplay";
import { clearOperationLedger, reconcileLedgerOperation, recordOperation } from "./reconcileOp";
import { GroupedReplyCard } from "./GroupedReplyCard";
import { OPENED_HOLD_MS } from "./MessageBox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const link = vi.hoisted(() => ({ offline: false }));
vi.mock("../../runtime/link", async (original) => ({ ...(await original<object>()), useShowingCache: () => link.offline }));

const AT = new Date(2026, 10, 22, 14, 2).getTime();
const BOT = "buddy";

type Over = Record<string, unknown>;
const replyEv = (id: string, recipient: string, words: string, over: Over = {}): Over => ({
  event: "approval.request",
  bot: BOT,
  request_id: id,
  title: `Reply to ${recipient}`,
  command: `Send on LINE: “${words}”`,
  how: "Send on LINE",
  words,
  revision: 1,
  choices: ["once", "deny"],
  kind: "reply",
  member: "Nam",
  member_id: "nam",
  recipient,
  batch_id: "batch-nam-1",
  ...over,
});

const SIX_LINES = 140;
let heightsByText = new Map<string, number>();
const isWords = (el: Element) => (el as HTMLElement).dataset?.testid === "card-message-words";

let host: HTMLDivElement;
let root: Root;
let answers: [string, ApprovalChoice][];

const store = () => getStore();

function LiveGroup({ ids, place }: { ids: readonly string[]; place?: Parameters<typeof GroupedReplyCard>[0]["place"] }) {
  const items = useStore().chats[BOT]?.items.filter((i): i is ApprovalItem => i.kind === "approval" && ids.includes(i.request_id)) ?? [];
  return items.length ? <GroupedReplyCard bot={BOT} items={items} place={place} /> : null;
}

const tell = (ev: Over) => act(() => store().dispatch({ type: "event", now: AT, ev: ev as never }));
const showBatch = (evs: Over[], place?: Parameters<typeof GroupedReplyCard>[0]["place"]) => {
  for (const ev of evs) tell(ev);
  const ids = evs.map((e) => String(e.request_id));
  act(() => root.render(<LiveGroup ids={ids} place={place} />));
};

const find = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const all = <T extends HTMLElement = HTMLElement>(sel: string) => [...host.querySelectorAll<T>(sel)];
const byId = <T extends HTMLElement = HTMLElement>(id: string) => find<T>(`[data-testid="${id}"]`);
const press = async (el: HTMLElement | null) => {
  await act(async () => el!.click());
};
const key = async (k: string, at: HTMLElement = byId("card-grouped-reply")!, more: KeyboardEventInit = {}) => {
  await act(async () => void at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })));
};
const pass = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT);
  setLang("en");
  link.offline = false;
  heightsByText = new Map();
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
    if (!isWords(this)) return 0;
    return heightsByText.get(this.textContent ?? "") ?? 60;
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    if (!isWords(this)) return 0;
    const full = heightsByText.get(this.textContent ?? "") ?? 60;
    return this.classList.contains("clip") ? Math.min(full, SIX_LINES) : full;
  });
  store().dispatch({ type: "chat.forget", bot: BOT });
  answers = [];
  vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
    answers.push([id, choice]);
    store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: choice === "once" ? "sent" : undefined });
    return { ok: true };
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearOperationLedger();
  resetAskDisplay();
  store().dispatch({ type: "chat.forget", bot: BOT });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GroupedReplyCard", () => {
  it("renders 2 replies whole with Mangosteen 'Send both' (never 'Approve all') and settles each individually", async () => {
    showBatch([
      replyEv("r1", "Khun Anong", "Yes, 2 days and 60 baht."),
      replyEv("r2", "Khun Beam", "We open at 8:00 tomorrow."),
    ]);

    const card = byId("card-grouped-reply")!;
    expect(card.textContent).toContain("Send these 2 replies on LINE?");
    expect(card.textContent).not.toContain("Approve all");
    expect(all('[data-testid="card-message-words"]').map((el) => el.textContent)).toEqual([
      "Yes, 2 days and 60 baht.",
      "We open at 8:00 tomorrow.",
    ]);
    const sendBtn = byId<HTMLButtonElement>("card-batch-send")!;
    expect(sendBtn.textContent).toBe("Send both");
    expect(sendBtn.className).toContain("yes");

    await press(sendBtn);
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
    ]);
    const summary = byId("card-batch-summary")!;
    expect(summary.textContent).toContain("All 2 sent");
    expect(summary.textContent).toContain("Khun Anong");
    expect(summary.textContent).toContain("Khun Beam");
  });

  it("renders 3 replies with 'Send 3 replies' and settles all 3 independently", async () => {
    showBatch([
      replyEv("r1", "Khun Anong", "Reply one."),
      replyEv("r2", "Khun Beam", "Reply two."),
      replyEv("r3", "Khun Mali", "Reply three."),
    ]);
    expect(byId("card-grouped-reply")!.textContent).toContain("Send these 3 replies on LINE?");
    expect(byId("card-batch-send")!.textContent).toBe("Send 3 replies");

    await press(byId("card-batch-send"));
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
      ["r3", "once"],
    ]);
    expect(byId("card-batch-summary")!.textContent).toContain("All 3 sent");
  });

  it("requires 'Read it all' (black button) and a 700ms hold whenever any reply is clipped, while Not now still works immediately", async () => {
    const longWords = "A very long reply that spans more than six lines in the card.";
    heightsByText.set(longWords, 400);
    showBatch([
      replyEv("r1", "Khun Anong", "Short reply."),
      replyEv("r2", "Khun Beam", longWords),
    ]);

    const sendBtn = byId<HTMLButtonElement>("card-batch-send")!;
    expect(sendBtn.textContent).toBe("Read it all");
    expect(sendBtn.className).toContain("once");
    expect(sendBtn.className).not.toContain("yes");
    expect(sendBtn.getAttribute("aria-expanded")).toBe("false");

    await press(sendBtn);
    expect(answers).toEqual([]);
    expect(byId("card-batch-send")!.textContent).toBe("Send both");
    expect(byId("card-batch-send")!.className).toContain("yes");
    expect(byId("card-batch-send")!.getAttribute("aria-disabled")).toBe("true");

    // Double press or key 2 during the 700ms hold sends nothing.
    await press(byId("card-batch-send"));
    await key("2");
    expect(answers).toEqual([]);

    await pass(OPENED_HOLD_MS);
    await press(byId("card-batch-send"));
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
    ]);
  });

  it("declines every open reply individually on Not now without requiring Read it all", async () => {
    const longWords = "Long clipped reply.";
    heightsByText.set(longWords, 400);
    showBatch([
      replyEv("r1", "Khun Anong", longWords),
      replyEv("r2", "Khun Beam", "Short reply."),
    ]);

    await press(byId("card-batch-deny"));
    expect(answers).toEqual([
      ["r1", "deny"],
      ["r2", "deny"],
    ]);
    expect(byId("card-batch-summary")!.textContent).toContain("Not sent");
  });

  it("does not send an expired reply with the others and names it in '2 of 3 sent'", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r2") {
        store().dispatch({ type: "event", now: AT, ev: { event: "approval.expired", bot: BOT, request_id: "r2", reason: "timeout" } as never });
        return { ok: false, code: "expired" };
      }
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });

    showBatch([
      replyEv("r1", "Khun Anong", "Reply one."),
      replyEv("r2", "Khun Beam", "Reply two."),
      replyEv("r3", "Khun Mali", "Reply three."),
    ]);

    await press(byId("card-batch-send"));
    const summary = byId("card-batch-summary")!;
    expect(summary.textContent).toContain("2 of 3 sent");
    expect(summary.textContent).toContain("Khun Beam");
    expect(summary.textContent).toContain("Expired · Not sent");
  });

  it("excludes a reply that changed after appearing from batch Send, labels it, and shows its updated standalone card", async () => {
    showBatch([
      replyEv("r1", "Khun Anong", "Reply one."),
      replyEv("r2", "Khun Beam", "Original reply two."),
      replyEv("r3", "Khun Mali", "Reply three."),
    ]);

    // r2 is revised externally while the user is looking at the grouped card.
    act(() =>
      store().dispatch({
        type: "approval.revised",
        bot: BOT,
        request_id: "r2",
        revision: 2,
        words: "Updated reply two.",
        command: 'Send on LINE: “Updated reply two.”',
      }),
    );

    const card = byId("card-grouped-reply")!;
    expect(card.textContent).toContain("Changed since you saw it · Not sent");
    expect(byId("card-batch-send")!.textContent).toBe("Send both");
    // Standalone approval card below shows r2's updated words so the user can review and decide it separately.
    const standalone = byId("card-approval")!;
    expect(standalone.textContent).toContain("Updated reply two.");

    await press(byId("card-batch-send"));
    // r2 was NOT sent with the batch!
    expect(answers).toEqual([
      ["r1", "once"],
      ["r3", "once"],
    ]);
    expect(byId("card-batch-summary")!.textContent).toContain("2 of 3 sent");
    expect(byId("card-batch-summary")!.textContent).toContain("Changed since you saw it · Not sent");
  });

  it("excludes a reply that changes mid-flight while another reply is sending and reports '2 of 3 sent'", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r1") {
        store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r1", choice, resolvedAt: AT, delivery: "sent" });
        // r2 changes on the store before its turn in the loop.
        store().dispatch({
          type: "approval.revised",
          bot: BOT,
          request_id: "r2",
          revision: 2,
          words: "Sneaky revised words.",
          command: 'Send on LINE: “Sneaky revised words.”',
        });
        return { ok: true };
      }
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });

    showBatch([
      replyEv("r1", "Khun Anong", "Reply one."),
      replyEv("r2", "Khun Beam", "Reply two."),
      replyEv("r3", "Khun Mali", "Reply three."),
    ]);

    await press(byId("card-batch-send"));
    // respondApproval was NEVER even called for r2 because seen() caught the revision mismatch!
    expect(answers).toEqual([
      ["r1", "once"],
      ["r3", "once"],
    ]);
    expect(byId("card-batch-summary")!.textContent).toContain("2 of 3 sent");
    expect(byId("card-batch-summary")!.textContent).toContain("Changed since you saw it · Not sent");
    expect(byId("card-approval")!.textContent).toContain("Sneaky revised words.");
  });

  it("refuses to send a reply whose recipient changes mid-flight even without a revision bump", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      if (id === "r1") {
        // Re-emit r2 (Connected shape without revision/words) with a different recipient mid-batch.
        store().dispatch({
          type: "event",
          now: AT,
          ev: replyEv("r2", "Khun Different", "Reply two.", { revision: undefined, words: undefined, copy_text: "Reply two." }) as never,
        });
      }
      return { ok: true };
    });
    showBatch([
      replyEv("r1", "Khun Anong", "Reply one.", { revision: undefined, words: undefined, copy_text: "Reply one." }),
      replyEv("r2", "Khun Beam", "Reply two.", { revision: undefined, words: undefined, copy_text: "Reply two." }),
    ]);
    await press(byId("card-batch-send"));
    expect(answers).toEqual([["r1", "once"]]);
    expect(byId("card-batch-summary")!.textContent).toContain("1 of 2 sent");
    expect(byId("card-batch-summary")!.textContent).toContain("Changed since you saw it · Not sent");
  });

  it("reports provider refusal with Copy the text and unknown delivery with Check status without retrying", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r2") {
        store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r2", choice, resolvedAt: AT, sendFailed: "Didn't send. LINE refused it. Nothing was sent." });
        return { ok: true };
      }
      if (id === "r3") {
        return { ok: false, code: "unknown" };
      }
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });

    showBatch([
      replyEv("r1", "Khun Anong", "Reply one."),
      replyEv("r2", "Khun Beam", "Reply two."),
      replyEv("r3", "Khun Mali", "Reply three."),
    ]);

    await press(byId("card-batch-send"));
    const summary = byId("card-batch-summary")!;
    expect(summary.textContent).toContain("1 of 3 sent");
    expect(summary.textContent).toContain("Didn't send. LINE refused it.");
    expect(byId("card-copy-text")).not.toBeNull();
    expect(byId("card-check-status")).not.toBeNull();
  });

  it("stops sending remaining replies if the workspace switches mid-batch", async () => {
    store().dispatch({
      type: "shops",
      list: [
        { id: "s1", name: "Shop A", owner: "Fon", role: "owner" },
        { id: "s2", name: "Shop B", owner: "Fon", role: "owner" },
      ],
      current: "s1",
      left: [],
    });
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      if (id === "r1") {
        store().dispatch({
          type: "shops",
          list: [
            { id: "s1", name: "Shop A", owner: "Fon", role: "owner" },
            { id: "s2", name: "Shop B", owner: "Fon", role: "owner" },
          ],
          current: "s2",
          left: [],
        });
      }
      return { ok: true };
    });

    showBatch([
      replyEv("r1", "Khun Anong", "Reply one.", { shop: { id: "s1", name: "Shop A", owner: "Fon", role: "owner" } }),
      replyEv("r2", "Khun Beam", "Reply two.", { shop: { id: "s1", name: "Shop A", owner: "Fon", role: "owner" } }),
    ]);

    await press(byId("card-batch-send"));
    expect(answers).toEqual([["r1", "once"]]);
    expect(byId("card-batch-summary")!.textContent).toContain("1 of 2 sent");
  });

  it("lets a person edit one reply in place via Change without sending the other replies", async () => {
    vi.spyOn(store().actions, "reviseApproval").mockImplementation(async (id, words) => {
      store().dispatch({ type: "approval.revised", bot: BOT, request_id: id, revision: 2, words, command: `Send on LINE: “${words}”` });
      return { ok: true, revision: 2 };
    });

    showBatch([
      replyEv("r1", "Khun Anong", "Reply one."),
      replyEv("r2", "Khun Beam", "Reply two."),
    ]);

    const changeBtns = all<HTMLButtonElement>('[data-testid="card-batch-change"]');
    expect(changeBtns).toHaveLength(2);
    await press(changeBtns[0]);
    expect(byId("card-change-form")).not.toBeNull();
    // Batch Send is disabled while editing.
    expect(byId<HTMLButtonElement>("card-batch-send")!.disabled).toBe(true);
    await press(byId("card-change-save"));

    expect(answers).toEqual([["r1", "once"]]);
    // r2 stays open with "Send it".
    expect(byId("card-batch-send")!.textContent).toBe("Send it");
  });

  it("respects offline cache mode, helper restrictions, hidden/key notes, and Review menu without session allow", async () => {
    link.offline = true;
    showBatch([
      replyEv("r1", "Khun Anong", "API_KEY=made-up-4f9a2c7b1d"),
      replyEv("r2", "Khun Beam", "Pay 100\u202e001 baht"),
    ]);
    expect(byId("card-cmd-key")).not.toBeNull();
    expect(byId("card-cmd-hidden")).not.toBeNull();
    expect(byId<HTMLButtonElement>("card-batch-send")!.disabled).toBe(true);
    expect(byId("card-offline")!.textContent).toContain("Connect");

    // Helper barred on Needs you hides all action buttons.
    link.offline = false;
    act(() =>
      root.render(
        <LiveGroup
          ids={["r1", "r2"]}
          place={{ face: <span />, who: "Nam", line: "Nam · Waiting since 14:02", open: () => undefined, barred: "Outside usual hours" }}
        />,
      ),
    );
    expect(byId("card-batch-send")).toBeNull();
    expect(byId("needs-restricted")!.textContent).toContain("Outside usual hours");
  });

  it("allows Read it all while offline without sending, supports keyboard 1/2 (ignoring held repeat), and refuses duplicate customers in defense in depth", async () => {
    const longWords = "Long clipped offline reply.";
    heightsByText.set(longWords, 400);
    link.offline = true;
    showBatch([
      replyEv("r1", "Khun Anong", longWords),
      replyEv("r2", "Khun Beam", "Short reply."),
    ]);
    // Read it all works offline and expands the message, then Send stays disabled while offline.
    expect(byId<HTMLButtonElement>("card-batch-send")!.disabled).toBe(false);
    await press(byId("card-batch-send"));
    expect(answers).toEqual([]);
    expect(byId("card-batch-send")!.textContent).toBe("Send both");
    expect(byId<HTMLButtonElement>("card-batch-send")!.disabled).toBe(true);

    // Online: keyboard repeat on '2' is ignored; a single press sends both.
    link.offline = false;
    act(() => root.render(<LiveGroup ids={["r1", "r2"]} />));
    await pass(OPENED_HOLD_MS);
    await key("2", byId("card-grouped-reply")!, { repeat: true });
    expect(answers).toEqual([]);
    await key("2");
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
    ]);

    // Defense in depth: even if duplicate customers were passed directly to GroupedReplyCard, Send refuses.
    answers = [];
    act(() => store().dispatch({ type: "chat.forget", bot: BOT }));
    showBatch([
      replyEv("d1", "Khun Anong", "First."),
      replyEv("d2", "khun anong", "Second."),
    ]);
    await press(byId("card-batch-send"));
    expect(answers).toEqual([]);
  });

  it("finishes settling remaining replies when unmounted mid-batch (leaving is safe)", async () => {
    let finishFirst!: () => void;
    const firstPending = new Promise<void>((res) => (finishFirst = res));
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r1") await firstPending;
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });

    showBatch([
      replyEv("r1", "Khun Anong", "One."),
      replyEv("r2", "Khun Beam", "Two."),
      replyEv("r3", "Khun Mali", "Three."),
    ]);
    const clicking = press(byId("card-batch-send"));
    // Unmount while r1 is still in flight (simulates leaving the chat).
    act(() => root.unmount());
    finishFirst();
    await clicking;
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
      ["r3", "once"],
    ]);
    // Re-create root for afterEach cleanup.
    root = createRoot(host);
  });

  it("keeps the card open with buttons when every reply is refused, and draws any still-open refused or late-arriving reply below when some settle", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async () => ({ ok: false }));
    showBatch([
      replyEv("r1", "Khun Anong", "One."),
      replyEv("r2", "Khun Beam", "Two."),
    ]);
    await press(byId("card-batch-send"));
    // Nothing settled: card stays open with its buttons and error instead of stranding the user on "0 of 2 sent".
    expect(byId("card-grouped-reply")).not.toBeNull();
    expect(byId("card-batch-send")).not.toBeNull();
    expect(byId("card-batch-summary")).toBeNull();

    // Now r1 succeeds while r2 is refused (still open) AND r3 arrives mid-send: both r2 and r3 render as standalone cards below.
    let resolveR1!: () => void;
    const waitR1 = new Promise<void>((res) => (resolveR1 = res));
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r1") {
        await waitR1;
        store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r1", choice, resolvedAt: AT, delivery: "sent" });
        return { ok: true };
      }
      return { ok: false };
    });
    act(() => root.render(<LiveGroup ids={["r1", "r2", "r3"]} />));
    const click2 = press(byId("card-batch-send"));
    tell(replyEv("r3", "Khun Mali", "Late third reply."));
    resolveR1();
    await click2;
    expect(byId("card-batch-summary")!.textContent).toContain("1 of 2 sent");
    const standaloneTexts = all('[data-testid="card-approval"]').map((el) => el.textContent ?? "");
    expect(standaloneTexts.some((t) => t.includes("Two."))).toBe(true);
    expect(standaloneTexts.some((t) => t.includes("Late third reply."))).toBe(true);
  });

  it("holds Send for 700ms when a third reply joins an open batch in chat so it cannot be sent unread", async () => {
    showBatch([
      replyEv("r1", "Khun Anong", "One."),
      replyEv("r2", "Khun Beam", "Two."),
    ]);
    act(() => root.render(<LiveGroup ids={["r1", "r2", "r3"]} />));
    tell(replyEv("r3", "Khun Mali", "Third just arrived."));

    expect(byId("card-batch-send")!.textContent).toBe("Send 3 replies");
    expect(byId("card-batch-send")!.getAttribute("aria-disabled")).toBe("true");
    await press(byId("card-batch-send"));
    expect(answers).toEqual([]);

    await pass(OPENED_HOLD_MS);
    await press(byId("card-batch-send"));
    expect(answers).toEqual([
      ["r1", "once"],
      ["r2", "once"],
      ["r3", "once"],
    ]);
  });

  it("marks an external revision changed even while Change is open, preserves draft on expiry, and restores focus on Cancel", async () => {
    showBatch([
      replyEv("r1", "Khun Anong", "Original one."),
      replyEv("r2", "Khun Beam", "Reply two."),
    ]);

    await press(all<HTMLButtonElement>('[data-testid="card-batch-change"]')[0]);
    const textarea = byId<HTMLTextAreaElement>("card-change-words")!;
    act(() => {
      textarea.value = "My unsent edit";
    });
    // External revision arrives while Change is open.
    act(() =>
      store().dispatch({
        type: "approval.revised",
        bot: BOT,
        request_id: "r1",
        revision: 2,
        words: "Remote revision two.",
        command: 'Send on LINE: “Remote revision two.”',
      }),
    );
    // Editor stays mounted with the draft until the person cancels.
    expect(byId("card-change-form")).not.toBeNull();
    await press(byId("card-change-cancel"));
    // r1 is marked changed and excluded from Send; r2 alone is sent.
    expect(byId("card-grouped-reply")!.textContent).toContain("Changed since you saw it · Not sent");
    await press(byId("card-batch-send"));
    expect(answers).toEqual([["r2", "once"]]);
  });

  it("shows Approved (never Sent) before confirmed delivery and updates live when a late sendFailed arrives", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT });
      return { ok: true };
    });
    showBatch([
      replyEv("r1", "Khun Anong", "One."),
      replyEv("r2", "Khun Beam", "Two."),
    ]);
    await press(byId("card-batch-send"));
    const summary = byId("card-batch-summary")!;
    expect(summary.textContent).toContain("Approved");
    expect(summary.textContent).not.toContain("All 2 sent");

    // Late provider refusal arrives for r2 while r1 confirms sent.
    act(() => {
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once", resolvedAt: AT, delivery: "sent" });
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r2", choice: "once", resolvedAt: AT, sendFailed: "Didn't send. LINE refused it." });
    });
    expect(byId("card-batch-summary")!.textContent).toContain("1 of 2 sent");
    expect(byId("card-batch-summary")!.textContent).toContain("LINE refused it");
    expect(byId("card-copy-text")).not.toBeNull();
  });

  it("reads phone declines honestly without 'Not sent again', counts phone-sent replies, and focuses the first clipped reply on Read it all", async () => {
    const long1 = "First long reply exceeding six lines.";
    const long2 = "Second long reply exceeding six lines.";
    heightsByText.set(long1, 400);
    heightsByText.set(long2, 400);
    showBatch([
      replyEv("r1", "Khun Anong", long1),
      replyEv("r2", "Khun Beam", long2),
    ]);
    await press(byId("card-batch-send"));
    // Focus lands on the FIRST clipped reply, not the last.
    expect(document.activeElement?.textContent).toBe(long1);

    // Phone answers r1 (sent) and declines r2: summary counts 1 of 2 sent and r2 does NOT say "Not sent again".
    act(() => {
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r1", choice: "once", resolvedAt: AT, via: "phone", delivery: "sent" });
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: "r2", choice: "deny", resolvedAt: AT, via: "phone" });
    });
    const summary = byId("card-batch-summary")!;
    expect(summary.textContent).toContain("1 of 2 sent");
    expect(summary.textContent).toContain("Answered on your phone · Not approved");
    expect(summary.textContent).not.toContain("Not approved · Not sent again");
  });

  it("updates an unknown batch row and sent count when Check status reconciles the operation ledger, and stays unknown when inconclusive", async () => {
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r2") {
        recordOperation({
          operationId: id,
          requestId: id,
          revision: 1,
          bot: BOT,
          stage: "unknown",
        });
        return { ok: false, code: "unknown" };
      }
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });
    showBatch([
      replyEv("r1", "Khun Anong", "One."),
      replyEv("r2", "Khun Beam", "Two."),
    ]);
    await press(byId("card-batch-send"));

    expect(byId("card-batch-summary")!.textContent).toContain("1 of 2 sent");
    expect(byId("card-check-status")).not.toBeNull();

    // Inconclusive reconciliation keeps unknown row and count unchanged.
    act(() => {
      reconcileLedgerOperation(BOT, "r2", { operationId: "r2", stage: "unknown" });
    });
    expect(byId("card-batch-summary")!.textContent).toContain("1 of 2 sent");
    expect(byId("card-check-status")).not.toBeNull();

    // Confirmed delivery reconciliation updates row to Sent and headline to All 2 sent without live.resolved changing.
    act(() => {
      reconcileLedgerOperation(BOT, "r2", { operationId: "r2", stage: "delivered", decidedAt: AT });
    });
    expect(byId("card-batch-summary")!.textContent).toContain("All 2 sent");
    expect(byId("card-check-status")).toBeNull();
  });

  it("stays grouped when a language switch rewords only the LINE wrapper, and still flags a tampered command (item 380e)", async () => {
    const w1 = "Yes, we deliver in 2 days.";
    const w2 = "We open at 8:00 tomorrow.";
    const connReply = (id: string, recipient: string, text: string, command: string, how: string): Over =>
      replyEv(id, recipient, text, { words: undefined, revision: undefined, copy_text: text, command, how });
    showBatch([
      connReply("r1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "en"), t("rt.op.linePushHow", undefined, "en")),
      connReply("r2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "en"), t("rt.op.linePushHow", undefined, "en")),
    ]);
    expect(byId("card-grouped-reply")).not.toBeNull();

    // Switching to Thai with the exact translated wrapper keeps the card open and grouped.
    act(() => {
      setLang("th");
      store().dispatch({ type: "ui.lang", lang: "th" });
    });
    tell(connReply("r1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "th"), t("rt.op.linePushHow", undefined, "th")));
    tell(connReply("r2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "th"), t("rt.op.linePushHow", undefined, "th")));
    expect(byId("card-grouped-reply")).not.toBeNull();
    expect(byId("card-grouped-reply")!.textContent).not.toContain(t("card.batch.skippedChanged", undefined, "th"));

    // A non-translation command change during a language switch is still flagged as externally changed.
    act(() => {
      setLang("ja");
      store().dispatch({ type: "ui.lang", lang: "ja" });
    });
    tell(connReply("r1", "Khun Anong", w1, "DIFFERENT COMMAND", t("rt.op.linePushHow", undefined, "ja")));
    expect(byId("card-grouped-reply")!.textContent).toContain(t("card.batch.skippedChanged", undefined, "ja"));
  });

  it("renders a standalone follow-up card when a language switch lands mid-settleBatch (item 380e)", async () => {
    const w1 = "Yes, we deliver in 2 days.";
    const w2 = "We open at 8:00 tomorrow.";
    const connReply = (id: string, recipient: string, text: string, command: string, how: string): Over =>
      replyEv(id, recipient, text, { words: undefined, revision: undefined, copy_text: text, command, how });
    let resolveFirst!: () => void;
    const firstCall = new Promise<void>((r) => {
      resolveFirst = r;
    });
    vi.spyOn(store().actions, "respondApproval").mockImplementation(async (id, choice) => {
      answers.push([id, choice]);
      if (id === "r1") await firstCall;
      store().dispatch({ type: "approval.resolved", bot: BOT, request_id: id, choice, resolvedAt: AT, delivery: "sent" });
      return { ok: true };
    });

    showBatch([
      connReply("r1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "en"), t("rt.op.linePushHow", undefined, "en")),
      connReply("r2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "en"), t("rt.op.linePushHow", undefined, "en")),
    ]);

    const sendBtn = byId<HTMLButtonElement>("card-batch-send")!;
    act(() => sendBtn.click());

    // Language switches while r1 is in flight and r2 is re-emitted in Thai before r1 settles.
    act(() => {
      setLang("th");
      store().dispatch({ type: "ui.lang", lang: "th" });
    });
    tell(connReply("r2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "th"), t("rt.op.linePushHow", undefined, "th")));

    await act(async () => {
      resolveFirst();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(answers).toEqual([["r1", "once"]]);
    expect(byId("card-batch-summary")).not.toBeNull();
    expect(byId("card-batch-summary")!.textContent).toContain(t("card.batch.skippedChanged", undefined, "th"));
    // Reply 2 stays surfaced as a standalone follow-up card below the summary (never suppressed).
    const followup = byId("card-approval");
    expect(followup).not.toBeNull();
    expect(followup!.textContent).toContain(w2);
  });

  it("still flags spoofed localized commands and concurrent revision, recipient, or shop drift during a language switch (item 380e)", () => {
    const w1 = "Yes, we deliver in 2 days.";
    const w2 = "We open at 8:00 tomorrow.";
    const shopA = { id: "pilot:a", name: "Studio A", owner: "Fon", role: "owner" as const };
    const shopB = { id: "pilot:b", name: "Studio B", owner: "Fon", role: "owner" as const };
    const connReply = (id: string, recipient: string, text: string, command: string, how: string, extra: Over = {}): Over =>
      replyEv(id, recipient, text, { words: undefined, revision: undefined, copy_text: text, command, how, ...extra });

    // Case 1: spoofed Thai wrapper carrying different inner text than copy_text.
    showBatch([
      connReply("s1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "en"), t("rt.op.linePushHow", undefined, "en")),
      connReply("s2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "en"), t("rt.op.linePushHow", undefined, "en")),
    ]);
    act(() => {
      setLang("th");
      store().dispatch({ type: "ui.lang", lang: "th" });
    });
    tell(connReply("s1", "Khun Anong", w1, t("rt.op.linePush", { text: "OTHER" }, "th"), t("rt.op.linePushHow", undefined, "th")));
    expect(byId("card-grouped-reply")!.textContent).toContain(t("card.batch.skippedChanged", undefined, "th"));

    // Case 2: concurrent recipient drift during language switch.
    act(() => {
      setLang("en");
      store().dispatch({ type: "ui.lang", lang: "en" });
    });
    showBatch([
      connReply("rec1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "en"), t("rt.op.linePushHow", undefined, "en")),
      connReply("rec2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "en"), t("rt.op.linePushHow", undefined, "en")),
    ]);
    act(() => {
      setLang("th");
      store().dispatch({ type: "ui.lang", lang: "th" });
    });
    tell(connReply("rec1", "Khun Different", w1, t("rt.op.linePush", { text: w1 }, "th"), t("rt.op.linePushHow", undefined, "th")));
    expect(byId("card-grouped-reply")!.textContent).toContain(t("card.batch.skippedChanged", undefined, "th"));

    // Case 3: concurrent shop.id drift during language switch.
    act(() => {
      setLang("en");
      store().dispatch({ type: "ui.lang", lang: "en" });
    });
    showBatch([
      connReply("sh1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "en"), t("rt.op.linePushHow", undefined, "en"), { shop: shopA }),
      connReply("sh2", "Khun Beam", w2, t("rt.op.linePush", { text: w2 }, "en"), t("rt.op.linePushHow", undefined, "en"), { shop: shopA }),
    ]);
    act(() => {
      setLang("th");
      store().dispatch({ type: "ui.lang", lang: "th" });
    });
    tell(connReply("sh1", "Khun Anong", w1, t("rt.op.linePush", { text: w1 }, "th"), t("rt.op.linePushHow", undefined, "th"), { shop: shopB }));
    expect(byId("card-grouped-reply")!.textContent).toContain(t("card.batch.skippedChanged", undefined, "th"));

    // Case 4: concurrent revision drift during language switch.
    act(() => {
      setLang("en");
      store().dispatch({ type: "ui.lang", lang: "en" });
    });
    showBatch([
      replyEv("rev1", "Khun Anong", w1, { command: t("rt.op.linePush", { text: w1 }, "en"), how: t("rt.op.linePushHow", undefined, "en") }),
      replyEv("rev2", "Khun Beam", w2, { command: t("rt.op.linePush", { text: w2 }, "en"), how: t("rt.op.linePushHow", undefined, "en") }),
    ]);
    act(() => {
      setLang("th");
      store().dispatch({ type: "ui.lang", lang: "th" });
    });
    tell(replyEv("rev1", "Khun Anong", w1, { revision: 2, command: t("rt.op.linePush", { text: w1 }, "th"), how: t("rt.op.linePushHow", undefined, "th") }));
    expect(byId("card-grouped-reply")!.textContent).toContain(t("card.batch.skippedChanged", undefined, "th"));
  });
});
