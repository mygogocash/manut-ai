// Item 383g on the desktop Connected runtime: a reply drafted by a chat-started job surfaces as an
// approval card in Needs you from Nam with the exact drafted text, settles once through the service,
// refuses double-approval, cross-shop approval, and tampered/stale text (`payload_changed` / `changed`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settleApproval } from "../../chat/cards/respond";
import { givenNow } from "../../chat/given/given";
import { setLang, t } from "../../i18n";
import { createStore, selectAsks, type ApprovalItem, type Store } from "../../state/store";
import { HttpHost, HttpRuntime } from "./index";
import { ApiSession } from "./session";
import {
  ORIGIN,
  SHOP_A,
  SHOP_B,
  T0,
  actionJson,
  approvalJson,
  fakeApi,
  iso,
  memoryVault,
  replyDetail,
  serveShop,
  serveShops,
  shopToken,
  storedSession,
  taskJson,
  type FakeApi,
} from "./testkit";

const NOW = T0 + 600_000;
const TASK_ID = "worker-task-11111111-2222-3333-4444-555555555555";
const ATTEMPT_ID = "attempt-nam-chat-1";
const REQUEST_ID = "action-chat-reply-1";
const DRAFTED_TEXT = "Yes, we are open on Sunday from 09:00 to 18:00.";
const CUSTOMER_ID = "Uaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function chatReplyTask(actionState = "proposed") {
  return taskJson({
    task: {
      id: TASK_ID,
      title: "A reply to a customer",
      objective: "Answer Ploy that we open Sunday 9-6",
      state: "draft",
    },
    attempts: [
      {
        id: ATTEMPT_ID,
        executorId: "nam",
        status: "done",
        outcome: "awaiting_owner",
        finishedAt: Math.floor((T0 + 110_000) / 1000),
        deadline: Math.floor((T0 + 1_200_000) / 1000),
        leaseUntil: Math.floor((T0 + 300_000) / 1000),
      },
    ],
    actions: [
      actionJson({
        id: REQUEST_ID,
        operationType: "line.message.push",
        targetResourceId: "U55555555555555555555555555555555",
        payload: { text: DRAFTED_TEXT },
        recipients: [CUSTOMER_ID],
        state: actionState,
      }),
    ],
    drafts: [
      {
        attemptId: ATTEMPT_ID,
        member: "nam",
        job: "reply",
        text: DRAFTED_TEXT,
        about: { messageId: "msg-ploy-1" },
        send: { answer: "ask", kind: "reply" },
        at: iso(T0 + 100_000),
      },
    ],
  });
}

const PAYLOAD_HASH = "a".repeat(64);

function chatReplyApproval(over: { id?: string; revision?: number; text?: string; serverSupportsHash?: boolean } = {}) {
  const id = over.id ?? REQUEST_ID;
  const text = over.text ?? DRAFTED_TEXT;
  const entry = approvalJson({
    id,
    taskId: TASK_ID,
    kind: "reply",
    revision: over.revision ?? 1,
    attemptId: ATTEMPT_ID,
    detail: {
      ...replyDetail(id, text),
      recipient: CUSTOMER_ID,
      payloadHash: PAYLOAD_HASH,
    },
  });
  return over.serverSupportsHash === false ? entry : { ...entry, payloadHash: PAYLOAD_HASH };
}

async function settled() {
  for (let i = 0; i < 10; i += 1) await vi.advanceTimersByTimeAsync(5);
}

async function openSingleShop(api: FakeApi) {
  const vault = memoryVault(storedSession(NOW));
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault });
  const host = new HttpHost({ session, now: () => NOW });
  const rt = new HttpRuntime(host);
  const store = createStore(rt, { firstRoster: "all", watchSeen: { get: () => null, set: () => {} } });
  await store.actions.init();
  await settled();
  return { host, rt, store };
}

