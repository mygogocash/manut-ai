// windows/terminalWire.ts (item 163j): how a terminal's screen is written as pages of the protocol's `terminal` view and read back.
import { describe, expect, it } from "vitest";
import { carriedOf } from "../sessions/term/park";
import { decodeSnapshot, LIMITS, PROTOCOL_VERSION } from "./protocol";
import { Assembler, PAGE_BYTES, decode, encode, fromBase64, pagesOf, toBase64, type Message, type WireFrame } from "./terminalWire";
import { transferTerminal } from "./terminalPresentation";

const carried = () => {
  const term = transferTerminal();
  term.write("\x1b[38;2;1;2;3m\x1b7\x1b[3g\x1b[1;5H\x1bH\x1b[>1u");
  return new Promise<NonNullable<ReturnType<typeof carriedOf>>>((done) => term.write("", () => done(carriedOf(term)!)));
};
const output = (sequence: number, data: string | Uint8Array): WireFrame => ({ kind: "output", generation: 3, sequence, data });
const roundTrip = (message: Message) => decode(encode(message));

describe("what a message is written as", () => {
  it("round-trips a snapshot with the state it carries, an output of text and an output of bytes that are not text", async () => {
    const snapshot: WireFrame = { kind: "snapshot", generation: 3, sequence: 1, data: "\x1b[2J\x1b[Hhi 한글 👨‍👩‍👧‍👦\r\n", carried: await carried(), cols: 60, rows: 12 };
    // a lone continuation byte and a split multi-byte character: only bytes keep them whole
    const bytes = new Uint8Array([0xe2, 0x82, 0x00, 0xff, 0x80, 0x61]);
    const message: Message = { t: "frames", frames: [snapshot, output(2, "text"), output(3, bytes)] };
    const back = roundTrip(message);
    expect(back).toEqual(message);
    const frames = back && back.t === "frames" ? back.frames : [];
    expect(frames[2].data).toBeInstanceOf(Uint8Array);
    expect([...(frames[2].data as Uint8Array)]).toEqual([...bytes]);
    expect(typeof frames[1].data).toBe("string");
  });

  it.each<Message>([
    { t: "state", generation: 4, live: true, input: false },
    { t: "end", why: "returned" },
    { t: "end", why: "refused", reason: "images" },
    { t: "end", why: "lost" },
    { t: "end", why: "removed" },
  ])("round-trips %j", (message) => {
    expect(roundTrip(message)).toEqual(message);
  });

  it("reads nothing it does not write: wrong shapes, wrong kinds, wrong numbers, a screen with no size, text that is not UTF-8", async () => {
    const good = { kind: "snapshot", generation: 3, sequence: 1, data: "x", carried: await carried(), cols: 60, rows: 12 };
    const wire = (value: unknown) => toBase64(new TextEncoder().encode(JSON.stringify(value)));
    for (const bad of [
      null, 1, "x", [], {}, { t: "dispatch" }, { t: "frames" }, { t: "frames", frames: [] }, { t: "frames", frames: [{}] },
      { t: "frames", frames: Array.from({ length: 65 }, () => ({ kind: "output", generation: 1, sequence: 1, data: "x" })) },
      { t: "frames", frames: [{ ...good, kind: "paint" }] }, { t: "frames", frames: [{ ...good, generation: -1 }] }, { t: "frames", frames: [{ ...good, sequence: 1.5 }] },
      { t: "frames", frames: [{ ...good, cols: 0 }] }, { t: "frames", frames: [{ ...good, rows: LIMITS.dimension + 1 }] }, { t: "frames", frames: [{ ...good, data: 5 }] },
      { t: "frames", frames: [{ ...good, carried: { ...good.carried, kitty: 3 } }] }, { t: "frames", frames: [{ ...good, carried: { ...good.carried, normal: { tabs: "x" } } }] },
      { t: "frames", frames: [{ kind: "output", generation: 1, sequence: 1, data: { $bytes: 5 } }] },
      { t: "state", generation: 1, live: "yes", input: true }, { t: "state", generation: 0.5, live: true, input: true },
      { t: "end", why: "tired" }, { t: "end", why: "refused", reason: "x".repeat(65) }, { t: "end", why: "refused", reason: 4 },
    ]) expect(decode(wire(bad)), JSON.stringify(bad).slice(0, 80)).toBeNull();
    expect(decode("not base64 !!")).toBeNull();
    expect(decode(toBase64(new Uint8Array([0xff, 0xfe, 0xfd])))).toBeNull();
    expect(decode(toBase64(new TextEncoder().encode("{")))).toBeNull();
    expect(decode("")).toBeNull();
  });

  it("refuses to write a message the view could not carry", () => {
    const huge = "x".repeat(Math.ceil((LIMITS.viewBytes * 3) / 4));
    expect(() => encode({ t: "frames", frames: [output(1, huge)] })).toThrow("terminal_message_too_large");
  });

  it("converts bytes to base64 and back for sizes around its chunk, without a stack overflow", () => {
    for (const n of [0, 1, 0x1fff, 0x2000, 0x2001, 200_000]) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 31) & 0xff);
      expect([...fromBase64(toBase64(bytes))]).toEqual([...bytes]);
    }
  });
});

