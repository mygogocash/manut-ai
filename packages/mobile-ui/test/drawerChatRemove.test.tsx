// Cloud chat removal from the mobile drawer (item 339b): exercises the three-step packages/approval-core flow
// (`cloudChatRemoval` and `practiceChatRemoval`), the owner-only Drawer swipe/keyboard Remove action (never shown on Mac
// chats or for helpers), the motionless RemoveChatSheet (.pf-sheet.mo-fade), settle-once / single-use invariants, limit + 1
// bounds, offline disabling, keyboard/focus restoration on phone and tablet, and workspace-switch race isolation.
import {
  InMemoryApprovalStore,
  encodeDecision,
  encodeRequest,
  type ApprovalRequest,
} from "@manut/approval-core";
import type { ChatRow, ChatState } from "@manut/machine-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MobileHostProvider,
  REMOVAL_ID_MAX_CHARS,
  REMOVAL_TITLE_MAX_CHARS,
  REMOVAL_TTL_MS,
  cloudChatRemoval,
  cloudClient,
  cloudReadsEn,
  practiceBackend,
  practiceChatRemoval,
  removeChatEn,
  removalInputValid,
  type ChatRemovalApi,
  type CloudReply,
  type CloudRequest,
  type CloudTransport,
  type MobileHost,
  type OfflineStore,
  type RemovalChat,
  type WorkspaceChats,
} from "../src";
import { PhoneFrame, RemoveChatSheet } from "../src/frame";
import { Drawer, type Page } from "../src/frame/Drawer";
import type { PhoneChat } from "../src/frame/model";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { phoneStrings, phoneWords } from "./words";

const f = phoneWords.frame;
const m = phoneStrings().mac;
const T0 = Date.parse("2026-12-06T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const NoMac = () => null;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeWireRequest(
  overrides: {
    id?: string;
    revision?: number;
    kind?: ApprovalRequest["kind"];
    expiresAt?: number;
    options?: ApprovalRequest["options"];
    detail?: Record<string, unknown>;
  } = {},
) {
  return encodeRequest({
    id: overrides.id ?? "rem-1",
    kind: overrides.kind ?? "command",
    revision: overrides.revision ?? 1,
    createdAt: T0,
    expiresAt: overrides.expiresAt ?? T0 + REMOVAL_TTL_MS,
    options: overrides.options ?? [
      { id: "remove", label: "Remove conversation", effect: "approve" },
      { id: "keep", label: "Cancel", effect: "decline" },
    ],
    detail: {
      action: "chat.thread.remove",
      tenant: "t_1",
      shopName: "Baan Mali",
      threadId: "cht-1",
      title: "Restock jasmine rice",
      ...overrides.detail,
    },
  });
}

function makeWireDecision(
  overrides: {
    requestId?: string;
    optionId?: string;
    seenRevision?: number;
    role?: "owner" | "helper";
    decidedBy?: string;
  } = {},
) {
  return encodeDecision({
    requestId: overrides.requestId ?? "rem-1",
    optionId: overrides.optionId ?? "remove",
    seenRevision: overrides.seenRevision ?? 1,
    decidedAt: T0 + 1_000,
    decidedBy: overrides.decidedBy ?? "o-1",
    role: overrides.role ?? "owner",
  });
}

function fakeTransport(handler: (req: CloudRequest) => Promise<CloudReply> | CloudReply) {
  const sent: CloudRequest[] = [];
  const transport: CloudTransport = {
    send: async (req) => {
      sent.push(req);
      return handler(req);
    },
    forget: async () => true,
    mayHaveSession: async () => true,
  };
  return { client: cloudClient(transport), transport, sent };
}

function setNavigatorOnline(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => value });
}

function stubMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width") ? matches : false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

afterEach(() => {
  setNavigatorOnline(true);
  vi.unstubAllGlobals();
});

