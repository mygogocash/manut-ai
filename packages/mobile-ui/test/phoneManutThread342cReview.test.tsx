// Regressions for CodeRabbit's review of #759 (item 342c): each test was run against the code before its fix and failed.
import { decodeRecord, encodeRecord, encodeStanding } from "@manut/approval-core";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  appEn,
  cloudClient,
  companionApi,
  decideAsk,
  decodeApprovals,
  keepRead,
  ManutThread,
  manutThreadApi,
  PhoneManutThread,
  readNeeds,
  useCloudNeeds,
  type Ask,
  type CloudReply,
  type CloudRequest,
  type CloudWorkspace,
  type OfflineEntry,
  type OfflineStore,
} from "../src";
import { sendToCompanion } from "../src/cloud/companion";

const T0 = Date.parse("2026-12-05T03:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const WS_A: CloudWorkspace = { id: "t_a", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-a", ready: true };
const WS_B: CloudWorkspace = { id: "t_b", name: "Khao Soi", ownerName: "Lek", role: "owner", you: "o-b", ready: true };

function approval(id: string) {
  const request = {
    id,
    kind: "reply",
    options: [
      { id: "approve", label: "Approve", effect: "approve" },
      { id: "decline", label: "Decline", effect: "decline" },
    ],
    revision: 1,
    createdAt: T0 - 60_000,
    expiresAt: T0 + 24 * 3600_000,
    detail: { actionId: id, operationType: "line.message.push", targetResourceId: "bot", recipient: "U-1", text: "Ship order." },
  };
  return {
    taskId: "task-1",
    record: encodeRecord(decodeRecord({ status: "pending", request })),
    standing: encodeStanding({ state: "open", reason: "waiting" } as never),
  };
}
const askOf = (shop: CloudWorkspace, id: string): Ask => ({ shop, approval: decodeApprovals({ approvals: [approval(id)] }, [])[0]! });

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

const WORDS = { you: "You", manut: "Manut" };
const needsArgs = (client: ReturnType<typeof makeClient>["client"], workspaces: readonly CloudWorkspace[], over: Partial<Parameters<typeof useCloudNeeds>[0]> = {}) => ({
  client,
  workspaces,
  live: true,
  s: appEn,
  ended: () => undefined,
  offline: null,
  keepWords: WORDS,
  reason: "r",
  clock: () => T0,
  ...over,
});

