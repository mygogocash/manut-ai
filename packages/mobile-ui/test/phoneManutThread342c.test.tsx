// Shared Manut thread, inline approvals, helper pass-on, text attachments and phone cloud client wiring (item 342c).
// Covers CodeRabbit's rules: late answers dropped after workspace switch or sign-out, failure leaves prior state intact,
// second delivery does nothing (settle-once), two workspaces with the same request id never collide, pass-on note limit
// and limit plus one, offline read-only enforcement, erasure-race protection on the offline copy, and keyboard focus return.
import { decodeRecord, encodeRecord, encodeStanding } from "@manut/approval-core";
import { memoryVault, systemTimers, type ChatView, type MacBackend } from "@manut/machine-client";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appEn,
  appStringsFrom,
  AskCard,
  cloudClient,
  cloudEn,
  companionApi,
  createCloudControlsFactory,
  decideAsk,
  decodeApprovals,
  ManutThread,
  manutThreadApi,
  MobileHostProvider,
  offlineErasing,
  openCompanion,
  PASS_ON_MAX_CHARS,
  PhoneManutThread,
  readInFull,
  readNeeds,
  readOlder,
  scopedAskKey,
  sendToCompanion,
  timelineOf,
  useCloudNeeds,
  viewOf,
  type Ask,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type MobileHost,
  type OfflineEntry,
  type OfflineStore,
} from "../src";
import { mfeed as feedEn } from "../../../apps/desktop/src/i18n/en/mfeed";
import { PhoneFrame } from "../src/frame";
import { OfflineStorage } from "../src/offline/OfflineStorage";
import { createMemoryPrefsStore } from "../src/prefsSchema";
import { phoneStrings, phoneWords } from "./words";
import { standIn } from "./voiceStandIn";

const T0 = Date.parse("2026-12-05T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const WS_A: CloudWorkspace = { id: "t_a", name: "Northlight Studio", ownerName: "Fon", role: "owner", you: "o-a", ready: true };
const WS_B: CloudWorkspace = { id: "t_b", name: "Khao Soi", ownerName: "Lek", role: "helper", you: "h-b", ready: true };

function approval(
  id = "action-1",
  over: {
    kind?: string;
    revision?: number;
    createdAt?: number;
    text?: string;
    standing?: Record<string, unknown>;
    options?: { id: string; label: string; effect: "approve" | "decline" }[];
  } = {},
) {
  const request = {
    id,
    kind: over.kind ?? "reply",
    options: over.options ?? [
      { id: "approve", label: "Approve", effect: "approve" },
      { id: "decline", label: "Decline", effect: "decline" },
    ],
    revision: over.revision ?? 1,
    createdAt: over.createdAt ?? T0 - 60_000,
    expiresAt: T0 + 24 * 3600_000,
    detail: { actionId: id, operationType: over.kind === "money" ? "payment.transfer" : "line.message.push", targetResourceId: "bot", recipient: "U-1", text: over.text ?? "Ship order #1." },
  };
  return {
    taskId: "task-1",
    record: encodeRecord(decodeRecord({ status: over.standing?.state === "decided" ? "decided" : "pending", request })),
    standing: encodeStanding((over.standing ?? { state: "open", reason: "waiting" }) as never),
  };
}

function decodedAsk(shop: CloudWorkspace, id: string, over: Parameters<typeof approval>[1] = {}): Ask {
  return { shop, approval: decodeApprovals({ approvals: [approval(id, over)] }, [])[0]! };
}

function makeClient(handler: (r: CloudRequest) => Promise<CloudReply> | CloudReply) {
  const sent: CloudRequest[] = [];
  const client = cloudClient({
    send: async (r) => {
      sent.push(r);
      return await handler(r);
    },
    forget: async () => true,
  });
  return { client, sent };
}

describe("CloudClient pass-on and companion text file support", () => {
  it("sends POST /v1/web/approvals/{id}/pass-on with escaped id and exact body, and never retries POST on 401", async () => {
    const { client, sent } = makeClient(async () => ({ status: 401, body: { error: "signed_out" } }));
    const res = await client.passOn({ workspace: "t_b", requestId: "../admin", note: "Please check." });
    expect(res.ok && res.value.status).toBe(401);
    expect(sent).toEqual([
      { method: "POST", path: "/v1/web/approvals/..%2Fadmin/pass-on", body: { shop: "t_b", note: "Please check." } },
    ]);
  });

  it("includes file in companionSend only when an attachment is provided", async () => {
    const { client, sent } = makeClient(async () => ({ status: 200, body: {} }));
    await client.companionSend("t_a", "Plain message");
    await client.companionSend("t_a", "With csv", { name: "prices.csv", text: "a,1" });
    expect(sent).toEqual([
      { method: "POST", path: "/v1/web/chat/messages", body: { shop: "t_a", thread: "companion", text: "Plain message" } },
      { method: "POST", path: "/v1/web/chat/messages", body: { shop: "t_a", thread: "companion", text: "With csv", file: { name: "prices.csv", text: "a,1" } } },
    ]);
  });

  it("allowlists character routes and forwards characterId in companionSend only when set", async () => {
    const { CLOUD_SHOP_ROUTES, sendToCompanion } = await import("../src");
    expect(CLOUD_SHOP_ROUTES).toContain("GET /v1/web/team/characters");
    expect(CLOUD_SHOP_ROUTES).toContain("POST /v1/web/team/characters");
    expect(CLOUD_SHOP_ROUTES).toContain("POST /v1/web/team/characters/delete");

    const { client, sent } = makeClient(async () => ({ status: 200, body: {} }));
    await client.companionSend("t_a", "Default", undefined);
    await client.companionSend("t_a", "As Mali", undefined, "ch-mali-1234");
    expect(sent).toEqual([
      { method: "POST", path: "/v1/web/chat/messages", body: { shop: "t_a", thread: "companion", text: "Default" } },
      { method: "POST", path: "/v1/web/chat/messages", body: { shop: "t_a", thread: "companion", text: "As Mali", characterId: "ch-mali-1234" } },
    ]);

    const seen: unknown[] = [];
    const api = {
      companion: async () => ({ status: 200, body: { current: null, earlier: [] } }),
      thread: async () => ({ status: 200, body: { messages: [], next: null } }),
      send: async (input: unknown) => {
        seen.push(input);
        return {
          status: 200,
          body: {
            thread: { id: "cht-1", segment: 1, createdAt: "2026-01-01T00:00:00.000Z" },
            message: { id: "m1", from: "owner", text: "Hi", at: "2026-01-01T00:00:00.000Z" },
            answer: { id: "m2", from: "buddy", text: "Hello", at: "2026-01-01T00:00:01.000Z" },
          },
        };
      },
    };
    const emptyPager = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    await sendToCompanion(api, "t_a", "Hi", emptyPager, undefined, "ch-mali-1234");
    expect(seen).toEqual([{ shop: "t_a", text: "Hi", characterId: "ch-mali-1234" }]);
  });
});

describe("useCloudNeeds safety and race invariants", () => {
  it("isolates two workspaces that share the same request id and revision, settling strictly once each", async () => {
    const decided: CloudRequest[] = [];
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (r.query?.state === "recent") return { status: 200, body: { state: "recent", approvals: [] } };
        const text = r.query?.shop === "t_a" ? "Reply for Northlight Studio" : "Reply for Khao Soi";
        return { status: 200, body: { state: "open", approvals: [approval("shared-id", { text })] } };
      }
      if (r.path.endsWith("/decision")) {
        decided.push(r);
        return { status: 200, body: { result: { ok: true }, action: "confirmed" } };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A, WS_B],
        live: true,
        s: appEn,
        ended: () => undefined,
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        reason: "r",
        clock: () => T0,
      }),
    );
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(2));
    const askA = hook.result.current.needs!.ok ? hook.result.current.needs!.asks.find((a) => a.shop.id === "t_a")! : null;
    const askB = hook.result.current.needs!.ok ? hook.result.current.needs!.asks.find((a) => a.shop.id === "t_b")! : null;
    expect(scopedAskKey(askA!)).not.toBe(scopedAskKey(askB!));
    await act(async () => {
      await hook.result.current.answer(askA!, "approve");
    });
    // Settling askA settles only workspace A; a second delivery for askA sends nothing, while workspace B remains open.
    await act(async () => {
      await hook.result.current.answer(askA!, "approve");
    });
    expect(decided).toHaveLength(1);
    expect(decided[0]!.body).toEqual({ shop: "t_a", optionId: "approve", seenRevision: 1 });
    expect(hook.result.current.answered.has(scopedAskKey(askA!))).toBe(true);
    expect(hook.result.current.answered.has(scopedAskKey(askB!))).toBe(false);
    // Now submit workspace B's approval with the identical request id: it dispatches independently for workspace B only.
    await act(async () => {
      await hook.result.current.answer(askB!, "decline");
    });
    expect(decided).toHaveLength(2);
    expect(decided[1]!.body).toEqual({ shop: "t_b", optionId: "decline", seenRevision: 1 });
    expect(hook.result.current.answered.has(scopedAskKey(askB!))).toBe(true);
  });

  it("hides workspace A's approvals immediately on switching to B and never lets a stale decision release a newer lock", async () => {
    let finishDecisionA: (reply: CloudReply) => void = () => undefined;
    let finishDecisionB: (reply: CloudReply) => void = () => undefined;
    let finishReadB: (reply: CloudReply) => void = () => undefined;
    let holdReadB = true;
    const decisions: CloudRequest[] = [];
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (r.query?.shop === "t_a") {
          return { status: 200, body: { state: r.query.state, approvals: r.query.state === "open" ? [approval("req-a")] : [] } };
        }
        if (r.query?.shop === "t_b" && r.query.state === "open") {
          if (holdReadB) {
            holdReadB = false;
            return await new Promise<CloudReply>((resolve) => (finishReadB = resolve));
          }
          return { status: 200, body: { state: "open", approvals: [] } };
        }
        return { status: 200, body: { state: r.query?.state, approvals: [] } };
      }
      if (r.path.endsWith("/decision")) {
        decisions.push(r);
        if (decisions.length === 1) return await new Promise<CloudReply>((resolve) => (finishDecisionA = resolve));
        return await new Promise<CloudReply>((resolve) => (finishDecisionB = resolve));
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(
      ({ workspaces }: { workspaces: readonly CloudWorkspace[] }) =>
        useCloudNeeds({
          client,
          workspaces,
          live: true,
          s: appEn,
          ended: () => undefined,
          offline: null,
          keepWords: { you: "You", manut: "Manut" },
          reason: "r",
          clock: () => T0,
        }),
      { initialProps: { workspaces: [WS_A] as readonly CloudWorkspace[] } },
    );
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
    const askA = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    // Start decision 1 on WS_A, sign out, switch to WS_B: WS_A's approvals vanish immediately before WS_B resolves.
    let pendingA!: Promise<void>;
    act(() => {
      pendingA = hook.result.current.answer(askA!, "approve");
    });
    await waitFor(() => expect(decisions).toHaveLength(1));
    hook.rerender({ workspaces: [] });
    hook.rerender({ workspaces: [WS_B] });
    expect(hook.result.current.needs).toBeNull();
    await act(async () => {
      finishReadB({ status: 200, body: { state: "open", approvals: [approval("req-b")] } });
      await Promise.resolve();
    });
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks[0]?.approval.record.request.id).toBe("req-b"));
    const askB = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    // Start decision 2 on WS_B, then resolve stale decision 1: decision 2's lock and busy state must stay held!
    let pendingB!: Promise<void>;
    act(() => {
      pendingB = hook.result.current.answer(askB!, "approve");
    });
    await waitFor(() => expect(decisions).toHaveLength(2));
    await act(async () => {
      finishDecisionA({ status: 200, body: { result: { ok: true }, action: "confirmed" } });
      await pendingA;
    });
    expect(hook.result.current.busy).toEqual({ shop: "t_b", ask: "req-b@1", effect: "approve" });
    // A second tap on askB while decision 2 is still in flight must NOT dispatch a duplicate decision.
    await act(async () => {
      await hook.result.current.answer(askB!, "approve");
    });
    expect(decisions).toHaveLength(2);
    await act(async () => {
      finishDecisionB({ status: 200, body: { result: { ok: true }, action: "confirmed" } });
      await pendingB;
    });
    expect(hook.result.current.busy).toBeNull();
  });

  it("keeps open approvals when the recent listing fails while reporting the read incomplete, and refuses cross-account retries", async () => {
    const read = await readNeeds(
      {
        approvals: async (_shop, state) =>
          state === "open"
            ? { status: 200, body: { state: "open", approvals: [approval("still-open", { text: "Keep visible." })] } }
            : { status: 503, body: { error: "unavailable" } },
        decide: async () => ({ status: 200, body: {} }),
      },
      [WS_A],
    );
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.asks.map((a) => a.approval.record.request.id)).toEqual(["still-open"]);
      expect(read.problems).toEqual([{ shop: WS_A, why: "unavailable" }]);
      expect(readInFull(read)).toBe(false);
    }

    // decideAsk must not retry after reopen() when a different account is now signed in for that workspace.
    let decideCalls = 0;
    const ask = decodedAsk(WS_A, "req-reopen");
    const outcome = await decideAsk(
      {
        approvals: async () => ({ status: 200, body: { approvals: [] } }),
        decide: async () => {
          decideCalls += 1;
          return { status: 401, body: { error: "session_ended" } };
        },
        reopen: async () => ({ signedIn: true, shops: [{ ...WS_A, you: "other-account" }] }),
      },
      ask,
      "approve",
    );
    expect(outcome).toEqual({ kind: "session_ended" });
    expect(decideCalls).toBe(1);
  });

  it("drops a late decision response that lands after sign-out and refuses answering while offline", async () => {
    let finishDecision: (reply: CloudReply) => void = () => undefined;
    const decisions: CloudRequest[] = [];
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval("req-1")] : [] } };
      }
      if (r.path.endsWith("/decision")) {
        decisions.push(r);
        return await new Promise<CloudReply>((resolve) => (finishDecision = resolve));
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(
      ({ workspaces, live }: { workspaces: readonly CloudWorkspace[]; live: boolean }) =>
        useCloudNeeds({
          client,
          workspaces,
          live,
          s: appEn,
          ended: () => undefined,
          offline: null,
          keepWords: { you: "You", manut: "Manut" },
          reason: "r",
          clock: () => T0,
        }),
      { initialProps: { workspaces: [WS_A] as readonly CloudWorkspace[], live: true } },
    );
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
    const one = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    // Offline refuses any decision before touching the network.
    hook.rerender({ workspaces: [WS_A], live: false });
    await act(async () => {
      await hook.result.current.answer(one!, "approve");
    });
    expect(decisions).toHaveLength(0);
    // Back online: start a decision, sign out before it resolves, then let the late answer land.
    hook.rerender({ workspaces: [WS_A], live: true });
    let pending!: Promise<void>;
    act(() => {
      pending = hook.result.current.answer(one!, "approve");
    });
    await waitFor(() => expect(decisions).toHaveLength(1));
    hook.rerender({ workspaces: [], live: true });
    await act(async () => {
      finishDecision({ status: 200, body: { result: { ok: true }, action: "confirmed" } });
      await pending;
    });
    expect(hook.result.current.needs).toBeNull();
    expect(hook.result.current.answered.size).toBe(0);
    expect(hook.result.current.busy).toBeNull();
  });

  it("drops late reads from a previous workspace after switching to another workspace", async () => {
    let wsAOpenCalls = 0;
    let finishSecondWsA: (reply: CloudReply) => void = () => undefined;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.query?.shop === "t_a") {
        if (r.query.state === "open") {
          wsAOpenCalls += 1;
          // First read warms the client session gate; second read hangs while switching to WS_B.
          if (wsAOpenCalls === 1) return { status: 200, body: { state: "open", approvals: [approval("req-a1", { text: "Initial A." })] } };
          return await new Promise<CloudReply>((resolve) => (finishSecondWsA = resolve));
        }
        return { status: 200, body: { state: "recent", approvals: [] } };
      }
      if (r.path === "/v1/web/approvals" && r.query?.shop === "t_b") {
        return {
          status: 200,
          body: { state: r.query.state, approvals: r.query.state === "open" ? [approval("req-b", { text: "Workspace B only." })] : [] },
        };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(
      ({ workspaces }: { workspaces: readonly CloudWorkspace[] }) =>
        useCloudNeeds({
          client,
          workspaces,
          live: true,
          s: appEn,
          ended: () => undefined,
          offline: null,
          keepWords: { you: "You", manut: "Manut" },
          reason: "r",
          clock: () => T0,
        }),
      { initialProps: { workspaces: [WS_A] as readonly CloudWorkspace[] } },
    );
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks[0]?.approval.record.request.id).toBe("req-a1"));
    // Start a slow refresh on WS_A, then switch to WS_B while WS_A's read is still in flight.
    act(() => {
      void hook.result.current.retry();
    });
    await waitFor(() => expect(wsAOpenCalls).toBe(2));
    hook.rerender({ workspaces: [WS_B] });
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks[0]?.approval.record.request.id).toBe("req-b"));
    // Now let WS_A's stale read finish: it must never overwrite WS_B's asks.
    await act(async () => {
      finishSecondWsA({ status: 200, body: { state: "open", approvals: [approval("req-a-stale", { text: "Stale A." })] } });
      await Promise.resolve();
    });
    expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.map((a) => a.approval.record.request.id)).toEqual(["req-b"]);
  });

  it("never writes to the offline copy when an erasure occurs while approvals are being read", async () => {
    const puts: OfflineEntry[][] = [];
    const status = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => status,
      turnOn: async () => status,
      turnOff: async () => status,
      clear: async () => status,
      put: async (_scope, entries) => (puts.push([...entries]), status),
      read: async () => ({ ok: true, value: null }),
    };
    let eraseDuringRead = true;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (eraseDuringRead && r.query?.state === "open") {
          eraseDuringRead = false;
          offlineErasing(store);
          return { status: 200, body: { state: "open", approvals: [approval("req-erased", { text: "Must not reach offline copy." })] } };
        }
        return {
          status: 200,
          body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval("req-fresh", { text: "Fresh after erasure." })] : [] },
        };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: () => undefined,
        offline: store,
        keepWords: { you: "You", manut: "Manut" },
        reason: "r",
        clock: () => T0,
      }),
    );
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks[0]?.approval.record.request.id).toBe("req-erased"));
    // Trigger a clean second read without an erasure; only this clean read should write to the offline copy.
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts.flat().some((e) => e.body.includes("Must not reach offline copy."))).toBe(false);
    expect(puts.flat().some((e) => e.body.includes("Fresh after erasure."))).toBe(true);
  });
});

