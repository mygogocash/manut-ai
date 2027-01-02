// @vitest-environment jsdom
// Tests for item 383l (two customers with the same LINE name):
// - 5-locale copy parity and wording hygiene (`customerChoiceCopy.ts`)
// - `readPress` / `ChatPresses` decoding safe `choose_customer` answers, old-server fallback to `talk`,
//   and retry-safe `messageId` submission per customer pick
// - `CustomerChoiceCard` rendering masked names/times/previews, boundary note, double-click prevention,
//   picking one customer to start Nam's reply job, cancelling, error display, and workspace/sign-out clearing.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, type Lang } from "../i18n";
import type { CustomerChoice, OpMap, ShopRow } from "../lib/protocol";
import { BuddyChat, CHAT_MESSAGES_PATH, type ChatLink } from "../runtime/http/chat";
import { CHAT_JOBS_PATH, ChatPresses, readPress } from "../runtime/http/chatAsk";
import type { ShopAnswer } from "../runtime/http/shops";
import { OpError, UNCONFIRMED } from "../runtime/opError";
import { createStore, initialState, reduce, type BridgeLike } from "../state/store";
import { CustomerChoiceCard } from "./CustomerChoiceCard";
import { CUSTOMER_CHOICE_COPY, customerChoiceText, type CustomerChoiceKey } from "./customerChoiceCopy";
import {
  clearPendingCustomerChoice,
  getPendingCustomerChoice,
  pinUnconfirmedCustomerChoice,
  setPendingCustomerChoice,
} from "./customerChoices";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALES: readonly Lang[] = ["en", "th", "ja", "ko", "zh"];
const POLITE_PARTICLES = /ครับ|ค่ะ|คะ|นะครับ|นะคะ/;
const PLACEHOLDER_RE = /\{(\w+)\}/g;
const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1]).sort();

const MSG_1 = "msg-000000001-000-01234567";
const MSG_2 = "msg-000000002-000-89abcdef";
const ok = (json: unknown): ShopAnswer => ({ kind: "ok", status: 200, json });

describe("383l five-locale copy parity and wording hygiene", () => {
  afterEach(() => setLang("en"));

  it("keeps key and placeholder parity across en, th, ja, ko, zh with everyday words and zero polite particles", () => {
    const enKeys = Object.keys(CUSTOMER_CHOICE_COPY.en).sort() as CustomerChoiceKey[];
    expect(enKeys.length).toBeGreaterThan(0);

    for (const loc of LOCALES) {
      const table = CUSTOMER_CHOICE_COPY[loc];
      expect(Object.keys(table).sort(), loc).toEqual(enKeys);
      for (const key of enKeys) {
        const val = table[key];
        expect(val.trim().length, `${loc}.${key}`).toBeGreaterThan(0);
        expect(placeholdersOf(val), `${loc}.${key}`).toEqual(placeholdersOf(CUSTOMER_CHOICE_COPY.en[key]));
        expect(val, `${loc}.${key} no Buddy`).not.toMatch(/\bBuddy\b/i);
        expect(val, `${loc}.${key} no em-dash`).not.toContain("\u2014");
        if (loc === "en") expect(val, `${loc}.${key} no shop`).not.toMatch(/\bshop\b/i);
        if (loc === "th") {
          expect(val, `${loc}.${key} no polite particle`).not.toMatch(POLITE_PARTICLES);
          expect(val, `${loc}.${key} uses แชต`).not.toContain("แชท");
        }
      }
    }

    setLang("th");
    expect(customerChoiceText("cc.title", { name: "พลอย" })).toContain("พลอย");
    setLang("en");
    expect(customerChoiceText("cc.title", { name: "Ploy" })).toContain("Ploy");
  });
});