describe("approvals read and decision (rules 2, 4)", () => {
  it("offers nothing from a workspace either listing reports as left", async () => {
    const read = await readNeeds(
      {
        approvals: async (_shop, state) =>
          state === "open"
            ? { status: 200, body: { state: "open", approvals: [approval("req-1")] } }
            : { status: 401, body: { error: "removed", removedAt: T0 } },
        decide: async () => ({ status: 200, body: {} }),
      },
      [WS_A],
    );
    expect(read.ok && read.asks).toEqual([]);
    expect(read.ok && read.problems.map((p) => p.why)).toEqual(["left"]);
  });

  it("does not replay a decision when neither session names an account", async () => {
    let calls = 0;
    const noAccount = { ...WS_A, you: null };
    const outcome = await decideAsk(
      {
        approvals: async () => ({ status: 200, body: { approvals: [] } }),
        decide: async () => {
          calls += 1;
          return { status: 401, body: { error: "session_ended" } };
        },
        reopen: async () => ({ signedIn: true, shops: [noAccount] }),
      },
      askOf(noAccount, "req-null"),
      "approve",
    );
    expect(outcome).toEqual({ kind: "session_ended" });
    expect(calls).toBe(1);
  });

  it("does not send the decision again when the phone goes offline while the session is opened again", async () => {
    let release: (reply: CloudReply) => void = () => undefined;
    let decisions = 0;
    let reopening = false;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval("req-1")] : [] } };
      }
      if (r.path.endsWith("/decision")) {
        decisions += 1;
        return { status: 401, body: { error: "session_ended" } };
      }
      if (r.path === "/v1/web/shops") {
        reopening = true;
        return await new Promise<CloudReply>((resolve) => (release = resolve));
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(({ live }: { live: boolean }) => useCloudNeeds(needsArgs(client, [WS_A], { live })), { initialProps: { live: true } });
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
    const ask = hook.result.current.needs!.ok ? hook.result.current.needs!.asks[0]! : null;
    let pending!: Promise<void>;
    act(() => {
      pending = hook.result.current.answer(ask!, "approve");
    });
    await waitFor(() => expect(decisions).toBe(1));
    // The workspace reopen must be waiting on its answer before the phone goes offline, so the release below is the very
    // same-account answer that would otherwise let the decision go out a second time.
    await waitFor(() => expect(reopening).toBe(true));
    hook.rerender({ live: false });
    await act(async () => {
      release({ status: 200, body: { signedIn: true, shops: [{ id: "t_a", name: "Baan Mali", ownerName: "Fon", role: "owner", you: "o-a", ready: true }] } });
      await pending;
    });
    expect(decisions).toBe(1);
  });

  it("lets the next workspace's approval be answered when the workspace of a decision in flight leaves the scope", async () => {
    const decisions: string[] = [];
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/approvals") {
        const id = r.query?.shop === "t_a" ? "req-a" : "req-b";
        return { status: 200, body: { state: r.query?.state, approvals: r.query?.state === "open" ? [approval(id)] : [] } };
      }
      if (r.path.endsWith("/decision")) {
        decisions.push(String(r.body && (r.body as { shop?: string }).shop));
        // The first decision (A) never answers while the scope changes; B's answers at once.
        if (decisions.length === 1) return await new Promise<CloudReply>(() => undefined);
        return { status: 200, body: { result: { ok: true }, action: "confirmed" } };
      }
      return { status: 200, body: {} };
    });
    const hook = renderHook(({ workspaces }: { workspaces: readonly CloudWorkspace[] }) => useCloudNeeds(needsArgs(client, workspaces)), {
      initialProps: { workspaces: [WS_A] as readonly CloudWorkspace[] },
    });
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
    act(() => void hook.result.current.answer((hook.result.current.needs as { asks: Ask[] }).asks[0]!, "approve"));
    await waitFor(() => expect(decisions).toEqual(["t_a"]));
    // Straight from [A] to [B], with no empty list between to release the lock.
    hook.rerender({ workspaces: [WS_B] });
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks[0]?.shop.id).toBe("t_b"));
    expect(hook.result.current.busy).toBeNull();
    await act(async () => {
      await hook.result.current.answer((hook.result.current.needs as { asks: Ask[] }).asks[0]!, "approve");
    });
    expect(decisions).toEqual(["t_a", "t_b"]);
  });

  it("reads the approvals again once the account check confirms the session, and never after a sign-out", async () => {
    for (const recovered of [true, false]) {
      let opens = 0;
      const { client } = makeClient(async (r) => {
        if (r.path === "/v1/web/approvals") {
          if (r.query?.state === "open") {
            opens += 1;
            return opens === 1 ? { status: 401, body: { error: "session_ended" } } : { status: 200, body: { state: "open", approvals: [approval("req-1")] } };
          }
          return { status: 200, body: { state: "recent", approvals: [] } };
        }
        return { status: 200, body: {} };
      });
      const ended = vi.fn(async () => recovered);
      const hook = renderHook(() => useCloudNeeds(needsArgs(client, [WS_A], { ended })));
      await waitFor(() => expect(ended).toHaveBeenCalledTimes(1));
      if (recovered) {
        await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.asks.length).toBe(1));
        expect(opens).toBe(2);
      } else {
        await act(async () => {
          await Promise.resolve();
        });
        expect(opens).toBe(1);
      }
      hook.unmount();
    }
  });
});

describe("a send whose receipt cannot be read (rule 7)", () => {
  it("is unconfirmed, not a refusal that invites a second send", async () => {
    const { client } = makeClient(async () => ({ status: 200, body: {} }));
    const read = await sendToCompanion(
      companionApi(client),
      "t_a",
      "Hi",
      { messages: [], queue: [], cursor: null, done: true, live: "cmp-1" } as never,
    );
    expect(read).toEqual({ ok: false, why: "offline" });
  });
});

