import { Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import fixture from "../../../src-tauri/test-data/term-daemon/modes-v1.json";
import handover from "../../../src-tauri/test-data/term-daemon/handover-0.1.1-v1.json";
import transitions from "../../../src-tauri/test-data/term-daemon/mode-transitions.json";
import trace from "../../../src-tauri/test-data/term-daemon/reclaimer-trace.json";
import { attachFromDaemon, modePreamble, type TerminalModesSnapshot } from "./daemon-attach";
import { attachReclaim, takeBackModes } from "./engine-reclaim";
import { createLeakedInputModeReclaimer, type LeakableInputMode, type LeakedInputModeReclaimerSnapshot } from "./leaked-input-modes";
import { carriedOf, innerOf } from "./park";

const modes = (): TerminalModesSnapshot => structuredClone(fixture.snapshot) as TerminalModesSnapshot;
const write = (t: Terminal, d: string | Uint8Array) => new Promise<void>((r) => t.write(d, r));
const enc = new TextEncoder();
const make = () => new Terminal({ cols: 80, rows: 24, allowProposedApi: true, logLevel: "off", vtExtensions: { kittyKeyboard: true } });
const el = () => ({}) as HTMLElement;

describe("the shared Rust/page mode contract", () => {
  it("pins every serialized field and the preamble, including park.ts cursor extras", () => {
    expect(modePreamble(modes())).toBe(fixture.preamble);
    expect(Object.keys(modes()).sort()).toEqual(["version", "decModes", "insert", "mouseMode", "mouseEncoding", "alternate", "keyboard", "parser", "reclaimer", "cursorStyle", "cursorBlink"].sort());
  });

  it("the Rust snapshot carries the same names, ownership, pending and rearm semantics as leaked-input-modes.ts", () => {
    const names: LeakableInputMode[] = ["kitty", "mouse", "focus"];
    let reclaimer = createLeakedInputModeReclaimer();
    for (const step of trace) {
      if (step.action === "arm") reclaimer.noteArm(step.mode as LeakableInputMode, step.armed!);
      else if (step.action === "ready") reclaimer.noteShellReady();
      else expect(reclaimer.collectDisarm()).toBe(step.disarm);
      expect(reclaimer.snapshot()).toEqual(step.snapshot);
      expect(reclaimer.snapshot().modes.map(([name]) => name)).toEqual(names);
      // Both sides must survive a checkpoint at every ownership or pending transition.
      reclaimer = createLeakedInputModeReclaimer(step.snapshot as LeakedInputModeReclaimerSnapshot);
    }
    const restored = createLeakedInputModeReclaimer(modes().reclaimer!);
    expect(restored.snapshot()).toEqual(fixture.snapshot.reclaimer);
    expect(restored.collectDisarm()).toBe("\x1b[<255u\x1b[=0;1u");
  });

  it("checks the ported upstream transition fixture against the installed unopened xterm", async () => {
    const term = make();
    try {
      for (const c of transitions) {
        for (const byte of enc.encode(c.sequence)) await write(term, new Uint8Array([byte]));
        const native = term.modes;
        const flags = { 1: native.applicationCursorKeysMode, 66: native.applicationKeypadMode, 2004: native.bracketedPasteMode, 1004: native.sendFocusMode, 25: native.showCursor, 7: native.wraparoundMode, 6: native.originMode, 45: native.reverseWraparoundMode };
        expect(Object.entries(flags).filter(([, enabled]) => enabled).map(([key]) => +key).sort((a, b) => a - b), c.sequence).toEqual([...c.enabled].sort((a, b) => a - b));
        expect(native.insertMode).toBe(c.insert);
        expect(carriedOf(term)!.kitty!.flags).toBe(c.flags);
        expect(({ none: 0, x10: 9, vt200: 1000, drag: 1002, any: 1003 })[native.mouseTrackingMode]).toBe(c.mouseMode);
      }
    } finally { term.dispose(); }
  });

  it("sets every replayable mode on a fresh terminal", async () => {
    const s = modes();
    s.decModes = [1, 6, 7, 25, 45, 66, 1004, 2004, 2031];
    s.insert = true;
    const term = make();
    try {
      await write(term, modePreamble(s));
      expect(term.modes).toMatchObject({ applicationCursorKeysMode: true, applicationKeypadMode: true, bracketedPasteMode: true, sendFocusMode: true, showCursor: true, wraparoundMode: true, originMode: true, reverseWraparoundMode: true, insertMode: true, mouseTrackingMode: "drag", synchronizedOutputMode: false });
      expect(term.buffer.active.type).toBe("alternate");
      expect(innerOf(term)).toMatchObject({ cursorStyle: "bar", cursorBlink: true });
      s.decModes = [2026];
      expect(modePreamble(s)).not.toContain("\x1b[?2026h");
      expect(modePreamble(s)).not.toContain("\x1b[?6l");
    } finally { term.dispose(); }
  });
});

describe("attachFromDaemon", () => {
  it("restores the previous implementation's handover fixture and completes its retained partial control without input", async () => {
    const record = handover.sessions[0]!;
    const snapshot = JSON.parse(new TextDecoder().decode(new Uint8Array(record.modes.bytes))) as TerminalModesSnapshot;
    const term = make();
    const input: string[] = [];
    const subscription = term.onData((bytes) => input.push(bytes));
    try {
      await attachFromDaemon({ term, el: el(), modes: snapshot, replay: [enc.encode("\x1b[0mold\n\x1b[?200")],
        realSize: () => ({ cols: record.session.size.cols, rows: record.session.size.rows }), resize: async () => {},
      });
      expect(input).toEqual([]);
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("old");
      await write(term, "4lLIVE");
      expect(term.modes.bracketedPasteMode).toBe(false);
      expect(term.buffer.active.getLine(1)?.translateToString(true)).toContain("LIVE");
      term.input("answer\r", true);
      expect(input).toEqual(["answer\r"]);
    } finally { subscription.dispose(); term.dispose(); }
  });

  it("never answers replayed terminal queries and preserves an unfinished UTF-8 character for live output", async () => {
    const term = make();
    const data: string[] = [];
    const stop = term.onData((bytes) => data.push(bytes));
    try {
      await attachFromDaemon({ term, el: el(), modes: modes(),
        replay: [enc.encode("\x1b[0m\x1b[5n\x1b[6n\x1b[c\x1b[>c\x1b[?u"), new Uint8Array([0xe2])],
        realSize: () => ({ cols: 80, rows: 24 }), resize: async () => {},
      });
      expect(data).toEqual([]);
      expect(term.options.disableStdin).toBe(false);
      await write(term, new Uint8Array([0x82, 0xac]));
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("€");
      await write(term, "\x1b[5n");
      expect(data).toEqual(["\x1b[0n"]);
    } finally { stop.dispose(); term.dispose(); }
  });

  it("parses the history with insert mode off and turns it on after, so overwrites are not drawn as insertions", async () => {
    const snapshot = modes();
    snapshot.insert = true;
    const term = make();
    const element = el();
    try {
      // `abc`, CR, `X` overwrites the first cell; the program enabled insert mode only after that
      await attachFromDaemon({ term, el: element, modes: snapshot, replay: [enc.encode("abc\rX\x1b[4h")], realSize: () => ({ cols: 60, rows: 12 }), resize: async () => {} });
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("Xbc");
      expect(term.modes.insertMode).toBe(true);
      // and live output after the adoption is inserted, as the program asked
      await write(term, "\rY");
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("YXbc");
    } finally { term.dispose(); }
  });

  it("parses the history with insert mode on when it was already on where the retained bytes start", async () => {
    const snapshot = modes();
    snapshot.insert = true;
    snapshot.replayInsert = true;
    const term = make();
    try {
      // the `CSI 4 h` was evicted from the ring, so `abc`, CR, `X` must insert as the program asked
      await attachFromDaemon({ term, el: el(), modes: snapshot, replay: [enc.encode("abc\rX")], realSize: () => ({ cols: 60, rows: 12 }), resize: async () => {} });
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("Xabc");
      expect(term.modes.insertMode).toBe(true);
    } finally { term.dispose(); }
  });

  it("waits for preamble and replay parsing, restores Kitty stacks and reclaimer, then nudges before live output", async () => {
    const term = make();
    const element = el();
    const stop = attachReclaim(term, element);
    const calls: unknown[] = [];
    try {
      await attachFromDaemon({ term, el: element, modes: modes(), replay: [enc.encode("\x1b[0mreplayed"), enc.encode("\x1b[>31u\x1b[?1004h\x1b[?200")],
        realSize: () => ({ cols: 60, rows: 12 }),
        resize: async (size) => {
          expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("replayed");
          expect(carriedOf(term)!.kitty).toEqual(modes().keyboard);
          calls.push(size);
        },
      });
      expect(calls).toEqual([{ cols: 59, rows: 12 }, { cols: 60, rows: 12 }]);
      expect([term.cols, term.rows]).toEqual([60, 12]);
      expect(innerOf(term)!.ground).toBe(false);
      // No escapes after replay: the next live bytes finish the same unfinished CSI.
      await write(term, "4lLIVE");
      expect(term.modes.bracketedPasteMode).toBe(false);
      expect(term.buffer.active.getLine(0)?.translateToString(true)).toBe("replayedLIVE");
      await write(term, "\x1b[<u");
      expect(carriedOf(term)!.kitty!.flags).toBe(5);
      await write(term, "\x1b[?1049l\x1b[<u");
      expect(carriedOf(term)!.kitty!.flags).toBe(3);
      const disarm = takeBackModes(term, element, () => {});
      expect(disarm).toContain("\x1b[?1003l");
      // Focus was shell-owned before the first marker, even though its replay escape ran after that marker.
      expect(disarm).not.toContain("\x1b[?1004l");
    } finally { stop(); term.dispose(); }
  });

  it("restores the real size even when the temporary resize rejects, including a one-column terminal", async () => {
    const term = make();
    const resize = vi.fn().mockRejectedValueOnce(new Error("resize unavailable")).mockResolvedValue(undefined);
    try {
      await expect(attachFromDaemon({ term, el: el(), modes: modes(), replay: [], realSize: () => ({ cols: 1, rows: 2 }), resize })).rejects.toThrow("resize unavailable");
      expect(resize.mock.calls.map(([size]) => size)).toEqual([{ cols: 2, rows: 2 }, { cols: 1, rows: 2 }]);
      expect(term.options.disableStdin).toBe(false);
    } finally { term.dispose(); }
  });

  it("preserves input that was already disabled before attaching", async () => {
    const term = make();
    term.options.disableStdin = true;
    try {
      await attachFromDaemon({ term, el: el(), modes: modes(), replay: [], realSize: () => ({ cols: 80, rows: 24 }), resize: async () => {} });
      expect(term.options.disableStdin).toBe(true);
    } finally { term.dispose(); }
  });

  it("fails explicitly when xterm changes the carried Kitty shape, restoring input before rejecting", async () => {
    const term = { options: { disableStdin: false }, write: (_bytes: unknown, callback: () => void) => callback() } as unknown as Terminal;
    const resize = vi.fn();
    await expect(attachFromDaemon({ term, el: el(), modes: modes(), replay: [], realSize: () => ({ cols: 80, rows: 24 }), resize })).rejects.toThrow("Unsupported xterm Kitty state");
    expect(term.options.disableStdin).toBe(false);
    expect(resize).not.toHaveBeenCalled();
  });

  it("a missing upstream reclaimer restores its default rather than retaining the replay's arm events", async () => {
    const term = make();
    const element = el();
    const stop = attachReclaim(term, element);
    const snapshot = modes();
    delete snapshot.reclaimer;
    try {
      await attachFromDaemon({ term, el: element, modes: snapshot, replay: [enc.encode("\x1b[?1004h\x1b[?1002h")], realSize: () => ({ cols: 80, rows: 24 }), resize: async () => {} });
      const disarm = takeBackModes(term, element, () => {});
      expect(disarm).not.toContain("\x1b[?1004l");
      expect(disarm).not.toContain("\x1b[?1003l");
    } finally { stop(); term.dispose(); }
  });

  it("rejects invalid sizes without calling the backend", async () => {
    const term = make();
    const resize = vi.fn();
    try {
      for (const cols of [0, -1, 1.5, 65536, NaN]) {
        await expect(attachFromDaemon({ term, el: el(), modes: modes(), replay: [], realSize: () => ({ cols, rows: 24 }), resize })).rejects.toThrow("Invalid terminal size");
      }
      expect(resize).not.toHaveBeenCalled();
    } finally { term.dispose(); }
  });
});
