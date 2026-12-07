// Shared Manut thread, inline approvals, helper pass-on, text attachments and phone cloud client wiring (item 342c).
// Covers CodeRabbit's rules: late answers dropped after workspace switch or sign-out, failure leaves prior state intact,
// second delivery does nothing (settle-once), two workspaces with the same request id never collide, pass-on note limit
// and limit plus one, offline read-only enforcement, erasure-race protection on the offline copy, and keyboard focus return.
import { decodeRecord, encodeRecord, encodeStanding } from "@manut/approval-core";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appEn,
  appStringsFrom,
  cloudClient,
  decodeApprovals,
  ManutThread,
  manutThreadApi,
  offlineErasing,
  PASS_ON_MAX_CHARS,
  PhoneManutThread,
  scopedAskKey,
  useCloudNeeds,
  type Ask,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type OfflineEntry,
  type OfflineStore,
} from "../src";
import { phoneStrings, phoneWords } from "./words";

const T0 = Date.parse("2026-12-05T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const WS_A: CloudWorkspace = { id: "t_a", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-a", ready: true };
const WS_B: CloudWorkspace = { id: "t_b", name: "Khao Soi", ownerName: "Lek", role: "helper", you: "h-b", ready: true };

function approval(id = "action-1", over: { kind?: string; revision?: number; createdAt?: number; text?: string; standing?: Record<string, unknown> } = {}) {
  const request = {
    id,
    kind: over.kind ?? "reply",
    options: [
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
});

describe("useCloudNeeds safety and race invariants", () => {
  it("isolates two workspaces that share the same request id and revision, settling strictly once each", async () => {
    const decided: CloudRequest[] = [];
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        if (r.query?.state === "recent") return { status: 200, body: { state: "recent", approvals: [] } };
        const text = r.query?.shop === "t_a" ? "Reply for Baan Mali" : "Reply for Khao Soi";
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
        needs={{ ok: true, asks: [moneyAsk], recent: [], problems: [], unreadable: 0, shops: null }}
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
    // Limit + 1 (501 characters) is refused locally with zero network requests.
    fireEvent.change(box, { target: { value: "a".repeat(PASS_ON_MAX_CHARS + 1) } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: appEn.companion.passOn("Lek") }));
    });
    expect(within(form).getByRole("alert").textContent).toBe(appEn.companion.passOnBadNote);
    expect(sent).toEqual([]);
    // Exactly PASS_ON_MAX_CHARS (500 characters) succeeds.
    fireEvent.change(box, { target: { value: "a".repeat(PASS_ON_MAX_CHARS) } });
    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: appEn.companion.passOn("Lek") }));
    });
    expect(await screen.findByTestId("companion-passed")).toBeTruthy();
    expect(sent).toHaveLength(1);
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
        needs={{ ok: true, asks: [moneyAsk], recent: [], problems: [], unreadable: 0, shops: null }}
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
    expect((within(form).getByRole("button", { name: appEn.companion.passOn("Lek") }) as HTMLButtonElement).disabled).toBe(true);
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
        needs={{ ok: true, asks: [moneyAsk], recent: [], problems: [], unreadable: 0, shops: null }}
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

  it("returns keyboard focus to the + attach button when closing the attach sheet with Escape", async () => {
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
        needsState={{ needs: { ok: true, asks: [], recent: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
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
    fireEvent.click(plus);
    const sheet = await screen.findByTestId("chat-attach-sheet");
    const paste = within(sheet).getByTestId("chat-attach-text");
    paste.focus();
    fireEvent.keyDown(paste, { key: "Escape" });
    expect(screen.queryByTestId("chat-attach-sheet")).toBeNull();
    expect(document.activeElement).toBe(plus);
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
        needsState={{ needs: { ok: true, asks: [], recent: [], problems: [], unreadable: 0, shops: null }, answered: new Map(), busy: null, retry: async () => undefined, answer: async () => undefined }}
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
    expect(ended).toHaveBeenCalledTimes(1);
    // The committed send stays visible on screen, while its ended-session reread writes nothing new to the offline store.
    expect(puts.length).toBe(1);
  });
});
