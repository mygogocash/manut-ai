// Shared Manut thread, inline approvals, helper pass-on, text attachments and phone cloud client wiring (item 342c).
// Covers CodeRabbit's rules: late answers dropped after workspace switch or sign-out, failure leaves prior state intact,
// second delivery does nothing (settle-once), two workspaces with the same request id never collide, pass-on note limit
// and limit plus one, offline read-only enforcement, erasure-race protection on the offline copy, and keyboard focus return.
import { decodeRecord, encodeRecord, encodeStanding } from "@manut/approval-core";
import { memoryVault, systemTimers, type MacBackend } from "@manut/machine-client";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appEn,
  appStringsFrom,
  AskCard,
  cloudClient,
  companionApi,
  createCloudControlsFactory,
  decideAsk,
  decodeApprovals,
  ManutThread,
  manutThreadApi,
  MobileHostProvider,
  offlineErasing,
  PASS_ON_MAX_CHARS,
  PhoneManutThread,
  readInFull,
  readNeeds,
  scopedAskKey,
  timelineOf,
  useCloudNeeds,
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

const T0 = Date.parse("2026-12-05T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

const WS_A: CloudWorkspace = { id: "t_a", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-a", ready: true };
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
    expect(within(form).getByRole("alert").textContent).toBe(appEn.companion.passOnBadNote);
    expect(sent).toEqual([]);
    // 499 ASCII plus one emoji is 500 code points and 501 UTF-16 units: it must post. 500 code points plus one is refused.
    fireEvent.change(box, { target: { value: `${"a".repeat(500)}\u{1F600}` } });
    await press();
    expect(sent).toEqual([]);
    fireEvent.change(box, { target: { value: `${"a".repeat(499)}\u{1F600}` } });
    await press();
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
    expect("ask" in items[0]! && items[0]!.gone).toBe(true);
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
    const box = screen.getByLabelText(appEn.companion.messageLabel) as HTMLTextAreaElement;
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
      const box = screen.getByLabelText(appEn.companion.messageLabel) as HTMLTextAreaElement;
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
});
