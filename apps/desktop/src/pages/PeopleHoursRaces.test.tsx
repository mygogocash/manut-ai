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

type Pending = { op: string; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const fixture = vi.hoisted(() => ({ pending: [] as unknown[] }));
vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    onAny: () => () => undefined,
    request: (op: string) => new Promise((resolve, reject) => fixture.pending.push({ op, resolve, reject })),
  }),
}));

const SHOP = "pilot:baan-mali";
const ROW: ShopRow = { id: SHOP, name: "Baan Mali", owner: "Ploy", role: "helper" };

describe("a helper's own hours, with answers in a different order", () => {
  let host: HTMLDivElement;
  let root: Root;
  let page: PeopleProps;
  const Probe = () => {
    page = usePeople(SHOP, ROW, "Baan Mali")!;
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