const asks = (store: Store) => selectAsks(store.getState()).map((a) => a.item as ApprovalItem);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  setLang("en");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("chat-started reply approval in desktop Needs you (item 383g)", () => {
  it("shows Nam's chat-started reply in Needs you, marks the chat line as waiting, and settles once", async () => {
    const api = serveShop(fakeApi(), {
      tasks: [chatReplyTask("proposed")],
      approvals: [chatReplyApproval()],
    });
    const { rt, store } = await openSingleShop(api);

    // Appears in Needs you as Nam's LINE reply with exact text and recipient.
    const open = asks(store);
    expect(open).toHaveLength(1);
    const [card] = open;
    if (!card) throw new Error("expected an open approval card");
    expect(card).toMatchObject({
      request_id: `${REQUEST_ID}@1`,
      member: "Nam",
      approvalKind: "reply",
      how: t("rt.op.linePushHow"),
      recipient: CUSTOMER_ID,
      copyText: DRAFTED_TEXT,
      command: t("rt.op.linePush", { text: DRAFTED_TEXT }),
      choices: ["once", "deny"],
    });

    // Given-work line in chat reads "Nam needs your answer" while waiting.
    const rows = await rt.request("jobs.list", {});
    const row = rows.jobs.find((j) => j.id === TASK_ID);
    expect(row?.stage).toBe("proposed");
    expect(givenNow({ line: { member: "nam", ts: T0 / 1000 }, row, unseen: false, answered: null, nowMs: NOW })).toMatchObject({
      who: "nam",
      say: "given.asks",
      way: "look",
    });

    // Approving settles once through the decide route; a second settle sends nothing more.
    const path = `/v1/approvals/${REQUEST_ID}/decision`;
    api.on("POST", path, () => {
      serveShop(api, { tasks: [chatReplyTask("confirmed")], approvals: [] });
      return {
        status: 200,
        json: {
          result: {
            ok: true,
            decision: { requestId: REQUEST_ID, optionId: "approve", seenRevision: 1, decidedBy: "owner-session", role: "owner", decidedAt: NOW },
          },
          action: "confirmed",
        },
      };
    });
    expect(await settleApproval(store, "buddy", card, "once")).toBeNull();
    await settled();
    expect(api.to("POST", path)).toHaveLength(1);
    expect(api.to("POST", path)[0]?.body).toEqual({ optionId: "approve", seenRevision: 1, seenPayloadHash: PAYLOAD_HASH });

    // Re-settling the already-resolved card sends nothing.
    const resolvedCard = store.getState().chats.buddy?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === `${REQUEST_ID}@1`);
    if (!resolvedCard) throw new Error("expected resolved approval card");
    expect(resolvedCard.resolved).toBe("once");
    await settleApproval(store, "buddy", resolvedCard, "once");
    expect(api.to("POST", path)).toHaveLength(1);
  });

  it("closes the card cleanly when the server refuses with 409 payload_changed (text mismatch)", async () => {
    const api = serveShop(fakeApi(), {
      tasks: [chatReplyTask("proposed")],
      approvals: [chatReplyApproval()],
    });
    const { store } = await openSingleShop(api);
    const [card] = asks(store);
    const path = `/v1/approvals/${REQUEST_ID}/decision`;
    api.on("POST", path, () => {
      serveShop(api, { tasks: [chatReplyTask("proposed")], approvals: [] });
      return { status: 409, json: { error: "payload_changed" } };
    });

    const words = await settleApproval(store, "buddy", card, "once");
    expect(words).toBe(t("rt.ask.changed"));
    await settled();
    const after = store.getState().chats.buddy?.items.find((i): i is ApprovalItem => i.kind === "approval" && i.request_id === `${REQUEST_ID}@1`);
    if (!after) throw new Error("expected closed approval card");
    expect(after.resolved).toBeUndefined();
    expect(after.expired).toBe("cancelled");
    expect(after.expiredNote).toBe(t("rt.ask.changed"));
  });

  it("sends approval strictly with the card's own shop session, never the viewed shop", async () => {
    const api = fakeApi();
    const served = serveShops(
      api,
      [SHOP_A, SHOP_B],
      { [SHOP_A.id]: [chatReplyApproval()], [SHOP_B.id]: [] },
      () => NOW,
      {
        [SHOP_A.id]: { tasks: [chatReplyTask("proposed")] },
        [SHOP_B.id]: { tasks: [] },
      },
    );

    const { rt, store } = await openSingleShop(api);
    // Switch the viewed shop to Shop B while Shop A's reply approval is waiting in Needs you.
    await rt.request("shops.switch", { shop: SHOP_B.id });
    await settled();

    const [card] = asks(store);
    expect(card.shop?.id).toBe(SHOP_A.id);
    expect(card.member).toBe("Nam");
    expect(card.memberId).toBe("nam");
    const decisionPath = `/v1/approvals/${REQUEST_ID}/decision`;
    served.approvals[SHOP_A.id] = [chatReplyApproval()];
    api.on("POST", decisionPath, () => {
      served.approvals[SHOP_A.id] = [];
      return {
        status: 200,
        json: {
          result: {
            ok: true,
            decision: { requestId: REQUEST_ID, optionId: "approve", seenRevision: 1, decidedBy: "owner-1", role: "owner", decidedAt: NOW },
          },
          action: "confirmed",
        },
      };
    });

    expect(await settleApproval(store, "buddy", card, "once")).toBeNull();
    const sent = api.to("POST", decisionPath);
    expect(sent).toHaveLength(1);
    // Must carry Shop A's owner session token and seenPayloadHash, NEVER Shop B's even though Shop B is currently viewed.
    expect(sent[0]?.bearer).toBe(shopToken(SHOP_A.id, "owner"));
    expect(sent[0]?.body).toEqual({ optionId: "approve", seenRevision: 1, seenPayloadHash: PAYLOAD_HASH });
  });

  it("stays compatible with older servers by omitting seenPayloadHash when GET /v1/approvals does not advertise payloadHash", async () => {
    const api = serveShop(fakeApi(), {
      tasks: [chatReplyTask("proposed")],
      approvals: [chatReplyApproval({ serverSupportsHash: false })],
    });
    const { store } = await openSingleShop(api);
    const [card] = asks(store);
    if (!card) throw new Error("expected an open approval card");
    const path = `/v1/approvals/${REQUEST_ID}/decision`;
    api.on("POST", path, () => {
      serveShop(api, { tasks: [chatReplyTask("confirmed")], approvals: [] });
      return {
        status: 200,
        json: {
          result: {
            ok: true,
            decision: { requestId: REQUEST_ID, optionId: "approve", seenRevision: 1, decidedBy: "owner-session", role: "owner", decidedAt: NOW },
          },
          action: "confirmed",
        },
      };
    });

    expect(await settleApproval(store, "buddy", card, "once")).toBeNull();
    const sent = api.to("POST", path);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ optionId: "approve", seenRevision: 1 });
  });
});
