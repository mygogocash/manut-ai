// Item 380e: an ask that is waiting while the app's language changes is worded again, all of its lines together
// (`title`, `command`, `how`, and multi-shop question prefix), while settled and expired cards keep what they said.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import { createStore, type ApprovalItem, type ClarifyItem } from "../../state/store";
import { booksText, booksTitle, decodeBooksDetail, SHEETS_APPEND } from "./books";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  approvalJson,
  fakeApi,
  firstWeek,
  memoryVault,
  ORIGIN,
  replyDetail,
  serveShop,
  serveShops,
  SHOP_A,
  SHOP_B,
  storedSession,
  T0,
  taskJson,
} from "./testkit";

const NOW = T0 + 600_000;

function booksDetail() {
  return {
    actionId: "append-1",
    operationType: SHEETS_APPEND,
    sheet: { id: "sheet1", title: "Manut AI books: Northlight Studio", tab: "Books" },
    month: "2026-10",
    rows: 41,
    totals: { sales: "฿12,300", salesCount: 30, refunds: "฿0", refundsCount: 0, expenses: "฿0", expensesCount: 0, net: "฿12,300" },
    flags: 1,
    earlier: null,
    text: "Append the books for 2026-10.",
    payloadHash: "hash-1",
  };
}

function connectStore(setupApi: (api: ReturnType<typeof fakeApi>) => void) {
  const api = fakeApi();
  setupApi(api);
  const vault = memoryVault(storedSession(NOW));
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault, deviceId: () => "device-2" });
  const host = new HttpHost({ session, now: () => NOW });
  const rt = new HttpRuntime(host);
  const store = createStore(rt, { now: () => NOW, firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
  return { api, host, rt, store };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  setLang("en");
});

afterEach(() => {
  setLang("en");
  vi.useRealTimers();
});

describe("rewording waiting asks on language switch (item 380e)", () => {
  it("rewords all lines of waiting LINE and books asks together when the language changes, without duplicating cards", async () => {
    const lineText = "Your order ships tomorrow morning.";
    const books = booksDetail();
    const { rt, store } = connectStore((api) => {
      serveShop(api, {
        tasks: [taskJson({ task: { id: "task-1", title: "" } })],
        approvals: [
          approvalJson({ id: "action-1", taskId: "task-1", kind: "reply", detail: replyDetail("action-1", lineText) }),
          approvalJson({ id: "append-1", taskId: "task-2", kind: "command", detail: books }),
        ],
      });
    });

    await store.actions.init();
    await vi.advanceTimersByTimeAsync(0);

    const asks = () => store.getState().chats.buddy.items.filter((i): i is ApprovalItem => i.kind === "approval");
    expect(asks()).toHaveLength(2);
    const [lineBefore, booksBefore] = asks();
    expect(lineBefore).toMatchObject({
      title: t("rt.untitled", undefined, "en"),
      command: t("rt.op.linePush", { text: lineText }, "en"),
      how: t("rt.op.linePushHow", undefined, "en"),
    });
    const decoded = decodeBooksDetail(books)!;
    expect(booksBefore).toMatchObject({
      title: booksTitle(decoded),
      command: booksText(decoded, NOW),
    });

    // Switch language to Thai: every waiting ask rewords all of its lines together in place.
    expect(await store.actions.setLanguage("th")).toBe(true);
    expect(asks()).toHaveLength(2);
    const [lineThai, booksThai] = asks();
    expect(lineThai.id).toBe(lineBefore.id);
    expect(lineThai).toMatchObject({
      title: t("rt.untitled", undefined, "th"),
      command: t("rt.op.linePush", { text: lineText }, "th"),
      how: t("rt.op.linePushHow", undefined, "th"),
    });
    expect(booksThai.id).toBe(booksBefore.id);
    expect(booksThai).toMatchObject({
      title: booksTitle(decoded),
      command: booksText(decoded, NOW),
    });
    expect(booksThai.title).not.toBe(booksBefore.title);
    expect(booksThai.command).not.toBe(booksBefore.command);

    // A settled card keeps the lines it had when settled, while a still-waiting card switches again.
    store.dispatch({ type: "approval.resolved", bot: "buddy", request_id: lineThai.request_id, choice: "once" });
    expect(await store.actions.setLanguage("ja")).toBe(true);
    const [lineAfter, booksAfter] = asks();
    expect(lineAfter).toMatchObject({
      title: t("rt.untitled", undefined, "th"),
      command: t("rt.op.linePush", { text: lineText }, "th"),
      how: t("rt.op.linePushHow", undefined, "th"),
    });
    expect(booksAfter).toMatchObject({
      title: booksTitle(decoded),
      command: booksText(decoded, NOW),
    });
    expect(booksAfter.title).not.toBe(booksThai.title);

    rt.close();
  });

  it("rewords multi-shop waiting asks and waiting questions together, and stops listening once closed", async () => {
    const lineText = "Ready for pickup.";
    const { rt, store } = connectStore((api) => {
      serveShops(
        api,
        [SHOP_A, SHOP_B],
        {
          [SHOP_A.id]: [approvalJson({ id: "action-a", kind: "reply", detail: replyDetail("action-a", lineText) })],
          [SHOP_B.id]: [],
        },
        () => NOW,
        {
          [SHOP_A.id]: { questions: firstWeek("When do you open?") },
        },
      );
    });

    await store.actions.init();
    await vi.advanceTimersByTimeAsync(0);

    const ask = () => store.getState().chats.buddy.items.find((i): i is ApprovalItem => i.kind === "approval")!;
    const question = () => store.getState().chats.buddy.items.find((i): i is ClarifyItem => i.kind === "clarify")!;
    expect(ask()).toMatchObject({
      command: t("rt.op.linePush", { text: lineText }, "en"),
      how: t("rt.op.linePushHow", undefined, "en"),
    });
    expect(question().question).toBe(t("rt.question.forShop", { shop: SHOP_A.name, question: "When do you open?" }, "en"));

    expect(await store.actions.setLanguage("th")).toBe(true);
    expect(ask()).toMatchObject({
      command: t("rt.op.linePush", { text: lineText }, "th"),
      how: t("rt.op.linePushHow", undefined, "th"),
    });
    expect(question().question).toBe(t("rt.question.forShop", { shop: SHOP_A.name, question: "When do you open?" }, "th"));

    // Closing the runtime detaches its language listener so later language changes emit nothing.
    const seen: unknown[] = [];
    rt.onAny((ev) => seen.push(ev));
    rt.close();
    setLang("ja");
    expect(seen).toEqual([]);
  });
});