describe("shared ManutThread pass-on bounds, offline lock and keyboard focus", () => {
  it("accepts a pass-on note at PASS_ON_MAX_CHARS and refuses PASS_ON_MAX_CHARS + 1 without posting", async () => {
    const moneyAsk = decodedAsk(WS_B, "req-money", { kind: "money", text: "Transfer 5,000 baht." });
    const { client, sent } = makeClient(async (r) => {
      if (r.path.endsWith("/pass-on")) return { status: 200, body: { passedOn: true } };
      return { status: 200, body: {} };
    });
    const onPassedOn = vi.fn();
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_B]}
        needs={{ ok: true, asks: [moneyAsk], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={onPassedOn}
        now={T0}
      />,
    );
    const form = await screen.findByTestId("companion-pass-on");
    const box = within(form).getByLabelText(appEn.companion.passOnNote("Lek"));
    const press = async () => {
      await act(async () => {
        fireEvent.click(within(form).getByRole("button", { name: appEn.companion.passOn("Lek") }));
      });
    };
    // The service's limit is 500 Unicode code points (packages/people-rules MAX_NOTE_LENGTH), asserted here as a literal so a
    // changed UI constant fails this test. 500 ASCII plus one more is refused locally with zero network requests.
    expect(PASS_ON_MAX_CHARS).toBe(500);
    fireEvent.change(box, { target: { value: "a".repeat(501) } });
    await press();
    expect(within(form).getByRole("status").textContent).toBe(appEn.companion.passOnBadNote);
    expect(within(form).queryByRole("alert")).toBeNull();
    expect(sent).toEqual([]);
    // 499 ASCII plus one emoji is 500 code points and 501 UTF-16 units: it must post. 500 code points plus one is refused.
    fireEvent.change(box, { target: { value: `${"a".repeat(500)}\u{1F600}` } });
    await press();
    expect(sent).toEqual([]);
    const validNote = `${"a".repeat(499)}\u{1F600}`;
    fireEvent.change(box, { target: { value: validNote } });
    await press();
    expect(await screen.findByTestId("companion-passed")).toBeTruthy();
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/v1/web/approvals/req-money/pass-on",
        body: { shop: WS_B.id, note: validNote },
      },
    ]);
    expect(onPassedOn).toHaveBeenCalledTimes(1);
  });

  it("calls onSessionEnded when pass-on receives 401 on the phone adapter and refuses pass-on offline", async () => {
    const moneyAsk = decodedAsk(WS_B, "req-money", { kind: "money", text: "Transfer 5,000 baht." });
    const { client, sent } = makeClient(async () => ({ status: 401, body: { error: "session_ended" } }));
    const ended = vi.fn();
    const view = render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_B]}
        needs={{ ok: true, asks: [moneyAsk], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live={false}
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        onSessionEnded={ended}
        now={T0}
      />,
    );
    const form = await screen.findByTestId("companion-pass-on");
    fireEvent.change(within(form).getByLabelText(appEn.companion.passOnNote("Lek")), { target: { value: "Check this." } });
    // Offline: submit is disabled and even programmatic form submit sends nothing.
    expect(within(form).getByRole<HTMLButtonElement>("button", { name: appEn.companion.passOn("Lek") }).disabled).toBe(true);
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(sent).toEqual([]);
    // Back online: 401 calls onSessionEnded once and never retries via reopen on the phone.
    view.rerender(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_B]}
        needs={{ ok: true, asks: [moneyAsk], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        onSessionEnded={ended}
        now={T0}
      />,
    );
    await act(async () => {
      fireEvent.submit(form);
    });
    expect(sent).toHaveLength(1);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("supports keyboard-only navigation in the attach sheet (Enter, Tab and Shift+Tab leave the group, Escape) and focuses the composer after attaching", async () => {
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    const appS = appStringsFrom(phoneStrings(), phoneWords.frame);
    render(
      <PhoneManutThread
        s={appS}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={null}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={() => undefined}
      />,
    );
    const plus = await screen.findByTestId("chat-attach");
    plus.focus();
    // Enter must not be swallowed: a native button opens on Enter unless its keydown is default-prevented, and jsdom cannot
    // synthesise that activation, so the click below stands for what the browser then does.
    expect(fireEvent.keyDown(plus, { key: "Enter" })).toBe(true);
    fireEvent.click(plus);
    const sheet = await screen.findByTestId("chat-attach-sheet");
    const chooseBtn = within(sheet).getByTestId("chat-attach-file");
    const cancelBtn = within(sheet).getByTestId("chat-attach-cancel");
    expect(document.activeElement).toBe(chooseBtn);
    // The sheet is an inline group, not a dialog: Tab and Shift+Tab are never trapped, so focus leaves it in order.
    expect(fireEvent.keyDown(chooseBtn, { key: "Tab", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(cancelBtn, { key: "Tab" })).toBe(true);
    // Escape closes the sheet and returns focus to the enabled + opener.
    fireEvent.keyDown(chooseBtn, { key: "Escape" });
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(document.activeElement).toBe(plus);
    // Re-open and attach pasted text: focus moves to the enabled composer textarea instead of the now-disabled + button.
    fireEvent.click(plus);
    const reopened = await screen.findByTestId("chat-attach-sheet");
    fireEvent.change(within(reopened).getByTestId("chat-attach-text"), { target: { value: "rice,48" } });
    fireEvent.click(within(reopened).getByTestId("chat-attach-add"));
    expect((plus as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByLabelText(appS.companion.messageLabel));
  });

  it("treats unreadable send responses as unconfirmed, keeps retained unclear warnings settled, and renders approve-only cards without Decline", async () => {
    const failedClient = cloudClient({
      send: async () => ({ error: "failed" }),
      forget: async () => true,
    });
    await expect(companionApi(failedClient).send({ shop: "t_a", text: "Hi" })).rejects.toThrow();

    // Retained unclear warning absent from both open asks and recent list stays visible without Approve/Decline or Call pause.
    const goneAsk = decodedAsk(WS_A, "req-gone", { text: "Send invoice." });
    const answered = new Map([
      [scopedAskKey(goneAsk), { ask: goneAsk, outcome: { kind: "unclear" as const }, tone: "warn" as const, text: appEn.unclear }],
    ]);
    const items = timelineOf([], { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered, true);
    expect(items).toHaveLength(1);
    expect("ask" in items[0]! && items[0].gone).toBe(true);
    const { client: goneClient } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-g", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-g") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    const goneView = render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(goneClient)}
        shops={[WS_A]}
        needs={{ ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={answered}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={T0}
      />,
    );
    const goneCard = await within(goneView.container).findByTestId("companion-ask");
    expect(goneCard.textContent).toContain(appEn.unclear);
    expect(within(goneCard).queryByRole("button", { name: appEn.approve })).toBeNull();
    expect(within(goneCard).queryByRole("button", { name: appEn.decline })).toBeNull();
    goneView.unmount();

    // Approve-only request renders Approve without Decline, and clicking Approve moves focus to the card before disabling.
    const approveOnlyAsk = decodedAsk(WS_A, "req-approve-only", {
      options: [{ id: "approve", label: "Approve", effect: "approve" }],
    });
    const onAnswer = vi.fn();
    render(
      <AskCard s={appEn} ask={approveOnlyAsk} outcome={null} busy={null} live onAnswer={onAnswer} now={T0} />,
    );
    const approveBtn = screen.getByRole("button", { name: appEn.approve });
    expect(screen.queryByRole("button", { name: appEn.decline })).toBeNull();
    approveBtn.focus();
    fireEvent.click(approveBtn);
    expect(onAnswer).toHaveBeenCalledWith("approve");
    expect(document.activeElement).toBe(approveBtn.closest("article"));
  });

  it("never persists pre-Clear earlier pages on a later post-Clear send and shows approval-read failures with retry in Manut", async () => {
    let finishOlder: (reply: CloudReply) => void = () => undefined;
    const puts: OfflineEntry[][] = [];
    // The device's stored copy, so Clear is seen to remove it and not only to advance the erasure generation.
    let copy: OfflineEntry[] = [];
    const status = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => status,
      turnOn: async () => status,
      turnOff: async () => status,
      clear: async () => ((copy = []), status),
      put: async (_scope, entries) => (puts.push([...entries]), (copy = [...entries]), status),
      read: async () => ({ ok: true, value: null }),
    };
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") {
        return { status: 200, body: { current: { id: "cmp-2", segment: 2 }, earlier: [{ id: "cmp-1", segment: 1 }] } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-2") {
        // Fill a full first page (30 messages) so openCompanion finishes before the user asks for cmp-1.
        const page = Array.from({ length: 29 }, (_, i) => ({
          id: `fill-${i + 1}`,
          from: "buddy" as const,
          text: `History ${i + 1}`,
          at: iso(T0 - (300 - i) * 1000),
        }));
        page.push({ id: "m2", from: "owner", text: "Pre-clear live", at: iso(T0 - 60_000) } as never);
        return { status: 200, body: { messages: page, next: null } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        return await new Promise<CloudReply>((resolve) => (finishOlder = resolve));
      }
      if (r.path === "/v1/web/chat/messages") {
        return {
          status: 200,
          body: {
            thread: { id: "cmp-2", segment: 2 },
            message: { id: "m3", from: "owner", text: "Post-clear send", at: iso(T0) },
            answer: { id: "m4", from: "buddy", text: "Post-clear reply", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    const retryNeeds = vi.fn(async () => undefined);
    render(
      <MobileHostProvider host={{ YourMac: () => null, offline: store, cloud: null }}>
      <OfflineStorage clock={() => T0} />
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: false, why: "offline" }, answered: new Map(), busy: null, retry: retryNeeds, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={store}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={() => undefined}
      />
      </MobileHostProvider>,
    );
    await screen.findByText("Pre-clear live");
    await waitFor(() => expect(puts).toHaveLength(1));
    // Approval-read failure banner and retry button are visible right inside Manut.
    fireEvent.click(screen.getByTestId("companion-needs-retry"));
    expect(retryNeeds).toHaveBeenCalledTimes(1);
    // Start loading an earlier page BEFORE Clear, then run Clear, then let the earlier page land.
    fireEvent.click(screen.getByTestId("companion-earlier"));
    // Clear is pressed on the real Storage card, not announced by hand: the card's own handler must advance the generation.
    await act(async () => {
      fireEvent.click(screen.getByTestId("offline-clear"));
      await Promise.resolve();
    });
    expect(puts.length).toBeGreaterThan(0);
    await waitFor(() => expect(copy).toEqual([]));
    await act(async () => {
      finishOlder({ status: 200, body: { messages: [{ id: "m1", from: "owner", text: "Pre-clear older", at: iso(T0 - 120_000) }], next: null } });
      await Promise.resolve();
    });
    await screen.findByText("Pre-clear older");
    // Now send a post-Clear message: the offline write must contain ONLY post-Clear messages, never pre-Clear ones.
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Post-clear send" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await within(screen.getByTestId("companion-thread")).findByText("Post-clear reply");
    await waitFor(() => expect(puts).toHaveLength(2));
    const afterClear = puts[1]!;
    expect(afterClear.some((e) => e.body.includes("Pre-clear older"))).toBe(false);
    expect(afterClear.some((e) => e.body.includes("Pre-clear live"))).toBe(false);
    expect(afterClear.some((e) => e.body.includes("Post-clear send"))).toBe(true);
    expect(afterClear.some((e) => e.body.includes("Post-clear reply"))).toBe(true);
  });

  it("does not write companion messages to the offline copy when a committed send's reread reports session ended", async () => {
    let sentOnce = false;
    const puts: OfflineEntry[][] = [];
    const status = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => status,
      turnOn: async () => status,
      turnOff: async () => status,
      clear: async () => status,
      put: async (_scope, entries) => (puts.push([...entries]), status),
      read: async () => ({ ok: true, value: null }),
    };
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        if (sentOnce) return { status: 401, body: { error: "signed_out" } };
        return {
          status: 200,
          body: { messages: [{ id: "m1", from: "owner", text: "Initial", at: iso(T0 - 60_000) }], next: null },
        };
      }
      if (r.path === "/v1/web/chat/messages") {
        sentOnce = true;
        // Gap after m1 forces a tail reread which returns 401 signed_out.
        return {
          status: 200,
          body: {
            thread: { id: "cmp-1", segment: 1 },
            message: { id: "m4", from: "owner", text: "After gap", at: iso(T0) },
            answer: { id: "m5", from: "buddy", text: "Reply", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    const ended = vi.fn();
    render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={store}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={ended}
      />,
    );
    await screen.findByText("Initial");
    await waitFor(() => expect(puts.length).toBe(1));
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "After gap" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await screen.findByText("After gap");
    // The committed exchange left the outbox: the server's reply is in the thread and no failed receipt remains.
    await within(screen.getByTestId("companion-thread")).findByText("Reply");
    expect(screen.queryByTestId("companion-outgoing")).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    // The reread said signed out, so the host is told that and not the vaguer session_ended (it checks the account differently).
    expect(ended).toHaveBeenCalledWith("signed_out");
    // The committed send stays visible on screen, while its ended-session reread writes nothing new to the offline store.
    expect(puts.length).toBe(1);
  });

  it("moves focus off Send before an ended session locks it, and offers Try again after an unconfirmed account check until one confirms", async () => {
    let sentOnce = false;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        if (sentOnce) return { status: 401, body: { error: "signed_out" } };
        return { status: 200, body: { messages: [{ id: "m1", from: "owner", text: "Initial", at: iso(T0 - 60_000) }], next: null } };
      }
      if (r.path === "/v1/web/chat/messages") {
        sentOnce = true;
        // The person tabs onto Send while the request is in flight, so the session ends with focus on it.
        screen.getByRole("button", { name: appEn.companion.send }).focus();
        return {
          status: 200,
          body: {
            thread: { id: "cmp-1", segment: 1 },
            message: { id: "m4", from: "owner", text: "After gap", at: iso(T0) },
            answer: { id: "m5", from: "buddy", text: "Reply", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    // The first check fails (the account could not be read), the second confirms the person is still signed in.
    const ended = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={null}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={ended}
      />,
    );
    await screen.findByText("Initial");
    const box = screen.getByLabelText<HTMLTextAreaElement>(appEn.companion.messageLabel);
    fireEvent.change(box, { target: { value: "After gap" } });
    const send = screen.getByRole("button", { name: appEn.companion.send });
    await act(async () => {
      fireEvent.click(send);
    });
    // Focus left Send for the box before the lock disabled it, and the failed check offers a retry on this same mount.
    const again = await screen.findByTestId("companion-recheck");
    expect(document.activeElement).toBe(box);
    expect(ended).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(again);
    });
    expect(ended).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.queryByTestId("companion-recheck")).toBeNull());
    expect(document.activeElement).toBe(box);
  });

  it("moves focus to the box before a second refusal removes the focused account-check Try again", async () => {
    let sentOnce = false;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") {
        if (sentOnce) return { status: 401, body: { error: "signed_out" } };
        return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        if (sentOnce) return { status: 401, body: { error: "signed_out" } };
        return { status: 200, body: { messages: [{ id: "m1", from: "owner", text: "Initial", at: iso(T0 - 60_000) }], next: null } };
      }
      if (r.path === "/v1/web/chat/messages") {
        sentOnce = true;
        return {
          status: 200,
          body: {
            thread: { id: "cmp-1", segment: 1 },
            message: { id: "m4", from: "owner", text: "After gap", at: iso(T0) },
            answer: { id: "m5", from: "buddy", text: "Reply", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    // Every account check is unconfirmed, so Try again stays on screen until a refusal removes it.
    const ended = vi.fn().mockResolvedValue(false);
    // The switch poll's own callback is taken from the interval, so the test fires it by hand rather than sleeping.
    const timers: Array<() => void> = [];
    const realSetInterval: (...a: unknown[]) => unknown = globalThis.setInterval as unknown as (...a: unknown[]) => unknown;
    const spy = vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
      if (ms === 30_000) {
        timers.push(fn);
        return 0 as unknown as ReturnType<typeof setInterval>;
      }
      return realSetInterval(fn, ms, ...rest) as ReturnType<typeof setInterval>;
    }) as typeof setInterval);
    try {
      render(
        <PhoneManutThread
          s={appEn}
          client={client}
          workspaces={[WS_A]}
          needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
          live
          visible
          now={T0}
          briefs={[]}
          offline={null}
          keepWords={{ you: "You", manut: "Manut" }}
          reason="r"
          ended={ended}
        />,
      );
      await screen.findByText("Initial");
      const box = screen.getByLabelText<HTMLTextAreaElement>(appEn.companion.messageLabel);
      fireEvent.change(box, { target: { value: "After gap" } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      });
      const again = await screen.findByTestId("companion-recheck");
      again.focus();
      expect(document.activeElement).toBe(again);
      const calls = ended.mock.calls.length;
      // The poll sees the ended session a second time while Try again holds focus.
      await act(async () => {
        for (const tick of timers) tick();
      });
      await waitFor(() => expect(ended.mock.calls.length).toBeGreaterThan(calls));
      expect(document.activeElement).toBe(box);
    } finally {
      spy.mockRestore();
    }
  });
});

function nobodyBackend(): MacBackend {
  return {
    vault: memoryVault(),
    timers: systemTimers,
    now: () => Date.now(),
    passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
    relay: async () => "on",
    pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => ({ ok: false, end: { why: "refused" } }),
  };
}

describe("PhoneFrame focus restoration and workspace-scoped daily briefs (#759 CodeRabbit)", () => {
  it("restores focus when an approval refresh settles a focused approval without an offline event or voice engine", async () => {
    const WS_A2: CloudWorkspace = { id: "t_a2", name: "Noi Studio", ownerName: "Noi", role: "owner", you: "o-a", ready: true };
    let shopCalls = 0;
    let settled = false;
    let releaseRecheck: () => void = () => undefined;
    const recheckGate = new Promise<void>((resolve) => {
      releaseRecheck = resolve;
    });
    const host: MobileHost = {
      YourMac: () => null,
      // No voice engine (`cloudMayTalk` stays false) and online stays true (`cloudLive` stays true).
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") {
            shopCalls += 1;
            if (shopCalls >= 2) await recheckGate;
            return { status: 200, body: { shops: [WS_A, WS_A2] } };
          }
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") {
            if (r.query?.shop === WS_A2.id && !settled) {
              // Triggers one deduplicated `ended()` -> `check()` recovery refresh after read 1.
              return { status: 401, body: { error: "session_ended" } };
            }
            if (r.query?.shop === WS_A.id) {
              if (r.query?.state === "open") {
                return { status: 200, body: { state: "open", approvals: settled ? [] : [approval("req-focus", { text: "Send invoice #42" })] } };
              }
              return {
                status: 200,
                body: {
                  state: "recent",
                  approvals: settled
                    ? [
                        approval("req-focus", {
                          text: "Send invoice #42",
                          standing: {
                            state: "decided",
                            reason: "decided",
                            decision: { requestId: "req-focus", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 },
                          },
                        }),
                      ]
                    : [],
                },
              };
            }
            return { status: 200, body: { state: r.query?.state, approvals: [] } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    const ask = await screen.findByTestId("companion-ask");
    const approveBtn = within(ask).getByRole("button", { name: appEn.approve });
    approveBtn.focus();
    expect(document.activeElement).toBe(approveBtn);
    await waitFor(() => expect(shopCalls).toBeGreaterThanOrEqual(2));
    // Refresh settles `req-focus` without any offline event; `cloudLive` stays true and `cloudMayTalk` stays false.
    settled = true;
    await act(async () => {
      releaseRecheck();
      await Promise.resolve();
    });
    const settledCard = await screen.findByTestId("companion-settled");
    await waitFor(() => expect(document.activeElement).toBe(settledCard));
    expect(document.activeElement).not.toBe(document.body);
  });

  it("passes daily summaries to PhoneManutThread only when the active workspace is the companion workspace", async () => {
    const WS_B_OWNED: CloudWorkspace = { id: "t_b_owned", name: "Khao Soi", ownerName: "Fon", role: "owner", you: "o-a", ready: true };
    const prefs = createMemoryPrefsStore();
    await prefs.update({ activeWorkspace: WS_B_OWNED.id });
    const host: MobileHost = {
      YourMac: () => null,
      prefs,
      controls: createCloudControlsFactory({ isOnline: () => true }),
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A, WS_B_OWNED] } };
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [{ id: "m1", from: "buddy", text: "Hello from A", at: iso(T0 - 120_000) }], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state, approvals: [] } };
          if (r.path === "/v1/web/feed") {
            const posts =
              r.query?.shop === WS_B_OWNED.id
                ? [{ id: "sum-b", kind: "summary", member: "manut", at: iso(T0 - 60_000), text: "Workspace B brief only", opens: null, params: {} }]
                : [{ id: "sum-a", kind: "summary", member: "manut", at: iso(T0 - 60_000), text: "Workspace A brief only", opens: null, params: {} }];
            return { status: 200, body: { posts, next: null } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Hello from A");
    // Home confirms Workspace B's feed (with its daily summary) has loaded, yet WS_A's companion thread does not draw it.
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    await screen.findByTestId("home-feed");
    expect(await screen.findAllByText("Workspace B brief only")).not.toHaveLength(0);
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    expect(within(thread).queryByTestId("companion-brief")).toBeNull();
    expect(within(thread).queryByText("Workspace B brief only")).toBeNull();

    // Switching the active workspace back to WS_A (the companion workspace) shows WS_A's own summary in the thread.
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    const group = await screen.findByTestId("settings-workspaces");
    fireEvent.click(within(group).getByText(WS_A.name));
    fireEvent.click(screen.getByTestId("settings-close"));
    fireEvent.click(screen.getByTestId("shell-tab-manut"));
    expect(await within(thread).findByText("Workspace A brief only")).toBeTruthy();
  });

  it("suppresses open cards in ManutThread and Home using settledIds beyond the six shown recent entries", async () => {
    // 7 settled approvals (the 7th older one is in `settledIds` but outside `recent`'s 6-card cap) + open copy of the 7th.
    const recentSix = Array.from({ length: 6 }, (_, i) =>
      approval(`req-r${i + 1}`, {
        createdAt: T0 - (i + 1) * 10_000,
        text: `Recent ${i + 1}`,
        standing: {
          state: "decided",
          reason: "decided",
          decision: { requestId: `req-r${i + 1}`, optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 - (i + 1) * 1000 },
        },
      }),
    );
    const seventh = approval("req-seventh", {
      createdAt: T0 - 90_000,
      text: "Seventh settled request",
      standing: {
        state: "decided",
        reason: "decided",
        decision: { requestId: "req-seventh", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 - 90_000 },
      },
    });
    const host: MobileHost = {
      YourMac: () => null,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A] } };
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") {
            if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [approval("req-seventh", { text: "Seventh settled request" }), approval("req-open", { text: "Still waiting" })] } };
            return { status: 200, body: { state: "recent", approvals: [...recentSix, seventh] } };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    const thread = await screen.findByTestId("companion-thread");
    expect(await within(thread).findByText("Still waiting")).toBeTruthy();
    expect(within(thread).queryByText("Seventh settled request")).toBeNull();
    fireEvent.click(screen.getByTestId("shell-tab-home"));
    await screen.findByTestId("home-clear").catch(() => undefined);
    // Home's waiting count only includes `req-open` (1), excluding `req-seventh` from `settledIds`.
    expect(await screen.findByText(phoneWords.frame["phone.needsYouCount"].replace("{count}", "1"))).toBeTruthy();
  });

  it("keeps canSend false while an account check locks sending, and restores the poll result after confirmation", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let companionCalls = 0;
      let releaseCheck: (signedIn: boolean) => void = () => undefined;
      const { client } = makeClient(async (r) => {
        if (r.path === "/v1/web/chat/companion") {
          companionCalls += 1;
          if (companionCalls === 2) return { status: 401, body: { error: "session_ended" } };
          return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
        }
        if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
        return { status: 200, body: {} };
      });
      const seen: (boolean | null)[] = [];
      render(
        <PhoneManutThread
          s={appEn}
          client={client}
          workspaces={[WS_A]}
          needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
          live
          visible
          now={T0}
          briefs={[]}
          offline={null}
          keepWords={{ you: "You", manut: "Manut" }}
          reason="r"
          ended={() => new Promise<boolean>((resolve) => (releaseCheck = resolve))}
          onCanSend={(_shop, can) => seen.push(can)}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(seen.at(-1)).toBe(true);
      // Poll 2 gets 401 session_ended: locks sending (`sessionOver = true`), `canSend` drops to `false`.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(seen.at(-1)).toBe(false);
      // Poll 3 returns `canSend: true` while the account check is still pending: `canSend` must stay `false`.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(seen.at(-1)).toBe(false);
      // Once the account check confirms the session, the kept `switchNow: true` poll result takes effect.
      await act(async () => {
        releaseCheck(true);
        await Promise.resolve();
      });
      expect(seen.at(-1)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("distinguishes pre-admission 503 chat_unavailable and history GETs (unavailable) from post-commit callId (unconfirmed)", async () => {
    const pager = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    const { client: clientPre } = makeClient(async () => ({ status: 503, body: { error: "chat_unavailable" } }));
    expect(await openCompanion(manutThreadApi(clientPre), WS_A.id)).toEqual({ ok: false, why: "unavailable" });
    expect(await readOlder(manutThreadApi(clientPre), WS_A.id, { ...pager, queue: [{ id: "cmp-0", segment: 0 }], done: false })).toEqual({ ok: false, why: "unavailable" });
    expect(await sendToCompanion(manutThreadApi(clientPre), WS_A.id, "Hello", pager)).toEqual({ ok: false, why: "unavailable" });

    const { client: clientCommitted } = makeClient(async () => ({ status: 503, body: { error: "chat_unavailable", callId: "call-1" } }));
    expect(await sendToCompanion(manutThreadApi(clientCommitted), WS_A.id, "Hello", pager)).toEqual({ ok: false, why: "offline" });

    // In ManutThread, 503 chat_unavailable with callId shows Not confirmed with no Try again,
    // while pre-admission 503 chat_unavailable (no callId) shows Didn't send with Try again.
    let mode: "committed" | "preadmission" = "committed";
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      if (r.path === "/v1/web/chat/messages") {
        return mode === "committed"
          ? { status: 503, body: { error: "chat_unavailable", callId: "call-1" } }
          : { status: 503, body: { error: "chat_unavailable" } };
      }
      return { status: 200, body: {} };
    });
    render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={null}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={async () => true}
      />,
    );
    const box = await screen.findByLabelText(appEn.companion.messageLabel);
    fireEvent.change(box, { target: { value: "Ambiguous commit" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.notConfirmed);
    expect(screen.queryByTestId("companion-again")).toBeNull();

    mode = "preadmission";
    fireEvent.change(box, { target: { value: "Pre-admission failure" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(screen.getAllByTestId("companion-receipt").at(-1)?.textContent).toContain(appEn.companion.notSent);
    expect(screen.getByTestId("companion-again")).toBeTruthy();
  });

  it("drops offline provenance for a send whose session saw an ending while in flight, while saving a post-recovery send", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const puts: OfflineEntry[][] = [];
      let companionCalls = 0;
      let releaseSend: (reply: CloudReply) => void = () => undefined;
      let sendCount = 0;
      const { client } = makeClient(async (r) => {
        if (r.path === "/v1/web/chat/companion") {
          companionCalls += 1;
          if (companionCalls === 2) return { status: 401, body: { error: "session_ended" } };
          return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
        }
        if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [{ id: "m1", from: "buddy", text: "Initial", at: iso(T0 - 60_000) }], next: null } };
        if (r.path === "/v1/web/chat/messages") {
          sendCount += 1;
          if (sendCount === 1) return new Promise<CloudReply>((resolve) => (releaseSend = resolve));
          return {
            status: 200,
            body: {
              thread: { id: "cmp-1", segment: 1 },
              message: { id: "m4", from: "owner", text: "Second send", at: iso(T0 + 2000) },
              answer: { id: "m5", from: "buddy", text: "Second reply", at: iso(T0 + 3000) },
            },
          };
        }
        return { status: 200, body: {} };
      });
      const done = { ok: true as const, value: { on: true, bytes: 0 } };
      const store: OfflineStore = {
        status: async () => done,
        turnOn: async () => done,
        turnOff: async () => done,
        clear: async () => done,
        put: async (_scope, entries) => (puts.push([...entries]), done),
        read: async () => ({ ok: true, value: null }),
      };
      render(
        <PhoneManutThread
          s={appEn}
          client={client}
          workspaces={[WS_A]}
          needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
          live
          visible
          now={T0}
          briefs={[]}
          offline={store}
          keepWords={{ you: "You", manut: "Manut" }}
          reason="r"
          ended={async () => true}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      const putsBefore = puts.length;
      const box = screen.getByLabelText(appEn.companion.messageLabel);
      fireEvent.change(box, { target: { value: "In-flight across ending" } });
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      // While the first send is in flight, a poll hits 401 session_ended and recovers immediately (`ended` returns true).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      // Now the first send resolves after recovery: receipt is shown on screen, but NOT saved to offline store.
      await act(async () => {
        releaseSend({
          status: 200,
          body: {
            thread: { id: "cmp-1", segment: 1 },
            message: { id: "m2", from: "owner", text: "In-flight across ending", at: iso(T0) },
            answer: { id: "m3", from: "buddy", text: "Reply 1", at: iso(T0 + 1000) },
          },
        });
        await Promise.resolve();
      });
      await within(screen.getByTestId("companion-thread")).findByText("Reply 1");
      expect(puts.length).toBe(putsBefore);

      // A new send started after recovery DOES persist to the offline store.
      fireEvent.change(box, { target: { value: "Second send" } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
      });
      await within(screen.getByTestId("companion-thread")).findByText("Second reply");
      expect(puts.length).toBeGreaterThan(putsBefore);
      expect(puts.at(-1)?.some((e) => e.id === "companion/cmp-1/m4")).toBe(true);
      expect(puts.some((batch) => batch.some((e) => e.id === "companion/cmp-1/m2" || e.id === "companion/cmp-1/m3"))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves focus to the approval article before replacing a focused pass-on form on 200", async () => {
    const moneyAsk = decodedAsk(WS_B, "req-pass-focus", { kind: "money", text: "Pay supplier 8,000 baht." });
    let releasePass: (reply: CloudReply) => void = () => undefined;
    const { client } = makeClient(async (r) => {
      if (r.path.endsWith("/pass-on")) return new Promise<CloudReply>((resolve) => (releasePass = resolve));
      return { status: 200, body: {} };
    });
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_B]}
        needs={{ ok: true, asks: [moneyAsk], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={T0}
      />,
    );
    const form = await screen.findByTestId("companion-pass-on");
    const box = within(form).getByLabelText<HTMLTextAreaElement>(appEn.companion.passOnNote("Lek"));
    fireEvent.change(box, { target: { value: "Please approve." } });
    fireEvent.click(within(form).getByRole("button", { name: appEn.companion.passOn("Lek") }));
    // Helper re-focuses the note box while the POST is pending; 200 moves focus to the card article before unmounting the form.
    box.focus();
    expect(document.activeElement).toBe(box);
    await act(async () => {
      releasePass({ status: 200, body: {} });
      await Promise.resolve();
    });
    expect(await screen.findByTestId("companion-passed")).toBeTruthy();
    const article = screen.getByTestId("companion-ask").querySelector("article[data-ask='req-pass-focus']")!;
    expect(document.activeElement).toBe(article);
  });

  it("clears the session and offline copy immediately when Pass on returns 401 signed_out", async () => {
    let clears = 0;
    let shopCalls = 0;
    const done = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => {
        clears += 1;
        return done;
      },
      put: async () => done,
      read: async () => ({ ok: true, value: null }),
    };
    const host: MobileHost = {
      YourMac: () => null,
      offline: store,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") {
            shopCalls += 1;
            if (shopCalls === 1) return { status: 200, body: { shops: [WS_B] } };
            return { error: "offline" };
          }
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") {
            if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [approval("req-pass-out", { kind: "money", text: "Transfer 2,000 baht." })] } };
            return { status: 200, body: { state: "recent", approvals: [] } };
          }
          if (r.path.endsWith("/pass-on")) return { status: 401, body: { error: "signed_out" } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    const form = await screen.findByTestId("companion-pass-on");
    fireEvent.change(within(form).getByLabelText(appEn.companion.passOnNote("Lek")), { target: { value: "Check this." } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: appEn.companion.passOn("Lek") }));
    });
    // Cleared immediately without making a second `/v1/web/shops` check that could fail unreachable.
    await waitFor(() => expect(clears).toBe(1));
    expect(await screen.findByTestId("cloud-account")).toBeTruthy();
    expect(screen.queryByTestId("companion-thread")).toBeNull();
    expect(shopCalls).toBe(1);
  });

  it("attaches focus tracking when signing in after machine discovery has already finished", async () => {
    let signedIn = false;
    let settled = false;
    let shopCalls = 0;
    let releaseRecheck: () => void = () => undefined;
    const recheckGate = new Promise<void>((resolve) => {
      releaseRecheck = resolve;
    });
    const WS_A2: CloudWorkspace = { id: "t_a2", name: "Noi Studio", ownerName: "Noi", role: "owner", you: "o-a", ready: true };
    const host: MobileHost = {
      YourMac: () => null,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/auth/email/code") return { status: 200, body: { sent: true, expiresIn: 600, resendIn: 60 } };
          if (r.path === "/v1/web/sign-in") {
            signedIn = true;
            return { status: 200, body: { signedIn: true } };
          }
          if (r.path === "/v1/web/shops") {
            if (!signedIn) return { status: 401, body: { error: "signed_out", emailSignIn: true } };
            shopCalls += 1;
            if (shopCalls >= 2) await recheckGate;
            return { status: 200, body: { shops: [WS_A, WS_A2] } };
          }
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") {
            if (r.query?.shop === WS_A2.id && !settled) return { status: 401, body: { error: "session_ended" } };
            if (r.query?.shop === WS_A.id) {
              if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: settled ? [] : [approval("req-late-signin", { text: "Approve after sign-in" })] } };
              return {
                status: 200,
                body: {
                  state: "recent",
                  approvals: settled
                    ? [
                        approval("req-late-signin", {
                          text: "Approve after sign-in",
                          standing: {
                            state: "decided",
                            reason: "decided",
                            decision: { requestId: "req-late-signin", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 },
                          },
                        }),
                      ]
                    : [],
                },
              };
            }
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => signedIn,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    // Machine discovery completes while signed out (BareFrame renders cloud-account with Sign in with email).
    const card = await screen.findByTestId("cloud-account");
    fireEvent.click(await within(card).findByRole("button", { name: cloudEn.start }));
    fireEvent.change(within(card).getByLabelText(cloudEn.emailLabel), { target: { value: "fon@example.com" } });
    fireEvent.click(within(card).getByRole("button", { name: cloudEn.sendCode }));
    fireEvent.change(await within(card).findByLabelText(cloudEn.codeLabel), { target: { value: "123456" } });

    const ask = await screen.findByTestId("companion-ask");
    const approveBtn = within(ask).getByRole("button", { name: appEn.approve });
    approveBtn.focus();
    expect(document.activeElement).toBe(approveBtn);
    await waitFor(() => expect(shopCalls).toBeGreaterThanOrEqual(2));
    settled = true;
    await act(async () => {
      releaseRecheck();
      await Promise.resolve();
    });
    const settledCard = await screen.findByTestId("companion-settled");
    await waitFor(() => expect(document.activeElement).toBe(settledCard));
  });

  it("matches settled focus replacement by workspace and request ID when two workspaces share a request ID", async () => {
    let shopCalls = 0;
    let settled = false;
    let releaseRecheck: () => void = () => undefined;
    const recheckGate = new Promise<void>((resolve) => {
      releaseRecheck = resolve;
    });
    const host: MobileHost = {
      YourMac: () => null,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") {
            shopCalls += 1;
            if (shopCalls >= 2) await recheckGate;
            return { status: 200, body: { shops: [WS_A, WS_B] } };
          }
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") {
            if (r.query?.shop === WS_A.id) {
              if (r.query?.state === "open") {
                return { status: 200, body: { state: "open", approvals: [approval("req-shared", { createdAt: T0 - 120_000, text: "Workspace A ask" })] } };
              }
              return { status: 200, body: { state: "recent", approvals: [] } };
            }
            if (r.query?.shop === WS_B.id) {
              if (!settled) {
                if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [approval("req-shared", { createdAt: T0 - 60_000, text: "Workspace B ask" })] } };
                return { status: 401, body: { error: "session_ended" } };
              }
              if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [] } };
              return {
                status: 200,
                body: {
                  state: "recent",
                  approvals: [
                    approval("req-shared", {
                      createdAt: T0 - 60_000,
                      text: "Workspace B ask",
                      standing: {
                        state: "decided",
                        reason: "decided",
                        decision: { requestId: "req-shared", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 },
                      },
                    }),
                  ],
                },
              };
            }
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    await screen.findByText("Workspace B ask");
    const asks = await screen.findAllByTestId("companion-ask");
    const askB = asks.find((el) => el.textContent?.includes("Workspace B ask"))!;
    const approveB = within(askB).getByRole("button", { name: appEn.approve });
    approveB.focus();
    expect(document.activeElement).toBe(approveB);
    await waitFor(() => expect(shopCalls).toBeGreaterThanOrEqual(2));
    settled = true;
    await act(async () => {
      releaseRecheck();
      await Promise.resolve();
    });
    const settledB = await screen.findByTestId("companion-settled");
    await waitFor(() => expect(document.activeElement).toBe(settledB));
    expect(settledB.getAttribute("data-ask-focus")).toBe(`${WS_B.id}/req-shared`);
  });

  it("keeps companion and approval offline writes scoped to the active workspace without overwriting it with another workspace", async () => {
    const WS_B_OWNED: CloudWorkspace = { id: "t_b_owned", name: "Khao Soi", ownerName: "Fon", role: "owner", you: "o-b", ready: true };
    const puts: Array<{ scope: { person: string; workspace: string }; entries: OfflineEntry[] }> = [];
    let holdGate: Promise<void> | null = null;
    let notifyStatusGate: (() => void) | null = null;
    let sendSeq = 0;
    const threadMessages = [{ id: "m1", from: "buddy", text: "Hello from A", at: iso(T0 - 120_000) }];
    const prefs = createMemoryPrefsStore();
    await prefs.update({ activeWorkspace: WS_B_OWNED.id });
    const done = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => {
        if (holdGate) {
          notifyStatusGate?.();
          await holdGate;
        }
        return done;
      },
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => done,
      put: async (scope, entries) => {
        puts.push({ scope, entries: [...entries] });
        return done;
      },
      read: async () => ({ ok: true, value: null }),
    };
    const host: MobileHost = {
      YourMac: () => null,
      prefs,
      offline: store,
      controls: createCloudControlsFactory({ isOnline: () => true }),
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A, WS_B_OWNED] } };
          if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [] } };
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [...threadMessages], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") {
            if (r.query?.state === "open" && r.query?.shop === WS_B_OWNED.id) {
              return { status: 200, body: { state: "open", approvals: [approval("req-b", { text: "Approve for B" })] } };
            }
            if (r.query?.state === "open" && r.query?.shop === WS_A.id) {
              return { status: 200, body: { state: "open", approvals: [approval("req-a", { text: "Approve for A" })] } };
            }
            return { status: 200, body: { state: r.query?.state, approvals: [] } };
          }
          if (r.path === "/v1/web/chat/messages") {
            sendSeq += 1;
            const mId = sendSeq === 1 ? "m2" : "m4";
            const aId = sendSeq === 1 ? "m3" : "m5";
            const msg = { id: mId, from: "owner", text: `Send ${sendSeq} in A`, at: iso(T0 + sendSeq * 2000) };
            const ans = { id: aId, from: "buddy", text: `Reply ${sendSeq} in A`, at: iso(T0 + sendSeq * 2000 + 1000) };
            threadMessages.push(msg, ans);
            return {
              status: 200,
              body: {
                thread: { id: "cmp-1", segment: 1 },
                message: msg,
                answer: ans,
              },
            };
          }
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Hello from A");
    await waitFor(() => expect(puts.some((p) => p.scope.workspace === WS_B_OWNED.id)).toBe(true));
    // Companion of WS_A must never write under WS_A's scope while WS_B_OWNED is active.
    expect(puts.some((p) => p.scope.workspace === WS_A.id)).toBe(false);

    // Sending in WS_A's companion while WS_B_OWNED is selected still does not write WS_A to offline storage.
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Send 1 in A" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await within(thread).findByText("Reply 1 in A");
    expect(puts.some((p) => p.scope.workspace === WS_A.id)).toBe(false);

    // Switching active workspace preference from B to A refreshes both A's companion and A's already-loaded asks into storage.
    await act(async () => {
      await prefs.update({ activeWorkspace: WS_A.id });
    });
    await waitFor(() => {
      const aPuts = puts.filter((p) => p.scope.workspace === WS_A.id);
      expect(aPuts.some((p) => p.entries.some((e) => e.id === "companion/cmp-1/m2"))).toBe(true);
      expect(aPuts.some((p) => p.entries.some((e) => e.id === "ask/req-a"))).toBe(true);
    });

    // Send 2 in WS_A (fresh m4/m5): wait until its save actually enters store.status() on holdGate,
    // then perform a preference-only switch back to WS_B_OWNED, release holdGate, and confirm m4/m5 never put.
    let releaseHold: () => void = () => undefined;
    holdGate = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    const statusAtGate = new Promise<void>((resolve) => {
      notifyStatusGate = resolve;
    });
    const putsForABeforeSwitch = puts.filter((p) => p.scope.workspace === WS_A.id).length;
    const putsForBBeforeSwitch = puts.filter((p) => p.scope.workspace === WS_B_OWNED.id).length;
    fireEvent.change(await screen.findByLabelText(appEn.companion.messageLabel), { target: { value: "Send 2 in A" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    await statusAtGate;
    holdGate = null;
    notifyStatusGate = null;
    await act(async () => {
      await prefs.update({ activeWorkspace: WS_B_OWNED.id });
      releaseHold();
      await Promise.resolve();
    });
    await waitFor(() => expect(puts.filter((p) => p.scope.workspace === WS_B_OWNED.id).length).toBeGreaterThan(putsForBBeforeSwitch));
    expect(puts.filter((p) => p.scope.workspace === WS_A.id).length).toBe(putsForABeforeSwitch);
    expect(puts.some((p) => p.entries.some((e) => e.id.includes("m4") || e.id.includes("m5")))).toBe(false);
  });

  it("uses one polite status role (never alert) for AskCard unclear warnings while keeping warn banner styling", () => {
    const ask: Ask = { shop: WS_A, approval: decodedAsk(WS_A, "req-warn", { text: "Send update?" }).approval };
    render(
      <AskCard
        s={appEn}
        ask={ask}
        outcome={{ outcome: { kind: "unclear" }, tone: "warn", text: appEn.unclear }}
        busy={null}
        live
        holdUnclear
        onAnswer={() => undefined}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    const status = screen.getByRole("status");
    expect(status.className).toContain("banner warn");
    expect(status.textContent).toBe(appEn.unclear);
  });

  it("retries a refused opening companion read once after confirmed recovery without losing pager on later refusals", async () => {
    let companionCalls = 0;
    let checkCalls = 0;
    let allowOpen = false;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") {
        companionCalls += 1;
        if (!allowOpen) return { status: 401, body: { error: "session_ended" } };
        return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        return { status: 200, body: { messages: [{ id: "m1", from: "buddy", text: "Recovered hello", at: iso(T0) }], next: null } };
      }
      return { status: 200, body: {} };
    });
    const ended = async () => {
      checkCalls += 1;
      allowOpen = true;
      return true;
    };
    render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={null}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={ended}
      />,
    );
    expect(await screen.findByText("Recovered hello")).toBeTruthy();
    expect(companionCalls).toBe(2);
    expect(checkCalls).toBe(1);
    expect(screen.queryByTestId("companion-problem")).toBeNull();
  });

  it("does not re-save opening messages rejected by an ending even when a subsequent send persists", async () => {
    const puts: Array<{ scope: { person: string; workspace: string }; entries: OfflineEntry[] }> = [];
    let holdFirstStatus: Promise<void> | null = null;
    let releaseFirstStatus: () => void = () => undefined;
    let notifyFirstStatus: (() => void) | null = null;
    const done = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => {
        if (holdFirstStatus) {
          notifyFirstStatus?.();
          await holdFirstStatus;
        }
        return done;
      },
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => done,
      put: async (scope, entries) => (puts.push({ scope, entries: [...entries] }), done),
      read: async () => ({ ok: true, value: null }),
    };
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") {
        return { status: 200, body: { current: { id: "cmp-2", segment: 2 }, earlier: [{ id: "cmp-1", segment: 1 }], canSend: true } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-2") {
        const olderFiller = Array.from({ length: 29 }, (_, i) => ({
          id: `fill-${i}`,
          from: "buddy",
          text: `Filler ${i}`,
          at: iso(T0 - (120 - i) * 1000),
        }));
        return {
          status: 200,
          body: {
            messages: [...olderFiller, { id: "m2", from: "buddy", text: "Pre-ending opening", at: iso(T0 - 60_000) }],
            next: null,
          },
        };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        return { status: 401, body: { error: "session_ended" } };
      }
      if (r.path === "/v1/web/chat/messages") {
        return {
          status: 200,
          body: {
            thread: { id: "cmp-2", segment: 2 },
            message: { id: "m3", from: "owner", text: "Post-recovery send", at: iso(T0) },
            answer: { id: "m4", from: "buddy", text: "Post-recovery reply", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    holdFirstStatus = new Promise<void>((resolve) => (releaseFirstStatus = resolve));
    const firstStatusEntered = new Promise<void>((resolve) => (notifyFirstStatus = resolve));
    render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={store}
        keepWords={{ you: "You", manut: "Manut" }}
        reason="r"
        ended={async () => true}
      />,
    );
    await screen.findByText("Pre-ending opening");
    await firstStatusEntered;
    holdFirstStatus = null;
    notifyFirstStatus = null;

    // Trigger Show earlier messages which hits 401 session_ended while opening's save is awaiting store.status().
    await act(async () => {
      fireEvent.click(screen.getByTestId("companion-earlier"));
      await Promise.resolve();
    });
    // Release the held opening save: it must be rejected by the ending check, leaving Pre-ending opening visible.
    await act(async () => {
      releaseFirstStatus();
      await Promise.resolve();
    });
    expect(puts).toHaveLength(0);
    expect(screen.getByText("Pre-ending opening")).toBeTruthy();

    // Subsequent send succeeds and saves ONLY m3/m4, never restoring the rejected m2 opening message.
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Post-recovery send" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await within(screen.getByTestId("companion-thread")).findByText("Post-recovery reply");
    expect(puts.length).toBeGreaterThan(0);
    expect(puts.some((p) => p.entries.some((e) => e.id === "companion/cmp-2/m3"))).toBe(true);
    expect(puts.some((p) => p.entries.some((e) => e.id === "companion/cmp-2/m2"))).toBe(false);
  });

  it("preserves user focus if moved away while Pass on fails with 409 already_passed", async () => {
    const moneyAsk = decodedAsk(WS_B, "req-pass-409", { kind: "money", text: "Pay supplier 9,000 baht." });
    let releasePass: (reply: CloudReply) => void = () => undefined;
    const { client } = makeClient(async (r) => {
      if (r.path.endsWith("/pass-on")) return new Promise<CloudReply>((resolve) => (releasePass = resolve));
      return { status: 200, body: {} };
    });
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_B]}
        needs={{ ok: true, asks: [moneyAsk], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={() => undefined}
        onPassedOn={() => undefined}
        now={T0}
      />,
    );
    const form = await screen.findByTestId("companion-pass-on");
    const box = within(form).getByLabelText<HTMLTextAreaElement>(appEn.companion.passOnNote("Lek"));
    fireEvent.change(box, { target: { value: "Please approve" } });
    fireEvent.submit(form);

    // Move focus to the card's sibling Retry/other button or outer control before 409 already_passed lands.
    const external = document.createElement("button");
    external.textContent = "Other";
    document.body.appendChild(external);
    external.focus();
    expect(document.activeElement).toBe(external);

    await act(async () => {
      releasePass({ status: 409, body: { error: "already_passed" } });
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(external);
    external.remove();
  });

  it("runs local sign-out cleanup immediately when GET /v1/web/approvals returns 401 signed_out even if /v1/web/shops is unreachable", async () => {
    let shopsCalls = 0;
    const clearCalls: number[] = [];
    const done = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (clearCalls.push(1), done),
      put: async () => done,
      read: async () => ({ ok: true, value: null }),
    };
    const host: MobileHost = {
      YourMac: () => null,
      offline: store,
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") {
            shopsCalls += 1;
            if (shopsCalls === 1) return { status: 200, body: { shops: [WS_A] } };
            return { error: "offline" };
          }
          if (r.path === "/v1/web/approvals") return { status: 401, body: { error: "signed_out" } };
          return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], threads: [], posts: [], next: null, messages: [] } };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    await screen.findByRole("button", { name: cloudEn.start });
    expect(clearCalls.length).toBeGreaterThan(0);
  });

  it("removes settled approvals from the existing sealed offline copy while preserving unrelated chat and feed entries", async () => {
    const entries = new Map<string, OfflineEntry>([
      ["feed:post-1", { kind: "feed", id: "post-1", at: T0 - 10_000, body: JSON.stringify({ text: "Daily feed post", ask: false }) }],
      ["thread:companion", { kind: "thread", id: "companion", at: T0 - 5000, body: JSON.stringify({ title: "Manut" }) }],
      ["message:companion/m1", { kind: "message", id: "companion/m1", at: T0 - 5000, body: JSON.stringify({ thread: "companion", from: "Manut", text: "Kept message" }) }],
    ]);
    let savedAt = T0;
    const done = { ok: true as const, value: { on: true, bytes: 100 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (entries.clear(), done),
      put: async (_scope, batch, now) => {
        savedAt = now;
        for (const e of batch) entries.set(`${e.kind}:${e.id}`, e);
        return done;
      },
      read: async () => ({ ok: true, value: { scope: { person: "o-a", workspace: WS_A.id }, savedAt, entries: [...entries.values()] } }),
    };
    let settled = false;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (r.query?.state === "open") {
          return { status: 200, body: { state: "open", approvals: settled ? [] : [approval("req-r", { text: "Pay supplier 2,500 baht?" })] } };
        }
        return {
          status: 200,
          body: {
            state: "recent",
            approvals: settled
              ? [
                  approval("req-r", {
                    standing: {
                      state: "decided",
                      reason: "decided",
                      decision: { requestId: "req-r", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 },
                    },
                  }),
                ]
              : [],
          },
        };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: async () => true,
        offline: store,
        keepWords: { you: "You", manut: "Manut" },
        reason: "r",
        clock: () => T0,
      }),
    );
    await waitFor(() => expect(entries.has("feed:ask/req-r")).toBe(true));

    // Settle req-r with zero open asks remaining: settled ask is reconciled out of viewOf while chat and feed entries remain.
    settled = true;
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => {
      const opened = viewOf({ savedAt, entries: [...entries.values()] });
      expect(opened.feed.some((f) => f.id === "ask/req-r")).toBe(false);
      expect(opened.feed.some((f) => f.id === "post-1")).toBe(true);
      expect(opened.threads[0]?.messages[0]?.text).toBe("Kept message");
    });
  });

  it("moves focus to the page title before removing a focused Call button when canSend becomes false", async () => {
    let companionCalls = 0;
    let maySend = true;
    const host: MobileHost = {
      YourMac: () => null,
      voice: standIn().engines,
      voicePlatform: "web",
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A] } };
          if (r.path === "/v1/web/chat/companion") {
            companionCalls += 1;
            return { status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [], canSend: maySend } };
          }
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state, approvals: [] } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      render(
        <MobileHostProvider host={host}>
          <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
        </MobileHostProvider>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      const callBtn = screen.getByTestId("chat-call");
      callBtn.focus();
      expect(document.activeElement).toBe(callBtn);

      maySend = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(companionCalls).toBeGreaterThanOrEqual(2);
      expect(screen.queryByTestId("chat-call")).toBeNull();
      expect(document.activeElement).toBe(screen.getByTestId("phone-title"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a 200 send receipt with JSON null as unconfirmed (no duplicate Try again)", async () => {
    const pager = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    const { client } = makeClient(async () => ({ status: 200, body: null }));
    expect(await sendToCompanion(manutThreadApi(client), WS_A.id, "Hello", pager)).toEqual({ ok: false, why: "offline" });
  });

  it("keeps a committed send visible even if the opening generation advances while it is in flight", async () => {
    let releaseSend: (reply: CloudReply) => void = () => undefined;
    let includeCommitted = false;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        return {
          status: 200,
          body: {
            messages: includeCommitted
              ? [{ id: "m1", from: "buddy", text: "Old", at: iso(T0 - 60_000) }]
              : [{ id: "m1", from: "buddy", text: "Old", at: iso(T0 - 60_000) }],
            next: null,
          },
        };
      }
      if (r.path === "/v1/web/chat/messages") {
        return new Promise<CloudReply>((resolve) => {
          releaseSend = resolve;
        });
      }
      return { status: 200, body: {} };
    });
    const baseNeeds = { ok: true as const, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null };
    const view = render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_A]}
        needs={baseNeeds}
        answered={new Map()}
        busy={null}
        live
        onAnswer={() => undefined}
        onPassedOn={() => undefined}
        now={T0}
      />,
    );
    await screen.findByText("Old");
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Stale commit" } });
    fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));

    // Rotating the api prop on the same workspace advances openSeq while the send is in flight, before the server read includes it.
    includeCommitted = true;
    view.rerender(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_A]}
        needs={baseNeeds}
        answered={new Map()}
        busy={null}
        live
        onAnswer={() => undefined}
        onPassedOn={() => undefined}
        now={T0}
      />,
    );
    await screen.findByText("Old");

    await act(async () => {
      releaseSend({
        status: 200,
        body: {
          thread: { id: "cmp-1", segment: 1 },
          message: { id: "m2", from: "owner", text: "Stale commit", at: iso(T0) },
          answer: { id: "m3", from: "buddy", text: "Committed answer", at: iso(T0 + 1000) },
        },
      });
      await Promise.resolve();
    });
    expect(await within(screen.getByTestId("companion-thread")).findByText("Committed answer")).toBeTruthy();
  });

  it("moves focus to the thread scroller when Show earlier messages is clicked, while leaving scroll loads untouched", async () => {
    let resolveOlder: (reply: CloudReply) => void = () => undefined;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") {
        return { status: 200, body: { current: { id: "cmp-2", segment: 2 }, earlier: [{ id: "cmp-1", segment: 1 }], canSend: true } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-2") {
        const msgs = Array.from({ length: 30 }, (_, i) => ({
          id: `m-${i}`,
          from: "buddy",
          text: `Msg ${i}`,
          at: iso(T0 - (30 - i) * 1000),
        }));
        return { status: 200, body: { messages: msgs, next: null } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        return new Promise<CloudReply>((resolve) => {
          resolveOlder = resolve;
        });
      }
      return { status: 200, body: {} };
    });
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_A]}
        needs={{ ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={() => undefined}
        onPassedOn={() => undefined}
        now={T0}
      />,
    );
    const earlierBtn = await screen.findByTestId("companion-earlier");
    const scroller = screen.getByTestId("companion-scroll");
    earlierBtn.focus();
    expect(document.activeElement).toBe(earlierBtn);
    fireEvent.click(earlierBtn);
    expect(document.activeElement).toBe(scroller);
    await act(async () => {
      resolveOlder({ status: 503, body: { error: "unavailable" } });
      await Promise.resolve();
    });
    expect(screen.getByTestId("companion-earlier-why").getAttribute("role")).toBe("status");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("preserves loaded older history, visible pager, and sessionOver lock across offline-target refreshes", async () => {
    const WS_B_OWNED: CloudWorkspace = { id: "t_b_owned", name: "Khao Soi", ownerName: "Fon", role: "owner", you: "o-b", ready: true };
    const puts: Array<{ scope: { person: string; workspace: string }; entries: OfflineEntry[] }> = [];
    const prefs = createMemoryPrefsStore();
    await prefs.update({ activeWorkspace: WS_B_OWNED.id });
    const done = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => done,
      put: async (scope, entries) => (puts.push({ scope, entries: [...entries] }), done),
      read: async () => ({ ok: true, value: null }),
    };
    let failRefreshRead = false;
    let releaseCheck: (signedIn: boolean) => void = () => undefined;
    let holdCheck = false;
    const host: MobileHost = {
      YourMac: () => null,
      prefs,
      offline: store,
      controls: createCloudControlsFactory({ isOnline: () => true }),
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") {
            if (holdCheck) {
              return new Promise<CloudReply>((resolve) => {
                releaseCheck = (ok) => resolve(ok ? { status: 200, body: { shops: [WS_A, WS_B_OWNED] } } : { error: "offline" });
              });
            }
            return { status: 200, body: { shops: [WS_A, WS_B_OWNED] } };
          }
          if (r.path === "/v1/web/chat/companion") {
            if (failRefreshRead) return { status: 503, body: { error: "unavailable" } };
            return { status: 200, body: { current: { id: "cmp-2", segment: 2, companion: true }, earlier: [{ id: "cmp-1", segment: 1 }] } };
          }
          if (r.path === "/v1/web/chat/threads/cmp-2") {
            const msgs = Array.from({ length: 30 }, (_, i) => ({
              id: `m-${i}`,
              from: "buddy",
              text: i === 29 ? "Latest msg" : `Msg ${i}`,
              at: iso(T0 - (30 - i) * 1000),
            }));
            return { status: 200, body: { thread: { id: "cmp-2" }, messages: msgs, next: null } };
          }
          if (r.path === "/v1/web/chat/threads/cmp-1") {
            return { status: 200, body: { thread: { id: "cmp-1" }, messages: [{ id: "old-1", from: "buddy", text: "Loaded older page", at: iso(T0 - 120_000) }], next: null } };
          }
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state, approvals: [] } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={phoneStrings()} words={{ ...phoneWords, feed: feedEn }} backend={nobodyBackend()} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );
    const thread = await screen.findByTestId("companion-thread");
    await within(thread).findByText("Latest msg");
    // Load older page while B is active.
    fireEvent.click(screen.getByTestId("companion-earlier"));
    await within(thread).findByText("Loaded older page");

    // Trigger offline refresh that returns 503: existing pager AND Loaded older page remain visible without error banner.
    failRefreshRead = true;
    await act(async () => {
      await prefs.update({ activeWorkspace: WS_A.id });
    });
    expect(within(thread).getByText("Loaded older page")).toBeTruthy();
    expect(within(thread).queryByTestId("companion-problem")).toBeNull();

    // Switch back to B, trigger a pending session_ended check on Send, then switch to A while check is unresolved:
    // composer stays locked until check resolves true, and then deferred refresh persists A.
    failRefreshRead = false;
    await act(async () => {
      await prefs.update({ activeWorkspace: WS_B_OWNED.id });
    });
    let companionPosts = 0;
    const sendOrig = host.cloud!.send;
    host.cloud!.send = async (r) => {
      if (r.path === "/v1/web/chat/messages") {
        companionPosts += 1;
        if (companionPosts === 1) {
          holdCheck = true;
          return { status: 401, body: { error: "session_ended" } };
        }
        return {
          status: 200,
          body: {
            thread: { id: "cmp-2", segment: 2 },
            message: { id: "m-post", from: "owner", text: "Wait for check", at: iso(T0 + 1000) },
            answer: { id: "m-ans", from: "buddy", text: "Post-recovery reply", at: iso(T0 + 2000) },
          },
        };
      }
      return sendOrig(r);
    };
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Trigger check" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: appEn.companion.send }).disabled).toBe(true);
    await act(async () => {
      await prefs.update({ activeWorkspace: WS_A.id });
    });
    // Still locked while account check has not answered, even with a nonempty draft and submit attempt.
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Wait for check" } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: appEn.companion.send }).disabled).toBe(true);
    fireEvent.submit(screen.getByTestId("chat-composer"));
    expect(companionPosts).toBe(1);
    expect(puts.some((p) => p.scope.workspace === WS_A.id)).toBe(false);

    holdCheck = false;
    await act(async () => {
      releaseCheck(true);
      await Promise.resolve();
    });
    await waitFor(() => expect(puts.some((p) => p.scope.workspace === WS_A.id)).toBe(true));
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: appEn.companion.send }).disabled).toBe(false));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(companionPosts).toBe(2);
    await within(thread).findByText("Post-recovery reply");
  });

  it("retains saved approval IDs across incomplete open listings and drops pre-Clear cached listings on workspace switch", async () => {
    const entries = new Map<string, OfflineEntry>();
    let savedAt = T0;
    const done = { ok: true as const, value: { on: true, bytes: 100 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (entries.clear(), done),
      put: async (_scope, batch, now) => {
        savedAt = now;
        for (const e of batch) entries.set(`${e.kind}:${e.id}`, e);
        return done;
      },
      read: async () => ({ ok: true, value: null }),
    };
    const WS_B_OWNED: CloudWorkspace = { id: "t_b_owned", name: "Khao Soi", ownerName: "Fon", role: "owner", you: "o-b", ready: true };
    let phase: "initial" | "incomplete" | "settled" = "initial";
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (r.query?.shop === WS_B_OWNED.id) {
          return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval("req-b", { text: "Pre-clear B ask" })] : [] } };
        }
        if (phase === "initial") {
          return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval("req-r", { text: "Kept R" }), approval("req-s", { text: "Kept S" })] : [] } };
        }
        if (phase === "incomplete") {
          if (r.query?.state === "open") return { status: 503, body: { error: "unavailable" } };
          return {
            status: 200,
            body: {
              state: "recent",
              approvals: [
                approval("req-s", {
                  standing: { state: "decided", reason: "decided", decision: { requestId: "req-s", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 } },
                }),
              ],
            },
          };
        }
        return { status: 200, body: { state: r.query?.state, approvals: [] } };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(
      ({ active, live }: { active: CloudWorkspace; live: boolean }) =>
        useCloudNeeds({
          client,
          workspaces: [WS_A, WS_B_OWNED],
          live,
          s: appEn,
          ended: async () => true,
          offline: store,
          offlineWorkspace: active,
          keepWords: { you: "You", manut: "Manut" },
          reason: "r",
          clock: () => T0,
        }),
      { initialProps: { active: WS_A, live: true } },
    );
    await waitFor(() => expect(entries.has("feed:ask/req-r")).toBe(true));

    // Incomplete open listing settles req-s while preserving req-r in savedAsksRef.
    phase = "incomplete";
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => expect(viewOf({ savedAt, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-s")).toBe(false));
    expect(viewOf({ savedAt, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-r")).toBe(true);

    // Later complete empty listing removes req-r too because req-r was retained across the incomplete listing.
    phase = "settled";
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => expect(viewOf({ savedAt, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-r")).toBe(false));

    // Clear the offline store, then switch offlineWorkspace to WS_B_OWNED while offline: pre-Clear B ask must NOT be written back!
    await store.clear();
    offlineErasing(store);
    hook.rerender({ active: WS_B_OWNED, live: false });
    await act(async () => {
      await Promise.resolve();
    });
    expect(entries.has("feed:ask/req-b")).toBe(false);
  });

  it("clears session immediately on decision 401 signed_out without calling /v1/web/shops", async () => {
    let shopsCalls = 0;
    const ended = vi.fn(async () => false);
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/shops") {
        shopsCalls += 1;
        return { error: "offline" };
      }
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval("req-signout")] : [] } };
      }
      if (r.method === "POST") return { status: 401, body: { error: "signed_out" } };
      return { status: 200, body: {} };
    });
    const ask = decodedAsk(WS_A, "req-signout");
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended,
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        reason: "r",
        clock: () => T0,
      }),
    );
    await waitFor(() => expect(hook.result.current.needs?.ok).toBe(true));
    await act(async () => {
      await hook.result.current.answer(ask, "approve");
    });
    expect(shopsCalls).toBe(0);
    expect(ended).toHaveBeenCalledWith("signed_out");
  });

  it("does not move focus off a paired-Mac Call button when cloud canSend becomes false", async () => {
    const ps = phoneStrings();
    const vault = memoryVault();
    await vault.save({
      hostId: "P".repeat(43),
      deviceId: "dev-1",
      doorToken: new Uint8Array(32),
      k: {} as CryptoKey,
      credentialId: new Uint8Array(16),
      rpId: "localhost",
      pairedAt: T0,
    });
    const agentChat: ChatView = {
      chat: "agent:1",
      title: "Mac Agent",
      state: "done",
      step: null,
      messages: [{ id: "m1", role: "user", text: "Hello", ts: Math.floor(T0 / 1000) }],
      asks: [],
    };
    const backend: MacBackend = {
      vault,
      timers: systemTimers,
      now: () => T0,
      passkeys: { available: false, create: () => Promise.reject(new Error("none")), get: () => Promise.reject(new Error("none")) },
      relay: async () => "on",
      pair: async () => ({ ok: false, why: "bad_link" }),
      connect: async () => ({
        ok: true,
        link: {
          onEvent: null,
          onEnd: null,
          close: () => undefined,
          request: async (msg) => {
            if (msg.t === "status") {
              return {
                t: "status",
                status: {
                  name: "Test Mac",
                  memory: null,
                  atOnce: 2,
                  working: 0,
                  waiting: 0,
                  disk: { level: "ok", free: 100_000_000_000 },
                  asks: 0,
                  agents: [{ id: "claude", name: "Claude Code", ready: true, installed: true, enabled: true, signedIn: true }],
                },
                grant: { level: "work", terminal: false, manage: false },
                requests: ["list", "open", "catchup", "send", "status"],
                binding: JSON.stringify(["machine-work", JSON.stringify(["dev-1", "j1"])]),
              };
            }
            if (msg.t === "list") {
              return { t: "chats", chats: [{ chat: agentChat.chat, title: agentChat.title, state: agentChat.state, updatedAt: Math.floor(T0 / 1000) }] };
            }
            if (msg.t === "open" || msg.t === "catchup") {
              return { t: "chat", view: agentChat, cursor: { journal: "j1", seq: 0 } };
            }
            return { t: "done" };
          },
        },
      }),
    };
    let releaseCompanion: (reply: CloudReply) => void = () => undefined;
    const host: MobileHost = {
      YourMac: () => null,
      voice: standIn().engines,
      voicePlatform: "web",
      cloud: {
        send: async (r) => {
          if (r.path === "/v1/web/shops") return { status: 200, body: { shops: [WS_A] } };
          if (r.path === "/v1/web/chat/companion") {
            return new Promise<CloudReply>((resolve) => {
              releaseCompanion = resolve;
            });
          }
          if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { thread: { id: "cmp-1" }, messages: [], next: null } };
          if (r.path === "/v1/web/chat/threads") return { status: 200, body: { threads: [] } };
          if (r.path === "/v1/web/feed") return { status: 200, body: { posts: [], next: null } };
          if (r.path === "/v1/web/approvals") return { status: 200, body: { state: r.query?.state, approvals: [] } };
          return { status: 200, body: {} };
        },
        forget: async () => true,
        mayHaveSession: async () => true,
      },
    };
    render(
      <MobileHostProvider host={host}>
        <PhoneFrame s={ps} words={{ ...phoneWords, feed: feedEn }} backend={backend} practice={false} clock={() => T0} />
      </MobileHostProvider>,
    );

    // The paired-Mac agent chat opens directly and renders its own Call button while cloud companion is still opening.
    const callBtn = await screen.findByTestId("chat-call", {}, { timeout: 3000 });
    expect(document.querySelector("[data-companion]")).toBeNull();
    callBtn.focus();
    expect(document.activeElement).toBe(callBtn);

    // Hidden cloud companion finishes opening with canSend: false: focus MUST stay on the paired-Mac Call button.
    await act(async () => {
      releaseCompanion({ status: 200, body: { current: { id: "cmp-1", segment: 1, companion: true }, earlier: [], canSend: false } });
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(callBtn);
  });

  it("treats a 200 send receipt with missing or unreadable exchange records as unconfirmed without allowing a retry", async () => {
    const pager = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/messages") {
        return { status: 200, body: { thread: { id: "cmp-1", segment: 1 } } };
      }
      if (r.path === "/v1/web/chat/companion") {
        return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        return { status: 200, body: { messages: [], next: null } };
      }
      return { status: 200, body: {} };
    });
    const res = await sendToCompanion(companionApi(client), WS_A.id, "Check receipt", pager);
    expect(res).toEqual({ ok: false, why: "offline" });

    // In ManutThread, the outgoing message stays visible with an unconfirmed notice and no retry button.
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_A]}
        needs={{ ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={() => undefined}
        onPassedOn={() => undefined}
      />,
    );
    await screen.findByLabelText(appEn.companion.messageLabel);
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "Incomplete receipt" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    expect(screen.getByTestId("companion-thread").textContent).toContain("Incomplete receipt");
    expect(screen.getByTestId("companion-receipt").getAttribute("role")).toBe("status");
    expect(screen.getByTestId("companion-receipt").textContent).toContain(appEn.companion.why.offline);
    expect(screen.queryByTestId("companion-again")).toBeNull();
  });

  it("drops a stale switch poll session refusal that arrives after a newer poll succeeded", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      let companionCalls = 0;
      let releaseStalePoll: (reply: CloudReply) => void = () => undefined;
      const ended = vi.fn();
      const seen: (boolean | null)[] = [];
      const { client } = makeClient(async (r) => {
        if (r.path === "/v1/web/chat/companion") {
          companionCalls += 1;
          if (companionCalls === 1) return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
          if (companionCalls === 2) {
            return new Promise<CloudReply>((resolve) => {
              releaseStalePoll = resolve;
            });
          }
          return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [], canSend: true } };
        }
        if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
        return { status: 200, body: {} };
      });
      render(
        <PhoneManutThread
          s={appEn}
          client={client}
          workspaces={[WS_A]}
          needsState={{ needs: { ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
          live
          visible
          now={T0}
          briefs={[]}
          offline={null}
          keepWords={{ you: "You", manut: "Manut" }}
          reason="r"
          ended={ended}
          onCanSend={(_shop, can) => seen.push(can)}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(seen.at(-1)).toBe(true);

      // Trigger poll #1 (hangs), then poll #2 (resolves first with canSend: true).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(companionCalls).toBe(3);
      expect(seen.at(-1)).toBe(true);

      // Resolving stale poll #1 with 401 session_ended must be ignored because poll #2 already applied.
      await act(async () => {
        releaseStalePoll({ status: 401, body: { error: "session_ended" } });
        await Promise.resolve();
      });
      expect(ended).not.toHaveBeenCalled();
      expect(seen.at(-1)).toBe(true);
      expect(screen.queryByTestId("companion-again")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns signed_out immediately from readNeeds when one listing returns 401 signed_out even if reopen fails 503", async () => {
    const res = await readNeeds(
      {
        approvals: async (_shop, state) =>
          state === "open"
            ? { status: 200, body: { state: "open", approvals: [approval("req-secret")] } }
            : { status: 401, body: { error: "signed_out" } },
        decide: async () => ({ status: 200, body: {} }),
        reopen: async () => {
          throw new Error("workspaces_failed");
        },
      },
      [WS_A],
    );
    expect(res).toEqual({ ok: false, why: "signed_out" });
  });

  it("serializes offline approval reconciliations with in-flight puts so superseded puts are still tombstoned", async () => {
    const entries = new Map<string, OfflineEntry>();
    let releaseFirstPut: (() => void) | null = null;
    let openApprovals = [approval("req-race")];
    const done = { ok: true as const, value: { on: true, bytes: 100 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (entries.clear(), done),
      put: async (_scope, batch) => {
        if (releaseFirstPut === null && batch.some((e) => e.id === "ask/req-race")) {
          await new Promise<void>((resolve) => {
            releaseFirstPut = resolve;
          });
        }
        for (const item of batch) {
          entries.set(`${item.kind}:${item.id}`, item);
        }
        return done;
      },
      read: async () => ({ ok: true, value: { scope: { person: "o-a", workspace: WS_A.id }, savedAt: T0, entries: [...entries.values()] } }),
    };
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? openApprovals : [] } };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: async () => true,
        offline: store,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
        clock: () => T0,
      }),
    );
    // Wait until read #1's put containing `req-race` is in flight.
    await waitFor(() => expect(releaseFirstPut).not.toBeNull());

    // Start read #2 where `req-race` is gone from open AND omitted from recent while put #1 is still in flight.
    openApprovals = [];
    await act(async () => {
      await hook.result.current.retry();
    });

    // Finish put #1 (which writes `req-race` to disk even though readSeq is now 2).
    await act(async () => {
      releaseFirstPut?.();
      await Promise.resolve();
    });

    // Because reconciliation serialized and tracked the committed put, read #2 tombstones `req-race` from the store.
    await waitFor(() =>
      expect(viewOf({ savedAt: T0, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-race")).toBe(false),
    );
  });

  it("keeps unclear decision hold when a bounded recent listing omits R and confirming open check shows R no longer open", async () => {
    let phase: "initial" | "after_unclear" | "settled_after_first_open" | "still_open" = "initial";
    let settledCheckStep = 0;
    const req = approval("req-unclear");
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (r.query?.state === "open") {
          if (phase === "initial") return { status: 200, body: { state: "open", approvals: [req] } };
          if (phase === "after_unclear") return { status: 200, body: { state: "open", approvals: [] } };
          if (phase === "settled_after_first_open") {
            settledCheckStep += 1;
            // First open call lists R open, then post-recent confirming open call sees R has settled.
            return { status: 200, body: { state: "open", approvals: settledCheckStep === 1 ? [req] : [] } };
          }
          return { status: 200, body: { state: "open", approvals: [req] } };
        }
        return { status: 200, body: { state: "recent", approvals: [] } };
      }
      if (r.method === "POST") return { error: "offline" };
      return { status: 200, body: {} };
    });
    const ask: Ask = { shop: WS_A, approval: decodeApprovals({ approvals: [req] }, [])[0]! };
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: async () => true,
        offline: null,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
        clock: () => T0,
      }),
    );
    await waitFor(() => expect(hook.result.current.needs?.ok).toBe(true));
    phase = "after_unclear";
    await act(async () => {
      await hook.result.current.answer(ask, "approve");
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");

    // R settles between initial open and recent (and recent omits it): confirming open check keeps the hold.
    phase = "settled_after_first_open";
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");

    // When both initial and confirming open checks confirm R at the same revision is still open, the hold is lifted.
    phase = "still_open";
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(hook.result.current.answered.has(scopedAskKey(ask))).toBe(false);
  });

  it("moves focus to the composer textarea before a retryable receipt Try again removes its button", async () => {
    let sends = 0;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      if (r.path === "/v1/web/chat/messages") {
        sends += 1;
        if (sends === 1) return { status: 503, body: { error: "unavailable" } };
        return {
          status: 200,
          body: {
            thread: { id: "cmp-1", segment: 1 },
            message: { id: "m1", from: "owner", text: "Retry me", at: iso(T0) },
            answer: { id: "m2", from: "buddy", text: "Sent on retry", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_A]}
        needs={{ ok: true, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={() => undefined}
        onPassedOn={() => undefined}
      />,
    );
    const box = await screen.findByLabelText(appEn.companion.messageLabel);
    fireEvent.change(box, { target: { value: "Retry me" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    const tryAgain = await screen.findByTestId("companion-again");
    tryAgain.focus();
    expect(document.activeElement).toBe(tryAgain);

    await act(async () => {
      fireEvent.click(tryAgain);
      await Promise.resolve();
    });
    expect(screen.queryByTestId("companion-again")).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it("reconciles pre-existing on-disk approvals after a restart when a complete listing omits them, preserving chats and feed", async () => {
    const entries = new Map<string, OfflineEntry>([
      ["thread:companion", { kind: "thread", id: "companion", at: T0, body: JSON.stringify({ title: "Manut" }) }],
      ["message:companion/m1", { kind: "message", id: "companion/m1", at: T0, body: JSON.stringify({ thread: "companion", from: "Manut", text: "Hello" }) }],
      ["feed:post-1", { kind: "feed", id: "post-1", at: T0, body: JSON.stringify({ text: "Daily brief", ask: false }) }],
      ["feed:ask/req-stale", { kind: "feed", id: "ask/req-stale", at: T0, body: JSON.stringify({ text: "Approve old transfer?", ask: true }) }],
    ]);
    const done = { ok: true as const, value: { on: true, bytes: 100 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (entries.clear(), done),
      put: async (_scope, batch) => {
        for (const item of batch) entries.set(`${item.kind}:${item.id}`, item);
        return done;
      },
      read: async () => ({ ok: true, value: { scope: { person: "o-a", workspace: WS_A.id }, savedAt: T0, entries: [...entries.values()] } }),
    };

    // First mount with an incomplete listing: stored approval `req-stale` must stay on disk.
    let failRecent = true;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (r.query?.state === "open") return { status: 200, body: { state: "open", approvals: [] } };
        return failRecent ? { status: 500, body: {} } : { status: 200, body: { state: "recent", approvals: [] } };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: async () => true,
        offline: store,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
        clock: () => T0,
      }),
    );
    await waitFor(() => expect(hook.result.current.needs?.ok).toBe(true));
    expect(viewOf({ savedAt: T0, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-stale")).toBe(true);

    // Next complete listing omits `req-stale` from both open and recent: it is tombstoned while chats & feed stay intact.
    failRecent = false;
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => {
      const view = viewOf({ savedAt: T0, entries: [...entries.values()] });
      expect(view.feed.some((f) => f.id === "ask/req-stale")).toBe(false);
      expect(view.feed.some((f) => f.id === "post-1")).toBe(true);
      expect(view.threads[0]?.messages[0]?.text).toBe("Hello");
    });
  });

  it("uses the confirmed post-recent open listing when saving offline approvals so settled R is tombstoned", async () => {
    const entries = new Map<string, OfflineEntry>();
    const done = { ok: true as const, value: { on: true, bytes: 100 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (entries.clear(), done),
      put: async (_scope, batch) => {
        for (const item of batch) entries.set(`${item.kind}:${item.id}`, item);
        return done;
      },
      read: async () => ({ ok: true, value: { scope: { person: "o-a", workspace: WS_A.id }, savedAt: T0, entries: [...entries.values()] } }),
    };
    let phase: "initial" | "after_unclear" | "settled_after_first_open" = "initial";
    let step = 0;
    const req = approval("req-offline-confirm", { text: "Confirm settlement" });
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (r.query?.state === "open") {
          if (phase === "initial") return { status: 200, body: { state: "open", approvals: [req] } };
          if (phase === "after_unclear") return { status: 200, body: { state: "open", approvals: [] } };
          step += 1;
          return { status: 200, body: { state: "open", approvals: step === 1 ? [req] : [] } };
        }
        // Keep the intermediate post-unclear refresh incomplete so it cannot remove req-offline-confirm by absence.
        if (phase === "after_unclear") return { status: 500, body: {} };
        return { status: 200, body: { state: "recent", approvals: [] } };
      }
      if (r.method === "POST") return { error: "offline" };
      return { status: 200, body: {} };
    });
    const ask: Ask = { shop: WS_A, approval: decodeApprovals({ approvals: [req] }, [])[0]! };
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: async () => true,
        offline: store,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
        clock: () => T0,
      }),
    );
    await waitFor(() =>
      expect(viewOf({ savedAt: T0, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-offline-confirm")).toBe(true),
    );
    phase = "after_unclear";
    await act(async () => {
      await hook.result.current.answer(ask, "approve");
    });
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");
    expect(viewOf({ savedAt: T0, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-offline-confirm")).toBe(true);
    phase = "settled_after_first_open";
    await act(async () => {
      await hook.result.current.retry();
    });
    // Both live state and offline copy reflect the confirmed open listing (R gone), while keeping the unclear hold.
    expect(hook.result.current.answered.get(scopedAskKey(ask))?.outcome.kind).toBe("unclear");
    expect(hook.result.current.needs?.ok && hook.result.current.needs.asks).toEqual([]);
    await waitFor(() =>
      expect(viewOf({ savedAt: T0, entries: [...entries.values()] }).feed.some((f) => f.id === "ask/req-offline-confirm")).toBe(false),
    );
  });

  it("arms one-shot offline recovery when reconnecting while an offline read error is visible", async () => {
    let calls = 0;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        calls += 1;
        // Read #1 fails offline while disconnected (call 1), reconnect read #2 also fails offline (call 2),
        // then the armed one-shot retry #3 succeeds (calls 3 & 4 for open + recent)!
        if (calls <= 2) return { error: "offline" };
        return { status: 200, body: { state: r.query?.state, approvals: [] } };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(
      ({ live }: { live: boolean }) =>
        useCloudNeeds({
          client,
          workspaces: [WS_A],
          live,
          s: appEn,
          ended: async () => true,
          offline: null,
          keepWords: { you: "You", manut: "Manut" },
          reason: "test",
          clock: () => T0,
        }),
      { initialProps: { live: false } },
    );
    await waitFor(() => expect(hook.result.current.needs).toEqual({ ok: false, why: "offline" }));
    // Reconnect: first reconnect read fails offline, then the armed one-shot retry succeeds automatically.
    hook.rerender({ live: true });
    await waitFor(() => expect(hook.result.current.needs?.ok).toBe(true));
  });

  it("focuses the composer textarea when closing the attach sheet after losing connectivity disables +", async () => {
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    const appS = appStringsFrom(phoneStrings(), phoneWords.frame);
    const props = {
      s: appS,
      client,
      workspaces: [WS_A],
      needsState: { needs: { ok: true as const, asks: [], recent: [], settledIds: [], recentRead: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined },
      visible: true,
      now: T0,
      briefs: [],
      offline: null,
      keepWords: { you: "You", manut: "Manut" },
      reason: "r",
      ended: () => undefined,
    };
    const view = render(<PhoneManutThread {...props} live />);
    const plus = await screen.findByTestId("chat-attach");
    fireEvent.click(plus);
    const sheet = await screen.findByTestId("chat-attach-sheet");
    const chooseBtn = within(sheet).getByTestId("chat-attach-file");
    expect(document.activeElement).toBe(chooseBtn);

    // Connectivity drops while focus stays inside the open attach sheet, disabling the + opener.
    view.rerender(<PhoneManutThread {...props} live={false} />);
    expect((plus as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("chat-attach-sheet")).toBeTruthy();

    fireEvent.keyDown(chooseBtn, { key: "Escape" });
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(appS.companion.messageLabel));

    // Closing via Cancel while + stays disabled also lands focus on the enabled composer textarea.
    view.rerender(<PhoneManutThread {...props} live />);
    fireEvent.click(plus);
    const reopened = await screen.findByTestId("chat-attach-sheet");
    view.rerender(<PhoneManutThread {...props} live={false} />);
    const cancelBtn = within(reopened).getByTestId("chat-attach-cancel");
    cancelBtn.focus();
    fireEvent.click(cancelBtn);
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(appS.companion.messageLabel));
  });

  it("does not remove saved offline approvals by absence when open listing has unreadable entries, while still removing positively settled ones", async () => {
    const entries = new Map<string, OfflineEntry>();
    const done = { ok: true as const, value: { on: true, bytes: 100 } };
    const store: OfflineStore = {
      status: async () => done,
      turnOn: async () => done,
      turnOff: async () => done,
      clear: async () => (entries.clear(), done),
      put: async (_scope, batch) => {
        for (const item of batch) entries.set(`${item.kind}:${item.id}`, item);
        return done;
      },
      read: async () => ({ ok: true, value: { scope: { person: "o-a", workspace: WS_A.id }, savedAt: T0, entries: [...entries.values()] } }),
    };
    let phase: "initial" | "unreadable_open" = "initial";
    const reqKeep = approval("req-keep-unreadable", { text: "Keep while unreadable" });
    const reqSettled = approval("req-settled-recent", { text: "Settled positively" });
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals" && r.method === "GET") {
        if (phase === "initial") {
          return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [reqKeep, reqSettled] : [] } };
        }
        if (r.query?.state === "open") {
          return { status: 200, body: { state: "open", approvals: [{ bad: true }] } };
        }
        return {
          status: 200,
          body: {
            state: "recent",
            approvals: [
              approval("req-settled-recent", {
                text: "Settled positively",
                standing: {
                  state: "decided",
                  reason: "decided",
                  decision: { requestId: "req-settled-recent", optionId: "approve", seenRevision: 1, role: "owner", decidedBy: "o-a", decidedAt: T0 },
                },
              }),
            ],
          },
        };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(() =>
      useCloudNeeds({
        client,
        workspaces: [WS_A],
        live: true,
        s: appEn,
        ended: async () => true,
        offline: store,
        keepWords: { you: "You", manut: "Manut" },
        reason: "test",
        clock: () => T0,
      }),
    );
    await waitFor(() => {
      const feed = viewOf({ savedAt: T0, entries: [...entries.values()] }).feed;
      expect(feed.some((f) => f.id === "ask/req-keep-unreadable")).toBe(true);
      expect(feed.some((f) => f.id === "ask/req-settled-recent")).toBe(true);
    });

    phase = "unreadable_open";
    await act(async () => {
      await hook.result.current.retry();
    });
    await waitFor(() => {
      const feed = viewOf({ savedAt: T0, entries: [...entries.values()] }).feed;
      expect(feed.some((f) => f.id === "ask/req-settled-recent")).toBe(false);
      expect(feed.some((f) => f.id === "ask/req-keep-unreadable")).toBe(true);
    });
    expect(hook.result.current.needs?.ok && hook.result.current.needs.unreadable).toBe(1);
  });
});
