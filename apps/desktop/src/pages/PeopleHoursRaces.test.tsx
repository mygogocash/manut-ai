// @vitest-environment jsdom
// A helper's own hours with answers in an order a person can cause (item 237k, CodeRabbit on #425): the read that follows a failed
// save is asked before the next save writes, so when it lands after that save it must not put the older hours over the saved ones.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { usePeople, type PeopleProps } from "./PeoplePane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Pending = { op: string; params: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const fixture = vi.hoisted(() => ({ pending: [] as unknown[], events: [] as string[] }));
vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  createRuntime: () => {
    let closed = false;
    return {
      status: "open",
      connect: async () => undefined,
      close: () => {
        closed = true;
        fixture.events.push("close");
      },
      onAny: () => () => undefined,
      request: (op: string, params?: unknown) => {
        if (closed) return Promise.reject(new Error("disconnected"));
        fixture.events.push(op);
        return new Promise((resolve, reject) => fixture.pending.push({ op, params, resolve, reject }));
      },
    };
  },
}));

const SHOP = "pilot:northlight";
const ROW: ShopRow = { id: SHOP, name: "Northlight Studio", owner: "Ploy", role: "helper" };

describe("a helper's own hours, with answers in a different order", () => {
  let host: HTMLDivElement;
  let root: Root;
  let page: PeopleProps;
  const Probe = () => {
    page = usePeople(SHOP, ROW, "Northlight Studio")!;
    return null;
  };
  const take = (op: string): Pending => {
    const i = (fixture.pending as Pending[]).findIndex((p) => p.op === op);
    return (fixture.pending as Pending[]).splice(i, 1)[0]!;
  };

  beforeEach(async () => {
    setLang("en");
    fixture.pending.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Probe />));
    await act(async () => take("people.mine").resolve({ shop: SHOP, hours: null, mayHours: true }));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("keeps the hours a later save confirmed when the read begun after the failed save lands last", async () => {
    await act(async () => page.mine!.onFrom("18:00"));
    await act(async () => page.mine!.onTo("22:00"));
    await act(async () => page.mine!.onSave());
    await act(async () => take("people.setHours").reject(new Error("lost")));
    // the read that checks what was stored is on its way when the helper saves again
    await act(async () => page.mine!.onSave());
    await act(async () => take("people.setHours").resolve({ hours: { from: "18:00", to: "22:00" } }));
    await act(async () => take("people.mine").resolve({ shop: SHOP, hours: { from: "09:00", to: "10:00" }, mayHours: true }));
    expect(page.mine!.state).toMatchObject({ kind: "ready", value: { hours: { from: "18:00", to: "22:00" } } });
    expect([page.mine!.from, page.mine!.to]).toEqual(["18:00", "22:00"]);
  });

  it("keeps what the helper typed while the read after a failed save is pending, and offers a retry when that read fails", async () => {
    await act(async () => page.mine!.onFrom("18:00"));
    await act(async () => page.mine!.onTo("22:00"));
    await act(async () => page.mine!.onSave());
    await act(async () => take("people.setHours").reject(new Error("lost")));
    await act(async () => page.mine!.onFrom("19:30"));
    await act(async () => take("people.mine").resolve({ shop: SHOP, hours: { from: "09:00", to: "10:00" }, mayHours: true }));
    expect(page.mine!.state).toMatchObject({ kind: "ready", value: { hours: { from: "09:00", to: "10:00" } } });
    expect([page.mine!.from, page.mine!.to]).toEqual(["19:30", "22:00"]);
  });

  it("keeps the ready hours and offers a retry when the read after a failed save fails, then recovers on retry", async () => {
    await act(async () => page.mine!.onFrom("18:00"));
    await act(async () => page.mine!.onTo("22:00"));
    await act(async () => page.mine!.onSave());
    await act(async () => take("people.setHours").reject(new Error("lost")));
    await act(async () => take("people.mine").reject(new Error("offline")));
    expect(page.mine!.state.kind).toBe("ready");
    expect(page.mine!.stale).toBe(true);
    await act(async () => page.mine!.onReload());
    expect(page.mine!.stale).toBe(false);
    await act(async () => take("people.mine").resolve({ shop: SHOP, hours: { from: "18:00", to: "22:00" }, mayHours: true }));
    expect(page.mine!.state).toMatchObject({ kind: "ready", value: { hours: { from: "18:00", to: "22:00" } } });
  });
});