describe("383l chatAsk customer disambiguation decoding and messageId press", () => {
  it("decodes 2+ valid customer choices into choose_customer and falls back to talk on old server or malformed payloads", () => {
    const choices: CustomerChoice[] = [
      { messageId: MSG_2, name: "Ploy", receivedAt: "2027-01-02T10:15:00.000Z", preview: "Are you open tonight?" },
      { messageId: MSG_1, name: "Ploy", receivedAt: "2027-01-02T09:00:00.000Z", preview: "How much is shipping?" },
    ];
    expect(readPress(ok({ unclear: "customer", found: 2, name: "Ploy", customers: choices, costSatang: 2 }), false)).toEqual({
      kind: "choose_customer",
      name: "Ploy",
      customers: choices,
      costSatang: 2,
    });

    // Old server without `customers` falls back cleanly to `talk`.
    expect(readPress(ok({ unclear: "customer", found: 2, name: "Ploy", costSatang: 2 }), false)).toEqual({
      kind: "talk",
      read: true,
      costSatang: 2,
    });

    // Fewer than 2 valid choices or bad messageId falls back cleanly to `talk`.
    expect(
      readPress(
        ok({
          unclear: "customer",
          found: 2,
          name: "Ploy",
          customers: [choices[0], { ...choices[1], messageId: "bad-id" }],
        }),
        false,
      ),
    ).toEqual({ kind: "talk", read: true });
  });

  it("sends messageId with an isolated retry-safe requestId per chosen customer", async () => {
    let at = 1_800_000_000_000;
    const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
    const presses = new ChatPresses({
      write: async (_shop, path, body) => {
        sent.push({ path, body: body as Record<string, unknown> });
        return ok({
          job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: MSG_2 } },
          taskId: "worker-task-00000000-0000-4000-8000-000000000002",
        });
      },
      wait: async (ms) => {
        at += ms;
      },
      now: () => at,
    });

    const end = await presses.ask({
      shop: "pilot:shop-a",
      words: "Answer Ploy that we close at 8pm",
      thread: "cht-1",
      messageId: MSG_2,
      look: () => true,
    });
    expect(end).toMatchObject({ kind: "given", job: { kind: "reply", member: "nam" } });
    expect(sent).toEqual([
      {
        path: CHAT_JOBS_PATH,
        body: {
          requestId: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/),
          expectedShop: "pilot:shop-a",
          words: "Answer Ploy that we close at 8pm",
          thread: "cht-1",
          messageId: MSG_2,
        },
      },
    ]);
  });
});