describe("cloudChatRemoval (3-step approval-core adapter)", () => {
  const target: RemovalChat = { id: "cht-1", title: "Restock jasmine rice" };

  it("runs open -> decide(true) -> remove in order with exact bodies and enforces single-use", async () => {
    let now = T0;
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") {
        return { status: 200, body: { request: makeWireRequest() } };
      }
      if (req.path === "/v1/web/chat/threads/removal/decision") {
        const body = req.body as { approve: boolean };
        return { status: 200, body: { decision: makeWireDecision({ optionId: body.approve ? "remove" : "keep" }) } };
      }
      if (req.path === "/v1/web/chat/threads/remove") {
        return { status: 200, body: { id: "cht-1" } };
      }
      return { status: 404, body: { error: "not_found" } };
    });

    const api = cloudChatRemoval(client, "t_1", () => now);
    const opened = await api.open(target);
    expect(opened).toEqual({
      ok: true,
      value: { id: "rem-1", revision: 1, title: target.title, expiresAt: T0 + REMOVAL_TTL_MS },
    });
    if (!opened.ok) return;

    // Step 3 is refused locally before Step 2 settles yes.
    expect(await api.remove(target, opened.value)).toEqual({ ok: false, code: "approval_required" });
    expect(sent).toHaveLength(1);

    const decided = await api.decide(opened.value, true);
    expect(decided).toEqual({ ok: true, value: null });

    // Settle-once: any second decision on the same ask is refused locally without hitting the wire.
    expect(await api.decide(opened.value, true)).toEqual({ ok: false, code: "already_decided" });
    expect(await api.decide(opened.value, false)).toEqual({ ok: false, code: "already_decided" });
    expect(sent).toHaveLength(2);

    const removed = await api.remove(target, opened.value);
    expect(removed).toEqual({ ok: true, value: null });

    // Single-use: a second remove for the same approval is refused locally without hitting the wire.
    expect(await api.remove(target, opened.value)).toEqual({ ok: false, code: "approval_consumed" });
    expect(sent).toHaveLength(3);
    expect(sent.map((r) => [r.method, r.path, r.body])).toEqual([
      ["POST", "/v1/web/chat/threads/removal", { shop: "t_1", id: "cht-1", title: "Restock jasmine rice" }],
      ["POST", "/v1/web/chat/threads/removal/decision", { shop: "t_1", approval: "rem-1", seenRevision: 1, approve: true }],
      ["POST", "/v1/web/chat/threads/remove", { shop: "t_1", id: "cht-1", approval: "rem-1" }],
    ]);
  });

  it("refuses remove after Keep (decline) locally without hitting the wire", async () => {
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") return { status: 200, body: { request: makeWireRequest() } };
      return { status: 200, body: { decision: makeWireDecision({ optionId: "keep" }) } };
    });
    const api = cloudChatRemoval(client, "t_1", () => T0);
    const opened = await api.open(target);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(await api.decide(opened.value, false)).toEqual({ ok: true, value: null });
    expect(await api.decide(opened.value, true)).toEqual({ ok: false, code: "already_decided" });
    expect(await api.remove(target, opened.value)).toEqual({ ok: false, code: "approval_declined" });
    expect(sent).toHaveLength(2);
  });

  it("enforces limit and limit + 1 bounds on thread id and title before hitting the wire", async () => {
    const { client, sent } = fakeTransport(() => ({ status: 200, body: { request: makeWireRequest() } }));
    const api = cloudChatRemoval(client, "t_1", () => T0);

    const exactId = "a".repeat(REMOVAL_ID_MAX_CHARS);
    const overId = "a".repeat(REMOVAL_ID_MAX_CHARS + 1);
    const exactThaiTitle = "ก".repeat(REMOVAL_TITLE_MAX_CHARS);
    const overThaiTitle = "ก".repeat(REMOVAL_TITLE_MAX_CHARS + 1);

    expect(removalInputValid({ id: exactId, title: exactThaiTitle })).toBe(true);
    expect(removalInputValid({ id: overId, title: exactThaiTitle })).toBe(false);
    expect(removalInputValid({ id: exactId, title: overThaiTitle })).toBe(false);
    expect(removalInputValid({ id: "../evil", title: "Fine" })).toBe(false);
    expect(removalInputValid({ id: "cht-1", title: "" })).toBe(false);
    expect(removalInputValid({ id: "cht-1", title: "Bad\u0007title" })).toBe(false);

    expect(await api.open({ id: overId, title: "Fine" })).toEqual({ ok: false, code: "invalid_request" });
    expect(await api.open({ id: "cht-1", title: overThaiTitle })).toEqual({ ok: false, code: "invalid_request" });
    expect(sent).toHaveLength(0);
  });

  it("rejects mismatched, tampered or expired Step 1 approval payloads", async () => {
    const cases: { name: string; req: unknown }[] = [
      { name: "wrong action", req: makeWireRequest({ detail: { action: "shop.delete" } }) },
      { name: "wrong threadId", req: makeWireRequest({ detail: { threadId: "cht-other" } }) },
      { name: "wrong title", req: makeWireRequest({ detail: { title: "Different title" } }) },
      { name: "wrong tenant", req: makeWireRequest({ detail: { tenant: "t_other" } }) },
      { name: "wrong kind", req: makeWireRequest({ kind: "reply" }) },
      { name: "missing decline option", req: makeWireRequest({ options: [{ id: "remove", label: "Remove", effect: "approve" }] }) },
      { name: "already expired", req: makeWireRequest({ expiresAt: T0 }) },
    ];

    for (const c of cases) {
      const { client } = fakeTransport(() => ({ status: 200, body: { request: c.req } }));
      const api = cloudChatRemoval(client, "t_1", () => T0);
      expect(await api.open(target), c.name).toEqual({ ok: false, code: "bad_response" });
    }
  });

  it("refuses expired approvals locally at Step 2 and Step 3 once the clock reaches expiresAt", async () => {
    let now = T0;
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") return { status: 200, body: { request: makeWireRequest() } };
      return { status: 200, body: { decision: makeWireDecision() } };
    });
    const api = cloudChatRemoval(client, "t_1", () => now);

    const first = await api.open(target);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    now = T0 + REMOVAL_TTL_MS;
    expect(await api.decide(first.value, true)).toEqual({ ok: false, code: "approval_expired" });
    expect(sent).toHaveLength(1);

    now = T0;
    const second = await api.open(target);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(await api.decide(second.value, true)).toEqual({ ok: true, value: null });
    now = T0 + REMOVAL_TTL_MS;
    expect(await api.remove(target, second.value)).toEqual({ ok: false, code: "approval_expired" });
    expect(sent).toHaveLength(3);
  });

  it("marks Step 3 network drop, 500, and unusable HTTP 200 as uncertain and spent, and marks 401 as ended", async () => {
    let seq = 0;
    let step3Mode: "network" | "500" | "200-null" | "401" = "network";
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") {
        const id = `rem-${++seq}`;
        return { status: 200, body: { request: makeWireRequest({ id }) } };
      }
      if (req.path === "/v1/web/chat/threads/removal/decision") {
        const body = req.body as { approval: string };
        return { status: 200, body: { decision: makeWireDecision({ requestId: body.approval }) } };
      }
      if (step3Mode === "network") throw new Error("socket closed");
      if (step3Mode === "500") return { status: 500, body: { error: "internal" } };
      if (step3Mode === "200-null") return { status: 200, body: null };
      return { status: 401, body: { error: "session_ended" } };
    });
    const api = cloudChatRemoval(client, "t_1", () => T0);

    const openAndApprove = async () => {
      const opened = await api.open(target);
      if (!opened.ok) throw new Error("expected open");
      expect(await api.decide(opened.value, true)).toEqual({ ok: true, value: null });
      return opened.value;
    };

    step3Mode = "network";
    const ask1 = await openAndApprove();
    expect(await api.remove(target, ask1)).toEqual({ ok: false, code: "failed", uncertain: true });
    // Uncertain outcomes mark the ask spent locally so no blind retry fires again.
    expect(await api.remove(target, ask1)).toEqual({ ok: false, code: "approval_consumed" });

    step3Mode = "500";
    const ask2 = await openAndApprove();
    expect(await api.remove(target, ask2)).toEqual({ ok: false, code: "internal", uncertain: true });
    expect(await api.remove(target, ask2)).toEqual({ ok: false, code: "approval_consumed" });

    step3Mode = "200-null";
    const ask3 = await openAndApprove();
    expect(await api.remove(target, ask3)).toEqual({ ok: false, code: "bad_response", uncertain: true });
    expect(await api.remove(target, ask3)).toEqual({ ok: false, code: "approval_consumed" });

    step3Mode = "401";
    const ask4 = await openAndApprove();
    expect(await api.remove(target, ask4)).toEqual({ ok: false, code: "session_ended", ended: true });
    expect(sent.filter((r) => r.path === "/v1/web/chat/threads/remove")).toHaveLength(4);
  });

  it("refuses concurrent decide() and remove() calls on the same ask locally without duplicate wire calls", async () => {
    const decideGate = deferred<CloudReply>();
    const removeGate = deferred<CloudReply>();
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") return { status: 200, body: { request: makeWireRequest() } };
      if (req.path === "/v1/web/chat/threads/removal/decision") return decideGate.promise;
      return removeGate.promise;
    });
    const api = cloudChatRemoval(client, "t_1", () => T0);
    const opened = await api.open(target);
    if (!opened.ok) throw new Error("expected open");

    const d1 = api.decide(opened.value, true);
    const d2 = api.decide(opened.value, true);
    expect(await d2).toEqual({ ok: false, code: "in_flight" });
    decideGate.resolve({ status: 200, body: { decision: makeWireDecision() } });
    expect(await d1).toEqual({ ok: true, value: null });
    expect(sent.filter((r) => r.path === "/v1/web/chat/threads/removal/decision")).toHaveLength(1);

    const r1 = api.remove(target, opened.value);
    const r2 = api.remove(target, opened.value);
    expect(await r2).toEqual({ ok: false, code: "in_flight" });
    removeGate.resolve({ status: 200, body: { id: target.id } });
    expect(await r1).toEqual({ ok: true, value: null });
    expect(sent.filter((r) => r.path === "/v1/web/chat/threads/remove")).toHaveLength(1);
  });
});

