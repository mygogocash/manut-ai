import { afterEach, expect, it, vi } from "vitest";
import { desktopBackend, machinesClient, resetMachinesForTests, resumeMachines } from "./client";
import { memoryMachineKeyring } from "./keys";
import { clientFixture, ORIGIN, settle } from "./testkit/client";

afterEach(() => { resetMachinesForTests(); vi.unstubAllGlobals(); });

it("resuming without a pairing dials nothing and reads no relay", async () => {
  const relay = vi.fn(), connect = vi.fn();
  await resumeMachines({ origin: ORIGIN, keyring: memoryMachineKeyring(), inShell: true, relay, connect });
  expect(relay).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
});

it("closes the shell's pairing window on a failed code without contacting a machine", async () => {
  const keyring = memoryMachineKeyring(), connect = vi.fn();
  const backend = desktopBackend({ origin: ORIGIN, keyring, inShell: true, relay: async () => "on", connect });
  expect(await backend.pair("not a code", () => {})).toMatchObject({ ok: false, why: "bad_link" });
  expect(keyring.window.open).toBe(false);
  expect(keyring.doc().machines).toEqual([]);
  expect(connect).not.toHaveBeenCalled();
});

it("new entries inherit hidden/offline state; the window's events stop polling and reconnect", async () => {
  const s = await clientFixture();
  s.machines.dispose();
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  const win = new EventTarget();
  const nav = { onLine: false };
  vi.stubGlobal("document", doc); vi.stubGlobal("window", win); vi.stubGlobal("navigator", nav);
  const connect = vi.fn(s.backend.connect);
  try {
    const client = machinesClient({ origin: ORIGIN, keyring: s.keyring, inShell: true, relay: async () => "on" }, { ...s.backend, connect })!;
    await settle();
    expect(connect).not.toHaveBeenCalled();
    nav.onLine = true; win.dispatchEvent(new Event("online"));
    await settle();
    expect(connect).toHaveBeenCalledOnce();
    s.sent.length = 0;
    s.clock.advance(5_000); await settle();
    expect(s.sent.filter((m) => m.t === "list")).toEqual([]);
    doc.visibilityState = "visible"; doc.dispatchEvent(new Event("visibilitychange"));
    s.clock.advance(5_000); await settle();
    expect(s.sent.some((m) => m.t === "list")).toBe(true);
    nav.onLine = false; win.dispatchEvent(new Event("offline"));
    expect(client.entries[0]!.remote.may("start")).toBe(false);
    expect(client.entries[0]!.remote.view).toMatchObject({ link: "down", down: "offline" });
  } finally { s.machines.dispose(); }
});