describe("invite approval unmount, revisit, and in-flight races (item 327b)", () => {
  const OWNER_A: ShopRow = { id: "pilot:a", name: "Shop A", owner: "Fon", role: "owner" };
  const OWNER_B: ShopRow = { id: "pilot:b", name: "Shop B", owner: "Fon", role: "owner" };
  const readyPeople = (shop: string) => ({ shop, owner: { name: "Fon", devices: 1 }, helpers: [], invites: [], away: null });

  let host: HTMLDivElement;
  let root: Root;
  let page: PeopleProps;
  const Probe = ({ row }: { row: ShopRow }) => {
    page = usePeople(row.id, row, row.name)!;
    return null;
  };
  const take = (op: string): Pending => {
    const i = (fixture.pending as Pending[]).findIndex((p) => p.op === op);
    return (fixture.pending as Pending[]).splice(i, 1)[0]!;
  };

  beforeEach(() => {
    setLang("en");
    fixture.pending.length = 0;
    fixture.events.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("declines an open invite approval before closing the runtime on unmount", async () => {
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:a")));
    await act(async () => page.dispatch({ type: "openInvite" }));
    await act(async () => page.dispatch({ type: "name", text: "Tum" }));
    await act(async () => page.dispatch({ type: "contact", text: "tum@example.com" }));
    await act(async () => page.onInvite());
    await act(async () => take("people.inviteApproval").resolve({ approval: { id: "ap-unmount", revision: 1 } }));
    expect(page.ui.ask).toMatchObject({ kind: "invite", approval: { id: "ap-unmount", revision: 1 } });

    fixture.events.length = 0;
    await act(async () => root.unmount());
    // Decline runs while the client is still open, and close runs only after decline settles.
    const decline = take("people.inviteApprovalDecision");
    expect(decline.params).toEqual({ shop: "pilot:a", approval: { id: "ap-unmount", revision: 1 }, approve: false });
    expect(fixture.events).toEqual(["people.inviteApprovalDecision"]);
    await act(async () => decline.resolve({}));
    await Promise.resolve();
    expect(fixture.events).toEqual(["people.inviteApprovalDecision", "close"]);
  });

  it("declines an in-flight invite approval that resolves after unmount before closing the runtime", async () => {
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:a")));
    await act(async () => page.dispatch({ type: "openInvite" }));
    await act(async () => page.dispatch({ type: "name", text: "Tum" }));
    await act(async () => page.dispatch({ type: "contact", text: "tum@example.com" }));
    await act(async () => page.onInvite());
    const opening = take("people.inviteApproval");

    fixture.events.length = 0;
    await act(async () => root.unmount());
    expect(fixture.events).toEqual([]);
    await act(async () => opening.resolve({ approval: { id: "ap-late", revision: 1 } }));
    const decline = take("people.inviteApprovalDecision");
    expect(decline.params).toEqual({ shop: "pilot:a", approval: { id: "ap-late", revision: 1 }, approve: false });
    await act(async () => decline.resolve({}));
    await Promise.resolve();
    expect(fixture.events).toEqual(["people.inviteApprovalDecision", "close"]);
  });

  it("declines a stale invite approval from an earlier visit after an A -> B -> A revisit", async () => {
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:a")));
    await act(async () => page.dispatch({ type: "openInvite" }));
    await act(async () => page.dispatch({ type: "name", text: "Tum" }));
    await act(async () => page.dispatch({ type: "contact", text: "tum@example.com" }));
    await act(async () => page.onInvite());
    const staleOpen = take("people.inviteApproval");

    // Switch A -> B -> A while the first visit's inviteApproval is still in flight.
    await act(async () => root.render(<Probe row={OWNER_B} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:b")));
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:a")));

    await act(async () => staleOpen.resolve({ approval: { id: "ap-revisit", revision: 1 } }));
    const decline = take("people.inviteApprovalDecision");
    expect(decline.params).toEqual({ shop: "pilot:a", approval: { id: "ap-revisit", revision: 1 }, approve: false });
    await act(async () => decline.resolve({}));
    expect(page.ui.ask).toBeNull();
  });

  it("does not send a Decline on workspace switch or unmount while owner Approve is already in flight", async () => {
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:a")));
    await act(async () => page.dispatch({ type: "openInvite" }));
    await act(async () => page.dispatch({ type: "name", text: "Tum" }));
    await act(async () => page.dispatch({ type: "contact", text: "tum@example.com" }));
    await act(async () => page.onInvite());
    await act(async () => take("people.inviteApproval").resolve({ approval: { id: "ap-approve", revision: 1 } }));

    // Owner presses Approve, then switches workspace while Approve is still in flight.
    await act(async () => page.onApproveInvite!());
    const approveReq = take("people.inviteApprovalDecision");
    expect(approveReq.params).toEqual({ shop: "pilot:a", approval: { id: "ap-approve", revision: 1 }, approve: true });

    fixture.events.length = 0;
    await act(async () => root.render(<Probe row={OWNER_B} />));
    // Only Shop B's people.list fires; no competing Decline decision is sent for ap-approve.
    expect(fixture.events).toEqual(["people.list"]);
    expect((fixture.pending as Pending[]).filter((p) => p.op === "people.inviteApprovalDecision")).toHaveLength(0);

    // Unmounting while Approve is still in flight also sends no competing Decline.
    await act(async () => root.unmount());
    expect((fixture.pending as Pending[]).filter((p) => p.op === "people.inviteApprovalDecision")).toHaveLength(0);
    await act(async () => approveReq.resolve({}));
  });

  it("scopes the in-flight guard and opening tracker per visit so a slow Shop A request never blocks Shop B or clears Shop B's tracker", async () => {
    await act(async () => root.render(<Probe row={OWNER_A} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:a")));
    await act(async () => page.dispatch({ type: "openInvite" }));
    await act(async () => page.dispatch({ type: "name", text: "Tum" }));
    await act(async () => page.dispatch({ type: "contact", text: "tum@example.com" }));
    await act(async () => page.onInvite());
    const slowA = take("people.inviteApproval");

    // Switch to Shop B while Shop A's openInviteApproval is still in flight.
    await act(async () => root.render(<Probe row={OWNER_B} />));
    await act(async () => take("people.list").resolve(readyPeople("pilot:b")));

    // Shop B must NOT be blocked by Shop A's in-flight request.
    await act(async () => page.dispatch({ type: "openInvite" }));
    await act(async () => page.dispatch({ type: "name", text: "May" }));
    await act(async () => page.dispatch({ type: "contact", text: "may@example.com" }));
    await act(async () => page.onInvite());
    const openB = take("people.inviteApproval");
    expect(openB.params).toMatchObject({ shop: "pilot:b", name: "May" });

    // Shop A resolves first and cleans up its stale approval without clearing Shop B's opening tracker.
    await act(async () => slowA.resolve({ approval: { id: "ap-a-slow", revision: 1 } }));
    const declineA = take("people.inviteApprovalDecision");
    expect(declineA.params).toEqual({ shop: "pilot:a", approval: { id: "ap-a-slow", revision: 1 }, approve: false });
    await act(async () => declineA.resolve({}));

    // Unmount while Shop B's openInviteApproval is still in flight: runtime stays open until Shop B's late approval declines.
    fixture.events.length = 0;
    await act(async () => root.unmount());
    expect(fixture.events).toEqual([]);
    await act(async () => openB.resolve({ approval: { id: "ap-b-late", revision: 1 } }));
    const declineB = take("people.inviteApprovalDecision");
    expect(declineB.params).toEqual({ shop: "pilot:b", approval: { id: "ap-b-late", revision: 1 }, approve: false });
    await act(async () => declineB.resolve({}));
    await Promise.resolve();
    expect(fixture.events).toEqual(["people.inviteApprovalDecision", "close"]);
  });
});
