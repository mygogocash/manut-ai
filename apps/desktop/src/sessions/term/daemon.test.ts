// What the page reads from the terminal helper (item 153f): every answer is read before it is trusted, and an answer that is not one
// is nothing (rule S12: names and numbers only).
import { describe, expect, it } from "vitest";
import { isDaemonId, keptMinutes, plainModes, readAdopted, readQuitAsk, readStatus, readStop, readSwitch, runningCounts, type DaemonHeld } from "./daemon";

const ID = "s12-0123456789abcdef";
const held = (over: Partial<DaemonHeld> = {}): DaemonHeld => ({ id: ID, label: "claude", folder: "/Users/you/shop", startedAtMs: 1_764_000_000_000, cols: 100, rows: 30, running: true, exitCode: null, attached: false, local: null, ...over });
const status = (over: Record<string, unknown> = {}) => ({ enabled: true, state: "running", version: "0.1.1", sessions: 1, quit: "ask", held: [held()], ...over });

describe("the helper's names for what it keeps", () => {
  it("are an id the helper makes: a key and 16 random digits", () => {
    expect(isDaemonId(ID)).toBe(true);
    expect(isDaemonId("panel-3-ffffffffffffffff")).toBe(true);
    for (const bad of ["", "s12", "s12-0123456789abcde", "s12-0123456789abcdeg", "s12-0123456789abcdef0", "-0123456789abcdef", "s 12-0123456789abcdef", "../s12-0123456789abcdef", 12, null, undefined]) expect(isDaemonId(bad), String(bad)).toBe(false);
  });
});

describe("readStatus", () => {
  it("reads what the shell answers, program by program", () => {
    expect(readStatus(status())).toEqual({ enabled: true, state: "running", version: "0.1.1", sessions: 1, quit: "ask", held: [held()] });
    expect(readStatus(status({ version: null, held: [] }))).toMatchObject({ version: null, held: [] });
    expect(readStatus(status({ held: [{ ...held(), local: 7, exitCode: 3, running: false }] }))?.held[0]).toMatchObject({ local: 7, exitCode: 3, running: false });
  });

  it("is nothing when it is not an answer, so the page behaves as it always did", () => {
    for (const bad of [null, undefined, "off", [], {}, status({ enabled: "yes" }), status({ state: "starting" }), status({ sessions: -1 }), status({ sessions: 1.5 }), status({ quit: "kill" }), status({ held: "all" }), status({ version: 3 })]) expect(readStatus(bad), JSON.stringify(bad)).toBeNull();
  });

  it("leaves out a program that cannot be read whole, and keeps the others", () => {
    const bad = [
      { ...held(), id: "../../etc/passwd" },
      { ...held(), cols: 0 },
      { ...held(), folder: "" },
      { ...held(), running: "yes" },
      { ...held(), exitCode: "7" },
      { ...held(), local: -1 },
      null,
      "s12",
    ];
    expect(readStatus(status({ held: [...bad, held({ id: "s13-fedcba9876543210" })] }))?.held.map((h) => h.id)).toEqual(["s13-fedcba9876543210"]);
  });

  it("holds nothing the shell may not send: only the fields of a held program are kept", () => {
    const got = readStatus(status({ held: [{ ...held(), path: "/Users/you/.manut/term-daemon", key: "00".repeat(32), pid: 4242 }] }));
    expect(Object.keys(got!.held[0]).sort()).toEqual(["attached", "cols", "exitCode", "folder", "id", "label", "local", "rows", "running", "startedAtMs"]);
  });
});