describe("383l CustomerChoiceCard UI and workspace isolation", () => {
  let host: HTMLDivElement;
  let root: Root;
  const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const qa = (id: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];

  beforeEach(() => {
    setLang("en");
    clearPendingCustomerChoice();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearPendingCustomerChoice();
    vi.restoreAllMocks();
    setLang("en");
  });

  it("renders masked customer options, prevents double-click while picking, shows draft-only boundary, and isolates by shop", async () => {
    const syntheticKey = ["sk", "proj", "9876543210abcdefghij9876543210abcd"].join("-");
    setPendingCustomerChoice("pilot:shop-a", "buddy", {
      localMsgId: "local-1",
      bot: "buddy",
      name: "Ploy",
      words: "Answer Ploy that we open at nine",
      customers: [
        { messageId: MSG_2, name: "Ploy", receivedAt: "2027-01-02T10:15:00.000Z", preview: "Are you open on Sunday?" },
        { messageId: MSG_1, name: "Ploy", receivedAt: "2027-01-02T09:00:00.000Z", preview: `Call 081-234-5678 ${syntheticKey}` },
      ],
    });

    // Another shop NEVER sees Shop A's pending customer choice.
    expect(getPendingCustomerChoice("pilot:shop-b", "buddy")).toBeNull();
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).not.toBeNull();

    let resolvePick!: () => void;
    const onPick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePick = resolve;
        }),
    );
    const onCancel = vi.fn();

    act(() =>
      root.render(
        <CustomerChoiceCard
          shop="pilot:shop-a"
          chatKey="buddy"
          nowMs={Date.parse("2027-01-02T10:20:00.000Z")}
          onPick={onPick}
          onCancel={onCancel}
        />,
      ),
    );

    expect(q("customer-choice-card")).not.toBeNull();
    const options = qa("customer-choice-option");
    expect(options).toHaveLength(2);
    expect(options[0].textContent).toContain("Are you open on Sunday?");
    // Defense-in-depth masking in UI removes phone numbers and API keys even if unmasked input arrives.
    expect(options[1].textContent).not.toContain("081-234-5678");
    expect(options[1].textContent).not.toContain(syntheticKey);
    expect(q("customer-choice-boundary")?.textContent).toContain("still asks");

    // Same-tick double-click across Option 0, Option 1, and Cancel before React re-renders still triggers only once.
    act(() => {
      options[0].click();
      options[1].click();
      q("customer-choice-dismiss")!.click();
    });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(MSG_2);
    expect(options[0].getAttribute("aria-disabled")).toBe("true");
    expect(q("customer-choice-dismiss")?.getAttribute("aria-disabled")).toBe("true");
    act(() => options[1].click());
    act(() => q("customer-choice-dismiss")!.click());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(0);

    await act(async () => {
      resolvePick();
      await Promise.resolve();
    });

    // Cancel invokes onCancel cleanly once picking finishes.
    act(() => q("customer-choice-dismiss")!.click());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("surfaces OpError feedback, masks non-OpError exceptions, and clears cleanly on workspace reset", async () => {
    setPendingCustomerChoice("pilot:shop-a", "buddy", {
      localMsgId: "local-2",
      bot: "buddy",
      name: "Ploy",
      words: "Answer Ploy",
      customers: [
        { messageId: MSG_2, name: "Ploy", receivedAt: "2027-01-02T10:15:00.000Z", preview: "First" },
        { messageId: MSG_1, name: "Ploy", receivedAt: "2027-01-02T09:00:00.000Z", preview: "Second" },
      ],
    });
    const onPick = vi
      .fn()
      .mockRejectedValueOnce(new OpError("member_paused", "Nam is paused right now."))
      .mockRejectedValueOnce(new TypeError("raw internal stack detail"));

    act(() =>
      root.render(
        <CustomerChoiceCard
          shop="pilot:shop-a"
          chatKey="buddy"
          nowMs={Date.parse("2027-01-02T10:20:00.000Z")}
          onPick={onPick}
          onCancel={() => clearPendingCustomerChoice("buddy")}
        />,
      ),
    );

    await act(async () => {
      qa("customer-choice-option")[0].click();
      await Promise.resolve();
    });
    expect(q("customer-choice-error")?.textContent).toBe("Nam is paused right now.");

    await act(async () => {
      qa("customer-choice-option")[1].click();
      await Promise.resolve();
    });
    expect(q("customer-choice-error")?.textContent).toBe(customerChoiceText("cc.pickError"));
    expect(q("customer-choice-error")?.textContent).not.toContain("raw internal stack detail");

    act(() => clearPendingCustomerChoice());
    expect(q("customer-choice-card")).toBeNull();
  });

  it("keeps customerChoice.css compliant with hover gating and token hygiene", () => {
    const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
    const css = readRel("./customerChoice.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/var\(--rad[^,)]*,\s*(?:[4-9]|\d{2,})px\)/);
    expect(css).not.toMatch(/--aui-(?:on-)?yes\b/);
    expect(css).not.toMatch(/var\(--fs-12\b/);
    const withoutHoverMedia = css.replace(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\n\}/g, "");
    expect(withoutHoverMedia).not.toMatch(/:hover\b/);
  });
});

