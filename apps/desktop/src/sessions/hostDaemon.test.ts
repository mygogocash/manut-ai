// The mock session host's stand-in for the terminal helper (item 153f): it answers as the shell does, so the browser specs can drive
// the page's side. A kept program is the helper's, adopted terminals are the page's and the shell's rule for Stop everything (rule S9:
// only the number the card named) is the mock's too.
import { describe, expect, it } from "vitest";
import { MockHost, type MockCall, type MockDaemon } from "./host";
import { readStatus } from "./term/daemon";

const A = "s1-0123456789abcdef";
const B = "s2-0123456789abcdef";
const T = 1_800_000_000_000;
const kept = (id: string, over: Record<string, unknown> = {}) => ({ id, label: "claude", folder: "/w/shop", startedAtMs: T, cols: 100, rows: 30, running: true, exitCode: null, attached: false, local: null, screen: "kept screen\r\n", ...over });

function setup(daemon?: MockDaemon) {
  const g: Record<string, unknown> = { ...(daemon ? { __manutMockDaemon: daemon } : {}) };
  const host = new MockHost(g);
  const calls = () => ((g.__manutSessionCalls as MockCall[] | undefined) ?? []).filter((c) => c.op.startsWith("daemon."));
  return { host, g, calls, daemon: () => g.__manutMockDaemon as MockDaemon | undefined };
}

describe("the mock helper", () => {
  it("says nothing where a test sets none up, as a shell older than the item does", async () => {
    const { host } = setup();
    expect(await host.daemonStatus()).toBeNull();
  });

  it("answers a status the page reads: nothing held while the switch is off, the programs and their screens' absence when it is on", async () => {
    const off = setup({ on: false, held: [kept(A)] });
    expect(readStatus(await off.host.daemonStatus())).toMatchObject({ enabled: false, state: "off", sessions: 0, held: [] });
    const on = setup({ on: true, held: [kept(A), kept(B, { running: false, exitCode: 1 })] });
    const status = readStatus(await on.host.daemonStatus())!;
    expect(status).toMatchObject({ enabled: true, state: "running", sessions: 1, quit: "ask" });
    expect(status.held.map((h) => h.id)).toEqual([A, B]);
    expect(JSON.stringify(status)).not.toContain("kept screen");
  });

  it("takes a kept program up: its replay and modes first, then what it prints, and a program it has not is gone", async () => {
    const { host, daemon } = setup({ on: true, held: [kept(A)] });
    const heard: string[] = [];
    const a = await host.daemonAdopt(A, (d) => heard.push(String(d)), () => undefined);
    expect(new TextDecoder().decode(a.replay)).toBe("kept screen\r\n");
    expect(a).toMatchObject({ cols: 100, rows: 30, label: "claude", dropped: 0, running: true });
    expect(a.modes.version).toBe(1);
    expect(daemon()!.held[0].attached).toBe(true);
    // typing reaches it as it reaches any terminal, and is answered on the channel
    await host.write(a.id, "hi\r");
    expect(heard.join("")).toContain("you said");
    await expect(host.daemonAdopt(B, () => undefined, () => undefined)).rejects.toThrow("gone");
  });

  it("an ended program says how it ended right after its screen", async () => {
    const { host } = setup({ on: true, held: [kept(A, { running: false, exitCode: 3 })] });
    const codes: (number | null)[] = [];
    await host.daemonAdopt(A, () => undefined, (c) => codes.push(c));
    await new Promise((r) => setTimeout(r, 5));
    expect(codes).toEqual([3]);
  });

  it("refuses to adopt while the switch is off", async () => {
    const { host } = setup({ on: false, held: [kept(A)] });
    await expect(host.daemonAdopt(A, () => undefined, () => undefined)).rejects.toThrow("gone");
  });

  it("holds a terminal the page starts while it is on, matches it by the page's own id, and lets it go with the terminal", async () => {
    const { host, daemon } = setup({ on: true, held: [] });
    const id = await host.start("claude", "/w/shop", 80, 24, () => undefined, () => undefined);
    const status = readStatus(await host.daemonStatus())!;
    expect(status.held).toHaveLength(1);
    expect(status.held[0]).toMatchObject({ label: "claude", folder: "/w/shop", local: id, attached: true });
    await host.close(id);
    expect(daemon()!.held).toEqual([]);
  });

  it("a page load lets go of what it held and ends none of it, then adopts it again under a new id", async () => {
    const { host, daemon } = setup({ on: true, held: [] });
    const id = await host.start("claude", "/w/shop", 80, 24, () => undefined, () => undefined);
    const name = daemon()!.held[0].id;
    await host.reset();
    expect(daemon()!.held[0]).toMatchObject({ running: true, attached: false, local: null });
    const again = await host.daemonAdopt(name, () => undefined, () => undefined);
    expect(again.id).not.toBe(id);
  });

  it("stops everything only when the number the card named is the number that runs (rule S9), and tells each terminal it ended", async () => {
    const { host, daemon, calls } = setup({ on: true, held: [kept(A), kept(B)] });
    const exits: (number | null)[] = [];
    await host.daemonAdopt(A, () => undefined, (c) => exits.push(c));
    expect(await host.daemonStopAll(1)).toEqual({ result: "count_changed", now: 2 });
    expect(await host.daemonStopAll(3)).toEqual({ result: "count_changed", now: 2 });
    expect(daemon()!.held).toHaveLength(2);
    expect(exits).toEqual([]);
    expect(await host.daemonStopAll(2)).toEqual({ result: "stopped", ended: 2 });
    await new Promise((r) => setTimeout(r, 5));
    expect(exits).toEqual([null]);
    expect(daemon()!.held).toEqual([]);
    expect(calls().filter((c) => c.op === "daemon.stopAll").map((c) => c.expected)).toEqual([1, 3, 2]);
    expect(await setup().host.daemonStopAll(0)).toEqual({ result: "no_helper" });
  });

  it("saves the switch and the quit answer, the card's answer, and tells a listener of the shell's question", async () => {
    const { host, g, daemon, calls } = setup();
    expect(await host.daemonSet({ on: true })).toEqual({ enabled: true, quit: "ask" });
    expect(await host.daemonSet({ quit: "keep" })).toEqual({ enabled: true, quit: "keep" });
    const asked: unknown[] = [];
    const off = host.onDaemonQuitAsk((a) => asked.push(a));
    (g.__manutMockQuitAsk as (a: unknown) => void)({ terminals: 2, agents: 1 });
    off();
    (g.__manutMockQuitAsk as (a: unknown) => void)({ terminals: 9, agents: 9 });
    expect(asked).toEqual([{ terminals: 2, agents: 1 }]);
    await host.daemonQuit("stop", true);
    expect(daemon()!.quit).toBe("stop");
    await host.daemonQuit("cancel", true);
    expect(daemon()!.quit).toBe("stop");
    expect(calls().filter((c) => c.op === "daemon.quit").map((c) => [c.answer, c.always])).toEqual([["stop", true], ["cancel", true]]);
  });
});