describe("pages", () => {
  it("cuts a message into pages the protocol's view accepts, each within the limit, covering it exactly once in order", () => {
    const wire = encode({ t: "frames", frames: [output(1, "y".repeat(PAGE_BYTES * 5 + 123))] });
    const pages = pagesOf(wire);
    expect(pages.length).toBeGreaterThan(5);
    expect(pages.map((p) => p.data).join("")).toBe(wire);
    pages.forEach((page, i) => {
      expect(page.offset).toBe(i === 0 ? 0 : pages[i - 1].offset + pages[i - 1].data.length);
      expect(page.totalBytes).toBe(wire.length);
      expect(page.data.length).toBeLessThanOrEqual(PAGE_BYTES);
      // the protocol decoder, as the shell's own, takes each as the terminal view
      const decoded = decodeSnapshot({
        kind: "snapshot",
        identity: { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, target: { kind: "session-terminal", sessionId: "s" }, displayGeneration: 1, sequence: i + 1 },
        view: { kind: "terminal", offset: page.offset, totalBytes: page.totalBytes, data: page.data, columns: 80, rows: 24 },
      });
      expect(decoded.ok, JSON.stringify(decoded)).toBe(true);
    });
  });

  it("is one page for a small message and never none", () => {
    expect(pagesOf("abc")).toEqual([{ offset: 0, totalBytes: 3, data: "abc" }]);
    expect(pagesOf("")).toHaveLength(1);
  });

  it("puts the pages back together in order, starts afresh at an offset of 0, and refuses a gap, a repeat, another total or an overrun", () => {
    const wire = "a".repeat(PAGE_BYTES * 2 + 5);
    const [p0, p1, p2] = pagesOf(wire);
    const a = new Assembler();
    expect(a.take(p0)).toEqual({ kind: "more" });
    expect(a.take(p1)).toEqual({ kind: "more" });
    expect(a.take(p2)).toEqual({ kind: "whole", wire });
    // a gap: the first page is missing
    expect(a.take(p1)).toEqual({ kind: "bad" });
    // a repeat of a page already taken
    a.take(p0);
    expect(a.take(p0)).toEqual({ kind: "more" });
    expect(a.take(p1)).toEqual({ kind: "more" });
    expect(a.take(p1)).toEqual({ kind: "bad" });
    // another message's page in the middle of this one
    a.take(p0);
    expect(a.take({ ...p1, totalBytes: p1.totalBytes + 1 })).toEqual({ kind: "bad" });
    // more than the total said
    expect(a.take({ offset: 0, totalBytes: 2, data: "abc" })).toEqual({ kind: "bad" });
    // and a message that starts again while one is half read replaces it
    a.take(p0);
    expect(a.take({ offset: 0, totalBytes: 3, data: "xyz" })).toEqual({ kind: "whole", wire: "xyz" });
  });
});
