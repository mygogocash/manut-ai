// @vitest-environment jsdom
// The Security page's hook with reads and sign-outs that finish in an order a person can cause (item 237k, CodeRabbit on #425): a
// sign-out's answer is applied to the list now shown and never puts an older list back, and a recovery read that fails says so with a
// retry instead of keeping a refresh message that is not true.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { ShopSecurity } from "../runtime/people";
import { SECURITY_START, afterSignOut, useSecurity, type SecurityProps } from "./SecurityPane";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Pending = { op: string; params: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const fixture = vi.hoisted(() => ({ pending: [] as unknown[] }));
vi.mock("../runtime", async (original) => ({
  ...(await original<typeof import("../runtime")>()),
  createRuntime: () => ({
    status: "open",
    connect: async () => undefined,
    close: () => undefined,
    request: (op: string, params: Record<string, unknown>) => new Promise((resolve, reject) => fixture.pending.push({ op, params, resolve, reject })),
  }),
}));

const SHOP = "pilot:northlight";
const dev = (id: string) => ({ id, kind: "app" as const, signedInAt: 1, lastSeenAt: 2 });
const list = (...ids: string[]): ShopSecurity => ({ shop: SHOP, helpers: [{ id: "helper-mint", name: "Mint", devices: ids.map(dev) }] });
const ids = (p: SecurityProps) => (p.state.kind === "ready" ? p.state.value.helpers[0]!.devices.map((d) => d.id) : p.state.kind);

describe("afterSignOut", () => {
  it("takes the one device off the list now shown, and leaves that list alone when the sign-out failed or nothing is shown", () => {
    const now = { kind: "ready", value: list("b") } as const;
    expect(afterSignOut({ kind: "ready", value: list("a", "b") }, true, { helper: "helper-mint", device: "b" })).toEqual({ kind: "ready", value: list("a") });
    expect(afterSignOut(now, false, { helper: "helper-mint", device: "a" })).toBe(now);
    expect(afterSignOut({ kind: "loading" }, true, { helper: "helper-mint", device: "a" })).toEqual({ kind: "loading" });
  });
});

describe("the Security page, with answers in a different order", () => {
  let host: HTMLDivElement;
  let root: Root;
  let page: SecurityProps;
  const Probe = () => {
    page = useSecurity(SHOP);
    return null;
  };
  const take = (op: string): Pending => {
    const i = (fixture.pending as Pending[]).findIndex((p) => p.op === op);
    return (fixture.pending as Pending[]).splice(i, 1)[0]!;
  };
  const gone = Object.assign(new Error("gone"), { code: "unknown_device", message: "gone" });

  beforeEach(async () => {
    setLang("en");
    fixture.pending.length = 0;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Probe />));
    await act(async () => take("people.security").resolve(list("a", "b")));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const signOut = async (device: string) => {
    await act(async () => page.onAsk("helper-mint", device));
    await act(async () => page.onSignOut());
  };

  it("does not bring a signed-out device back when an older sign-out answers after a newer read", async () => {
    await signOut("a");
    await act(async () => take("people.signOutDevice").reject(gone));
    // the recovery read is on its way; sign B out meanwhile
    await signOut("b");
    await act(async () => take("people.security").resolve(list("b")));
    expect(ids(page)).toEqual(["b"]);
    await act(async () => take("people.signOutDevice").resolve({ helper: "helper-mint", device: "b" }));
    expect(ids(page)).toEqual([]);
  });

  it("shows a failed recovery read with a retry, and drops the claim that the list was refreshed", async () => {
    await signOut("a");
    await act(async () => take("people.signOutDevice").reject(gone));
    expect(page.ui.error).toContain("The list was refreshed.");
    await act(async () => take("people.security").reject(Object.assign(new Error("offline"), { code: "offline", message: "offline" })));
    expect(page.state.kind).toBe("unavailable");
    expect(page.ui).toEqual(SECURITY_START);
  });

  it("ignores an older recovery read that fails after a newer one worked", async () => {
    await signOut("a");
    await act(async () => take("people.signOutDevice").reject(gone));
    const first = take("people.security");
    await act(async () => page.onKeep());
    await signOut("b");
    await act(async () => take("people.signOutDevice").reject(gone));
    await act(async () => take("people.security").resolve(list("a")));
    await act(async () => first.reject(Object.assign(new Error("offline"), { code: "offline", message: "offline" })));
    expect(ids(page)).toEqual(["a"]);
  });

  it("closes a confirmation for a device the refreshed list no longer has", async () => {
    await signOut("a");
    await act(async () => take("people.signOutDevice").reject(gone));
    await act(async () => page.onAsk("helper-mint", "b"));
    await act(async () => take("people.security").resolve(list("a")));
    expect(page.ui.ask).toBeNull();
  });

  it("keeps the list and the busy sign-out when a recovery read fails meanwhile", async () => {
    await signOut("a");
    await act(async () => take("people.signOutDevice").reject(gone));
    await signOut("b");
    await act(async () => take("people.security").reject(Object.assign(new Error("offline"), { code: "offline", message: "offline" })));
    expect(ids(page)).toEqual(["a", "b"]);
    expect(page.ui.busy).toBe(true);
    await act(async () => take("people.signOutDevice").resolve({ helper: "helper-mint", device: "b" }));
    // The failed read is still the latest word on the list, so it is shown with its retry once B's sign-out ends.
    expect(page.state.kind).toBe("unavailable");
    expect(page.ui.busy).toBe(false);
  });

  it("reads again when a sign-out that worked supersedes a recovery read still on its way", async () => {
    await signOut("a");
    await act(async () => take("people.signOutDevice").reject(gone));
    const first = take("people.security");
    await signOut("b");
    await act(async () => take("people.signOutDevice").resolve({ helper: "helper-mint", device: "b" }));
    expect(ids(page)).toEqual(["a"]);
    // The older read answers after B's sign-out worked, so it is dropped and a fresh one is started.
    await act(async () => first.resolve(list("b")));
    expect(ids(page)).toEqual(["a"]);
    await act(async () => take("people.security").resolve(list()));
    expect(ids(page)).toEqual([]);
  });
});

describe("the Security page, while the shop switch is not settled", () => {
  let host: HTMLDivElement;
  let root: Root;
  let page: SecurityProps;
  let settled = false;
  const Probe = () => {
    page = useSecurity(SHOP, settled);
    return null;
  };

  beforeEach(() => {
    setLang("en");
    fixture.pending.length = 0;
    settled = false;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("asks nothing until the switch has settled", async () => {
    await act(async () => root.render(<Probe />));
    expect((fixture.pending as Pending[]).some((p) => p.op === "people.security")).toBe(false);
    settled = true;
    await act(async () => root.render(<Probe />));
    expect((fixture.pending as Pending[]).some((p) => p.op === "people.security")).toBe(true);
  });

  it("refuses a list that is for another shop than the one the page was set up for", async () => {
    settled = true;
    await act(async () => root.render(<Probe />));
    const i = (fixture.pending as Pending[]).findIndex((p) => p.op === "people.security");
    await act(async () => (fixture.pending as Pending[]).splice(i, 1)[0]!.resolve({ ...list("a"), shop: "pilot:other" }));
    expect(page.state.kind).toBe("unavailable");
  });
});