describe("the offline copy after a session ends (rules 3, 4)", () => {
  const status = { ok: true as const, value: { on: true, bytes: 0 } };
  const storeOf = (puts: OfflineEntry[][], onStatus?: () => void): OfflineStore => ({
    status: async () => (onStatus?.(), status),
    turnOn: async () => status,
    turnOff: async () => status,
    clear: async () => status,
    put: async (_scope, entries) => (puts.push([...entries]), status),
    read: async () => ({ ok: true, value: null }),
  });

  it("does not put when the page's own latch closes while the status is awaited", async () => {
    const puts: OfflineEntry[][] = [];
    let wanted = true;
    const store = storeOf(puts, () => {
      wanted = false;
    });
    const kept = await keepRead(store, { person: "o-a", workspace: "t_a" }, { messages: [{ id: "m1", thread: "c", from: "You", text: "Hello", at: T0 }], threads: [{ id: "c", title: "Manut", at: T0 }] }, T0, "r", undefined, () => wanted);
    expect(kept).toBe(false);
    expect(puts).toEqual([]);
  });

  it("saves new messages again after the account check confirmed the session, but never the ones refused before it", async () => {
    const puts: OfflineEntry[][] = [];
    let olderCalls = 0;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-2", segment: 2 }, earlier: [{ id: "cmp-1", segment: 1 }] } };
      if (r.path === "/v1/web/chat/threads/cmp-2") {
        // A full first page, so the opening read stops before the earlier segment, as the sibling test does.
        const page = Array.from({ length: 29 }, (_, i) => ({ id: `fill-${i + 1}`, from: "buddy" as const, text: `History ${i + 1}`, at: iso(T0 - (300 - i) * 1000) }));
        page.push({ id: "m5", from: "owner", text: "Before the end", at: iso(T0 - 60_000) } as never);
        return { status: 200, body: { messages: page, next: null } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        olderCalls += 1;
        return { status: 401, body: { error: "session_ended" } };
      }
      if (r.path === "/v1/web/chat/messages") {
        return {
          status: 200,
          body: {
            thread: { id: "cmp-2", segment: 2 },
            message: { id: "m6", from: "owner", text: "After recovery", at: iso(T0) },
            answer: { id: "m7", from: "buddy", text: "Reply after recovery", at: iso(T0 + 1000) },
          },
        };
      }
      return { status: 200, body: {} };
    });
    let confirm: (signedIn: boolean) => void = () => undefined;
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
        offline={storeOf(puts)}
        keepWords={WORDS}
        reason="r"
        ended={() => new Promise<boolean>((resolve) => (confirm = resolve))}
      />,
    );
    await screen.findByText("Before the end");
    await waitFor(() => expect(puts).toHaveLength(1));
    fireEvent.click(screen.getByTestId("companion-earlier"));
    await waitFor(() => expect(olderCalls).toBeGreaterThan(0));
    await act(async () => {
      confirm(true);
      await Promise.resolve();
    });
    fireEvent.change(screen.getByLabelText(appEn.companion.messageLabel), { target: { value: "After recovery" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: appEn.companion.send }));
    });
    await within(screen.getByTestId("companion-thread")).findByText("Reply after recovery");
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]!.some((e) => e.body.includes("After recovery"))).toBe(true);
  });
  it("drops a save that waited on the store when a refusal landed, even after the account check confirmed the session", async () => {
    const puts: OfflineEntry[][] = [];
    let openStatus: () => void = () => undefined;
    const status = { ok: true as const, value: { on: true, bytes: 0 } };
    const store: OfflineStore = {
      status: () => new Promise((resolve) => (openStatus = () => resolve(status))),
      turnOn: async () => status,
      turnOff: async () => status,
      clear: async () => status,
      put: async (_scope, entries) => (puts.push([...entries]), status),
      read: async () => ({ ok: true, value: null }),
    };
    let olderCalls = 0;
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-2", segment: 2 }, earlier: [{ id: "cmp-1", segment: 1 }] } };
      if (r.path === "/v1/web/chat/threads/cmp-2") {
        const page = Array.from({ length: 30 }, (_, i) => ({ id: `fill-${i + 1}`, from: "buddy" as const, text: `History ${i + 1}`, at: iso(T0 - (300 - i) * 1000) }));
        return { status: 200, body: { messages: page, next: null } };
      }
      if (r.path === "/v1/web/chat/threads/cmp-1") {
        olderCalls += 1;
        return { status: 401, body: { error: "session_ended" } };
      }
      return { status: 200, body: {} };
    });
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
        keepWords={WORDS}
        reason="r"
        ended={async () => true}
      />,
    );
    await screen.findByText("History 30");
    fireEvent.click(await screen.findByTestId("companion-earlier"));
    await waitFor(() => expect(olderCalls).toBeGreaterThan(0));
    // The check has confirmed (the latch is lifted again) by the time the store answers: the save still must not write.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      openStatus();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(puts).toEqual([]);
  });
});