describe("practiceChatRemoval (in-memory approval-core store)", () => {
  it("removes a practice chat through all 3 approval-core steps with zero network calls", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    let list: RemovalChat[] = [{ id: "p-1", title: "Restock jasmine rice" }];
    let now = T0;
    const api = practiceChatRemoval({
      chats: () => list,
      onRemove: (id) => {
        list = list.filter((c) => c.id !== id);
      },
      now: () => now,
    });

    const opened = await api.open({ id: "p-1", title: "Restock jasmine rice" });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    // Step 1 alone removes nothing.
    expect(list).toHaveLength(1);
    expect(await api.remove({ id: "p-1", title: "Restock jasmine rice" }, opened.value)).toEqual({ ok: false, code: "approval_required" });

    expect(await api.decide(opened.value, true)).toEqual({ ok: true, value: null });
    expect(await api.decide(opened.value, true)).toEqual({ ok: false, code: "already_decided" });
    expect(await api.remove({ id: "p-1", title: "Restock jasmine rice" }, opened.value)).toEqual({ ok: true, value: null });
    expect(list).toHaveLength(0);
    expect(await api.remove({ id: "p-1", title: "Restock jasmine rice" }, opened.value)).toEqual({ ok: false, code: "approval_consumed" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses helper role, title drift, Keep decline, and expiry", async () => {
    let now = T0;
    const list: RemovalChat[] = [{ id: "p-1", title: "Restock jasmine rice" }];
    const onRemove = vi.fn();

    const helperApi = practiceChatRemoval({ role: "helper", chats: () => list, onRemove, now: () => now });
    expect(await helperApi.open(list[0]!)).toEqual({ ok: false, code: "owner_only" });

    const ownerApi = practiceChatRemoval({ chats: () => list, onRemove, now: () => now });
    expect(await ownerApi.open({ id: "p-1", title: "Stale title" })).toEqual({ ok: false, code: "thread_changed" });
    expect(await ownerApi.open({ id: "missing", title: "Restock jasmine rice" })).toEqual({ ok: false, code: "thread_not_found" });

    const declined = await ownerApi.open(list[0]!);
    if (!declined.ok) throw new Error("expected open");
    expect(await ownerApi.decide(declined.value, false)).toEqual({ ok: true, value: null });
    expect(await ownerApi.remove(list[0]!, declined.value)).toEqual({ ok: false, code: "approval_declined" });

    const expiring = await ownerApi.open(list[0]!);
    if (!expiring.ok) throw new Error("expected open");
    now = T0 + REMOVAL_TTL_MS;
    expect(await ownerApi.decide(expiring.value, true)).toEqual({ ok: false, code: "approval_expired" });

    // If a practice chat is renamed between step 2 and step 3, step 3 refuses with thread_changed.
    now = T0;
    let mutableList: RemovalChat[] = [{ id: "p-2", title: "Original title" }];
    const renameApi = practiceChatRemoval({ chats: () => mutableList, onRemove, now: () => now });
    const renameAsk = await renameApi.open({ id: "p-2", title: "Original title" });
    if (!renameAsk.ok) throw new Error("expected open");
    expect(await renameApi.decide(renameAsk.value, true)).toEqual({ ok: true, value: null });
    mutableList = [{ id: "p-2", title: "Renamed title" }];
    expect(await renameApi.remove({ id: "p-2", title: "Original title" }, renameAsk.value)).toEqual({ ok: false, code: "thread_changed" });
    expect(onRemove).not.toHaveBeenCalled();
  });
});

describe("Drawer Remove affordance and accessibility", () => {
  const macChat = (id: string, title: string, state: ChatState = "done"): PhoneChat => ({
    host: "mac",
    machine: "Fon's Mac",
    row: { chat: id, title, state, updatedAt: T0 / 1000 - 60 } satisfies ChatRow,
  });

  function drawDrawer(opts: {
    chats?: PhoneChat[];
    cloud?: Parameters<typeof Drawer>[0]["cloud"];
    workspace?: WorkspaceChats;
  }) {
    const go = vi.fn<(page: Page, again?: boolean) => void>();
    const host: MobileHost = {
      YourMac: NoMac,
      prefs: createMemoryPrefsStore(),
      ...(opts.workspace ? { workspace: opts.workspace } : {}),
    };
    render(
      <MobileHostProvider host={host}>
        <Drawer
          m={m}
          words={f}
          chats={opts.chats ?? []}
          cloud={opts.cloud ?? null}
          page={null}
          now={T0}
          canStart={false}
          multi={false}
          go={go}
          modal={false}
          open
          close={vi.fn()}
          id="drawer"
        />
      </MobileHostProvider>,
    );
    return { go };
  }

  it("shows Remove on owner cloud chats via swipe left, ArrowLeft and SR button, and never on Mac chats", () => {
    const onRemove = vi.fn();
    const { go } = drawDrawer({
      chats: [macChat("m-1", "December update")],
      cloud: {
        where: "In the cloud",
        chats: [{ id: "cht-1", title: "Restock jasmine rice" }],
        remove: onRemove,
      },
    });

    // Mac chat has Pin only, never Remove.
    const macItem = screen.getByTestId("phone-chat-item");
    expect(within(macItem).queryByTestId("phone-chat-remove")).toBeNull();
    expect(within(macItem).getByTestId("phone-chat-pin")).toBeTruthy();

    // Cloud chat reveals Remove on ArrowLeft and invokes onRemove without navigating.
    const cloudItem = screen.getByTestId("phone-cloud-chat");
    const rowBtn = within(cloudItem).getByRole("button", { name: /^Restock jasmine rice/ });
    const acts = cloudItem.querySelector<HTMLElement>(".pf-swipe-acts")!;
    expect(acts.hasAttribute("inert")).toBe(true);

    fireEvent.keyDown(rowBtn, { key: "ArrowLeft" });
    expect(cloudItem.hasAttribute("data-open")).toBe(true);
    expect(acts.hasAttribute("inert")).toBe(false);

    const removeBtn = within(cloudItem).getByTestId("phone-chat-remove");
    expect(removeBtn.getAttribute("aria-label")).toBe("Remove Restock jasmine rice");
    fireEvent.click(removeBtn);
    expect(onRemove).toHaveBeenCalledWith({ id: "cht-1", title: "Restock jasmine rice" });
    expect(go).not.toHaveBeenCalled();
  });

  it("exposes both Pin and Remove (data-actions=2) on host workspace cloud chats when remove is provided", () => {
    const onRemove = vi.fn();
    drawDrawer({
      workspace: {
        chats: [{ id: "w-1", title: "Supplier quote", pinned: false, updatedAt: T0 - 60_000 }],
        pin: vi.fn(async () => true),
        open: vi.fn(),
        remove: onRemove,
      },
    });
    const item = screen.getByTestId("phone-chat-item");
    expect(item.getAttribute("data-actions")).toBe("2");
    expect(within(item).getByTestId("phone-chat-pin")).toBeTruthy();
    fireEvent.click(within(item).getByRole("button", { name: /Actions for Supplier quote/ }));
    fireEvent.click(within(item).getByTestId("phone-chat-remove"));
    expect(onRemove).toHaveBeenCalledWith({ id: "w-1", title: "Supplier quote" });
  });

  it("omits Remove and SR actions when cloud.remove is absent (helper or read-only) and lets swipe pointerDown reach the drawer", () => {
    const parentPointerDown = vi.fn();
    render(
      <div onPointerDown={parentPointerDown}>
        <MobileHostProvider host={{ YourMac: NoMac, prefs: createMemoryPrefsStore() }}>
          <Drawer
            m={m}
            words={f}
            chats={[]}
            cloud={{
              where: "In the cloud",
              chats: [{ id: "cht-1", title: "Restock jasmine rice" }],
            }}
            page={null}
            now={T0}
            canStart={false}
            multi={false}
            go={vi.fn()}
            modal
            open
            close={vi.fn()}
            id="drawer"
          />
        </MobileHostProvider>
      </div>,
    );
    const cloudItem = screen.getByTestId("phone-cloud-chat");
    expect(within(cloudItem).queryByTestId("phone-chat-remove")).toBeNull();
    expect(within(cloudItem).queryByRole("button", { name: /Actions for/ })).toBeNull();
    fireEvent.pointerDown(cloudItem.querySelector(".pf-swipe-row")!, { pointerId: 1, pointerType: "touch", clientX: 200, clientY: 100 });
    expect(parentPointerDown).toHaveBeenCalledTimes(1);
  });

  it("disables Remove when offline and returns focus to the chat row when closing swipe actions via Escape", () => {
    const onRemove = vi.fn();
    drawDrawer({
      cloud: {
        where: "In the cloud",
        chats: [{ id: "cht-1", title: "Restock jasmine rice" }],
        remove: onRemove,
        offline: true,
      },
    });
    const cloudItem = screen.getByTestId("phone-cloud-chat");
    const rowBtn = within(cloudItem).getByRole("button", { name: /^Restock jasmine rice/ });
    fireEvent.keyDown(rowBtn, { key: "ArrowLeft" });
    const removeBtn = within(cloudItem).getByTestId("phone-chat-remove") as HTMLButtonElement;
    expect(removeBtn.disabled).toBe(true);
    fireEvent.click(removeBtn);
    expect(onRemove).not.toHaveBeenCalled();

    // Focus moving into the actions tray must be pulled back to the row before inert is applied.
    removeBtn.disabled = false;
    removeBtn.focus();
    expect(document.activeElement).toBe(removeBtn);
    fireEvent.keyDown(removeBtn, { key: "Escape" });
    expect(cloudItem.hasAttribute("data-open")).toBe(false);
    expect(document.activeElement).toBe(rowBtn);
  });

  it("moves focus to the chat row before removeOffline disables a focused Remove button, and keeps Actions accessible", () => {
    const onRemove = vi.fn();
    const go = vi.fn<(page: Page, again?: boolean) => void>();
    const host: MobileHost = { YourMac: NoMac, prefs: createMemoryPrefsStore() };
    const tree = (offline: boolean) => (
      <MobileHostProvider host={host}>
        <Drawer
          m={m}
          words={f}
          chats={[]}
          cloud={{ where: "In the cloud", chats: [{ id: "cht-1", title: "Restock jasmine rice" }], remove: onRemove, offline }}
          page={null}
          now={T0}
          canStart={false}
          multi={false}
          go={go}
          modal={false}
          open
          close={vi.fn()}
          id="drawer"
        />
      </MobileHostProvider>
    );
    const view = render(tree(false));
    const cloudItem = screen.getByTestId("phone-cloud-chat");
    const rowBtn = within(cloudItem).getByRole("button", { name: /^Restock jasmine rice/ });
    const actionsBtn = within(cloudItem).getByRole("button", { name: /Actions for Restock jasmine rice/ });
    expect(actionsBtn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(actionsBtn);
    expect(actionsBtn.getAttribute("aria-expanded")).toBe("true");
    expect(actionsBtn.querySelector("[aria-hidden='true']")?.textContent).toBe("•••");

    const removeBtn = within(cloudItem).getByTestId("phone-chat-remove") as HTMLButtonElement;
    removeBtn.focus();
    expect(document.activeElement).toBe(removeBtn);

    const order: string[] = [];
    rowBtn.addEventListener("focus", () => order.push(`focus-row:disabled=${removeBtn.disabled}`));
    const observer = new MutationObserver(() => {
      if (removeBtn.disabled) order.push("disabled-remove");
    });
    observer.observe(removeBtn, { attributes: true, attributeFilter: ["disabled"] });

    view.rerender(tree(true));
    observer.disconnect();
    expect(removeBtn.disabled).toBe(true);
    expect(document.activeElement).toBe(rowBtn);
    expect(order[0]).toBe("focus-row:disabled=false");

    // Stays disabled until back online, then re-enables.
    view.rerender(tree(false));
    expect(removeBtn.disabled).toBe(false);
  });
});

describe("RemoveChatSheet (motionless approval sheet)", () => {
  const chat: RemovalChat = { id: "cht-1", title: "Restock jasmine rice" };

  const swipeDown = (target: Element) => {
    fireEvent.pointerDown(target, { pointerId: 7, pointerType: "touch", clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: "touch", clientX: 100, clientY: 210 });
  };

  it("renders in .pf-sheet.mo-fade naming the exact verified title and runs Practice mode end to end", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    let list: RemovalChat[] = [chat];
    const api = practiceChatRemoval({
      chats: () => list,
      onRemove: (id) => {
        list = list.filter((c) => c.id !== id);
      },
      now: () => T0,
    });
    const onRemoved = vi.fn();
    const close = vi.fn();
    render(
      <RemoveChatSheet chat={chat} workspace="practice" api={api} online onRemoved={onRemoved} close={close} />,
    );

    const sheet = screen.getByTestId("phone-remove-sheet");
    expect(sheet.className).toContain("pf-sheet");
    expect(sheet.className).toContain("mo-fade");
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(within(sheet).getByTestId("phone-remove-title").textContent).toContain("Restock jasmine rice");

    const confirmBtn = await within(sheet).findByTestId("phone-remove-confirm");
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("cht-1"));
    expect(list).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends decline on Keep it, never removes, and closes without answering on Answer later, Escape, scrim or swipe down", async () => {
    const decide = vi.fn(async () => ({ ok: true as const, value: null }));
    const remove = vi.fn(async () => ({ ok: true as const, value: null }));
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide,
      remove,
    };

    const closeKeep = vi.fn();
    const { unmount } = render(
      <RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={vi.fn()} close={closeKeep} />,
    );
    fireEvent.click(await screen.findByTestId("phone-remove-keep"));
    await waitFor(() => expect(closeKeep).toHaveBeenCalledTimes(1));
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ id: "rem-1" }), false);
    expect(remove).not.toHaveBeenCalled();
    unmount();

    decide.mockClear();
    for (const how of ["later", "escape", "scrim", "swipe"] as const) {
      const close = vi.fn();
      const view = render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={vi.fn()} close={close} />);
      await screen.findByTestId("phone-remove-confirm");
      if (how === "later") fireEvent.click(screen.getByTestId("phone-remove-later"));
      if (how === "escape") fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Escape" });
      if (how === "scrim") fireEvent.click(screen.getByTestId("phone-remove-scrim"));
      if (how === "swipe") swipeDown(screen.getByTestId("phone-remove-grab"));
      expect(close, how).toHaveBeenCalledTimes(1);
      expect(decide, how).not.toHaveBeenCalled();
      expect(remove, how).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("blocks dismiss and duplicate clicks while a decision is in flight", async () => {
    const gate = deferred<{ ok: true; value: null }>();
    const decide = vi.fn(() => gate.promise);
    const remove = vi.fn(async () => ({ ok: true as const, value: null }));
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide,
      remove,
    };
    const close = vi.fn();
    const onRemoved = vi.fn();
    render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={onRemoved} close={close} />);

    const confirmBtn = await screen.findByTestId("phone-remove-confirm");
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    fireEvent.click(screen.getByTestId("phone-remove-scrim"));
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Escape" });
    swipeDown(screen.getByTestId("phone-remove-grab"));

    expect(decide).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();

    gate.resolve({ ok: true, value: null });
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("cht-1"));
  });

  it("does not re-send Step 2 when retrying Step 3 after a non-uncertain rate limit, and keeps Keep disabled", async () => {
    const decide = vi.fn(async () => ({ ok: true as const, value: null }));
    let attempt = 0;
    const remove = vi.fn(async () => {
      attempt += 1;
      return attempt === 1 ? { ok: false as const, code: "rate_limited" } : { ok: true as const, value: null };
    });
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide,
      remove,
    };
    const onRemoved = vi.fn();
    render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={onRemoved} close={vi.fn()} />);

    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    expect(await screen.findByText(removeChatEn.refusal.rate_limited!)).toBeTruthy();
    expect((screen.getByTestId("phone-remove-keep") as HTMLButtonElement).disabled).toBe(true);

    // Retry invokes Step 3 only; Step 2 was already settled once.
    fireEvent.click(screen.getByTestId("phone-remove-confirm"));
    await waitFor(() => expect(onRemoved).toHaveBeenCalledWith("cht-1"));
    expect(decide).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("shows honest uncertain words, calls onUncertain, moves focus back to the dialog, and uses one polite live region", async () => {
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => ({ ok: true, value: null }),
      remove: async () => ({ ok: false, code: "failed", uncertain: true }),
    };
    const onRemoved = vi.fn();
    const onUncertain = vi.fn();
    render(
      <RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={onRemoved} onUncertain={onUncertain} close={vi.fn()} />,
    );

    const confirmBtn = await screen.findByTestId("phone-remove-confirm");
    confirmBtn.focus();
    fireEvent.click(confirmBtn);
    const err = await screen.findByTestId("phone-remove-error");
    expect(err.textContent).toBe(removeChatEn.uncertain);
    expect(err.textContent).not.toContain("Nothing was removed");
    expect(err.closest('[role="status"][aria-live="polite"]')).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("phone-remove-confirm")).toBeNull();
    expect(screen.queryByTestId("phone-remove-keep")).toBeNull();
    expect(screen.getByTestId("phone-remove-later").textContent).toBe(removeChatEn.close);
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));
    expect(onUncertain).toHaveBeenCalledTimes(1);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it("shows honest failure on expired Step 2 without ever calling Step 3", async () => {
    const remove = vi.fn();
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => ({ ok: false, code: "approval_expired" }),
      remove,
    };
    render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={vi.fn()} close={vi.fn()} />);
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    expect(await screen.findByText(removeChatEn.refusal.approval_expired!)).toBeTruthy();
    expect(remove).not.toHaveBeenCalled();
  });

  it("disables Confirm and Keep when going offline, moves focus off disabled buttons, and keeps Answer later usable", async () => {
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: vi.fn(async () => ({ ok: true as const, value: null })),
      remove: vi.fn(async () => ({ ok: true as const, value: null })),
    };
    const close = vi.fn();
    const { rerender } = render(
      <RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={vi.fn()} close={close} />,
    );
    const confirmBtn = (await screen.findByTestId("phone-remove-confirm")) as HTMLButtonElement;
    confirmBtn.focus();
    expect(document.activeElement).toBe(confirmBtn);

    rerender(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online={false} onRemoved={vi.fn()} close={close} />);
    expect(confirmBtn.disabled).toBe(true);
    expect((screen.getByTestId("phone-remove-keep") as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));
    expect(screen.getByTestId("phone-remove-offline").textContent).toBe(removeChatEn.offline);
    expect((screen.getByTestId("phone-remove-later") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("supports a full keyboard-only flow from opener through Tab/Escape restoration and keyboard activation", async () => {
    let list: RemovalChat[] = [chat];
    const api = practiceChatRemoval({
      chats: () => list,
      onRemove: (id) => {
        list = list.filter((c) => c.id !== id);
      },
      now: () => T0,
    });
    const removedSpy = vi.fn();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" data-testid="kb-opener" onClick={() => setOpen(true)}>
            Open remove
          </button>
          {open && (
            <RemoveChatSheet
              chat={chat}
              workspace="practice"
              api={api}
              online
              onRemoved={(id) => {
                removedSpy(id);
                setOpen(false);
              }}
              close={() => setOpen(false)}
            />
          )}
        </div>
      );
    }
    render(<Harness />);
    const opener = screen.getByTestId("kb-opener");
    opener.focus();
    fireEvent.click(opener);
    await screen.findByTestId("phone-remove-confirm");

    // Pressing Escape through the real close handler unmounts the sheet and restores focus to the opener.
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(document.activeElement).toBe(opener);

    // Re-open, navigate via Tab wrap to Confirm, activate it, and complete the 3-step removal.
    fireEvent.click(opener);
    const confirmBtn = await screen.findByTestId("phone-remove-confirm");
    const laterBtn = screen.getByTestId("phone-remove-later");
    laterBtn.focus();
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab" });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(removedSpy).toHaveBeenCalledWith("cht-1"));
    expect(list).toHaveLength(0);
    expect(document.activeElement).toBe(opener);
  });

  it("traps Tab focus inside the sheet, returns focus to the opener on Escape, and ignores stale workspace responses", async () => {
    const gateWs1 = deferred<Awaited<ReturnType<ChatRemovalApi["open"]>>>();
    const gateWs2 = deferred<Awaited<ReturnType<ChatRemovalApi["open"]>>>();
    let wsCalls = 0;
    const api: ChatRemovalApi = {
      open: () => (++wsCalls === 1 ? gateWs1.promise : gateWs2.promise),
      decide: vi.fn(async () => ({ ok: true as const, value: null })),
      remove: vi.fn(async () => ({ ok: true as const, value: null })),
    };

    const opener = document.createElement("button");
    opener.textContent = "Open";
    document.body.appendChild(opener);
    opener.focus();

    const close = vi.fn();
    const { rerender, unmount } = render(
      <RemoveChatSheet chat={chat} workspace="ws-1" api={api} online onRemoved={vi.fn()} close={close} />,
    );

    // Switch workspace before ws-1 resolves, then resolve ws-1 late: its stale title must be ignored.
    rerender(<RemoveChatSheet chat={chat} workspace="ws-2" api={api} online onRemoved={vi.fn()} close={close} />);
    await act(async () => {
      gateWs1.resolve({ ok: true, value: { id: "stale-1", revision: 1, title: "STALE WS1 TITLE", expiresAt: T0 + REMOVAL_TTL_MS } });
    });
    expect(screen.queryByText(/STALE WS1 TITLE/)).toBeNull();
    expect(screen.queryByTestId("phone-remove-confirm")).toBeNull();

    await act(async () => {
      gateWs2.resolve({ ok: true, value: { id: "fresh-2", revision: 1, title: "Workspace 2 chat", expiresAt: T0 + REMOVAL_TTL_MS } });
    });
    expect(await screen.findByTestId("phone-remove-confirm")).toBeTruthy();
    expect(screen.getByTestId("phone-remove-title").textContent).toContain("Workspace 2 chat");

    // Keyboard wrap: Shift+Tab on first button wraps to last, Tab on last wraps to first.
    const firstBtn = screen.getByTestId("phone-remove-confirm");
    const lastBtn = screen.getByTestId("phone-remove-later");
    firstBtn.focus();
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastBtn);
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab" });
    expect(document.activeElement).toBe(firstBtn);

    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe("PhoneFrame focus restoration, offline events, and workspace switching", () => {
  function frameCloud(opts?: {
    shops?: { id: string; name: string; ownerName: string; role: "owner" | "helper"; you: string | null; ready: boolean }[];
    threadsByShop?: Record<string, { id: string; title: string }[]>;
  }) {
    const store = new InMemoryApprovalStore({ now: () => T0 });
    const spent = new Set<string>();
    let seq = 0;
    const shops = opts?.shops ?? [{ id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true }];
    const threadsByShop: Record<string, { id: string; title: string }[]> = opts?.threadsByShop ?? {
      t_1: [
        { id: "cht-1", title: "Restock jasmine rice" },
        { id: "cht-2", title: "Confirm Friday shift" },
      ],
    };
    const transport: CloudTransport = {
      send: async (r) => {
        const shop = String((r.query?.shop ?? (r.body as { shop?: string } | undefined)?.shop) ?? "t_1");
        switch (`${r.method} ${r.path}`) {
          case "POST /v1/web/shops":
            return {
              status: 200,
              body: { shops },
            };
          case "GET /v1/web/chat/threads":
            return {
              status: 200,
              body: {
                threads: [
                  ...(threadsByShop[shop] ?? []).map((t, i) => ({
                    ...t,
                    createdAt: iso(T0 - (i + 2) * 60_000),
                    updatedAt: iso(T0 - (i + 1) * 60_000),
                    messageCount: 1,
                  })),
                  { id: `cmp-${shop}`, title: "Live", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1, companion: true, segment: 1 },
                ],
              },
            };
          case "GET /v1/web/chat/companion":
            return { status: 200, body: { current: { id: `cmp-${shop}`, segment: 1, companion: true }, earlier: [] } };
          case "GET /v1/web/chat/threads/cmp-t_1":
          case "GET /v1/web/chat/threads/cmp-t_2":
            return { status: 200, body: { thread: { id: `cmp-${shop}` }, messages: [{ id: "m1", from: "buddy", text: "Hello", at: iso(T0) }], next: null } };
          case "GET /v1/web/chat/threads/cht-1":
          case "GET /v1/web/chat/threads/cht-2": {
            const id = r.path.slice("/v1/web/chat/threads/".length);
            const found = (threadsByShop[shop] ?? []).find((t) => t.id === id);
            if (!found) return { status: 404, body: { error: "thread_not_found" } };
            return { status: 200, body: { thread: { id }, messages: [{ id: `m-${id}`, from: "buddy", text: found.title, at: iso(T0) }], next: null } };
          }
          case "GET /v1/web/feed":
            return { status: 200, body: { posts: [], next: null } };
          case "GET /v1/web/approvals":
            return { status: 200, body: { state: "open", approvals: [] } };
          case "POST /v1/web/chat/threads/removal": {
            const body = r.body as { shop: string; id: string; title: string };
            const id = `rem-${++seq}`;
            const opened = await store.open({
              id,
              kind: "command",
              options: [
                { id: "remove", label: "Remove conversation", effect: "approve" },
                { id: "keep", label: "Cancel", effect: "decline" },
              ],
              expiresAt: T0 + REMOVAL_TTL_MS,
              detail: { action: "chat.thread.remove", tenant: body.shop, shopName: body.shop, threadId: body.id, title: body.title },
            });
            if (!opened.ok) return { status: 409, body: { error: "approval_mismatch" } };
            return { status: 200, body: { request: encodeRequest(opened.request) } };
          }
          case "POST /v1/web/chat/threads/removal/decision": {
            const body = r.body as { approval: string; seenRevision: number; approve: boolean };
            const decided = await store.decide(
              { requestId: body.approval, optionId: body.approve ? "remove" : "keep", seenRevision: body.seenRevision, decidedBy: "o-1", role: "owner" },
              { running: {} },
            );
            if (!decided.ok) return { status: 409, body: { error: decided.refused } };
            return { status: 200, body: { decision: encodeDecision(decided.decision) } };
          }
          case "POST /v1/web/chat/threads/remove": {
            const body = r.body as { shop: string; id: string; approval: string };
            if (spent.has(body.approval)) return { status: 409, body: { error: "approval_consumed" } };
            spent.add(body.approval);
            threadsByShop[body.shop] = (threadsByShop[body.shop] ?? []).filter((t) => t.id !== body.id);
            return { status: 200, body: { id: body.id } };
          }
          default:
            return { status: 404, body: { error: "not_found" } };
        }
      },
      forget: async () => true,
      mayHaveSession: async () => true,
    };
    return transport;
  }

  function renderFrame(
    transport: CloudTransport,
    offline?: OfflineStore,
    extra?: { prefs?: ReturnType<typeof createMemoryPrefsStore>; controls?: MobileHost["controls"] },
  ) {
    const prefs = extra?.prefs ?? createMemoryPrefsStore();
    const host: MobileHost = {
      YourMac: NoMac,
      prefs,
      cloud: transport,
      ...(offline ? { offline } : {}),
      ...(extra?.controls ? { controls: extra.controls } : {}),
    };
    return {
      prefs,
      ...render(
        <MobileHostProvider host={host}>
          <PhoneFrame
            s={phoneStrings()}
            words={phoneWords}
            backend={practiceBackend({ paired: false })}
            practice={false}
            clock={() => T0}
          />
        </MobileHostProvider>,
      ),
    };
  }

  it("restores focus cleanly on tablet sidebar (row on cancel, next row on delete, title when removing current chat) and reacts to offline/online events", async () => {
    stubMedia(true);
    const transport = frameCloud();
    renderFrame(transport);

    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    expect(rows).toHaveLength(2);

    // Offline disables Remove in the sidebar; online re-enables it.
    act(() => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    expect((within(rows[0]!).getByTestId("phone-chat-remove") as HTMLButtonElement).disabled).toBe(true);

    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect((within(rows[0]!).getByTestId("phone-chat-remove") as HTMLButtonElement).disabled).toBe(false);

    // Open removal sheet and cancel -> focus returns to cht-1 in the sidebar.
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-1");

    // Remove cht-1 while on Manut -> focus moves to the next remaining sidebar chat row (cht-2).
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(within(side).getAllByTestId("phone-cloud-chat")).toHaveLength(1);
    expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2");

    // Open cht-2, then remove it while viewing it -> navigates back to Manut and focuses the page title.
    const remaining = within(side).getByTestId("phone-cloud-chat");
    fireEvent.click(within(remaining).getByRole("button", { name: /^Confirm Friday shift/ }));
    expect(await screen.findByTestId("cloud-chat")).toBeTruthy();
    fireEvent.click(within(remaining).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(remaining).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(await screen.findByTestId("cloud-manut")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
  });

  it("returns focus to the menu button on a phone modal drawer after cancelling removal", async () => {
    stubMedia(false);
    const transport = frameCloud();
    renderFrame(transport);

    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const rows = await within(drawer).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));

    await screen.findByTestId("phone-remove-confirm");
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("phone-menu"));
  });

  it("keeps focus inside an open phone drawer when Try again settles the last doubt, since the menu button is behind it", async () => {
    stubMedia(false);
    const { transport, offline } = droppedStep3({
      serverDeletes: true,
      probeAfter: (r, n) =>
        n === 1 && r.path === "/v1/web/chat/threads/cht-1"
          ? Promise.resolve({ status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } })
          : null,
    });
    renderFrame(transport, offline);
    fireEvent.click(await screen.findByTestId("phone-menu"));
    let drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const rows = await within(drawer).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await screen.findByTestId("phone-remove-error");
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // The drawer was shut by the removal; open it again, and press Try again from the keyboard's point of view.
    fireEvent.click(screen.getByTestId("phone-menu"));
    drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const retry = await within(drawer).findByTestId("phone-cloud-chats-retry");
    retry.focus();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(within(drawer).queryByTestId("phone-cloud-chats-retry")).toBeNull());
    // The page behind the open drawer is inert, so focus is on a row of the drawer itself and not on the menu button.
    expect(drawer.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(screen.getByTestId("phone-menu"));
  });

  it("closes an open removal sheet and clears stale state when the session ends on Step 1", async () => {
    stubMedia(false);
    const transport = frameCloud();
    const endedTransport: CloudTransport = {
      ...transport,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/removal") {
          return { status: 401, body: { error: "session_ended" } };
        }
        return transport.send(r);
      },
    };
    renderFrame(endedTransport);

    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const rows = await within(drawer).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
  });

  it("refreshes the drawer chat list from the server when Step 3 is uncertain so reopening shows live truth", async () => {
    stubMedia(false);
    const base = frameCloud();
    let threadReads = 0;
    const uncertainTransport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "GET" && r.path === "/v1/web/chat/threads") {
          threadReads += 1;
          return base.send(r);
        }
        if (r.path === "/v1/web/chat/threads/remove") {
          // Simulate server deleting the thread right before the HTTP response drops.
          await base.send(r);
          throw new Error("connection reset");
        }
        return base.send(r);
      },
    };
    renderFrame(uncertainTransport);

    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const rows = await within(drawer).findAllByTestId("phone-cloud-chat");
    expect(rows).toHaveLength(2);
    const readsBefore = threadReads;

    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.uncertain);
    await waitFor(() => expect(threadReads).toBeGreaterThan(readsBefore));

    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    fireEvent.click(screen.getByTestId("phone-menu"));
    const refreshedDrawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const refreshedRows = await within(refreshedDrawer).findAllByTestId("phone-cloud-chat");
    expect(refreshedRows).toHaveLength(1);
    expect(within(refreshedRows[0]!).getByText("Confirm Friday shift")).toBeTruthy();
  });

  it("after an uncertain Step 3 it erases the offline copy when the refresh confirms the chat is gone", async () => {
    stubMedia(false);
    const cleared = 1;
    const base = frameCloud();
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove") {
          await base.send(r);
          throw new Error("connection reset");
        }
        return base.send(r);
      },
    };
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear };
    renderFrame(transport, offline);

    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const rows = await within(drawer).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.uncertain);

    await waitFor(() => expect(clear).toHaveBeenCalledTimes(cleared));
  });

  it("chooses the focus target after a removal from the layout at the time it finishes, not when it began", async () => {
    const listeners = new Set<() => void>();
    let wideNow = false;
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return query.includes("min-width") ? wideNow : false;
      },
      media: query,
      onchange: null,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }));
    const base = frameCloud();
    const gate = deferred<void>();
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove") await gate.promise;
        return base.send(r);
      },
    };
    renderFrame(transport);

    fireEvent.click(await screen.findByTestId("phone-menu"));
    const drawer = await screen.findByRole("dialog", { name: f["phone.menu"] });
    const rows = await within(drawer).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    act(() => {
      wideNow = true;
      for (const fn of [...listeners]) fn();
    });
    await act(async () => {
      gate.resolve();
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2"));
  });

  it("surfaces a warning toast when clearing the offline copy fails after chat removal", async () => {
    stubMedia(true);
    const transport = frameCloud();
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const failingOffline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: okStatus,
      read: async () => ({ ok: true, value: null }),
      clear: async () => ({ ok: false, refusal: "failed" }),
    };
    renderFrame(transport, failingOffline);

    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect((await screen.findAllByText(removeChatEn.offlineClearFailed)).length).toBeGreaterThan(0);
  });

  // Round on #760 (item 339b). Each drops the step 3 reply; `after` intercepts GET /threads and `probeAfter` intercepts GET /threads/{id}.
  function droppedStep3(opts: {
    serverDeletes: boolean;
    after?: (r: CloudRequest, n: number, base: CloudTransport) => ReturnType<CloudTransport["send"]> | null;
    probeAfter?: (r: CloudRequest, n: number, base: CloudTransport) => ReturnType<CloudTransport["send"]> | null;
  }) {
    const base = frameCloud();
    let dropped = false;
    let reads = 0;
    let probes = 0;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove") {
          if (opts.serverDeletes) await base.send(r);
          dropped = true;
          throw new Error("connection reset");
        }
        if (dropped && r.method === "GET" && r.path === "/v1/web/chat/threads") {
          reads += 1;
          const own = opts.after?.(r, reads, base);
          if (own) return own;
        }
        if (dropped && r.method === "GET" && r.path.startsWith("/v1/web/chat/threads/")) {
          probes += 1;
          const own = opts.probeAfter?.(r, probes, base);
          if (own) return own;
        }
        return base.send(r);
      },
    };
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear };
    return { transport, offline, clear };
  }
  async function removeFirstInSidebar(expectUncertain = true) {
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    // A refresh that confirms the open chat is gone leaves it at once, closing the sheet before its words can be read.
    if (expectUncertain) expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.uncertain);
    return side;
  }

  it("never erases the offline copy when a capped list omits the chat while GET /threads/{id} returns 200 or non-thread_not_found", async () => {
    stubMedia(true);
    const gate = deferred<{ status: number; body: unknown }>();
    const { transport, offline, clear } = droppedStep3({
      serverDeletes: true,
      // List omits cht-1 (simulating the 50-thread cap), while the direct thread probe says cht-1 still exists (200),
      // and on Retry returns 404 not_found (not thread_not_found).
      after: () => Promise.resolve({ status: 200, body: { threads: [] } }),
      probeAfter: (_r, n) =>
        n === 1 ? Promise.resolve({ status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } }) : gate.promise,
    });
    renderFrame(transport, offline);
    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    const retry = await within(side).findByTestId("phone-cloud-chats-retry");
    expect(clear).not.toHaveBeenCalled();

    fireEvent.click(retry);
    await act(async () => {
      gate.resolve({ status: 404, body: { error: "not_found" } });
    });
    await within(side).findByTestId("phone-cloud-chats-pending");
    expect(clear).not.toHaveBeenCalled();
  });

  it("announces removalUnsettled in a polite status region with Retry (never role=alert), keeping alert for read failures", async () => {
    stubMedia(true);
    const gate = deferred<{ status: number; body: unknown }>();
    let listRead = 0;
    const { transport, offline, clear } = droppedStep3({
      serverDeletes: true,
      after: (_r, n, base) => {
        listRead = n;
        if (n === 1) return base.send(_r);
        if (n === 2) return gate.promise;
        return base.send(_r);
      },
      probeAfter: (r, n) => {
        if (r.path !== "/v1/web/chat/threads/cht-1") return null;
        if (n === 1) return Promise.resolve({ status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } });
        if (n === 2) return Promise.resolve({ status: 503, body: { error: "unavailable" } });
        return null;
      },
    });
    renderFrame(transport, offline);
    const side = await removeFirstInSidebar();
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    const pending = await within(side).findByTestId("phone-cloud-chats-pending");
    const status = within(pending).getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe(cloudReadsEn.removalUnsettled);
    expect(within(side).queryByRole("alert")).toBeNull();

    // Actual list read failures still use role="alert".
    fireEvent.click(within(pending).getByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(listRead).toBe(2));
    await act(async () => {
      gate.resolve({ status: 500, body: { error: "internal" } });
    });
    const alertBox = await within(side).findByRole("alert");
    expect(alertBox.getAttribute("data-testid")).toBe("phone-cloud-chats-error");

    // A later Retry settles both list and probe.
    fireEvent.click(within(alertBox).getByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });

  it("leaves the open chat when the refresh confirms it is gone,", async () => {
    stubMedia(true);
    const { transport, offline, clear } = droppedStep3({ serverDeletes: true });
    renderFrame(transport, offline);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByText("Restock jasmine rice"));
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toContain("Restock jasmine rice"));
    await removeFirstInSidebar(false);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toContain(f["phone.manut"]));
  });

  it("keeps the doubt across a failed refresh and settles it on the drawer's Try again", async () => {
    stubMedia(true);
    const { transport, offline, clear } = droppedStep3({
      serverDeletes: true,
      after: (_r, n) => (n === 1 ? Promise.reject(new Error("offline")) : null),
      probeAfter: (_r, n) => (n === 1 ? Promise.reject(new Error("offline")) : null),
    });
    renderFrame(transport, offline);
    const side = await removeFirstInSidebar();
    // The removal sheet makes the drawer inert, so it is closed before the drawer's Try again is reached.
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    const retry = await within(side).findByTestId("phone-cloud-chats-retry");
    expect(clear).not.toHaveBeenCalled();
    retry.focus();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });

  it("tracks a second unconfirmed removal beside the first, so settling only the first keeps the second pending", async () => {
    stubMedia(true);
    const { transport, offline, clear } = droppedStep3({
      serverDeletes: true,
      after: (r, n, base) => {
        if (n > 2) return null;
        return base.send(r).then((res) => {
          const body = (res as { body: unknown }).body as { threads: { id: string; title: string }[] };
          if (n === 1) {
            const other = body.threads.find((t) => t.id === "cht-2")!;
            return { status: 200, body: { ...body, threads: [{ ...other, id: "cht-1", title: "Restock jasmine rice" }, ...body.threads] } };
          }
          return { status: 200, body: { ...body, threads: body.threads.filter((t) => t.id !== "cht-1") } };
        });
      },
      probeAfter: (r, _n) => {
        // cht-1 stays 200 on probe 1, then becomes 404 thread_not_found; cht-2 stays 200 until the final Retry.
        if (r.path === "/v1/web/chat/threads/cht-1") {
          return _n === 1 ? Promise.resolve({ status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } }) : null;
        }
        if (r.path === "/v1/web/chat/threads/cht-2") {
          return _n <= 3 ? Promise.resolve({ status: 200, body: { thread: { id: "cht-2" }, messages: [], next: null } }) : null;
        }
        return null;
      },
    });
    renderFrame(transport, offline);
    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(rows[1]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.uncertain);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    // The removal sheet makes the drawer inert, so it is closed before the drawer's Try again is reached.
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // The second chat still exists on probe 1, so a check stays on offer: the second removal did not replace the first.
    const retry = await within(side).findByTestId("phone-cloud-chats-retry");
    // A keyboard user is on the button that settles the last doubt: focus must survive its unmounting.
    retry.focus();
    expect(document.activeElement).toBe(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chats-retry")).toBeNull());
    expect(clear).toHaveBeenCalledTimes(2);
    // Both chats are gone by now, so focus lands on the drawer's first surviving row (Home), never on the body.
    expect(document.activeElement?.getAttribute("data-testid")).toBe("phone-row-home");
    expect(side.contains(document.activeElement)).toBe(true);
  });

  it("leaves the open chat when its removal is confirmed gone but keeps a removal sheet of another chat up", async () => {
    stubMedia(true);
    const gate = deferred<void>();
    const { transport, offline } = droppedStep3({
      serverDeletes: true,
      after: (r, n, base) => {
        if (n === 1) {
          // The first read is stale and answers at once: the drawer keeps its rows so cht-2 can still be opened.
          return base.send(r).then((res) => {
            const body = (res as { body: unknown }).body as { threads: { id: string; title: string }[] };
            const other = body.threads.find((t) => t.id === "cht-2")!;
            return { status: 200, body: { ...body, threads: [{ ...other, id: "cht-1", title: "Restock jasmine rice" }, ...body.threads] } };
          });
        }
        return n === 2 ? gate.promise.then(() => base.send(r)) : null;
      },
      probeAfter: (r, n) => {
        if (n === 1 && r.path === "/v1/web/chat/threads/cht-1") {
          return Promise.resolve({ status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } });
        }
        if (r.path === "/v1/web/chat/threads/cht-1") return gate.promise.then(() => ({ status: 404, body: { error: "thread_not_found" } }));
        if (r.path === "/v1/web/chat/threads/cht-2") return Promise.resolve({ status: 200, body: { thread: { id: "cht-2" }, messages: [], next: null } });
        return null;
      },
    });
    renderFrame(transport, offline);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByText("Restock jasmine rice"));
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toContain("Restock jasmine rice"));
    await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    const again = await within(side).findAllByTestId("phone-cloud-chat");
    // The second chat's own removal is dropped too, and its refresh is held back while its sheet is up: the drawer is inert
    // behind that sheet, so the read starts from the sheet's own uncertain outcome, never from a click through it.
    fireEvent.click(within(again[1]!).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(again[1]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.uncertain);
    await act(async () => {
      gate.resolve();
    });
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toContain(f["phone.manut"]));
    // The sheet belongs to a chat that was not left, so it stays to receive its own answer.
    expect(screen.getByTestId("phone-remove-sheet")).toBeTruthy();
  });

  it("settles a chat's doubt when a later approval removes it, so Try again goes and the offline copy is not erased twice", async () => {
    stubMedia(true);
    const base = frameCloud();
    let first = true;
    // The first step 3 loses its reply and the server keeps the chat; the second is answered by the server as usual.
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove" && first) {
          first = false;
          throw new Error("connection reset");
        }
        return base.send(r);
      },
    };
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear };
    renderFrame(transport, offline);
    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await within(side).findByTestId("phone-cloud-chats-retry");
    expect(clear).not.toHaveBeenCalled();
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chats-retry")).toBeNull());
    expect(within(side).queryByText(cloudReadsEn.removalUnsettled)).toBeNull();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("waits for an offline write already sent before it clears the copy of a removed chat", async () => {
    stubMedia(true);
    const transport = frameCloud();
    const gate = deferred<void>();
    const started = deferred<void>();
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const put = vi.fn(async () => {
      started.resolve();
      await gate.promise;
      return { ok: true as const, value: { on: true, bytes: 100 } };
    });
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put, read: async () => ({ ok: true, value: null }), clear };
    renderFrame(transport, offline);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    // The chat list read has been handed to the copy and its write is held open.
    await started.promise;
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // The removal is confirmed, yet the write is still open, so the erase has not been sent.
    expect(clear).not.toHaveBeenCalled();
    await act(async () => {
      gate.resolve();
    });
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    expect(put.mock.invocationCallOrder[0]!).toBeLessThan(clear.mock.invocationCallOrder[0]!);
  });

  it("clears what the owner saw when the removal answers 401, not only the sheet", async () => {
    stubMedia(true);
    const base = frameCloud();
    let over = false;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/removal") {
          over = true;
          return { status: 401, body: { error: "session_ended" } };
        }
        if (over && r.method === "POST" && r.path === "/v1/web/shops") return { status: 401, body: { error: "signed_out" } };
        return base.send(r);
      },
    };
    renderFrame(transport);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(screen.queryAllByTestId("phone-cloud-chat")).toHaveLength(0));
  });

  it("restores focus to a surviving control when a workspace switch closes the removal sheet", async () => {
    stubMedia(true);
    const transport = frameCloud({
      shops: [
        { id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Khao Hom", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
        t_2: [],
      },
    });
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    const { prefs } = renderFrame(transport, undefined, { controls: stubControls });

    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");

    // Switch to t_2 while the sheet is open: sheet closes, frame re-enables, and focus moves to a surviving sidebar row.
    await act(async () => {
      await prefs.update({ activeWorkspace: "t_2" });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(side.hasAttribute("inert")).toBe(false));
    expect(document.activeElement?.getAttribute("data-testid")).toBe("phone-row-home");
    expect(side.contains(document.activeElement)).toBe(true);
  });

  it("retains pending-removal uncertainty across workspace switches and settles it when returning to that workspace", async () => {
    stubMedia(true);
    let dropped = false;
    let t1ReturnProbe = false;
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Khao Hom", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
        t_2: [],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove") {
          await base.send(r);
          dropped = true;
          throw new Error("connection reset");
        }
        // t_2 has no companion or task threads, so visiting t_2 writes nothing to the account's single offline copy.
        if (r.method === "GET" && r.path === "/v1/web/chat/companion" && r.query?.shop === "t_2") {
          return { status: 200, body: { current: null, earlier: [] } };
        }
        // While on t_1 initially, probe says 200 (still uncertain); once returning to t_1 after visiting t_2, probe says 404 thread_not_found.
        if (dropped && !t1ReturnProbe && r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          return { status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } };
        }
        return base.send(r);
      },
    };
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear };
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    const { prefs } = renderFrame(transport, offline, { controls: stubControls });

    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await within(side).findByTestId("phone-cloud-chats-pending");
    expect(clear).not.toHaveBeenCalled();

    // Switch to t_2 (which writes nothing to offline copy): t_2 does not show t_1's pending notice or erase t_1's copy.
    await act(async () => {
      await prefs.update({ activeWorkspace: "t_2" });
    });
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chats-pending")).toBeNull());
    expect(clear).not.toHaveBeenCalled();

    // Switch back to t_1: retained uncertainty runs checkThread and erases t_1's copy once 404 thread_not_found confirms gone.
    t1ReturnProbe = true;
    await act(async () => {
      await prefs.update({ activeWorkspace: "t_1" });
    });
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });

  it("does not erase another workspace's offline copy when removing a chat in a workspace whose own reads kept nothing", async () => {
    stubMedia(true);
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Khao Hom", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
        t_2: [{ id: "cht-2", title: "Confirm Friday shift" }],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: (r) => base.send(r),
    };
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const put = vi.fn(async (scope: { workspace: string }) =>
      scope.workspace === "t_2"
        ? { ok: true as const, value: { on: true, bytes: 100 } }
        : { ok: false as const, refusal: "failed" as const },
    );
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put, read: async () => ({ ok: true, value: null }), clear };
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    const prefs = createMemoryPrefsStore();
    await prefs.update({ activeWorkspace: "t_2" });
    renderFrame(transport, offline, { prefs, controls: stubControls });

    // t_2 writes its copy on disk.
    await waitFor(() => expect(put).toHaveBeenCalledWith(expect.objectContaining({ workspace: "t_2" }), expect.anything(), expect.anything(), expect.anything()));
    // Switch to t_1, whose offline puts fail so t_2's copy remains the one on disk.
    await act(async () => {
      await prefs.update({ activeWorkspace: "t_1" });
    });
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    expect(within(rows[0]!).getByText("Restock jasmine rice")).toBeTruthy();

    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // Wait a tick for async settle: t_2's copy must NOT be erased!
    await act(async () => {
      await Promise.resolve();
    });
    expect(clear).not.toHaveBeenCalled();
  });

  it("hides the removal sheet and its private title immediately on the signed-out render before cached workspaces clear", async () => {
    stubMedia(true);
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Private payroll discussion" }] },
    });
    let signOutNow = false;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (signOutNow && r.method === "POST" && r.path === "/v1/web/shops") {
          return { status: 401, body: { error: "signed_out", emailSignIn: true } };
        }
        // Trigger a session check via step 2 returning 401 session_ended.
        if (r.path === "/v1/web/chat/threads/removal/decision") {
          signOutNow = true;
          return { status: 401, body: { error: "session_ended" } };
        }
        return base.send(r);
      },
    };
    renderFrame(transport);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Private payroll discussion/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    const confirmBtn = await screen.findByTestId("phone-remove-confirm");

    // Clicking confirm triggers step 2 401 -> ended() -> POST /v1/web/shops 401 -> sessionOver render!
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(screen.queryByText(/Private payroll discussion/)).toBeNull();
  });
});
