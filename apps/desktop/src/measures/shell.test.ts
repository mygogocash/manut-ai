// The page's side of item 212's counters: what it tells the shell, what it takes back, and that a failure of either never reaches
// the app. The shell's own half is tested in src-tauri/src/measures.rs.
import { afterEach, describe, expect, it } from "vitest";
import { BrowserMeasuresHost, getMeasures, readMeasures, setMeasures, tell, type MeasuresHost, type MeasuresSnapshot } from "./shell";
import { RecordingShell } from "./testkit";

const reading = (over: Partial<MeasuresSnapshot> = {}): MeasuresSnapshot => ({
  since: 1_000,
  now: 9_000,
  launches: [{ at: 2_000, loads: 3, ends: 1, pages: [{ beganMs: 30, firstPaintMs: 410, listMs: 520, chatsMs: [800, 900] }] }],
  asks: { answered: 2, allowed: 1, refused: 0 },
  ...over,
});

afterEach(() => setMeasures(null));

describe("what the shell says of the counters, read by the page", () => {
  it("keeps a reading as it came when it has the shape", () => {
    expect(readMeasures(reading())).toEqual(reading());
  });

  it("is not a reading when the since, the clock or the launches are missing or not whole numbers", () => {
    for (const bad of [null, undefined, 7, "x", {}, { since: 1, now: 2 }, { since: -1, now: 2, launches: [] }, { since: 1.5, now: 2, launches: [] }, { since: 1, now: 2, launches: "no" }]) {
      expect(readMeasures(bad)).toBeNull();
    }
  });

  it("drops a launch or a page that is not whole and keeps the rest, and counts what is missing as none", () => {
    const got = readMeasures({
      since: 1,
      now: 2,
      launches: [
        { at: 5, loads: 1, ends: 0, pages: [{ beganMs: 1, firstPaintMs: "late", listMs: -4, chatsMs: [3, "x", -1, 2.5, 9] }, { firstPaintMs: 1 }, null] },
        { at: 6, loads: "many", ends: 0, pages: [] },
        42,
      ],
      asks: { answered: "all" },
    });
    expect(got).toEqual({ since: 1, now: 2, launches: [{ at: 5, loads: 1, ends: 0, pages: [{ beganMs: 1, firstPaintMs: null, listMs: null, chatsMs: [3, 9] }] }], asks: { answered: 0, allowed: 0, refused: 0 } });
  });
});

describe("the shell's host", () => {
  it("tells a mark and an ask by the shell's own commands, with numbers and fixed words only", async () => {
    const h = new RecordingShell();
    await h.mark("first_paint", 412.5);
    await h.mark("list", 530);
    await h.mark("chat", 801);
    await h.ask("allow");
    await h.ask("refuse");
    await h.ask("ask");
    expect(h.calls).toEqual([
      { command: "measures_mark", args: { kind: "first_paint", ms: 412.5 } },
      { command: "measures_mark", args: { kind: "list", ms: 530 } },
      { command: "measures_mark", args: { kind: "chat", ms: 801 } },
      { command: "measures_ask", args: { verdict: "allow" } },
      { command: "measures_ask", args: { verdict: "refuse" } },
      { command: "measures_ask", args: { verdict: "ask" } },
    ]);
  });

  it("reads the counters back with the one command, as a reading", async () => {
    const h = new RecordingShell();
    h.answer = () => reading();
    expect(await h.read()).toEqual(reading());
    expect(h.calls).toEqual([{ command: "measures_read", args: undefined }]);
  });

  it("reads nothing from a shell that does not know the command, and says so to nobody", async () => {
    const h = new RecordingShell();
    h.answer = () => new Error("command measures_read not found");
    expect(await h.read()).toBeNull();
  });

  it("lets any other failure of a read through, so the report says it could not read", async () => {
    const h = new RecordingShell();
    h.answer = () => new Error("the shell is gone");
    await expect(h.read()).rejects.toThrow("the shell is gone");
  });
});

describe("the browser's host", () => {
  const w = globalThis as unknown as { window?: Record<string, unknown> };
  const had = w.window;
  afterEach(() => {
    if (had === undefined) delete w.window;
    else w.window = had;
  });

  it("keeps nothing and reads nothing where there is no window", async () => {
    delete w.window;
    const h = new BrowserMeasuresHost();
    await h.mark("list", 1);
    await h.ask("allow");
    expect(await h.read()).toBeNull();
  });

  it("notes what it was told for a spec to read, and reads the reading a spec stood in", async () => {
    w.window = { __manutMeasures: reading() };
    const h = new BrowserMeasuresHost();
    await h.mark("first_paint", 12);
    await h.ask("refuse");
    expect(w.window.__manutMeasuresCalls).toEqual([
      { op: "mark", arg: { kind: "first_paint", ms: 12 } },
      { op: "ask", arg: "refuse" },
    ]);
    expect(await h.read()).toEqual(reading());
  });

  it("is the host a plain page gets", async () => {
    delete w.window;
    expect(getMeasures()).toBeInstanceOf(BrowserMeasuresHost);
  });
});

describe("telling the shell", () => {
  const host = (over: Partial<MeasuresHost>): MeasuresHost => ({ mark: async () => {}, ask: async () => {}, read: async () => null, ...over });

  it("goes to the host that was set, and again to the real one once it is not", async () => {
    const told: string[] = [];
    setMeasures(host({ ask: async (v) => void told.push(v) }));
    tell((h) => h.ask("allow"));
    await Promise.resolve();
    expect(told).toEqual(["allow"]);
    setMeasures(null);
    expect(getMeasures()).toBeInstanceOf(BrowserMeasuresHost);
  });

  it("never lets a failed telling reach the app: a rejection, a throw, or no host at all", async () => {
    setMeasures(host({ ask: async () => Promise.reject(new Error("no shell")) }));
    expect(() => tell((h) => h.ask("ask"))).not.toThrow();
    setMeasures(host({ ask: () => { throw new Error("sync"); } }));
    expect(() => tell((h) => h.ask("ask"))).not.toThrow();
    // a rejection nobody awaited must not surface as an unhandled one: the suite fails on those
    await new Promise((r) => setTimeout(r, 0));
  });
});