describe("Manut's retry for a partly failed approvals read", () => {
  it("offers Try again beside the approvals that did load when a listing was unavailable, and not for a left workspace", async () => {
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    const retry = vi.fn(async () => undefined);
    const view = (why: "unavailable" | "left") => (
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{
          needs: { ok: true, asks: [askOf(WS_A, "req-kept")], recent: [], problems: [why === "left" ? { shop: WS_A, why, left: { why: "removed", at: T0 } } : { shop: WS_A, why }], unreadable: 0, shops: null },
          answered: new Map(),
          busy: null,
          retry,
          answer: async () => undefined,
        }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={null}
        keepWords={WORDS}
        reason="r"
        ended={() => undefined}
      />
    );
    const shown = render(view("left"));
    await screen.findByTestId("companion-thread");
    expect(screen.queryByTestId("companion-needs-partial-retry")).toBeNull();
    // The approval that did load stays shown in both variants.
    expect(screen.getAllByTestId("companion-ask")).toHaveLength(1);
    shown.rerender(view("unavailable"));
    expect(screen.getAllByTestId("companion-ask")).toHaveLength(1);
    fireEvent.click(await screen.findByTestId("companion-needs-partial-retry"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("what CodeRabbit's second round asked Manut to show and retry", () => {
  it("shows who a reply goes to beside its words, so two identical replies to different people differ", async () => {
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    render(
      <ManutThread
        s={appEn}
        api={manutThreadApi(client)}
        shops={[WS_A]}
        needs={{ ok: true, asks: [askOf(WS_A, "req-to")], recent: [], problems: [], unreadable: 0, shops: null }}
        answered={new Map()}
        busy={null}
        live
        onAnswer={vi.fn()}
        onPassedOn={vi.fn()}
        now={T0}
      />,
    );
    expect((await screen.findByTestId("ask-recipient")).textContent).toBe("To: U-1");
    expect(screen.getByTestId("ask-words").textContent).toBe("Ship order.");
  });

  it("checks the account before reading again when a workspace's session did not open, and only reads when all are ready", async () => {
    const ended = vi.fn(async () => true);
    const { client, sent } = makeClient(async (r) =>
      r.path === "/v1/web/approvals" ? { status: 200, body: { state: r.query?.state, approvals: [] } } : { status: 200, body: {} },
    );
    const unready = { ...WS_B, ready: false };
    const hook = renderHook(() => useCloudNeeds(needsArgs(client, [WS_A, unready], { ended })));
    await waitFor(() => expect(hook.result.current.needs?.ok && hook.result.current.needs.problems.length).toBe(1));
    await act(async () => {
      await hook.result.current.retry();
    });
    expect(ended).toHaveBeenCalledTimes(1);
    const ready = renderHook(() => useCloudNeeds(needsArgs(client, [WS_A], { ended })));
    await waitFor(() => expect(ready.result.current.needs?.ok).toBe(true));
    sent.length = 0;
    await act(async () => {
      await ready.result.current.retry();
    });
    expect(ended).toHaveBeenCalledTimes(1);
    expect(sent.some((r) => r.path === "/v1/web/approvals")).toBe(true);
  });

  it("offers Try again in Manut when an approval could not be decoded", async () => {
    const { client } = makeClient(async (r) => {
      if (r.path === "/v1/web/chat/companion") return { status: 200, body: { current: { id: "cmp-1", segment: 1 }, earlier: [] } };
      if (r.path === "/v1/web/chat/threads/cmp-1") return { status: 200, body: { messages: [], next: null } };
      return { status: 200, body: {} };
    });
    const retry = vi.fn(async () => undefined);
    render(
      <PhoneManutThread
        s={appEn}
        client={client}
        workspaces={[WS_A]}
        needsState={{ needs: { ok: true, asks: [], recent: [], problems: [], unreadable: 1, shops: null }, answered: new Map(), busy: null, retry, answer: async () => undefined }}
        live
        visible
        now={T0}
        briefs={[]}
        offline={null}
        keepWords={WORDS}
        reason="r"
        ended={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByTestId("companion-needs-partial-retry"));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
