// What the screen of a terminal from a machine does with what comes in and what goes out (item 108f), kept apart from
// the component so each rule is a plain function a test can drive without a window.
// This structural surface keeps the shared client free of an emulator dependency.
interface OscParser {
  registerOscHandler(id: number, run: (data: string) => boolean): { dispose(): void };
}

/** Consumes OSC 52, the sequence a program prints to write the clipboard, and its query form that would read it back
 *  into the program. xterm itself has no clipboard handling without an addon and none is loaded here; this is the second
 *  lock, so an addon loaded before it cannot make what a machine prints reach the clipboard. xterm runs the handler
 *  registered last first, and one that answers `true` stops those before it: call this after every addon is loaded and
 *  before the first byte is parsed. */
export function refuseTerminalClipboard(term: { parser: OscParser }): { dispose(): void } {
  return term.parser.registerOscHandler(52, () => true);
}

/** A link a program prints (OSC 8) is shown and never followed: what comes from a machine is shown, not run (R13). */
export const NO_LINKS = { activate: (_event: MouseEvent, _text: string, _range: { start: { x: number; y: number }; end: { x: number; y: number } }) => undefined, allowNonHttpProtocols: false };

/** Typing and pastes go out in slices of at most `size` characters, so a large paste is many small requests, in order.
 *  A slice never ends between the two halves of one character: the machine would read half of it as no character at all. */
export function typedSlices(data: string, size = 4096): string[] {
  const out: string[] = [];
  for (let at = 0; at < data.length;) {
    let end = Math.min(data.length, at + size);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && end - 1 > at && last >= 0xd800 && last <= 0xdbff) end -= 1;
    out.push(data.slice(at, end));
    at = end;
  }
  return out;
}

/** The most typing waiting to go out; a paste larger than what is left of it is dropped whole, not cut. */
export const TYPED_BACKLOG = 64 * 1024;
