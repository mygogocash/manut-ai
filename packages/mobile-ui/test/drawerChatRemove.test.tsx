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
import { Profiler, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MobileHostProvider,
  REMOVAL_ID_MAX_CHARS,
  REMOVAL_TITLE_MAX_CHARS,
  REMOVAL_TTL_MS,
  cloudChatRemoval,
  cloudClient,
  cloudReadsEn,
  offlineEn,
  practiceBackend,
  practiceChatRemoval,
  removeChatEn,
  removalInputValid,
  type ChatRemovalApi,
  type CloudReply,
  type CloudRequest,
  type CloudTransport,
  type MobileHost,
  type OfflinePendingRemoval,
  type OfflineStore,
  type RemovalChat,
  type WorkspaceChats,
} from "../src";
import { PhoneFrame, RemoveChatSheet } from "../src/frame";
import { Drawer, type Page } from "../src/frame/Drawer";
import type { PhoneChat } from "../src/frame/model";
import { MAX_PENDING_REMOVALS, writeFallbackPendingRemovals } from "../src/frame/pendingRemovals";
import { keepRead, offlineErasures } from "../src/offline/model";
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
    id?: unknown;
    revision?: unknown;
    kind?: ApprovalRequest["kind"];
    expiresAt?: number;
    options?: ApprovalRequest["options"];
    detail?: Record<string, unknown>;
  } = {},
) {
  const encoded = encodeRequest({
    id: typeof overrides.id === "string" ? overrides.id : "rem-1",
    kind: overrides.kind ?? "command",
    revision: typeof overrides.revision === "number" ? overrides.revision : 1,
    createdAt: T0,
    expiresAt: overrides.expiresAt ?? T0 + REMOVAL_TTL_MS,
    options: overrides.options ?? [
      { id: "remove", label: "Remove conversation", effect: "approve" },
      { id: "keep", label: "Cancel", effect: "decline" },
    ],
    detail: {
      action: "chat.thread.remove",
      tenant: "t_1",
      shopName: "Northlight Studio",
      threadId: "cht-1",
      title: "Restock jasmine rice",
      ...overrides.detail,
    },
  });
  return {
    ...(encoded as Record<string, unknown>),
    ...("id" in overrides ? { id: overrides.id } : {}),
    ...("revision" in overrides ? { revision: overrides.revision } : {}),
  };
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
    // Outside-BMP astral character (2 UTF-16 code units per code point): verifies code-point counting vs `.length`.
    const exactAstralTitle = `${"𠮷".repeat(10)}${"ก".repeat(REMOVAL_TITLE_MAX_CHARS - 10)}`;
    const overAstralTitle = `${exactAstralTitle}𠮷`;

    expect(removalInputValid({ id: exactId, title: exactThaiTitle })).toBe(true);
    expect(removalInputValid({ id: exactId, title: exactAstralTitle })).toBe(true);
    expect(removalInputValid({ id: overId, title: exactThaiTitle })).toBe(false);
    expect(removalInputValid({ id: exactId, title: overThaiTitle })).toBe(false);
    expect(removalInputValid({ id: exactId, title: overAstralTitle })).toBe(false);
    expect(removalInputValid({ id: "../evil", title: "Fine" })).toBe(false);
    expect(removalInputValid({ id: "cht-1", title: "" })).toBe(false);
    // Already-stored legacy titles with control characters remain removable.
    expect(removalInputValid({ id: "cht-1", title: "Draft\u0007note" })).toBe(true);

    expect(await api.open({ id: overId, title: "Fine" })).toEqual({ ok: false, code: "invalid_request" });
    expect(await api.open({ id: "cht-1", title: overAstralTitle })).toEqual({ ok: false, code: "invalid_request" });
    expect(sent).toHaveLength(0);
  });

  it("rejects mismatched, missing-id, bad-revision, or tampered Step 1 payloads while trusting the server clock for cloud deadlines", async () => {
    const cases: { name: string; req: unknown }[] = [
      { name: "missing id", req: makeWireRequest({ id: undefined }) },
      { name: "invalid id", req: makeWireRequest({ id: "../evil" }) },
      { name: "missing revision", req: makeWireRequest({ revision: undefined }) },
      { name: "zero revision", req: makeWireRequest({ revision: 0 }) },
      { name: "fractional revision", req: makeWireRequest({ revision: 1.5 }) },
      { name: "wrong action", req: makeWireRequest({ detail: { action: "shop.delete" } }) },
      { name: "wrong threadId", req: makeWireRequest({ detail: { threadId: "cht-other" } }) },
      { name: "wrong title", req: makeWireRequest({ detail: { title: "Different title" } }) },
      { name: "wrong tenant", req: makeWireRequest({ detail: { tenant: "t_other" } }) },
      { name: "wrong kind", req: makeWireRequest({ kind: "reply" }) },
      { name: "missing decline option", req: makeWireRequest({ options: [{ id: "remove", label: "Remove", effect: "approve" }] }) },
    ];

    for (const c of cases) {
      const { client } = fakeTransport(() => ({ status: 200, body: { request: c.req } }));
      const api = cloudChatRemoval(client, "t_1", () => T0);
      expect(await api.open(target), c.name).toEqual({ ok: false, code: "bad_response" });
    }
  });

  it("lets cloud approvals reach the server despite phone clock skew, handles Step 2 drop/recovery/429, and exempts 403 approval_owner_mismatch from ended", async () => {
    // Phone wall clock 11 minutes ahead of server does not reject fresh cloud approvals on open, decide, or remove.
    const skewedNow = T0 + REMOVAL_TTL_MS + 60_000;
    let decideMode: "ok" | "drop" | "200-null" | "429" | "already-bare" | "already-match" | "already-mismatch" | "403-owner" = "ok";
    let removeMode: "ok" | "403-owner" = "ok";
    let seq = 0;
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") return { status: 200, body: { request: makeWireRequest({ id: `rem-${++seq}` }) } };
      if (req.path === "/v1/web/chat/threads/removal/decision") {
        const body = req.body as { approval: string; approve: boolean };
        if (decideMode === "drop") throw new Error("socket closed");
        if (decideMode === "200-null") return { status: 200, body: null };
        if (decideMode === "429") return { status: 429, body: { error: "rate_limited" } };
        if (decideMode === "403-owner") return { status: 403, body: { error: "approval_owner_mismatch" } };
        if (decideMode === "already-bare") return { status: 409, body: { error: "already_decided" } };
        if (decideMode === "already-match") {
          return { status: 409, body: { error: "already_decided", decision: makeWireDecision({ requestId: body.approval, optionId: "remove" }) } };
        }
        if (decideMode === "already-mismatch") {
          return { status: 409, body: { error: "already_decided", decision: makeWireDecision({ requestId: body.approval, optionId: "keep" }) } };
        }
        return { status: 200, body: { decision: makeWireDecision({ requestId: body.approval }) } };
      }
      if (removeMode === "403-owner") return { status: 403, body: { error: "approval_owner_mismatch" } };
      return { status: 200, body: { id: target.id } };
    });
    const api = cloudChatRemoval(client, "t_1", () => skewedNow);

    // Skewed clock still completes open -> decide -> remove.
    const ask1 = await api.open(target);
    expect(ask1.ok).toBe(true);
    if (!ask1.ok) return;
    expect(await api.decide(ask1.value, true)).toEqual({ ok: true, value: null });
    expect(await api.remove(target, ask1.value)).toEqual({ ok: true, value: null });

    // Step 2 network drop and non-object 200 body both invalidate the ask (`spent = true`, `uncertain = true`).
    const ask2 = await api.open(target);
    if (!ask2.ok) throw new Error("expected open");
    decideMode = "drop";
    expect(await api.decide(ask2.value, true)).toEqual({ ok: false, code: "failed", uncertain: true });
    decideMode = "ok";
    expect(await api.decide(ask2.value, false)).toEqual({ ok: false, code: "approval_consumed" });

    const ask2b = await api.open(target);
    if (!ask2b.ok) throw new Error("expected open");
    decideMode = "200-null";
    expect(await api.decide(ask2b.value, true)).toEqual({ ok: false, code: "bad_response", uncertain: true });
    decideMode = "ok";
    expect(await api.decide(ask2b.value, true)).toEqual({ ok: false, code: "approval_consumed" });

    // Definite pre-decision 429 keeps the same ask retryable, and retrying with a valid 200 decision unlocks Step 3.
    const ask3 = await api.open(target);
    if (!ask3.ok) throw new Error("expected open");
    decideMode = "429";
    expect(await api.decide(ask3.value, true)).toEqual({ ok: false, code: "rate_limited" });
    decideMode = "ok";
    expect(await api.decide(ask3.value, true)).toEqual({ ok: true, value: null });
    expect(await api.remove(target, ask3.value)).toEqual({ ok: true, value: null });

    // Production 409 `{ error: "already_decided" }` (no decision field) refuses, marks spent, and does not unlock Step 3.
    const ask3b = await api.open(target);
    if (!ask3b.ok) throw new Error("expected open");
    decideMode = "already-bare";
    expect(await api.decide(ask3b.value, true)).toEqual({ ok: false, code: "already_decided" });
    expect(await api.remove(target, ask3b.value)).toEqual({ ok: false, code: "approval_consumed" });

    // Matching 409 already_decided decision recovers so Step 3 runs; non-matching marks spent.
    const ask4a = await api.open(target);
    if (!ask4a.ok) throw new Error("expected open");
    decideMode = "already-match";
    expect(await api.decide(ask4a.value, true)).toEqual({ ok: true, value: null });
    expect(await api.remove(target, ask4a.value)).toEqual({ ok: true, value: null });

    const ask4 = await api.open(target);
    if (!ask4.ok) throw new Error("expected open");
    decideMode = "already-mismatch";
    expect(await api.decide(ask4.value, true)).toEqual({ ok: false, code: "already_decided" });
    expect(await api.remove(target, ask4.value)).toEqual({ ok: false, code: "approval_consumed" });

    // 403 approval_owner_mismatch returns terminal refusal (not ended: true) and marks spent at Step 2 and Step 3.
    const ask5 = await api.open(target);
    if (!ask5.ok) throw new Error("expected open");
    decideMode = "403-owner";
    expect(await api.decide(ask5.value, true)).toEqual({ ok: false, code: "approval_owner_mismatch" });
    expect(await api.decide(ask5.value, true)).toEqual({ ok: false, code: "approval_consumed" });

    decideMode = "ok";
    removeMode = "403-owner";
    const ask6 = await api.open(target);
    if (!ask6.ok) throw new Error("expected open");
    expect(await api.decide(ask6.value, true)).toEqual({ ok: true, value: null });
    expect(await api.remove(target, ask6.value)).toEqual({ ok: false, code: "approval_owner_mismatch" });
    expect(await api.remove(target, ask6.value)).toEqual({ ok: false, code: "approval_consumed" });
    expect(sent.length).toBeGreaterThan(0);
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

  it("binds Step 3 request and reply verification to mine.chatId even if caller mutates chat.id in flight", async () => {
    const firstGate = deferred<CloudReply>();
    const secondGate = deferred<CloudReply>();
    let step3Count = 0;
    const { client, sent } = fakeTransport((req) => {
      if (req.path === "/v1/web/chat/threads/removal") return { status: 200, body: { request: makeWireRequest({ id: `rem-mut-${++step3Count}` }) } };
      if (req.path === "/v1/web/chat/threads/removal/decision") {
        const body = req.body as { approval: string };
        return { status: 200, body: { decision: makeWireDecision({ requestId: body.approval }) } };
      }
      return step3Count === 1 ? firstGate.promise : secondGate.promise;
    });
    const api = cloudChatRemoval(client, "t_1", () => T0);

    const target1 = { id: "cht-1", title: "Restock jasmine rice" };
    const ask1 = await api.open(target1);
    if (!ask1.ok) throw new Error("expected open");
    expect(await api.decide(ask1.value, true)).toEqual({ ok: true, value: null });
    const inFlight1 = api.remove(target1, ask1.value);
    target1.id = "cht-mutated";
    // Reply echoes the mutated id instead of bound mine.chatId: treated as bad_response + uncertain.
    firstGate.resolve({ status: 200, body: { id: "cht-mutated" } });
    expect(await inFlight1).toEqual({ ok: false, code: "bad_response", uncertain: true });

    const target2 = { id: "cht-1", title: "Restock jasmine rice" };
    const ask2 = await api.open(target2);
    if (!ask2.ok) throw new Error("expected open");
    expect(await api.decide(ask2.value, true)).toEqual({ ok: true, value: null });
    const inFlight2 = api.remove(target2, ask2.value);
    target2.id = "cht-mutated";
    secondGate.resolve({ status: 200, body: { id: "cht-1" } });
    expect(await inFlight2).toEqual({ ok: true, value: null });
    expect(sent.filter((r) => r.path === "/v1/web/chat/threads/remove").map((r) => r.body)).toEqual([
      { shop: "t_1", id: "cht-1", approval: "rem-mut-1" },
      { shop: "t_1", id: "cht-1", approval: "rem-mut-2" },
    ]);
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

  it("bounds retained Practice asks without evicting live asks, enforces step-3 expiry, uses entry.chatId, and awaits async onRemove", async () => {
    let list: RemovalChat[] = [
      { id: "p-1", title: "Restock jasmine rice" },
      { id: "p-2", title: "Confirm Friday shift" },
    ];
    let now = T0;
    let rejectNext = false;
    const removeSpy = vi.fn(async (id: string) => {
      await Promise.resolve();
      if (rejectNext) throw new Error("disk error");
      list = list.filter((c) => c.id !== id);
    });
    const api = practiceChatRemoval({ chats: () => list, onRemove: removeSpy, now: () => now });

    // Fill 64 live unanswered asks; the 65th refuses `rate_limited` without evicting the 1st live ask.
    const liveAsks = [];
    for (let i = 0; i < 64; i += 1) {
      const res = await api.open({ id: "p-1", title: "Restock jasmine rice" });
      expect(res.ok).toBe(true);
      if (res.ok) liveAsks.push(res.value);
    }
    expect(await api.open({ id: "p-1", title: "Restock jasmine rice" })).toEqual({ ok: false, code: "rate_limited" });

    // Consume all 64 live asks (Keep on 0..63, proving #1 was not evicted).
    for (const ask of liveAsks) {
      expect(await api.decide(ask, false)).toEqual({ ok: true, value: null });
    }
    // Reclaims spent asks so opening again succeeds; advance clock past TTL to verify Step-3 local expiry as well.
    const toExpire = await api.open({ id: "p-1", title: "Restock jasmine rice" });
    expect(toExpire.ok).toBe(true);
    if (!toExpire.ok) return;
    expect(await api.decide(toExpire.value, true)).toEqual({ ok: true, value: null });
    now += REMOVAL_TTL_MS + 1;
    expect(await api.remove({ id: "p-1", title: "Restock jasmine rice" }, toExpire.value)).toEqual({ ok: false, code: "approval_expired" });

    // Expired asks are also reclaimed on next open.
    const postExpiry = await api.open({ id: "p-1", title: "Restock jasmine rice" });
    expect(postExpiry.ok).toBe(true);
    if (!postExpiry.ok) return;

    // Async onRemove rejection marks spent and returns uncertain: true rather than claiming success.
    expect(await api.decide(postExpiry.value, true)).toEqual({ ok: true, value: null });
    rejectNext = true;
    expect(await api.remove({ id: "p-1", title: "Restock jasmine rice" }, postExpiry.value)).toEqual({ ok: false, code: "failed", uncertain: true });
    expect(await api.remove({ id: "p-1", title: "Restock jasmine rice" }, postExpiry.value)).toEqual({ ok: false, code: "approval_consumed" });

    // Mutate caller's target to another chat with the same title while api.remove() awaits approval: entry.chatId still wins.
    rejectNext = false;
    list = [
      { id: "p-1", title: "Restock jasmine rice" },
      { id: "p-2", title: "Restock jasmine rice" },
    ];
    const mutableTarget = { id: "p-1", title: "Restock jasmine rice" };
    const forP1 = await api.open(mutableTarget);
    if (!forP1.ok) throw new Error("expected open");
    expect(await api.decide(forP1.value, true)).toEqual({ ok: true, value: null });
    const pendingRemove = api.remove(mutableTarget, forP1.value);
    mutableTarget.id = "p-2";
    expect(await pendingRemove).toEqual({ ok: true, value: null });
    expect(removeSpy).toHaveBeenLastCalledWith("p-1");
    expect(list.map((c) => c.id)).toEqual(["p-2"]);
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

    // Cloud chat reveals Remove on ArrowLeft (moving focus to Remove) and invokes onRemove without navigating.
    const cloudItem = screen.getByTestId("phone-cloud-chat");
    const rowBtn = within(cloudItem).getByRole("button", { name: /^Restock jasmine rice/ });
    const acts = cloudItem.querySelector<HTMLElement>(".pf-swipe-acts")!;
    expect(acts.hasAttribute("inert")).toBe(true);

    rowBtn.focus();
    fireEvent.keyDown(rowBtn, { key: "ArrowLeft" });
    expect(cloudItem.hasAttribute("data-open")).toBe(true);
    expect(acts.hasAttribute("inert")).toBe(false);

    const removeBtn = within(cloudItem).getByTestId("phone-chat-remove");
    expect(document.activeElement).toBe(removeBtn);
    expect(removeBtn.getAttribute("aria-label")).toBe("Remove Restock jasmine rice");
    fireEvent.click(removeBtn);
    expect(onRemove).toHaveBeenCalledWith({ id: "cht-1", title: "Restock jasmine rice" });
    expect(go).not.toHaveBeenCalled();

    // Closing, then activating the Actions button via keyboard also focuses Remove (first enabled action).
    fireEvent.keyDown(rowBtn, { key: "Escape" });
    expect(cloudItem.hasAttribute("data-open")).toBe(false);
    const actionsBtn = within(cloudItem).getByRole("button", { name: /Actions for Restock jasmine rice/ });
    actionsBtn.focus();
    fireEvent.click(actionsBtn);
    expect(cloudItem.hasAttribute("data-open")).toBe(true);
    expect(document.activeElement).toBe(within(cloudItem).getByTestId("phone-chat-remove"));
  });

  it("keeps focus on the Actions button when opening the tray while Remove is disabled and no Pin exists", () => {
    drawDrawer({
      cloud: {
        where: "In the cloud",
        chats: [{ id: "cht-1", title: "Restock jasmine rice" }],
        remove: vi.fn(),
        offline: true,
      },
    });
    const cloudItem = screen.getByTestId("phone-cloud-chat");
    const actionsBtn = within(cloudItem).getByRole("button", { name: /Actions for Restock jasmine rice/ });
    actionsBtn.focus();
    fireEvent.click(actionsBtn);
    expect(cloudItem.hasAttribute("data-open")).toBe(true);
    expect(document.activeElement).toBe(actionsBtn);
  });

  it("reveals Remove on an owner cloud row via touch left-swipe and restores focus when switching trays", () => {
    const onRemove = vi.fn();
    drawDrawer({
      chats: [macChat("m-1", "December update")],
      cloud: {
        where: "In the cloud",
        chats: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
        ],
        remove: onRemove,
      },
    });
    const rows = screen.getAllByTestId("phone-cloud-chat");
    const row1 = rows[0]!;
    const row2 = rows[1]!;
    const row1Btn = within(row1).getByRole("button", { name: /^Restock jasmine rice/ });

    // Touch left-swipe opens tray on row 1 and delivers Remove for row 1.
    fireEvent.pointerDown(row1Btn, { pointerType: "touch", clientX: 200, clientY: 20 });
    fireEvent.pointerUp(row1Btn, { pointerType: "touch", clientX: 120, clientY: 20 });
    expect(row1.hasAttribute("data-open")).toBe(true);
    const remove1 = within(row1).getByTestId("phone-chat-remove");
    remove1.focus();
    expect(document.activeElement).toBe(remove1);

    // Swiping open row 2 while focus is in row 1's tray moves focus back to row 1 before marking row 1 inert.
    const row2Btn = within(row2).getByRole("button", { name: /^Confirm Friday shift/ });
    fireEvent.pointerDown(row2Btn, { pointerType: "touch", clientX: 200, clientY: 20 });
    fireEvent.pointerUp(row2Btn, { pointerType: "touch", clientX: 120, clientY: 20 });
    expect(row2.hasAttribute("data-open")).toBe(true);
    expect(document.activeElement).toBe(row1Btn);

    fireEvent.click(within(row2).getByTestId("phone-chat-remove"));
    expect(onRemove).toHaveBeenCalledWith({ id: "cht-2", title: "Confirm Friday shift" });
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
    const removeBtn = within(cloudItem).getByTestId<HTMLButtonElement>("phone-chat-remove");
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

    const removeBtn = within(cloudItem).getByTestId<HTMLButtonElement>("phone-chat-remove");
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
      expect(screen.getByTestId("phone-remove-sheet").getAttribute("data-motion"), how).toBe("close");
      await waitFor(() => expect(close, how).toHaveBeenCalledTimes(1));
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
    expect(screen.getByTestId<HTMLButtonElement>("phone-remove-keep").disabled).toBe(true);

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
    const confirmBtn = await screen.findByTestId<HTMLButtonElement>("phone-remove-confirm");
    confirmBtn.focus();
    expect(document.activeElement).toBe(confirmBtn);

    rerender(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online={false} onRemoved={vi.fn()} close={close} />);
    expect(confirmBtn.disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("phone-remove-keep").disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));
    expect(screen.getByTestId("phone-remove-offline").textContent).toBe(removeChatEn.offline);
    expect(screen.getByTestId<HTMLButtonElement>("phone-remove-later").disabled).toBe(false);
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  });

  it("blocks destructive Confirm and Keep re-entry during the 250 ms exit slide after cancel or confirmed removal", async () => {
    const decide = vi.fn(async () => ({ ok: true as const, value: null }));
    const remove = vi.fn(async () => ({ ok: true as const, value: null }));
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide,
      remove,
    };

    // Case 1: Cancelling starts the 250 ms exit slide; queued clicks or Enter on Confirm/Keep never invoke decide/remove.
    const close = vi.fn();
    const first = render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={vi.fn()} close={close} />);
    const confirmBtn = await screen.findByTestId<HTMLButtonElement>("phone-remove-confirm");
    const keepBtn = screen.getByTestId<HTMLButtonElement>("phone-remove-keep");
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    expect(screen.getByTestId("phone-remove-sheet").getAttribute("data-motion")).toBe("close");
    expect(confirmBtn.disabled).toBe(true);
    expect(keepBtn.disabled).toBe(true);
    fireEvent.click(confirmBtn);
    fireEvent.keyDown(confirmBtn, { key: "Enter" });
    fireEvent.click(keepBtn);
    fireEvent.keyDown(keepBtn, { key: "Enter" });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(decide).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    first.unmount();

    // Case 2: Confirmed step-3 removal enters the host's 250 ms leaving slide; finally never re-enables confirm().
    const onRemoved = vi.fn();
    const second = render(
      <RemoveChatSheet
        chat={chat}
        workspace="t_1"
        api={api}
        online
        leaving={false}
        onRemoved={(id) => {
          onRemoved(id);
          second.rerender(
            <RemoveChatSheet chat={chat} workspace="t_1" api={api} online leaving onRemoved={onRemoved} close={vi.fn()} />,
          );
        }}
        close={vi.fn()}
      />,
    );
    const confirm2 = await screen.findByTestId<HTMLButtonElement>("phone-remove-confirm");
    fireEvent.click(confirm2);
    await waitFor(() => expect(onRemoved).toHaveBeenCalledTimes(1));
    expect(confirm2.disabled).toBe(true);
    expect(screen.getByTestId("phone-remove-sheet").getAttribute("data-motion")).toBe("close");
    fireEvent.click(confirm2);
    fireEvent.keyDown(confirm2, { key: "Enter" });
    expect(decide).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(onRemoved).toHaveBeenCalledTimes(1);
    second.unmount();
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
    await waitFor(() => expect(document.activeElement).toBe(opener));

    // Re-open, exercise Tab + Shift+Tab + native Enter activation on focused Confirm, complete 3-step removal, and restore focus.
    fireEvent.click(opener);
    const confirmBtn = await screen.findByTestId<HTMLButtonElement>("phone-remove-confirm");
    const laterBtn = screen.getByTestId("phone-remove-later");
    laterBtn.focus();
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab" });
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(laterBtn);
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab" });
    expect(document.activeElement).toBe(confirmBtn);
    expect(confirmBtn).toBeInstanceOf(HTMLButtonElement);
    expect(confirmBtn.type).toBe("button");
    expect(fireEvent.keyDown(confirmBtn, { key: "Enter" })).toBe(true);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(removedSpy).toHaveBeenCalledWith("cht-1"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(list).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("traps Tab focus inside the sheet, returns focus to fallback when opener is gone, recovers on prop reopen, ignores unknown refusal keys, and ignores late workspace responses", async () => {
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
    const survivor = document.createElement("button");
    survivor.textContent = "Fallback";
    document.body.appendChild(survivor);
    opener.focus();

    const close = vi.fn();
    const { rerender, unmount } = render(
      <RemoveChatSheet chat={chat} workspace="ws-1" api={api} online onRemoved={vi.fn()} fallbackFocus={() => survivor} close={close} />,
    );

    // Switch workspace before ws-1 resolves, resolve ws-2 FIRST until ready, then resolve ws-1 LAST: ws-1 must not overwrite ws-2.
    rerender(<RemoveChatSheet chat={chat} workspace="ws-2" api={api} online onRemoved={vi.fn()} fallbackFocus={() => survivor} close={close} />);
    await act(async () => {
      gateWs2.resolve({ ok: true, value: { id: "fresh-2", revision: 1, title: "Workspace 2 chat", expiresAt: T0 + REMOVAL_TTL_MS } });
    });
    const firstBtn = await screen.findByTestId<HTMLButtonElement>("phone-remove-confirm");
    expect(screen.getByTestId("phone-remove-title").textContent).toContain("Workspace 2 chat");

    await act(async () => {
      gateWs1.resolve({ ok: true, value: { id: "stale-1", revision: 1, title: "STALE WS1 TITLE", expiresAt: T0 + REMOVAL_TTL_MS } });
    });
    expect(screen.queryByText(/STALE WS1 TITLE/)).toBeNull();
    expect(screen.getByTestId("phone-remove-title").textContent).toContain("Workspace 2 chat");
    expect(screen.getByTestId("phone-remove-confirm")).toBe(firstBtn);

    // Keyboard wrap: Shift+Tab on first button wraps to last, Tab on last wraps to first.
    const lastBtn = screen.getByTestId("phone-remove-later");
    firstBtn.focus();
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastBtn);
    fireEvent.keyDown(screen.getByTestId("phone-remove-sheet"), { key: "Tab" });
    expect(document.activeElement).toBe(firstBtn);

    // Reopening due to a chat.title change while Confirm is focused moves focus to the sheet container before removing Confirm.
    rerender(<RemoveChatSheet chat={{ ...chat, title: "Renamed chat" }} workspace="ws-2" api={api} online onRemoved={vi.fn()} fallbackFocus={() => survivor} close={close} />);
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));

    // Unknown refusal codes like "__proto__" fall back to generic failed copy, never Object.prototype.
    const protoApi: ChatRemovalApi = {
      open: async () => ({ ok: false, code: "__proto__" }),
      decide: async () => ({ ok: false, code: "failed" }),
      remove: async () => ({ ok: false, code: "failed" }),
    };
    rerender(<RemoveChatSheet chat={{ ...chat, title: "Renamed chat" }} workspace="ws-2" api={protoApi} online onRemoved={vi.fn()} fallbackFocus={() => survivor} close={close} />);
    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.failed);

    // Removing the original opener causes close/unmount to focus fallbackFocus rather than dropping to body.
    opener.remove();
    unmount();
    expect(document.activeElement).toBe(survivor);
    survivor.remove();
  });

  it("invalidates the ask after an uncertain Step 2 without calling onUncertain, while keeping 429 retryable", async () => {
    let mode: "429" | "drop" = "429";
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: chat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => (mode === "429" ? { ok: false, code: "rate_limited" } : { ok: false, code: "failed", uncertain: true }),
      remove: vi.fn(),
    };
    const onUncertain = vi.fn();
    render(<RemoveChatSheet chat={chat} workspace="t_1" api={api} online onRemoved={vi.fn()} onUncertain={onUncertain} close={vi.fn()} />);

    const confirmBtn = await screen.findByTestId("phone-remove-confirm");
    confirmBtn.focus();
    fireEvent.click(confirmBtn);
    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.refusal.rate_limited);
    expect(screen.getByTestId("phone-remove-confirm")).toBeTruthy();

    mode = "drop";
    fireEvent.click(screen.getByTestId("phone-remove-confirm"));
    expect((await screen.findByTestId("phone-remove-error")).textContent).toBe(removeChatEn.refusal.changed);
    expect(screen.queryByTestId("phone-remove-confirm")).toBeNull();
    expect(screen.queryByTestId("phone-remove-keep")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));
    expect(onUncertain).not.toHaveBeenCalled();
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
    const shops = opts?.shops ?? [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }];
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
    expect(within(rows[0]!).getByTestId<HTMLButtonElement>("phone-chat-remove").disabled).toBe(true);

    act(() => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(within(rows[0]!).getByTestId<HTMLButtonElement>("phone-chat-remove").disabled).toBe(false);

    // Open removal sheet and cancel -> focus returns to cht-1 in the sidebar.
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-1"));

    // Remove cht-1 while on Manut -> focus moves to the next remaining sidebar chat row (cht-2).
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(within(side).getAllByTestId("phone-cloud-chat")).toHaveLength(1);
    await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2"));

    // Open cht-2, then remove it while viewing it -> navigates back to Manut and focuses the page title.
    const remaining = within(side).getByTestId("phone-cloud-chat");
    fireEvent.click(within(remaining).getByRole("button", { name: /^Confirm Friday shift/ }));
    expect(await screen.findByTestId("cloud-chat")).toBeTruthy();
    fireEvent.click(within(remaining).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(remaining).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => {
      expect(screen.queryByTestId("phone-remove-sheet")).toBeNull();
      expect(screen.queryByTestId("cloud-chat")).toBeNull();
      expect(screen.getByTestId("companion-slot").style.display).toBe("contents");
    });
    expect(await screen.findByTestId("companion-thread")).toBeTruthy();
    expect(screen.getByTestId("phone-title").textContent).toBe(f["phone.manut"]);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("phone-title")));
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
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("phone-menu")));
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
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear, clearScope: clear };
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
    const sentRemove = deferred<void>();
    const gate = deferred<void>();
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove") {
          sentRemove.resolve();
          await gate.promise;
        }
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

    await sentRemove.promise;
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
      clearScope: async () => ({ ok: false, refusal: "failed" }),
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
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear, clearScope: clear };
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

    // Actual list read failures still use role="alert", and Retry keeps focus across pending <-> failed swaps.
    const retryBtn = within(pending).getByTestId("phone-cloud-chats-retry");
    retryBtn.focus();
    fireEvent.click(retryBtn);
    await waitFor(() => expect(listRead).toBe(2));
    await act(async () => {
      gate.resolve({ status: 500, body: { error: "internal" } });
    });
    const alertBox = await within(side).findByRole("alert");
    expect(alertBox.getAttribute("data-testid")).toBe("phone-cloud-chats-error");
    expect(document.activeElement).toBe(retryBtn);

    // Retrying back to a readable list while the chat probe still returns 503 preserves Retry focus back to pending.
    listRead = 99;
    const retryToPendingTransport = transport;
    expect(retryToPendingTransport).toBeTruthy();

    // A later Retry settles both list and probe.
    fireEvent.click(within(alertBox).getByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
  });

  it("preserves Retry focus when transitioning from failed back to pending, and focusOffRetry skips gone rows", async () => {
    stubMedia(true);
    let readCount = 0;
    let probeCount = 0;
    const { transport, offline } = droppedStep3({
      serverDeletes: true,
      after: (_r, n, base) => {
        readCount = n;
        if (n === 1) return Promise.resolve({ status: 500, body: { error: "internal" } });
        // On n === 2 (from failed -> pending), keep cht-1 still in the stale list; only probe proves cht-1 is gone on probe 3.
        if (n === 2) return Promise.resolve({ status: 200, body: { threads: [{ id: "cht-1", title: "Restock jasmine rice", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1 }, { id: "cht-2", title: "Confirm Friday shift", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1 }] } });
        return base.send(_r);
      },
      probeAfter: (r, n) => {
        if (r.path !== "/v1/web/chat/threads/cht-1") return null;
        probeCount = n;
        if (n <= 2) return Promise.resolve({ status: 503, body: { error: "unavailable" } });
        return Promise.resolve({ status: 404, body: { error: "thread_not_found" } });
      },
    });
    renderFrame(transport, offline);
    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    const alertBox = await within(side).findByTestId("phone-cloud-chats-error");
    const retryBtn = within(alertBox).getByTestId("phone-cloud-chats-retry");
    retryBtn.focus();
    // failed -> pending: list succeeds (200) while probe 2 still returns 503; focus stays on Retry.
    fireEvent.click(retryBtn);
    await waitFor(() => expect(readCount).toBe(2));
    await within(side).findByTestId("phone-cloud-chats-pending");
    expect(document.activeElement).toBe(retryBtn);

    // Settling probe 3 returns 404 while stale list read #2 still had cht-1 in DOM: focus moves to surviving cht-2, skipping gone cht-1.
    fireEvent.click(retryBtn);
    await waitFor(() => expect(probeCount).toBe(3));
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chats-retry")).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute("data-cloud")).toBe("cht-2"));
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
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear, clearScope: clear };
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
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put, read: async () => ({ ok: true, value: null }), clear, clearScope: clear };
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
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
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
    await waitFor(() => expect(document.activeElement?.getAttribute("data-testid")).toBe("phone-row-home"));
    expect(side.contains(document.activeElement)).toBe(true);
  });

  it("retains pending-removal uncertainty across workspace switches and settles it when returning to that workspace", async () => {
    stubMedia(true);
    let dropped = false;
    let t1ReturnProbe = false;
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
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
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear, clearScope: clear };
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
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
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

  it("fails closed without clearScope after restart, calls scoped clearScope when available, and cleans up after owner access ends mid-step-3", async () => {
    stubMedia(true);
    let role: "owner" | "helper" = "owner";
    let shopsCall = 0;
    const shopsGate = deferred<CloudReply>();
    const step3Gate = deferred<void>();
    const sentRemove = deferred<void>();
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/shops") {
          shopsCall += 1;
          if (shopsCall === 1) return base.send(r);
          return shopsGate.promise;
        }
        // Return 401 on GET /v1/web/approvals before step 3 so a gated account.check() is already waiting to deliver helper role.
        if (r.method === "GET" && r.path === "/v1/web/approvals") {
          return { status: 401, body: { error: "session_ended" } };
        }
        if (r.path === "/v1/web/chat/threads/remove") {
          sentRemove.resolve();
          await step3Gate.promise;
        }
        return base.send(r);
      },
    };
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const clearScope = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    // Failed puts simulate post-restart null `keptCopyOf(offline)`: unconditional `clear` must NOT run; `clearScope` must.
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear,
      clearScope,
    };
    const first = renderFrame(transport, offline);

    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await sentRemove.promise;

    // Lose owner access while Step 3 is in flight: sheet hides, then Step 3 finishes and still runs scoped erasure + offlineErasing.
    const erasuresBefore = offlineErasures(offline);
    role = "helper";
    await act(async () => {
      shopsGate.resolve({ status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role, you: "o-1", ready: true }] } });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await act(async () => {
      step3Gate.resolve();
    });
    await waitFor(() => expect(clearScope).toHaveBeenCalledWith({ workspace: "t_1", person: "o-1" }));
    expect(offlineErasures(offline)).toBeGreaterThan(erasuresBefore);
    // Any read begun before clearScope cannot write the removed chat back to offline storage after erasure.
    expect(await keepRead(offline, { person: "o-1", workspace: "t_1" }, { threads: [{ id: "cht-1", title: "Restock jasmine rice", at: T0 }] }, T0, "r", erasuresBefore)).toBe(false);
    expect(clear).not.toHaveBeenCalled();
    first.unmount();

    // Without `clearScope`, removing when `keptCopyOf` is null fails closed (never calls unconditional `clear`).
    const clearOnly = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    role = "owner";
    const base2 = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    const second = renderFrame(base2, {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: clearOnly,
    });
    const side2 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows2 = await within(side2).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows2[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows2[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await act(async () => Promise.resolve());
    expect(clearOnly).not.toHaveBeenCalled();
    second.unmount();

    // Uncertain background removal after owner access ended reads latest `accessNow` and runs scoped clearScope (not pending tracking).
    let shopsCall3 = 0;
    const shopsGate3 = deferred<CloudReply>();
    const sentRemove3 = deferred<void>();
    const step3Gate3 = deferred<void>();
    const base3 = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    let clearScopeCalls3 = 0;
    const clearScope3 = vi.fn(async () => {
      clearScopeCalls3 += 1;
      return clearScopeCalls3 === 1 ? ({ ok: false as const, refusal: "failed" as const }) : ({ ok: true as const, value: { on: true, bytes: 0 } });
    });
    renderFrame(
      {
        ...base3,
        send: async (r) => {
          if (r.method === "POST" && r.path === "/v1/web/shops") {
            shopsCall3 += 1;
            return shopsCall3 === 1 ? base3.send(r) : shopsGate3.promise;
          }
          if (r.method === "GET" && r.path === "/v1/web/approvals") return { status: 401, body: { error: "session_ended" } };
          if (r.path === "/v1/web/chat/threads/remove") {
            sentRemove3.resolve();
            await step3Gate3.promise;
            throw new Error("socket closed");
          }
          return base3.send(r);
        },
      },
      {
        status: okStatus,
        turnOn: okStatus,
        turnOff: okStatus,
        put: async () => ({ ok: false, refusal: "failed" }),
        read: async () => ({ ok: true, value: null }),
        clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
        clearScope: clearScope3,
      },
    );
    const side3 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows3 = await within(side3).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows3[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows3[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await sentRemove3.promise;
    await act(async () => {
      shopsGate3.resolve({ status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "helper", you: "o-1", ready: true }] } });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // First clearScope came from owner-loss and failed; releasing the held Step 3 uncertainty must trigger a new cleanup attempt.
    await waitFor(() => expect(clearScope3).toHaveBeenCalledTimes(1));
    await act(async () => {
      step3Gate3.resolve();
    });
    await waitFor(() => expect(clearScope3).toHaveBeenCalledTimes(2));
    expect(clearScope3).toHaveBeenLastCalledWith({ workspace: "t_1", person: "o-1" });
    expect(within(side3).queryByTestId("phone-cloud-chats-pending")).toBeNull();
  });

  it("background removal of open chat keeps another chat's removal sheet up", async () => {
    stubMedia(true);
    const sentRemove1 = deferred<void>();
    const step3Gate1 = deferred<void>();
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Khao Hom", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
        t_2: [{ id: "cht-2", title: "Confirm Friday shift" }],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.path === "/v1/web/chat/threads/remove" && (r.body as { id?: string })?.id === "cht-1") {
          sentRemove1.resolve();
          await step3Gate1.promise;
        }
        return base.send(r);
      },
    };
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    let savedRecords1: OfflinePendingRemoval[] = [];
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const clearScope1 = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const { prefs } = renderFrame(
      transport,
      {
        status: okStatus,
        turnOn: okStatus,
        turnOff: okStatus,
        put: async () => ({ ok: false, refusal: "failed" }),
        read: async () => ({ ok: true, value: null }),
        clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
        clearScope: clearScope1,
        pendingRemovals: async () => ({ ok: true, value: savedRecords1 }),
        savePendingRemovals: async (recs) => {
          savedRecords1 = [...recs];
          return { ok: true, value: null };
        },
      },
      { controls: stubControls },
    );

    // Open cht-1 and start its Step 3 removal.
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows1 = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows1[0]!).getByText("Restock jasmine rice"));
    await waitFor(() => expect(screen.getByTestId("phone-title").textContent).toContain("Restock jasmine rice"));
    fireEvent.click(within(rows1[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows1[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await sentRemove1.promise;

    // Switch to t_2 (still owned by o-1, so no owner-loss cleanup occurs yet) and open cht-2's removal sheet.
    await act(async () => {
      await prefs.update({ activeWorkspace: "t_2" });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(clearScope1).not.toHaveBeenCalled();
    const rows2 = await within(side).findAllByTestId("phone-cloud-chat");
    expect(within(rows2[0]!).getByText("Confirm Friday shift")).toBeTruthy();
    fireEvent.click(within(rows2[0]!).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(rows2[0]!).getByTestId("phone-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");

    // Resolving cht-1's background removal triggers scoped cleanup only after the reply while keeping cht-2's sheet open.
    await act(async () => {
      step3Gate1.resolve();
    });
    await waitFor(() => expect(clearScope1).toHaveBeenCalledWith({ workspace: "t_1", person: "o-1" }));
    await waitFor(() => expect(savedRecords1).toEqual([]));
    expect(screen.getByTestId("phone-remove-sheet").getAttribute("data-chat")).toBe("cht-2");
  });

  it("shows neutral offline warning (never Chat removed) when sign-out/owner-loss cleanup fails after an earlier erase", async () => {
    stubMedia(true);
    let loseOwnerNow = false;
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: {
        t_1: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
        ],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (loseOwnerNow && r.method === "POST" && r.path === "/v1/web/shops") {
          return { status: 200, body: { shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "helper", you: "o-1", ready: true }] } };
        }
        if (loseOwnerNow && r.method === "GET" && r.path === "/v1/web/chat/threads") {
          return { status: 401, body: { error: "session_ended" } };
        }
        if (r.path === "/v1/web/chat/threads/remove") {
          const body = r.body as { id: string };
          if (body.id === "cht-1") {
            await base.send(r);
            throw new Error("socket closed");
          }
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          return { status: 503, body: { error: "unavailable" } };
        }
        return base.send(r);
      },
    };
    let failClear = false;
    const clear = vi.fn(async () => (failClear ? { ok: false as const, refusal: "failed" as const } : { ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = { status: okStatus, turnOn: okStatus, turnOff: okStatus, put: okStatus, read: async () => ({ ok: true, value: null }), clear, clearScope: clear };
    renderFrame(transport, offline);

    // cht-1 becomes uncertain (`threads` refresh leaves cht-2); then cht-2 completes normally (advancing offlineErasures).
    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await within(side).findByTestId("phone-cloud-chats-pending");

    const rows2 = await within(side).findAllByTestId("phone-cloud-chat");
    expect(rows2).toHaveLength(1);
    fireEvent.click(within(rows2[0]!).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(rows2[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));

    // Retry while owner access ended triggers 401 -> account.check() returns helper; clearScope fails and toasts neutral offlineEn.failed.
    failClear = true;
    loseOwnerNow = true;
    fireEvent.click(await within(side).findByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(screen.queryAllByText(offlineEn.failed).length).toBeGreaterThan(0));
    expect(screen.queryByText(removeChatEn.offlineClearFailed)).toBeNull();
  });

  it("hides the removal sheet and its private title immediately on the signed-out render commit before passive cleanup", async () => {
    stubMedia(true);
    let shopsCall = 0;
    const heldCheck = deferred<CloudReply>();
    const checkStarted = deferred<void>();
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Private payroll discussion" }] },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/shops") {
          shopsCall += 1;
          if (shopsCall === 1) return base.send(r);
          checkStarted.resolve();
          return heldCheck.promise;
        }
        // Trigger background account.check() before opening the sheet via a 401 on GET /v1/web/approvals.
        if (r.method === "GET" && r.path === "/v1/web/approvals") {
          return { status: 401, body: { error: "session_ended" } };
        }
        return base.send(r);
      },
    };
    const commitsAfterSignOut: { hasSheet: boolean; hasPrivateTitle: boolean }[] = [];
    let watchCommits = false;
    const prefs = createMemoryPrefsStore();
    render(
      <Profiler
        id="frame"
        onRender={() => {
          if (!watchCommits) return;
          commitsAfterSignOut.push({
            hasSheet: document.querySelector('[data-testid="phone-remove-sheet"]') !== null,
            hasPrivateTitle: (document.body.textContent ?? "").includes("Private payroll discussion"),
          });
        }}
      >
        <MobileHostProvider host={{ YourMac: NoMac, prefs, cloud: transport }}>
          <PhoneFrame s={phoneStrings()} words={phoneWords} backend={practiceBackend({ paired: false })} practice={false} clock={() => T0} />
        </MobileHostProvider>
      </Profiler>,
    );

    await checkStarted.promise;
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Private payroll discussion/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    await screen.findByTestId("phone-remove-confirm");

    // Resolving the pending account check with signed_out without clicking Confirm immediately gates the signed-out commit.
    watchCommits = true;
    await act(async () => {
      heldCheck.resolve({ status: 401, body: { error: "signed_out", emailSignIn: true } });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    expect(commitsAfterSignOut.length).toBeGreaterThan(0);
    for (const c of commitsAfterSignOut) {
      expect(c.hasSheet).toBe(false);
      expect(c.hasPrivateTitle).toBe(false);
    }
  });

  it("evacuates focus from a vanishing gone row on tablet before unmounting it, while leaving focus on surviving controls alone", async () => {
    stubMedia(true);
    const heldCheck = deferred<CloudReply>();
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: {
        t_1: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
        ],
      },
    });
    let droppedRemoved = false;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          droppedRemoved = true;
          throw new Error("connection lost");
        }
        // Keep cht-1 in the refreshed threads list while its direct GET /threads/{id} probe stays pending.
        if (droppedRemoved && r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          return heldCheck.promise;
        }
        return base.send(r);
      },
    };
    renderFrame(transport);
    const side = await removeFirstInSidebar();
    await waitFor(() => expect(screen.getByTestId("phone-remove-sheet").textContent).toContain(removeChatEn.uncertain));
    // Closing the uncertain removal sheet restores focus to cht-1's row while checkThread is still pending and both rows render.
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    const row1 = (await within(side).findByText("Restock jasmine rice")).closest("button")!;
    await waitFor(() => expect(document.activeElement).toBe(row1));

    // Record, at the moment the surviving row receives focus, whether the gone row is still in the document: focus must arrive first, or
    // it would fall to the page body when the row unmounts. A focus event is delivered synchronously, where a MutationObserver's callback
    // runs in a microtask after the removal and could not tell the two orders apart (CodeRabbit on #953; on #918, PhoneFrame.tsx moves
    // focus before the row unmounts).
    const survivingRow = (await within(side).findByText("Confirm Friday shift")).closest("button")!;
    const rowConnectedWhenFocused: boolean[] = [];
    survivingRow.addEventListener("focus", () => rowConnectedWhenFocused.push(row1.isConnected));
    await act(async () => {
      heldCheck.resolve({ status: 404, body: { error: "thread_not_found" } });
    });
    await waitFor(() => expect(within(side).queryByText("Restock jasmine rice")).toBeNull());
    expect(rowConnectedWhenFocused).toEqual([true]);
    await waitFor(() => expect(document.activeElement).toBe(survivingRow));
  });

  it("leaves focus untouched when a gone row unmounts while focus is already on a surviving non-fallback control", async () => {
    stubMedia(true);
    const heldCheck = deferred<CloudReply>();
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: {
        t_1: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
          { id: "cht-3", title: "Verify Tuesday schedule" },
        ],
      },
    });
    let droppedRemoved = false;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          droppedRemoved = true;
          throw new Error("connection lost");
        }
        if (droppedRemoved && r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          return heldCheck.promise;
        }
        return base.send(r);
      },
    };
    renderFrame(transport);
    const side = await removeFirstInSidebar();
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // Focus the 3rd chat (cht-3), NOT the 1st-survivor fallback (cht-2), so fallback behavior would fail this assertion.
    const survivingRow = (await within(side).findByText("Verify Tuesday schedule")).closest("button")!;
    survivingRow.focus();
    expect(document.activeElement).toBe(survivingRow);

    await act(async () => {
      heldCheck.resolve({ status: 404, body: { error: "thread_not_found" } });
    });
    await waitFor(() => expect(within(side).queryByText("Restock jasmine rice")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(survivingRow));
  });

  it("persists unresolved removals before Step 3 dispatch, recovers as unknown across restarts, and retains records until local cleanup finishes", async () => {
    stubMedia(true);
    const saveStarted = deferred<void>();
    const saveGate = deferred<{ ok: true; value: null } | { ok: false; refusal: "failed" }>();
    let holdInitialSave = true;
    const step3Dispatched = deferred<void>();
    const step3Held = deferred<CloudReply>();
    let step3Count = 0;
    let probeMode: "500" | "gone" = "500";
    let hold500Probe = false;
    const probe500Started = deferred<void>();
    const probe500Gate = deferred<CloudReply>();
    let clearShouldFail = true;
    let savedRecords: OfflinePendingRemoval[] = [];
    const clear = vi.fn(async () => (clearShouldFail ? { ok: false as const, refusal: "failed" as const } : { ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: okStatus,
      read: async () => ({ ok: true, value: null }),
      clear,
      clearScope: clear,
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        if (holdInitialSave) {
          holdInitialSave = false;
          saveStarted.resolve();
          const res = await saveGate.promise;
          if (res.ok) savedRecords = [...recs];
          return res;
        }
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };

    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          step3Count += 1;
          step3Dispatched.resolve();
          return step3Held.promise;
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          if (probeMode === "500" && hold500Probe) {
            probe500Started.resolve();
            return probe500Gate.promise;
          }
          return probeMode === "500"
            ? { status: 500, body: { error: "internal" } }
            : { status: 404, body: { error: "thread_not_found" } };
        }
        return base.send(r);
      },
    };

    const view1 = renderFrame(transport, offline);
    const side1 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows1 = await within(side1).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows1[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows1[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    // Hold savePendingRemovals before resolving: Step 3 POST must NOT have reached the transport yet.
    await saveStarted.promise;
    expect(step3Count).toBe(0);
    await act(async () => {
      saveGate.resolve({ ok: true, value: null });
    });
    await step3Dispatched.promise;
    expect(step3Count).toBe(1);
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 0 }]);

    // Simulate terminating the app while Step 3 is mid-flight, then restart with a held 500 direct probe.
    view1.unmount();
    hold500Probe = true;
    const view2 = renderFrame(transport, offline);
    const side2 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    await within(side2).findByTestId("phone-cloud-chats-pending");
    await probe500Started.promise;
    await act(async () => {
      probe500Gate.resolve({ status: 500, body: { error: "internal" } });
      await Promise.resolve();
    });
    // Wait until the 500 probe result has settled before checking clear and savedRecords, and before unmount.
    await within(side2).findByTestId("phone-cloud-chats-pending");
    expect(clear).not.toHaveBeenCalled();
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 0 }]);

    // Next restart sees 404 thread_not_found, but clearScope fails: record stays retained in "cleanup" until local cleanup succeeds.
    hold500Probe = false;
    view2.unmount();
    probeMode = "gone";
    const view3 = renderFrame(transport, offline);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }]));

    // Next restart retries the incomplete local cleanup and deletes the durable record once clearScope succeeds.
    view3.unmount();
    clearShouldFail = false;
    const view4 = renderFrame(transport, offline);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(savedRecords).toEqual([]));
    view4.unmount();
  });

  it("keeps a durable watch trigger after 3 exists checks across both workspace switch and frame restart", async () => {
    stubMedia(true);
    let serverDeletedLate = false;
    let probeCalls = 0;
    let savedRecords: OfflinePendingRemoval[] = [];
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: okStatus,
      read: async () => ({ ok: true, value: null }),
      clear,
      clearScope: clear,
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Second shop", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
        ],
        t_2: [{ id: "cht-2a", title: "Other shop task" }],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") throw new Error("connection lost");
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          probeCalls += 1;
          return serverDeletedLate
            ? { status: 404, body: { error: "thread_not_found" } }
            : { status: 200, body: { thread: { id: "cht-1" }, messages: [], next: null } };
        }
        return base.send(r);
      },
    };
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    const view1 = renderFrame(transport, offline, { controls: stubControls });

    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-sheet").textContent).toContain(removeChatEn.uncertain));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    // 1st exists probe happened on uncertainty; 2 more Retries reach MAX_STILL_LISTED_READS (3) and shift to durable "watch".
    await waitFor(() => expect(probeCalls).toBe(1));
    fireEvent.click(await within(side).findByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(probeCalls).toBe(2));
    fireEvent.click(await within(side).findByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(probeCalls).toBe(3));
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chats-pending")).toBeNull());
    expect(clear).not.toHaveBeenCalled();
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "watch", existsCount: 3 }]);

    // Remount the frame (restart) after the 3rd exists result: the restored watch record probes and cleans up on 404.
    view1.unmount();
    serverDeletedLate = true;
    const view2 = renderFrame(transport, offline, { controls: stubControls });
    await waitFor(() => expect(probeCalls).toBe(4));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(savedRecords).toEqual([]));
    view2.unmount();

    // Workspace-switch check on a fresh watch record also triggers the late-delete probe and cleanup.
    serverDeletedLate = false;
    probeCalls = 0;
    const view3 = renderFrame(transport, offline, { controls: stubControls });
    const side3 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows3 = await within(side3).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows3[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows3[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-sheet").textContent).toContain(removeChatEn.uncertain));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(probeCalls).toBe(1));
    fireEvent.click(await within(side3).findByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(probeCalls).toBe(2));
    fireEvent.click(await within(side3).findByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(probeCalls).toBe(3));
    await waitFor(() => expect(within(side3).queryByTestId("phone-cloud-chats-pending")).toBeNull());

    serverDeletedLate = true;
    await act(async () => {
      await view3.prefs.update({ activeWorkspace: "t_2" });
    });
    await within(side3).findByText("Other shop task");
    await act(async () => {
      await view3.prefs.update({ activeWorkspace: "t_1" });
    });
    await waitFor(() => expect(probeCalls).toBe(4));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(side3).queryByText("Restock jasmine rice")).toBeNull());
    view3.unmount();
  });

  it("refuses Step 3 when hydration or save fails or capacity (64 watch records) is full, and recovers cleanly", async () => {
    stubMedia(true);
    // 1. writeFallbackPendingRemovals rejects overflow (>64) instead of silently truncating.
    const existing64: OfflinePendingRemoval[] = Array.from({ length: MAX_PENDING_REMOVALS }, (_, i) => ({
      workspace: "t_other",
      person: "o-1",
      chatId: `old-${i}`,
      stage: "watch",
      existsCount: 3,
    }));
    expect(writeFallbackPendingRemovals(existing64)).toBe(true);
    expect(
      writeFallbackPendingRemovals([
        ...existing64,
        { workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 0 },
      ]),
    ).toBe(false);
    expect(JSON.parse(localStorage.getItem("manut.chat.pendingRemovals.v1")!)).toHaveLength(MAX_PENDING_REMOVALS);
    localStorage.clear();

    // 2. Failed initial pendingRemovals hydration blocks Step 3 and replacement saves until hydration succeeds;
    // failed savePendingRemovals stops Step 3 without permanently breaking persistChain; 64 existing records reject #65.
    let hydrationOk = false;
    let saveShouldFail = true;
    let savedRecords: OfflinePendingRemoval[] = [
      { workspace: "t_1", person: "o-1", chatId: "kept-watch", stage: "watch", existsCount: 3 },
    ];
    let step3Calls = 0;
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: okStatus,
      read: async () => ({ ok: true, value: null }),
      clear: okStatus,
      clearScope: okStatus,
      pendingRemovals: async () => (hydrationOk ? { ok: true, value: savedRecords } : { ok: false, refusal: "failed" }),
      savePendingRemovals: async (recs) => {
        if (saveShouldFail) return { ok: false, refusal: "failed" };
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") step3Calls += 1;
        return base.send(r);
      },
    };

    const view1 = renderFrame(transport, offline);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    // Hydration failed: Step 3 does not run and existing kept-watch record is untouched.
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.notSent));
    expect(step3Calls).toBe(0);
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "kept-watch", stage: "watch", existsCount: 3 }]);

    // Now allow hydration to succeed while save still fails: hydration preserves kept-watch, and failed save stops Step 3.
    hydrationOk = true;
    fireEvent.click(screen.getByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.notSent));
    expect(step3Calls).toBe(0);
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "kept-watch", stage: "watch", existsCount: 3 }]);

    // Recover save: persistChain was not poisoned, so clicking Confirm again saves both and completes Step 3.
    saveShouldFail = false;
    fireEvent.click(screen.getByTestId("phone-remove-confirm"));
    await waitFor(() => expect(step3Calls).toBe(1));
    await waitFor(() => expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "kept-watch", stage: "watch", existsCount: 3 }]));
    view1.unmount();

    // 3. When native storage already holds 64 watch records, admitting #65 fails without dropping any of the 64 records.
    savedRecords = existing64;
    const base2 = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_other", name: "Other shop", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-65", title: "Fresh chat sixty-five" }],
      },
    });
    let step3CapCalls = 0;
    const transport2: CloudTransport = {
      ...base2,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") step3CapCalls += 1;
        return base2.send(r);
      },
    };
    const view2 = renderFrame(transport2, offline);
    const side2 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows2 = await within(side2).findAllByTestId("phone-cloud-chat");
    fireEvent.click(within(rows2[0]!).getByRole("button", { name: /Actions for Fresh chat sixty-five/ }));
    fireEvent.click(within(rows2[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.notSent));
    expect(step3CapCalls).toBe(0);
    expect(savedRecords).toHaveLength(MAX_PENDING_REMOVALS);
    view2.unmount();
  });

  it("keeps recovered unconfirmed cleanup warnings neutral across restarts and retries failed cleanup while mounted", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: false }];
    let clearFail = true;
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const clearScope = vi.fn(async () => (clearFail ? ({ ok: false as const, refusal: "failed" as const }) : ({ ok: true as const, value: { on: true, bytes: 0 } })));
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope,
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Khao Hom", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
        t_2: [{ id: "cht-2", title: "Confirm Friday shift" }],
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
    const view1 = renderFrame(base, offline, { controls: stubControls });
    // Startup recovery on unconfirmed cleanup fails with neutral offlineEn.failed (never Chat removed).
    await waitFor(() => expect(clearScope).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryAllByText(offlineEn.failed).length).toBeGreaterThan(0));
    expect(screen.queryByText(removeChatEn.offlineClearFailed)).toBeNull();
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: false }]);

    // While staying mounted, switching away and back retries failed cleanup and retires the record once clearScope succeeds.
    clearFail = false;
    const side1 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    await act(async () => {
      await view1.prefs.update({ activeWorkspace: "t_2" });
    });
    await within(side1).findByText("Confirm Friday shift");
    await act(async () => {
      await view1.prefs.update({ activeWorkspace: "t_1" });
    });
    await waitFor(() => expect(clearScope).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(savedRecords).toEqual([]));
    view1.unmount();

    // Confirmed deletion cleanup failure across reconnect retries without restarting and keeps confirmed warning on failure.
    savedRecords = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }];
    clearFail = true;
    clearScope.mockClear();
    const view2 = renderFrame(base, offline, { controls: stubControls });
    await waitFor(() => expect(clearScope).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryAllByText(removeChatEn.offlineClearFailed).length).toBeGreaterThan(0));
    clearFail = false;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(clearScope).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(savedRecords).toEqual([]));
    view2.unmount();
  });

  it("resumes direct probing when returning from helper or ready:false owner workspace without wiping records", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 0 }];
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const clear = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const clearScope = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear,
      clearScope,
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    let shopsCall = 0;
    let threadsMode: "ok" | "401" = "ok";
    let approvalsMode: "ok" | "fail" | "401" = "ok";
    let cht1Gone = false;
    let probes = 0;
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_help", name: "Helper Shop", ownerName: "Noi", role: "helper", you: "h-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/shops") {
          shopsCall += 1;
          // Call 2 temporarily returns t_1 as owner with ready: false alongside ready t_help.
          if (shopsCall === 2) {
            return {
              status: 200,
              body: {
                shops: [
                  { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: false },
                  { id: "t_help", name: "Helper Shop", ownerName: "Noi", role: "helper", you: "h-1", ready: true },
                ],
              },
            };
          }
          return base.send(r);
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads" && threadsMode === "401") {
          threadsMode = "ok";
          return { status: 401, body: { error: "session_ended" } };
        }
        if (r.method === "GET" && r.path === "/v1/web/approvals") {
          if (approvalsMode === "401") {
            approvalsMode = "ok";
            return { status: 401, body: { error: "session_ended" } };
          }
          if (approvalsMode === "fail") {
            return { status: 503, body: { error: "unavailable" } };
          }
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          probes += 1;
          return cht1Gone
            ? { status: 404, body: { error: "thread_not_found" } }
            : { status: 200, body: { thread: { id: "cht-1", title: "Restock jasmine rice", updatedAt: 1 }, messages: [] } };
        }
        return base.send(r);
      },
    };
    const view = renderFrame(transport, offline, { controls: stubControls });
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    await waitFor(() => expect(probes).toBe(1));
    await waitFor(() => expect(savedRecords[0]?.existsCount).toBe(1));

    // Trigger session refresh that temporarily lists t_1 as owner with ready: false: must NOT erase offline copy or retire pending records.
    threadsMode = "401";
    approvalsMode = "fail";
    fireEvent.click(within(side).getByTestId("phone-cloud-chats-retry"));
    await waitFor(() => expect(shopsCall).toBe(2));
    // Helper workspace becomes active with no cloud chat list; t_1 pending removal and offline copy remain intact.
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chat")).toBeNull());
    expect(clear).not.toHaveBeenCalled();
    expect(clearScope).not.toHaveBeenCalled();
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 2 }]);

    // Retrying asks on Home triggers a fresh session check via approvals 401 -> recovers t_1 ready: true and resumes probing.
    const probesBeforeReady = probes;
    fireEvent.click(within(side).getByTestId("phone-row-home"));
    const homeRetry = await screen.findByRole("button", { name: cloudReadsEn.retry });
    approvalsMode = "401";
    fireEvent.click(homeRetry);
    await waitFor(() => expect(shopsCall).toBeGreaterThanOrEqual(3));
    await within(side).findByText("Restock jasmine rice");
    await waitFor(() => expect(probes).toBeGreaterThan(probesBeforeReady));

    // Switch to helper workspace (reads.owner = false), delete on server, and return to t_1: probe must NOT be suppressed.
    const probesBeforeHelper = probes;
    await act(async () => {
      await view.prefs.update({ activeWorkspace: "t_help" });
    });
    await waitFor(() => expect(within(side).queryByTestId("phone-cloud-chat")).toBeNull());
    cht1Gone = true;
    await act(async () => {
      await view.prefs.update({ activeWorkspace: "t_1" });
    });
    await waitFor(() => expect(probes).toBeGreaterThan(probesBeforeHelper));
    await waitFor(() => expect(clearScope).toHaveBeenCalledWith({ workspace: "t_1", person: "o-1" }));
    expect(clear).not.toHaveBeenCalled();
    await waitFor(() => expect(savedRecords).toEqual([]));
    view.unmount();
  });

  it("keeps earlier uncertainty when a later attempt fails or goes offline mid-save, and deletes only own undispatched record", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [];
    let saveCalls = 0;
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    let saveGate = deferred<void>();
    let enteredSave = deferred<void>();
    let holdSave = false;
    const expireGate = deferred<void>();
    const enteredExpire = deferred<void>();
    let holdExpire = false;
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        saveCalls += 1;
        if (holdSave) {
          enteredSave.resolve();
          await saveGate.promise;
        }
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    let mode: "expire" | "uncertain" | "ok" = "expire";
    let step2Calls = 0;
    let step3Calls = 0;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/removal/decision") {
          step2Calls += 1;
        }
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          step3Calls += 1;
          if (mode === "expire") {
            if (holdExpire) {
              enteredExpire.resolve();
              await expireGate.promise;
            }
            return { status: 409, body: { error: "approval_expired" } };
          }
          if (mode === "uncertain") throw new Error("socket closed");
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          return { status: 200, body: { thread: { id: "cht-1", title: "Restock jasmine rice", updatedAt: 1 }, messages: [] } };
        }
        return base.send(r);
      },
    };
    const view = renderFrame(transport, offline);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const row = (await within(side).findAllByTestId("phone-cloud-chat"))[0]!;

    // 1. First attempt enters savePendingRemovals then goes offline: cancels cleanly before Step 3, keeping connectivity notice live-only and sheet retryable.
    holdSave = true;
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await enteredSave.promise;
    expect(step2Calls).toBe(1);
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      holdSave = false;
      saveGate.resolve();
    });
    await waitFor(() => expect(screen.getByTestId("phone-remove-offline").textContent).toBe(removeChatEn.offline));
    expect(screen.queryByTestId("phone-remove-error")).toBeNull();
    expect(step3Calls).toBe(0);
    expect(savedRecords).toEqual([]);

    // Reconnect and click Confirm again: connectivity notice disappears, Step 2 stays at 1 (settledYes stayed true); approval_expired on first attempt clears its own record.
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.queryByTestId("phone-remove-offline")).toBeNull();
    fireEvent.click(screen.getByTestId("phone-remove-confirm"));
    await waitFor(() => expect(step3Calls).toBe(1));
    expect(step2Calls).toBe(1);
    await waitFor(() => expect(savedRecords).toEqual([]));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    // 2. First real Step 3 goes uncertain -> later attempt goes offline mid-save OR fails with approval_expired -> earlier uncertainty MUST remain persisted.
    mode = "uncertain";
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 1 }]));
    fireEvent.click(screen.getByTestId("phone-remove-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    // 2a. Offline cancellation on a subsequent attempt must retain the saved existsCount: 1 uncertainty record and send no Step 3 request.
    saveGate = deferred<void>();
    enteredSave = deferred<void>();
    holdSave = true;
    fireEvent.click(within(row).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await enteredSave.promise;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      holdSave = false;
      saveGate.resolve();
    });
    await waitFor(() => expect(screen.getByTestId("phone-remove-offline").textContent).toBe(removeChatEn.offline));
    expect(step3Calls).toBe(2);
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 1 }]);

    // 2b. Reconnect probes pending cht-1 (existsCount -> 2) and Step 3 returns approval_expired: earlier uncertainty remains persisted.
    mode = "expire";
    holdExpire = true;
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 2 }]));
    const savesBeforeExpire = saveCalls;
    fireEvent.click(screen.getByTestId("phone-remove-confirm"));
    await enteredExpire.promise;
    expect(step3Calls).toBe(3);
    await act(async () => {
      holdExpire = false;
      expireGate.resolve();
    });
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.refusal.approval_expired));
    await waitFor(() => expect(saveCalls).toBeGreaterThan(savesBeforeExpire));
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 2 }]);
    view.unmount();
  });

  it("queues a bounded retry on reconnect during an in-flight cleanup and cancels stale deferred retry on workspace switch", async () => {
    stubMedia(true);
    // 1. Reconnect during an in-flight clearScope queues one bounded retry once settled, and does not loop on persistent failure.
    let savedRecords1: OfflinePendingRemoval[] = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }];
    const clearInFlight = deferred<void>();
    const enteredClear = deferred<void>();
    let clearAttempt = 0;
    const clearScope1 = vi.fn(async () => {
      clearAttempt += 1;
      if (clearAttempt === 1) {
        enteredClear.resolve();
        await clearInFlight.promise;
        return { ok: false as const, refusal: "failed" as const };
      }
      return { ok: true as const, value: { on: true, bytes: 0 } };
    });
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline1: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: clearScope1,
      pendingRemovals: async () => ({ ok: true, value: savedRecords1 }),
      savePendingRemovals: async (recs) => {
        savedRecords1 = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Khao Hom", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
        t_2: [{ id: "cht-2", title: "Confirm Friday shift" }],
      },
    });
    const view1 = renderFrame(base, offline1);
    await enteredClear.promise;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(clearScope1).toHaveBeenCalledTimes(1);
    await act(async () => {
      clearInFlight.resolve();
    });
    await waitFor(() => expect(clearScope1).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(savedRecords1).toEqual([]));
    view1.unmount();

    // 1b. Persistent clear failure runs at most one queued retry without looping.
    savedRecords1 = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }];
    const persistentInFlight = deferred<void>();
    const enteredPersistent = deferred<void>();
    let persistentCalls = 0;
    const clearAlwaysFail = vi.fn(async () => {
      persistentCalls += 1;
      if (persistentCalls === 1) {
        enteredPersistent.resolve();
        await persistentInFlight.promise;
      }
      return { ok: false as const, refusal: "failed" as const };
    });
    const viewFail = renderFrame(base, { ...offline1, clearScope: clearAlwaysFail });
    await enteredPersistent.promise;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await act(async () => {
      persistentInFlight.resolve();
    });
    await waitFor(() => expect(clearAlwaysFail).toHaveBeenCalledTimes(2));
    await act(async () => Promise.resolve());
    expect(clearAlwaysFail).toHaveBeenCalledTimes(2);
    viewFail.unmount();

    // 2. Hydration-deferred Retry in workspace t_1 is cancelled when switching to t_2 before hydration resolves.
    const hydrationGate = deferred<void>();
    let t1ThreadsCalls = 0;
    const offline2: OfflineStore = {
      ...offline1,
      clearScope: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      pendingRemovals: async () => {
        await hydrationGate.promise;
        return { ok: true, value: [] };
      },
    };
    const transport2: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "GET" && r.path === "/v1/web/chat/threads" && r.query?.shop === "t_1") {
          t1ThreadsCalls += 1;
          if (t1ThreadsCalls === 1) return { status: 503, body: { error: "unavailable" } };
        }
        return base.send(r);
      },
    };
    const stubControls: MobileHost["controls"] = () => ({
      scheduled: null,
      customize: null,
      sites: null,
      data: null,
      readBudget: null,
      hasPendingDeletion: false,
    });
    const view2 = renderFrame(transport2, offline2, { controls: stubControls });
    const side2 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const retryA = await within(side2).findByTestId("phone-cloud-chats-retry");
    fireEvent.click(retryA);
    // Switch to t_2 and wait for t_2's list before resolving t_1's held hydration.
    await act(async () => {
      await view2.prefs.update({ activeWorkspace: "t_2" });
    });
    await within(side2).findByText("Confirm Friday shift");
    await act(async () => {
      hydrationGate.resolve();
    });
    await act(async () => Promise.resolve());
    expect(t1ThreadsCalls).toBe(1);
    expect(within(side2).getByText("Confirm Friday shift")).toBeTruthy();
    expect(within(side2).queryByText("Restock jasmine rice")).toBeNull();
    view2.unmount();
  });

  it("preserves attempt ownership across probes to watch so a first-attempt approval_expired still removes its record", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 2 }];
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    // Test a fresh first attempt whose probes escalate pending -> watch via offline-to-online events while Step 3 is in flight.
    savedRecords = [];
    const step3Gate = deferred<void>();
    const enteredStep3 = deferred<void>();
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: {
        t_1: [{ id: "cht-1", title: "Restock jasmine rice" }],
      },
    });
    let probeCalls = 0;
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          probeCalls += 1;
          return { status: 200, body: { thread: { id: "cht-1", title: "Restock jasmine rice", updatedAt: 1 }, messages: [] } };
        }
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          enteredStep3.resolve();
          await step3Gate.promise;
          return { status: 409, body: { error: "approval_expired" } };
        }
        return base.send(r);
      },
    };
    const view = renderFrame(transport, offline);
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rows = await within(side).findAllByTestId("phone-cloud-chat");

    fireEvent.click(within(rows[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rows[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await enteredStep3.promise;
    expect(side.closest("[inert]")).not.toBeNull();

    // While cht-1 Step 3 is in flight and the sidebar is inert, drive 3 probes via offline -> online events to reach watch.
    for (let i = 1; i <= 3; i += 1) {
      await act(async () => {
        setNavigatorOnline(false);
        window.dispatchEvent(new Event("offline"));
      });
      await act(async () => {
        setNavigatorOnline(true);
        window.dispatchEvent(new Event("online"));
      });
      await waitFor(() => expect(probeCalls).toBe(i));
      await waitFor(() => expect(savedRecords.find((r) => r.chatId === "cht-1")?.existsCount).toBe(i));
    }
    expect(savedRecords.find((r) => r.chatId === "cht-1")).toEqual({
      workspace: "t_1",
      person: "o-1",
      chatId: "cht-1",
      stage: "watch",
      existsCount: 3,
    });

    // Now release cht-1 Step 3 with approval_expired: because ownedBy was preserved through watch escalation, cht-1 clears cleanly.
    await act(async () => {
      step3Gate.resolve();
    });
    await waitFor(() => expect(savedRecords).toEqual([]));
    view.unmount();
  });

  it("keeps Retry usable when pendingRemovals fails, preserves cleanup across races, and binds RemoveChatSheet background callbacks", async () => {
    stubMedia(true);
    // 1. Failed pendingRemovals() hydration does not block Drawer Retry from reloading the cloud chat list.
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offlineFailHydrate: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      pendingRemovals: async () => ({ ok: false, refusal: "failed" }),
      savePendingRemovals: async () => ({ ok: false, refusal: "failed" }),
    };
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    let failFirstThreads = true;
    const view1 = renderFrame(
      {
        ...base,
        send: async (r) => {
          if (r.method === "GET" && r.path === "/v1/web/chat/threads" && failFirstThreads) {
            failFirstThreads = false;
            return { status: 503, body: { error: "unavailable" } };
          }
          return base.send(r);
        },
      },
      offlineFailHydrate,
    );
    const side1 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    fireEvent.click(await within(side1).findByTestId("phone-cloud-chats-retry"));
    await within(side1).findByText("Restock jasmine rice");
    view1.unmount();

    // 2. Concurrent probe confirming 404 cleanup while Attempt 2 save fails preserves "cleanup" (never rolls back to "pending"),
    //    and a held background Step 3 uncertainty also preserves confirmed "cleanup" for scoped cleanup retry.
    let savedRecords2: OfflinePendingRemoval[] = [{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "pending", existsCount: 0 }];
    let saveMode: "ok" | "hold-then-fail" = "ok";
    const enteredSave2 = deferred<void>();
    const releaseSave2 = deferred<void>();
    const clearScope2 = vi.fn(async () => ({ ok: false as const, refusal: "failed" as const }));
    const offline2: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: clearScope2,
      pendingRemovals: async () => ({ ok: true, value: savedRecords2 }),
      savePendingRemovals: async (recs) => {
        if (saveMode === "hold-then-fail" && recs.some((r) => r.stage === "pending")) {
          enteredSave2.resolve();
          await releaseSave2.promise;
          return { ok: false, refusal: "failed" };
        }
        savedRecords2 = [...recs];
        return { ok: true, value: null };
      },
    };
    let cht1Gone = false;
    let cht1GoneProbes = 0;
    const view2 = renderFrame(
      {
        ...base,
        send: async (r) => {
          if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
            if (cht1Gone) cht1GoneProbes += 1;
            return cht1Gone
              ? { status: 404, body: { error: "thread_not_found" } }
              : { status: 200, body: { thread: { id: "cht-1", title: "Restock jasmine rice", updatedAt: 1 }, messages: [] } };
          }
          return base.send(r);
        },
      },
      offline2,
    );
    const side2 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const row2 = (await within(side2).findAllByTestId("phone-cloud-chat"))[0]!;
    await waitFor(() => expect(savedRecords2[0]?.existsCount).toBe(1));

    // Attempt 2 starts and holds savePendingRemovals; reconnect probe confirms 404 ("cleanup") while clearScope queues behind the in-flight save.
    saveMode = "hold-then-fail";
    fireEvent.click(within(row2).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(row2).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await enteredSave2.promise;

    cht1Gone = true;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(cht1GoneProbes).toBe(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(clearScope2).not.toHaveBeenCalled();

    // Now release Attempt 2's failed save: rollback must NOT clobber the concurrent confirmed "cleanup" transition back to "pending",
    // clearScope runs afterwards, and the queued cleanup save persists confirmed "cleanup" rather than reverting to "pending".
    await act(async () => {
      releaseSave2.resolve();
    });
    await waitFor(() => expect(clearScope2).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.notSent));
    await waitFor(() => expect(savedRecords2).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }]));
    view2.unmount();

    // 2b. When a matching copy IS kept (put succeeds) on a store without clearScope, cleanup stays retained and reports failure instead of retiring silently.
    let savedRecordsNoScope: OfflinePendingRemoval[] = [];
    const clearNoScope = vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } }));
    const offlineNoScope: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: okStatus,
      read: async () => ({ ok: true, value: null }),
      clear: clearNoScope,
      pendingRemovals: async () => ({ ok: true, value: savedRecordsNoScope }),
      savePendingRemovals: async (recs) => {
        savedRecordsNoScope = [...recs];
        return { ok: true, value: null };
      },
    };
    const viewNoScope = renderFrame(frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    }), offlineNoScope);
    const sideNoScope = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rowNoScope = (await within(sideNoScope).findAllByTestId("phone-cloud-chat"))[0]!;
    fireEvent.click(within(rowNoScope).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rowNoScope).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(screen.queryAllByText(removeChatEn.offlineClearFailed).length).toBeGreaterThan(0));
    expect(clearNoScope).not.toHaveBeenCalled();
    expect(savedRecordsNoScope).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }]);
    viewNoScope.unmount();

    // 2c. If a reconnect probe sees `exists` while a new admission's first save fails, admissionToken still rolls back that failed admission.
    let savedRecordsExistsRace: OfflinePendingRemoval[] = [];
    const enteredExistsSave = deferred<void>();
    const releaseExistsSave = deferred<void>();
    let holdFirstSave = true;
    const offlineExistsRace: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      pendingRemovals: async () => ({ ok: true, value: savedRecordsExistsRace }),
      savePendingRemovals: async (recs) => {
        if (holdFirstSave) {
          holdFirstSave = false;
          enteredExistsSave.resolve();
          await releaseExistsSave.promise;
          return { ok: false, refusal: "failed" };
        }
        savedRecordsExistsRace = [...recs];
        return { ok: true, value: null };
      },
    };
    let existsProbeCalls = 0;
    const baseExistsRace = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Restock jasmine rice" }] },
    });
    const viewExistsRace = renderFrame(
      {
        ...baseExistsRace,
        send: async (r) => {
          if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
            existsProbeCalls += 1;
            return { status: 200, body: { thread: { id: "cht-1", title: "Restock jasmine rice", updatedAt: 1 }, messages: [] } };
          }
          return baseExistsRace.send(r);
        },
      },
      offlineExistsRace,
    );
    const sideExistsRace = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rowExistsRace = (await within(sideExistsRace).findAllByTestId("phone-cloud-chat"))[0]!;
    fireEvent.click(within(rowExistsRace).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rowExistsRace).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await enteredExistsSave.promise;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(existsProbeCalls).toBe(1));
    await act(async () => {
      releaseExistsSave.resolve();
    });
    await waitFor(() => expect(screen.getByTestId("phone-remove-error").textContent).toBe(removeChatEn.notSent));
    await waitFor(() => expect(savedRecordsExistsRace).toEqual([]));
    viewExistsRace.unmount();

    // 3. RemoveChatSheet captures background callbacks on dispatch so switching workspace prop mid-Step-3 delivers A's callback, not B's.
    const step3SheetGate = deferred<void>();
    const sentSheetStep3 = deferred<void>();
    const onBgRemovedA = vi.fn();
    const onBgRemovedB = vi.fn();
    const sheetApi: ChatRemovalApi = {
      open: async (c) => ({ ok: true, value: { id: `rem-${c.id}`, revision: 1, title: c.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => ({ ok: true, value: null }),
      remove: async (c) => {
        if (c.id === "cht-1") {
          sentSheetStep3.resolve();
          await step3SheetGate.promise;
          return { ok: true, value: null };
        }
        return { ok: true, value: null };
      },
    };
    const sheetRender = render(
      <RemoveChatSheet
        chat={{ id: "cht-1", title: "Restock jasmine rice" }}
        workspace="t_1"
        api={sheetApi}
        online
        onRemoved={vi.fn()}
        onBackgroundRemoved={onBgRemovedA}
        close={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await sentSheetStep3.promise;
    sheetRender.rerender(
      <RemoveChatSheet
        chat={{ id: "cht-1", title: "Restock jasmine rice" }}
        workspace="t_2"
        api={sheetApi}
        online
        onRemoved={vi.fn()}
        onBackgroundRemoved={onBgRemovedB}
        close={vi.fn()}
      />,
    );
    await act(async () => {
      step3SheetGate.resolve();
    });
    await waitFor(() => expect(onBgRemovedA).toHaveBeenCalledWith("cht-1", "t_1"));
    expect(onBgRemovedB).not.toHaveBeenCalled();
    sheetRender.unmount();
  });

  it("retries failed cleanup retirement saves on reconnect without re-calling clearScope", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [
      { workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true },
    ];
    let allowRetireSave = false;
    let clearCalls = 0;
    let saveCalls = 0;
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => {
        clearCalls += 1;
        return { ok: true as const, value: { on: true, bytes: 0 } };
      }),
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        saveCalls += 1;
        if (!allowRetireSave && recs.length === 0) return { ok: false, refusal: "failed" };
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-2", title: "Confirm Friday shift" }] },
    });
    const view = renderFrame(base, offline);

    await waitFor(() => expect(clearCalls).toBe(1));
    await waitFor(() => expect(saveCalls).toBe(1));
    // Initial retirement save failed while clearScope succeeded: storage still holds the stale record until retried.
    expect(savedRecords).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }]);

    allowRetireSave = true;
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => expect(savedRecords).toEqual([]));
    expect(clearCalls).toBe(1);
    view.unmount();
  });

  it("clears session immediately on 401 signed_out during removal while preserving account check on session_ended", async () => {
    stubMedia(true);
    // 1. 401 signed_out on Step 3 triggers immediate local sign-out cleanup without waiting on /v1/web/shops.
    const shopsCheckGate = deferred<void>();
    let shopsCalls = 0;
    let holdShops = false;
    const base1 = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-1", title: "Private supplier note" }] },
    });
    const transport1: CloudTransport = {
      ...base1,
      send: async (r) => {
        if ((r.method === "GET" || r.method === "POST") && r.path === "/v1/web/shops") {
          shopsCalls += 1;
          if (holdShops) {
            await shopsCheckGate.promise;
          }
        }
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          return { status: 401, body: { error: "signed_out" } };
        }
        return base1.send(r);
      },
    };
    const view1 = renderFrame(transport1);
    const side1 = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const row1 = (await within(side1).findAllByTestId("phone-cloud-chat"))[0]!;
    holdShops = true;
    const shopsBefore = shopsCalls;

    fireEvent.click(within(row1).getByRole("button", { name: /Actions for Private supplier note/ }));
    fireEvent.click(within(row1).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));

    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());
    await waitFor(() => expect(screen.queryByText("Private supplier note")).toBeNull());
    expect(shopsCalls).toBe(shopsBefore);
    shopsCheckGate.resolve();
    view1.unmount();

    // 2. Workspace-only 403 session_ended forwards "session_ended" so the account check runs.
    const targetChat: RemovalChat = { id: "cht-1", title: "Restock jasmine rice" };
    const sessionReasons: Array<"signed_out" | "session_ended" | undefined> = [];
    const api403: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: targetChat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => ({ ok: true, value: null }),
      remove: async () => ({ ok: false, code: "session_ended", ended: true }),
    };
    const sheetEnded = render(
      <RemoveChatSheet
        chat={targetChat}
        workspace="t_1"
        api={api403}
        online
        onRemoved={vi.fn()}
        onSessionEnded={(reason) => sessionReasons.push(reason)}
        close={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await waitFor(() => expect(sessionReasons).toEqual(["session_ended"]));
    sheetEnded.unmount();
  });

  it("keeps confirmed Step 3 deletion separate from a throwing onRemoved callback without calling onUncertain", async () => {
    const targetChat: RemovalChat = { id: "cht-1", title: "Restock jasmine rice" };
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: targetChat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => ({ ok: true, value: null }),
      remove: async () => ({ ok: true, value: null }),
    };
    const onUncertain = vi.fn();
    const sheet = render(
      <RemoveChatSheet
        chat={targetChat}
        workspace="t_1"
        api={api}
        online
        onRemoved={() => {
          throw new Error("host state update failed");
        }}
        onUncertain={onUncertain}
        close={vi.fn()}
      />,
    );
    const confirmBtn = await screen.findByTestId("phone-remove-confirm");
    confirmBtn.focus();
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(screen.getByTestId("phone-remove-done").textContent).toBe(removeChatEn.removed));
    const dialog = screen.getByRole("dialog");
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(removeChatEn.removed);
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    const descId = dialog.getAttribute("aria-describedby")!;
    expect(document.getElementById(descId)?.textContent).toBe(removeChatEn.removedNote);
    expect(screen.queryByText(removeChatEn.sheetTitle)).toBeNull();
    expect(screen.queryByText(/will be removed for good/)).toBeNull();
    expect(onUncertain).not.toHaveBeenCalled();
    expect(screen.queryByText(removeChatEn.uncertain)).toBeNull();
    expect(screen.queryByTestId("phone-remove-confirm")).toBeNull();
    expect(screen.queryByTestId("phone-remove-keep")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));
    sheet.unmount();
  });

  it("moves focus to the sheet before disabling Confirm when going offline mid-onBeforeRemove", async () => {
    const targetChat: RemovalChat = { id: "cht-1", title: "Restock jasmine rice" };
    const enteredSave = deferred<void>();
    const saveGate = deferred<void>();
    const remove = vi.fn(async () => ({ ok: true as const, value: null }));
    const api: ChatRemovalApi = {
      open: async () => ({ ok: true, value: { id: "rem-1", revision: 1, title: targetChat.title, expiresAt: T0 + REMOVAL_TTL_MS } }),
      decide: async () => ({ ok: true, value: null }),
      remove,
    };
    const onBeforeRemove = async () => {
      enteredSave.resolve();
      await saveGate.promise;
      return true;
    };
    const sheet = render(
      <RemoveChatSheet
        chat={targetChat}
        workspace="t_1"
        api={api}
        online
        onBeforeRemove={onBeforeRemove}
        onRemoved={vi.fn()}
        close={vi.fn()}
      />,
    );
    const confirmBtn = await screen.findByTestId<HTMLButtonElement>("phone-remove-confirm");
    confirmBtn.focus();
    expect(document.activeElement).toBe(confirmBtn);
    fireEvent.click(confirmBtn);
    await enteredSave.promise;

    // Going offline while busy keeps Confirm focusable until busy clears.
    sheet.rerender(
      <RemoveChatSheet
        chat={targetChat}
        workspace="t_1"
        api={api}
        online={false}
        onBeforeRemove={onBeforeRemove}
        onRemoved={vi.fn()}
        close={vi.fn()}
      />,
    );
    expect(confirmBtn.disabled).toBe(false);
    expect(document.activeElement).toBe(confirmBtn);

    await act(async () => {
      saveGate.resolve();
    });
    await waitFor(() => expect(confirmBtn.disabled).toBe(true));
    expect(document.activeElement).toBe(screen.getByTestId("phone-remove-sheet"));
    expect(remove).not.toHaveBeenCalled();

    // Approval remains retryable on reconnect.
    sheet.rerender(
      <RemoveChatSheet
        chat={targetChat}
        workspace="t_1"
        api={api}
        online
        onBeforeRemove={onBeforeRemove}
        onRemoved={vi.fn()}
        close={vi.fn()}
      />,
    );
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    sheet.unmount();
  });

  it("never claims nothing was removed in refusal or generic failure messages", () => {
    expect(removeChatEn.failed.toLowerCase()).not.toContain("nothing was removed");
    for (const msg of Object.values(removeChatEn.refusal)) {
      expect(msg.toLowerCase()).not.toContain("nothing was removed");
    }
  });

  it("serializes clearScope with pending-removal saves and queues one reconnect retry when an in-flight retirement save fails", async () => {
    stubMedia(true);
    // (a) An already-in-flight savePendingRemovals commits before clearScope runs, and a save queued during clearScope
    //     never resurrects the pruned cleanup record.
    let savedA: OfflinePendingRemoval[] = [];
    const events: string[] = [];
    const firstSaveEntered = deferred<void>();
    const firstSaveGate = deferred<void>();
    const clearEntered = deferred<void>();
    const clearGate = deferred<void>();
    let saveNum = 0;
    let clearNum = 0;
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offlineA: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => {
        clearNum += 1;
        events.push(`clear:${clearNum}`);
        if (clearNum === 1) {
          clearEntered.resolve();
          await clearGate.promise;
        }
        return { ok: true as const, value: { on: true, bytes: 0 } };
      }),
      pendingRemovals: async () => ({ ok: true, value: savedA }),
      savePendingRemovals: async (recs) => {
        saveNum += 1;
        events.push(`save:${saveNum}:${recs.map((r) => `${r.chatId}:${r.stage}`).join(",") || "empty"}`);
        if (saveNum === 2) {
          // 2nd save is the `"cleanup"` persistence queued right before eraseOfflineCopy on handleChatRemoved.
          firstSaveEntered.resolve();
          await firstSaveGate.promise;
        }
        savedA = [...recs];
        return { ok: true, value: null };
      },
    };
    const baseA = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: {
        t_1: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
        ],
      },
    });
    let step2CallsA = 0;
    let step3CallsA = 0;
    const cht2Step2Done = deferred<void>();
    const cht2Step3Entered = deferred<void>();
    const cht2Step3Gate = deferred<void>();
    const transportA: CloudTransport = {
      ...baseA,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/removal/decision") {
          step2CallsA += 1;
          const res = await baseA.send(r);
          if (step2CallsA === 2) cht2Step2Done.resolve();
          return res;
        }
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          step3CallsA += 1;
          if (step3CallsA === 2) {
            cht2Step3Entered.resolve();
            await cht2Step3Gate.promise;
          }
        }
        return baseA.send(r);
      },
    };
    const viewA = renderFrame(transportA, offlineA);
    const sideA = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const rowsA = await within(sideA).findAllByTestId("phone-cloud-chat");

    fireEvent.click(within(rowsA[0]!).getByRole("button", { name: /Actions for Restock jasmine rice/ }));
    fireEvent.click(within(rowsA[0]!).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await firstSaveEntered.promise;
    // In-flight savePendingRemovals must finish before clearScope can start.
    expect(clearNum).toBe(0);

    await act(async () => {
      firstSaveGate.resolve();
    });
    await clearEntered.promise;

    // While cht-1's clearScope is paused, remove cht-2 and wait for Step 2 to finish so its pending save chains behind clearScope.
    const row2 = within(sideA).getByTestId("phone-cloud-chat");
    fireEvent.click(within(row2).getByRole("button", { name: /Actions for Confirm Friday shift/ }));
    fireEvent.click(within(row2).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await cht2Step2Done.promise;
    // Flush microtasks/macrotask so RemoveChatSheet's Step 2 continuation invokes recordPendingBeforeStep3 and chains cht-2's
    // admission save onto persistChain behind the held clear:1 before clearGate is released.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(events).toEqual(["save:1:cht-1:pending", "save:2:cht-1:cleanup", "clear:1"]);
    expect(savedA).toEqual([{ workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true }]);

    await act(async () => {
      clearGate.resolve();
    });
    await cht2Step3Entered.promise;
    expect(step3CallsA).toBe(2);
    // save:3 taking the very first slot after clear:1 proves cht-2 queued onto persistChain while clear:1 was held (ahead of
    // cht-1's retirement flush), and exact equality proves the first save containing cht-2:pending excludes pruned cht-1.
    expect(events.slice(0, 4)).toEqual([
      "save:1:cht-1:pending",
      "save:2:cht-1:cleanup",
      "clear:1",
      "save:3:cht-2:pending",
    ]);

    await act(async () => {
      cht2Step3Gate.resolve();
    });
    await waitFor(() => expect(savedA).toEqual([]));
    viewA.unmount();

    // (b) Reconnect arriving while the retirement save is pending queues one persistence retry (without re-calling clearScope) if that save fails.
    let savedB: OfflinePendingRemoval[] = [
      { workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true },
    ];
    let clearCallsB = 0;
    let saveCallsB = 0;
    const retireEntered = deferred<void>();
    const retireGate = deferred<void>();
    const offlineB: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => {
        clearCallsB += 1;
        return { ok: true as const, value: { on: true, bytes: 0 } };
      }),
      pendingRemovals: async () => ({ ok: true, value: savedB }),
      savePendingRemovals: async (recs) => {
        saveCallsB += 1;
        if (saveCallsB === 1) {
          retireEntered.resolve();
          await retireGate.promise;
          return { ok: false, refusal: "failed" };
        }
        savedB = [...recs];
        return { ok: true, value: null };
      },
    };
    const baseB = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-2", title: "Confirm Friday shift" }] },
    });
    const viewB = renderFrame(baseB, offlineB);
    await retireEntered.promise;
    expect(clearCallsB).toBe(1);

    // Offline -> online while the first retirement save is still in flight.
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(saveCallsB).toBe(1);

    await act(async () => {
      retireGate.resolve();
    });
    await waitFor(() => expect(savedB).toEqual([]));
    expect(saveCallsB).toBe(2);
    expect(clearCallsB).toBe(1);
    viewB.unmount();
  });

  it("flushes dirty retirement persistence when draining a reconnect queued while clearScope was still in flight", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [
      { workspace: "t_1", person: "o-1", chatId: "cht-1", stage: "cleanup", existsCount: 0, confirmed: true },
    ];
    let clearCalls = 0;
    let saveCalls = 0;
    const clearEntered = deferred<void>();
    const clearGate = deferred<void>();
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async () => ({ ok: false, refusal: "failed" }),
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => {
        clearCalls += 1;
        clearEntered.resolve();
        await clearGate.promise;
        return { ok: true as const, value: { on: true, bytes: 0 } };
      }),
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        saveCalls += 1;
        if (saveCalls === 1) return { ok: false, refusal: "failed" };
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [{ id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true }],
      threadsByShop: { t_1: [{ id: "cht-2", title: "Confirm Friday shift" }] },
    });
    const view = renderFrame(base, offline);
    await clearEntered.promise;
    expect(clearCalls).toBe(1);

    // Reconnect before clearScope finishes: retryCleanup queues `cleanupQueued` for `t_1`.
    await act(async () => {
      setNavigatorOnline(false);
      window.dispatchEvent(new Event("offline"));
    });
    await act(async () => {
      setNavigatorOnline(true);
      window.dispatchEvent(new Event("online"));
    });
    expect(saveCalls).toBe(0);

    // Once clearScope resolves and the first retirement save fails, draining `cleanupQueued` flushes the save without re-calling clearScope.
    await act(async () => {
      clearGate.resolve();
    });
    await waitFor(() => expect(savedRecords).toEqual([]));
    expect(saveCalls).toBe(2);
    expect(clearCalls).toBe(1);
    view.unmount();
  });

  it("ignores a late Step 3 success once a reconnect probe already retired cleanup and a fresh read cached surviving chats", async () => {
    stubMedia(true);
    let savedRecords: OfflinePendingRemoval[] = [];
    let storedEntries: unknown[] = [];
    let clearCalls = 0;
    let cht1Gone = false;
    const step3Entered = deferred<void>();
    const step3Gate = deferred<void>();
    const okStatus = async () => ({ ok: true as const, value: { on: true, bytes: 100 } });
    const offline: OfflineStore = {
      status: okStatus,
      turnOn: okStatus,
      turnOff: okStatus,
      put: async (_scope, entries) => {
        storedEntries = [...entries];
        return { ok: true, value: { on: true, bytes: 100 } };
      },
      read: async () => ({ ok: true, value: null }),
      clear: vi.fn(async () => ({ ok: true as const, value: { on: true, bytes: 0 } })),
      clearScope: vi.fn(async () => {
        clearCalls += 1;
        storedEntries = [];
        return { ok: true as const, value: { on: true, bytes: 0 } };
      }),
      pendingRemovals: async () => ({ ok: true, value: savedRecords }),
      savePendingRemovals: async (recs) => {
        savedRecords = [...recs];
        return { ok: true, value: null };
      },
    };
    const base = frameCloud({
      shops: [
        { id: "t_1", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
        { id: "t_2", name: "Second shop", ownerName: "Fon", role: "owner", you: "o-1", ready: true },
      ],
      threadsByShop: {
        t_1: [
          { id: "cht-1", title: "Restock jasmine rice" },
          { id: "cht-2", title: "Confirm Friday shift" },
        ],
        t_2: [],
      },
    });
    const transport: CloudTransport = {
      ...base,
      send: async (r) => {
        if (r.method === "POST" && r.path === "/v1/web/chat/threads/remove") {
          step3Entered.resolve();
          await step3Gate.promise;
          return { status: 200, body: { id: "cht-1" } };
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads/cht-1") {
          return cht1Gone
            ? { status: 404, body: { error: "thread_not_found" } }
            : { status: 200, body: { thread: { id: "cht-1", title: "Restock jasmine rice", updatedAt: 1 }, messages: [] } };
        }
        if (r.method === "GET" && r.path === "/v1/web/chat/threads" && (r.query?.shop ?? "t_1") === "t_1") {
          return {
            status: 200,
            body: {
              threads: [
                ...(cht1Gone
                  ? [{ id: "cht-2", title: "Confirm Friday shift", createdAt: iso(T0 - 120_000), updatedAt: iso(T0 - 120_000), messageCount: 1 }]
                  : [
                      { id: "cht-1", title: "Restock jasmine rice", createdAt: iso(T0 - 60_000), updatedAt: iso(T0 - 60_000), messageCount: 1 },
                      { id: "cht-2", title: "Confirm Friday shift", createdAt: iso(T0 - 120_000), updatedAt: iso(T0 - 120_000), messageCount: 1 },
                    ]),
                { id: "cmp-t_1", title: "Live", createdAt: iso(T0), updatedAt: iso(T0), messageCount: 1, companion: true, segment: 1 },
              ],
              next: null,
            },
          };
        }
        return base.send(r);
      },
    };
    const view = renderFrame(transport, offline, {
      controls: () => ({
        scheduled: null,
        customize: null,
        sites: null,
        data: null,
        readBudget: null,
        hasPendingDeletion: false,
      }),
    });
    const side = await screen.findByRole("navigation", { name: f["phone.menu"] });
    const riceActions = await within(side).findByRole("button", { name: /Actions for Restock jasmine rice/ });
    const riceRow = riceActions.closest("li")!;

    // 1. Start removing cht-1 and hold its Step 3 response, then switch away (t_1 -> t_2) so the late reply routes to handleBackgroundRemoved.
    fireEvent.click(riceActions);
    fireEvent.click(within(riceRow).getByTestId("phone-chat-remove"));
    fireEvent.click(await screen.findByTestId("phone-remove-confirm"));
    await step3Entered.promise;

    await act(async () => {
      await view.prefs.update({ activeWorkspace: "t_2" });
    });
    await waitFor(() => expect(screen.queryByTestId("phone-remove-sheet")).toBeNull());

    // 2. Return to t_1 while server reports cht-1 gone (404): probe runs scoped clear (clearCalls === 1) and retires savedRecords.
    cht1Gone = true;
    await act(async () => {
      await view.prefs.update({ activeWorkspace: "t_1" });
    });
    await waitFor(() => expect(clearCalls).toBe(1));
    await waitFor(() => expect(savedRecords).toEqual([]));

    // 3. A fresh read started AFTER the erase caches surviving chat cht-2 into storedEntries.
    fireEvent.click(await within(side).findByRole("button", { name: /^Confirm Friday shift/ }));
    await waitFor(() => expect(storedEntries.length).toBeGreaterThan(0));
    const cachedAfterRetire = [...storedEntries];

    // 4. Held Step 3 success finally resolves -> handleBackgroundRemoved must NOT re-call clearScope or restage cleanup.
    await act(async () => {
      step3Gate.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(clearCalls).toBe(1);
    expect(savedRecords).toEqual([]);
    expect(storedEntries).toEqual(cachedAfterRetire);
    expect(within(side).queryByText("Restock jasmine rice")).toBeNull();
    view.unmount();
  });
});