describe("the other answers", () => {
  it("Stop everything's: the number stopped, the number that runs when it is not the one asked about, or no helper", () => {
    expect(readStop({ result: "stopped", ended: 2 })).toEqual({ result: "stopped", ended: 2 });
    expect(readStop({ result: "count_changed", now: 3 })).toEqual({ result: "count_changed", now: 3 });
    expect(readStop({ result: "still_running", left: 1 })).toEqual({ result: "still_running", left: 1 });
    expect(readStop({ result: "no_helper" })).toEqual({ result: "no_helper" });
    for (const bad of [null, {}, { result: "stopped" }, { result: "stopped", ended: -1 }, { result: "count_changed", now: "3" }, { result: "ok" }, { result: "changed", running: 3 }, { result: "unavailable" }])
      expect(readStop(bad), JSON.stringify(bad)).toBeNull();
  });

  it("the switch's and the quit card's", () => {
    expect(readSwitch({ enabled: true, quit: "stop" })).toEqual({ enabled: true, quit: "stop" });
    expect(readSwitch({ enabled: true, quit: "go" })).toBeNull();
    expect(readQuitAsk({ terminals: 2, agents: 1 })).toEqual({ terminals: 2, agents: 1 });
    for (const bad of [null, { terminals: 2 }, { terminals: -1, agents: 0 }, { terminals: "2", agents: 0 }]) expect(readQuitAsk(bad)).toBeNull();
  });
});

describe("readAdopted", () => {
  const meta = (over: Record<string, unknown> = {}) => ({ id: 7, label: "claude", folder: "/Users/you/shop", cols: 100, rows: 30, startedAtMs: 1_764_000_000_000, dropped: 0, running: true, modes: plainModes(), ...over });
  const answer = (m: unknown, replay: number[] = []) => {
    const json = new TextEncoder().encode(JSON.stringify(m));
    const out = new Uint8Array(4 + json.length + replay.length);
    new DataView(out.buffer).setUint32(0, json.length, false);
    out.set(json, 4);
    out.set(replay, 4 + json.length);
    return out;
  };

  it("splits the answer into its JSON and the replay's raw bytes, whatever is in them", () => {
    const a = readAdopted(answer(meta(), [0, 27, 91, 255, 10]));
    expect(a).toMatchObject({ id: 7, label: "claude", cols: 100, rows: 30, dropped: 0, running: true });
    expect([...a.replay]).toEqual([0, 27, 91, 255, 10]);
    expect(a.modes.version).toBe(1);
    // an ArrayBuffer, as the bridge hands it over, reads the same
    const bytes = answer(meta(), [1, 2, 3]);
    expect([...readAdopted(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).replay]).toEqual([1, 2, 3]);
    expect(readAdopted(answer(meta())).replay.byteLength).toBe(0);
  });

  it("reads the foreground CLI an app-kept terminal already runs, and none when it names none or a non-name", () => {
    expect(readAdopted(answer(meta({ fg: "claude" }))).fg).toBe("claude");
    for (const fg of [undefined, "", 7, null]) expect("fg" in readAdopted(answer(meta({ fg })))).toBe(false);
  });

  it("refuses an answer that is cut, too long for its own length, or not what was asked for", () => {
    expect(() => readAdopted(new Uint8Array([0, 0]))).toThrow();
    const whole = answer(meta());
    expect(() => readAdopted(whole.slice(0, whole.length - 3))).toThrow();
    const lying = new Uint8Array(whole);
    new DataView(lying.buffer).setUint32(0, 1_000_000, false);
    expect(() => readAdopted(lying)).toThrow();
    for (const bad of [meta({ id: -1 }), meta({ running: "yes" }), meta({ cols: 0 }), meta({ rows: 70_000 }), meta({ label: 3 }), meta({ modes: { version: 2 } }), meta({ modes: {} }), [], "x"]) expect(() => readAdopted(answer(bad)), JSON.stringify(bad)).toThrow();
  });
});

describe("what a quit and a row say", () => {
  it("counts terminals (the person's shell) and agents (anything else) among the programs that run", () => {
    expect(runningCounts([held({ label: "shell" }), held({ label: "shell" }), held({ label: "claude" }), held({ label: "codex", running: false })])).toEqual({ terminals: 2, agents: 1 });
    expect(runningCounts([])).toEqual({ terminals: 0, agents: 0 });
  });

  it("says how long a program ran while the app was closed only from a minute on", () => {
    const now = 1_800_000_000_000;
    expect(keptMinutes(undefined, now)).toBeNull();
    expect(keptMinutes(now - 59_000, now)).toBeNull();
    expect(keptMinutes(now - 60_000, now)).toBe(1);
    expect(keptMinutes(now - (2 * 3600 + 10 * 60) * 1000 - 5000, now)).toBe(130);
    expect(keptMinutes(Number.NaN, now)).toBeNull();
  });
});
