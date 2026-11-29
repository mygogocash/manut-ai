// What the screen of a terminal from a machine does with what a program prints and what the person types (item 108f).
// The clipboard rule is tested on xterm's own parser, so what is shown is what the real emulator does with the bytes.
import { expect, it, vi } from "vitest";
import type { Terminal } from "@xterm/xterm";
import { TERMINAL_PART } from "@manut/machine-client";
import { NO_LINKS, TYPED_BACKLOG, refuseTerminalClipboard, typedSlices } from "./terminalIo";

async function emulator(options: ConstructorParameters<typeof Terminal>[0] = {}): Promise<Terminal> {
  const { Terminal: Emulator } = await import("@xterm/xterm");
  return new Emulator({ cols: 40, rows: 5, allowProposedApi: false, ...options });
}
const print = (term: Terminal, data: string) => new Promise<void>((resolve) => term.write(data, resolve));
const row = (term: Terminal, y = 0) => term.buffer.active.getLine(y)?.translateToString(true);
// A clipboard write (base64 of "private-clipboard-marker"), one that ends with the string terminator, and a read.
const WRITE_BEL = "\x1b]52;c;cHJpdmF0ZS1jbGlwYm9hcmQtbWFya2Vy\x07";
const WRITE_ST = "\x1b]52;c;cHJpdmF0ZS1jbGlwYm9hcmQtbWFya2Vy\x1b\\";
const READ = "\x1b]52;c;?\x07";

it("consumes a program's clipboard write or read ahead of any handler added before it", async () => {
  const term = await emulator();
  // Stands for an addon that would put the text on the clipboard: it must never hear of the sequence.
  const clipboard = vi.fn(() => true);
  term.parser.registerOscHandler(52, clipboard);
  refuseTerminalClipboard(term);
  for (const sequence of [WRITE_BEL, WRITE_ST, READ, "\x1b]52;;cHJpdmF0ZQ==\x07", "\x1b]52;pc;cHJpdmF0ZQ==\x07"]) await print(term, sequence);
  expect(clipboard).not.toHaveBeenCalled();
  // The sequence is consumed, not drawn, and what follows it is shown.
  await print(term, "a" + WRITE_BEL + "b");
  expect(row(term)).toBe("ab");
  term.dispose();
});
it("the same bytes do reach a handler on a terminal without the lock, and again once the lock is taken off", async () => {
  const bare = await emulator(), seen: string[] = [];
  bare.parser.registerOscHandler(52, (data) => { seen.push(data); return true; });
  await print(bare, WRITE_BEL); await print(bare, READ);
  expect(seen).toEqual(["c;cHJpdmF0ZS1jbGlwYm9hcmQtbWFya2Vy", "c;?"]);
  const locked = await emulator(), heard = vi.fn(() => true);
  locked.parser.registerOscHandler(52, heard);
  const lock = refuseTerminalClipboard(locked);
  await print(locked, WRITE_BEL); expect(heard).not.toHaveBeenCalled();
  lock.dispose(); await print(locked, WRITE_BEL); expect(heard).toHaveBeenCalledTimes(1);
  bare.dispose(); locked.dispose();
});
it("a link a program prints is drawn as text and never followed", async () => {
  const opened = vi.fn();
  vi.stubGlobal("open", opened);
  const term = await emulator({ linkHandler: NO_LINKS });
  await print(term, "\x1b]8;;https://example.test/private\x07click\x1b]8;;\x07 here");
  expect(row(term)).toBe("click here");
  expect(NO_LINKS.activate({} as MouseEvent, "https://example.test/private", { start: { x: 1, y: 1 }, end: { x: 2, y: 1 } })).toBeUndefined();
  expect(opened).not.toHaveBeenCalled(); expect(NO_LINKS.allowNonHttpProtocols).toBe(false);
  term.dispose(); vi.unstubAllGlobals();
});
const lone = (text: string) => {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const n = text.charCodeAt(i + 1); if (!(n >= 0xdc00 && n <= 0xdfff)) return true; i++; } else if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
};
it("slices typing in order, within the size, and never between the halves of one character", () => {
  expect(typedSlices("")).toEqual([]); expect(typedSlices("ls\r")).toEqual(["ls\r"]);
  for (const text of ["あ".repeat(10_000), "\u{1F600}".repeat(5_000), "a" + "\u{1F600}".repeat(4_999), "x".repeat(4096) + "\u{1F600}", "x".repeat(4095) + "\u{1F600}\u{1F600}", "ab\u{1F600}cd".repeat(3_000)]) {
    const slices = typedSlices(text);
    expect(slices.join("")).toBe(text);
    for (const slice of slices) {
      expect(slice.length).toBeGreaterThan(0); expect(slice.length).toBeLessThanOrEqual(4096);
      expect(lone(slice)).toBe(false);
      // Each slice is one `term_input`, which the machine refuses over 16 KiB.
      expect(new TextEncoder().encode(slice).length).toBeLessThanOrEqual(TERMINAL_PART);
    }
  }
  expect(typedSlices("abcdef", 4)).toEqual(["abcd", "ef"]);
});
it("holds at most 64 KiB of typing waiting to go out", () => { expect(TYPED_BACKLOG).toBe(64 * 1024); });