describe("383l BuddyChat + store end-to-end disambiguation flow", () => {
  const SHOP_A: ShopRow = { id: "pilot:shop-a", name: "Shop A", owner: "Fronk", role: "owner" };
  const TASK_ID = "worker-task-00000000-0000-4000-8000-000000000033";
  const CHOICES: CustomerChoice[] = [
    { messageId: MSG_2, name: "Ploy", receivedAt: "2027-01-02T10:15:00.000Z", preview: "Are you open tonight?" },
    { messageId: MSG_1, name: "Ploy", receivedAt: "2027-01-02T09:00:00.000Z", preview: "How much is shipping?" },
  ];

  afterEach(() => {
    clearPendingCustomerChoice();
    setLang("en");
  });

  it("returns choose_customer without posting to Manut chat, then starts Nam on explicit message_id and refuses expired/old-server picks fail-closed", async () => {
    let viewing: string | null = SHOP_A.id;
    const writes: Array<{ shop: string; path: string; body: Record<string, unknown> }> = [];
    const answers: ShopAnswer[] = [
      ok({ unclear: "customer", found: 2, name: "Ploy", customers: CHOICES, costSatang: 2 }),
      ok({
        job: { kind: "reply", member: "nam", customer: { name: "Ploy", messageId: MSG_2 } },
        taskId: TASK_ID,
        thread: { id: "cht-1", title: "Answer Ploy", createdAt: "2027-01-02T10:16:00.000Z", updatedAt: "2027-01-02T10:16:00.000Z", messageCount: 2 },
        message: { id: "m1", from: "owner", text: "Answer Ploy we close at 8pm", at: "2027-01-02T10:16:00.000Z" },
        answer: { id: "m2", from: "buddy", text: "", at: "2027-01-02T10:16:00.000Z", job: { kind: "reply", member: "nam", taskId: TASK_ID } },
      }),
      { kind: "refused", status: 404, code: "message_not_found", json: { error: "message_not_found", job: { kind: "reply", member: "nam" } } },
      // Old server rejecting unknown field `messageId` with 400 invalid_request must fail closed, never fall back to /v1/chat/messages.
      { kind: "refused", status: 400, code: "invalid_request", json: { error: "invalid_request" } },
    ];
    const link: ChatLink = {
      live: () => undefined,
      inShops: () => true,
      viewing: () => viewing,
      shopRow: (id) => (id === SHOP_A.id ? SHOP_A : undefined),
      roleAt: (id) => (id === SHOP_A.id ? "owner" : undefined),
      read: async () => ok({}),
      write: async (shop, path, body) => {
        writes.push({ shop, path, body: body as Record<string, unknown> });
        return answers.shift()!;
      },
      departed: () => new OpError("left", "left"),
      emit: () => undefined,
      now: () => Date.parse("2027-01-02T10:16:00.000Z"),
      wait: async () => undefined,
      readAgain: () => undefined,
      called: (_shop, member) => member,
    };
    const chat = new BuddyChat(link);
    chat.opened();

    const first = await chat.send({ text: "Answer Ploy we close at 8pm", may_give: true });
    expect(first.choose_customer).toEqual({
      shop: SHOP_A.id,
      name: "Ploy",
      words: "Answer Ploy we close at 8pm",
      customers: CHOICES,
      cost_satang: 2,
    });
    expect(writes.map((w) => w.path)).toEqual([CHAT_JOBS_PATH]);
    expect(writes.some((w) => w.path === CHAT_MESSAGES_PATH)).toBe(false);

    const picked = await chat.send({ text: "Answer Ploy we close at 8pm", may_give: true, message_id: MSG_2 });
    expect(picked.given?.line.job).toEqual({ id: TASK_ID, draft: false });
    expect(writes[1]).toMatchObject({ path: CHAT_JOBS_PATH, body: { messageId: MSG_2 } });

    await expect(
      chat.send({ text: "Answer Ploy we close at 8pm", may_give: true, message_id: MSG_1 }),
    ).rejects.toMatchObject({ code: "message_not_found", message: customerChoiceText("cc.expired") });

    await expect(
      chat.send({ text: "Answer Ploy we close at 8pm", may_give: true, message_id: MSG_1 }),
    ).rejects.toMatchObject({ code: "unavailable", message: customerChoiceText("cc.pickError") });
    expect(writes.some((w) => w.path === CHAT_MESSAGES_PATH)).toBe(false);

    // Moving workspace while choose_customer is in flight suppresses returning choose_customer.
    answers.push(ok({ unclear: "customer", found: 2, name: "Ploy", customers: CHOICES }));
    const origWrite = link.write;
    link.write = async (shop, path, body) => {
      const res = await origWrite(shop, path, body);
      chat.shopMoved();
      viewing = "pilot:shop-b";
      return res;
    };
    const stale = await chat.send({ text: "Answer Ploy again", may_give: true });
    expect(stale.choose_customer).toBeUndefined();
  });

  it("wires store send -> pending choice -> pickCustomerChoice -> given line, and clears on shop switch", async () => {
    const sentParams: Array<OpMap["chat.send"]["params"]> = [];
    const bridge: BridgeLike = {
      capabilities: { chatJobs: true },
      connect: async () => undefined,
      onAny: () => () => undefined,
      onStatus: () => () => undefined,
      request: (async (op: string, params: unknown) => {
        if (op === "chat.send") {
          const p = params as OpMap["chat.send"]["params"];
          sentParams.push(p);
          if (!p.message_id) {
            return {
              input_id: "choose-press-1",
              choose_customer: {
                shop: "pilot:shop-a",
                name: "Ploy",
                words: p.text,
                customers: CHOICES,
                cost_satang: 2,
              },
            } satisfies OpMap["chat.send"]["result"];
          }
          return {
            input_id: "cht-1/m1",
            given: {
              line: {
                id: "cht-1/m2",
                role: "assistant",
                text: "",
                ts: 1_800_000_000,
                job: { id: TASK_ID, draft: false },
                given: { kind: "reply", member: "nam" },
              },
            },
          } satisfies OpMap["chat.send"]["result"];
        }
        return {};
      }) as BridgeLike["request"],
    };

    const store = createStore(bridge, { now: () => 1_800_000_000_000 });
    store.dispatch({
      type: "shops",
      list: [
        { id: "pilot:shop-a", name: "Shop A", owner: "Fronk", role: "owner" },
        { id: "pilot:shop-b", name: "Shop B", owner: "Fronk", role: "owner" },
      ],
      current: "pilot:shop-a",
      left: [],
    });
    store.dispatch({ type: "bots", bots: [{ name: "buddy", display_name: "Manut", status: "online", model: "", is_default: true }] as never });
    store.dispatch({ type: "select", bot: "buddy" });

    await store.actions.send("Answer Ploy that we close at 8pm", undefined, true);
    expect(store.getState().chats.buddy?.pendingTurn ?? null).toBeNull();
    // Reducer clears pendingTurn when a queued send settles as chooseCustomer.
    let reduced = reduce(initialState(), { type: "local.user", bot: "buddy", id: "local-q", text: "Answer Ploy", now: 1_800_000_000_000, held: true });
    reduced = reduce(reduced, { type: "queue.take", bot: "buddy", id: "local-q", now: 1_800_000_000_001 });
    expect(reduced.chats.buddy?.pendingTurn).toBe("local-q");
    reduced = reduce(reduced, { type: "send.ok", bot: "buddy", id: "local-q", now: 1_800_000_000_002, chooseCustomer: true });
    expect(reduced.chats.buddy?.pendingTurn).toBeNull();
    const pending = getPendingCustomerChoice("pilot:shop-a", "buddy");
    expect(pending).not.toBeNull();
    expect(pending?.customers).toHaveLength(2);
    expect(getPendingCustomerChoice("pilot:shop-b", "buddy")).toBeNull();

    // Picking an unknown messageId fails closed without sending.
    await expect(store.actions.pickCustomerChoice("buddy", "msg-000000099-000-deadbeef")).rejects.toMatchObject({
      code: "message_not_found",
    });
    expect(sentParams).toHaveLength(1);

    // Picking MSG_2 starts Nam's job, attaches the given row under the user's message, preserves cost, and clears the card.
    await store.actions.pickCustomerChoice("buddy", MSG_2);
    expect(sentParams[1]).toMatchObject({ bot: "buddy", text: "Answer Ploy that we close at 8pm", may_give: true, message_id: MSG_2 });
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).toBeNull();
    const chatItems = store.getState().chats.buddy?.items ?? [];
    expect(chatItems.map((i) => i.kind)).toEqual(["user", "given"]);
    expect(store.getState().chats.buddy?.spent).toEqual({ turns: 1, costSatang: 2 });

    // Switching shops clears any pending disambiguation choice immediately.
    await store.actions.send("Answer Ploy again", undefined, true);
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).not.toBeNull();
    store.dispatch({ type: "shop.switched" });
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).toBeNull();
  });

  it("blocks concurrent picks, pins UNCONFIRMED retries to one customer, fences superseded choose_customer, and clears on chat reload", async () => {
    let releaseFirstSend!: (res: OpMap["chat.send"]["result"]) => void;
    let releasePick!: (res: OpMap["chat.send"]["result"]) => void;
    let pickAttempt = 0;
    const sentParams: Array<OpMap["chat.send"]["params"]> = [];
    const bridge: BridgeLike = {
      capabilities: { chatJobs: true },
      connect: async () => undefined,
      onAny: () => () => undefined,
      onStatus: () => () => undefined,
      request: async (op: string, params: unknown) => {
        if (op === "chat.send") {
          const p = params as OpMap["chat.send"]["params"];
          sentParams.push(p);
          if (p.text === "Stale message 1") {
            return new Promise<OpMap["chat.send"]["result"]>((resolve) => {
              releaseFirstSend = resolve;
            });
          }
          if (p.text === "Newer message 2") {
            return { input_id: "cht-1/m9" } satisfies OpMap["chat.send"]["result"];
          }
          if (!p.message_id) {
            return {
              input_id: "choose-press-2",
              choose_customer: {
                shop: "pilot:shop-a",
                name: "Ploy",
                words: p.text,
                customers: CHOICES,
                with_before: true,
              },
            } satisfies OpMap["chat.send"]["result"];
          }
          pickAttempt += 1;
          if (pickAttempt === 1) {
            throw new OpError(UNCONFIRMED, "Could not confirm whether Nam started.");
          }
          return new Promise<OpMap["chat.send"]["result"]>((resolve) => {
            releasePick = resolve;
          });
        }
        return {};
      },
    };

    const store = createStore(bridge, { now: () => 1_800_000_000_000 });
    store.dispatch({
      type: "shops",
      list: [{ id: "pilot:shop-a", name: "Shop A", owner: "Fronk", role: "owner" }],
      current: "pilot:shop-a",
      left: [],
    });
    store.dispatch({ type: "bots", bots: [{ name: "buddy", display_name: "Manut", status: "online", model: "", is_default: true }] as never });
    store.dispatch({ type: "select", bot: "buddy" });

    // Superseded message 1 resolving with choose_customer AFTER message 2 was sent must NOT reopen a stale card.
    const send1 = store.actions.send("Stale message 1", undefined, true);
    await store.actions.send("Newer message 2", undefined, true);
    releaseFirstSend({
      input_id: "choose-stale",
      choose_customer: { shop: "pilot:shop-a", name: "Ploy", words: "Stale message 1", customers: CHOICES },
    });
    await send1;
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).toBeNull();

    // Fresh ambiguous message sets choice with `withBefore: true`.
    await store.actions.send("Ploy", undefined, true);
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")?.withBefore).toBe(true);

    // Attempt 1 hits UNCONFIRMED -> pins choice to MSG_2, refusing switching to MSG_1.
    await expect(store.actions.pickCustomerChoice("buddy", MSG_2)).rejects.toMatchObject({ code: UNCONFIRMED });
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")?.unconfirmedMessageId).toBe(MSG_2);
    await expect(store.actions.pickCustomerChoice("buddy", MSG_1)).rejects.toMatchObject({ code: UNCONFIRMED });

    // Card disables MSG_1 when pinned to MSG_2 while allowing MSG_2 retry.
    const hostEl = document.createElement("div");
    document.body.append(hostEl);
    const r = createRoot(hostEl);
    const onPickSpy = vi.fn().mockResolvedValue(undefined);
    act(() => r.render(<CustomerChoiceCard shop="pilot:shop-a" chatKey="buddy" onPick={onPickSpy} />));
    const opts = [...hostEl.querySelectorAll<HTMLElement>('[data-testid="customer-choice-option"]')];
    expect(opts[0].getAttribute("aria-disabled")).toBeNull();
    expect(opts[1].getAttribute("aria-disabled")).toBe("true");
    act(() => opts[1].click());
    expect(onPickSpy).not.toHaveBeenCalled();
    act(() => r.unmount());
    hostEl.remove();

    // Concurrent overlapping pickCustomerChoice calls: second call rejects `busy` and sends nothing.
    const beforeCount = sentParams.length;
    const retryPick = store.actions.pickCustomerChoice("buddy", MSG_2);
    await expect(store.actions.pickCustomerChoice("buddy", MSG_2)).rejects.toMatchObject({ code: "busy" });
    expect(sentParams).toHaveLength(beforeCount + 1);
    expect(sentParams.at(-1)).toMatchObject({ message_id: MSG_2, with_before: true });

    releasePick({
      input_id: "cht-1/m10",
      given: {
        line: {
          id: "cht-1/m11",
          role: "assistant",
          text: "",
          ts: 1_800_000_010,
          job: { id: TASK_ID, draft: false },
          given: { kind: "reply", member: "nam" },
        },
      },
    });
    await retryPick;
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).toBeNull();

    // Reloading chat so the server snapshot replaces the local message id clears the stale choice.
    await store.actions.send("Ploy reload", undefined, true);
    const pendingNow = getPendingCustomerChoice("pilot:shop-a", "buddy");
    expect(pendingNow).not.toBeNull();
    pinUnconfirmedCustomerChoice("pilot:shop-a", "buddy", pendingNow!.localMsgId, MSG_2);
    store.dispatch({
      type: "chat.opened",
      bot: "buddy",
      res: {
        session_id: "cht-reloaded",
        messages: [{ id: "cht-reloaded/m1", role: "user", text: "Ploy reload", ts: 1_800_000_000 }],
        running: false,
        model: "",
        provider: "",
        reasoning: "",
      },
      now: 1_800_000_020_000,
    });
    expect(getPendingCustomerChoice("pilot:shop-a", "buddy")).toBeNull();
  });
});
