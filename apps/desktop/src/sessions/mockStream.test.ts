// crpm9a: the stand-in core's running-turn masker, held to the shell's `agent_chat/stream.rs` tests of the same names.
import { describe, expect, it } from "vitest";
import { MASK, maskSecrets } from "../lib/secrets";
import { beforeLineEnd, emptyStream, MOCK_SETTLE_LINES, MOCK_STREAM_HOLD, MOCK_STREAM_HOLD_MAX, MOCK_STREAM_MAX, newest, pushStream, readStream, type MockStream } from "./mockStream";

/** A provider-prefixed key, built here so no scanner reads the source as holding one. */
const KEY = ["sk", "ant", "api03", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl"].join("-");
const BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
const EXPIRED = `${MASK}\n`;
/** The most one read of a held line of 32 Ki units may take, as `lib/redos.test.ts` bounds its patterns: the walk back read it in
 *  under a millisecond on a fast machine, where the anchored pattern it replaced took about 340 ms, so a loaded runner has room and a
 *  return to a pattern that retries at each CR still fails. */
const READ_BUDGET_MS = 50;

/** Words of exactly `n` units that no pattern finds anything in, with no line end. */
const words = (n: number): string => "word ".repeat(Math.floor(n / 5)) + " ".repeat(n % 5);
/** Lines of words of exactly `n` units, the last of them blanks with no line end yet. */
const lines = (n: number): string => {
  const line = "plain words of an answer\n";
  return line.repeat(Math.floor(n / line.length)) + " ".repeat(n % line.length);
};
/** Whether `read` shows six characters or more in a row of the key's secret part. */
const showsKey = (read: string): boolean => {
  const secret = KEY.slice("sk-ant-api03-".length);
  for (let i = 0; i + 6 <= secret.length; i++) if (read.includes(secret.slice(i, i + 6))) return true;
  return false;
};
const push = (...pieces: string[]): MockStream => pieces.reduce(pushStream, emptyStream("ct-0000000000000001-1", 0));
const text = (s: MockStream): string => readStream(s)?.text ?? "";

describe("the stand-in core's running-turn masker", () => {
  it("the thread's key split past the hold's most is masked: the hold expires and the key's rest is not kept", () => {
    const spaces = " ".repeat(32760);
    const first = push(spaces + KEY.slice(0, 20));
    expect(text(first)).toBe(EXPIRED);
    const both = pushStream(first, KEY.slice(20));
    expect(showsKey(text(both))).toBe(false);
    expect([text(both), both.raw, both.closed]).toEqual([EXPIRED, "", true]);
  });

  it("a key split at every unit across the hold's most is masked: one mark after a line with no end, the whole masked after lines", () => {
    const said = `the key is ${KEY} ok`;
    for (const [before, expected] of [
      [words(MOCK_STREAM_HOLD_MAX), EXPIRED],
      [lines(MOCK_STREAM_HOLD_MAX), maskSecrets(lines(MOCK_STREAM_HOLD_MAX) + said)],
    ] as const) {
      expect(showsKey(expected)).toBe(false);
      for (let at = 0; at <= said.length; at++) {
        const s = push(before + said.slice(0, at), said.slice(at));
        expect(text(s), `split at ${at}`).toBe(expected);
        expect(s.raw.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
      }
    }
  });

  it("a key block open across the hold's most is masked: no body line shows, the words before it stay, and a new start shows again", () => {
    let s = push("Here is the key:\n-----BEGIN PRIVATE KEY-----\n");
    for (let i = 0; i < MOCK_STREAM_HOLD_MAX / 65 + 200; i++) {
      s = pushStream(s, `${BODY}\n`);
      if (i % 64 === 0) expect(text(s), `line ${i}`).not.toContain(BODY.slice(0, 16));
      expect(s.raw.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
    }
    s = pushStream(s, "-----END PRIVATE KEY-----\nThat was it.\n");
    expect(text(s)).toBe(`Here is the key:\n${EXPIRED}`);
    expect(text(pushStream(emptyStream(s.turn_id, s.after + 1), "Next.\n"))).toBe("Next.\n");
  });

  it("the hold at its most holds everything; one past it settles whole lines, or expires a line with no end", () => {
    const first = lines(MOCK_STREAM_HOLD_MAX - 20) + KEY.slice(0, 20);
    const at = push(first);
    expect([at.settled, at.raw.length, text(at)]).toEqual(["", MOCK_STREAM_HOLD_MAX, maskSecrets(first)]);
    expect(text(pushStream(at, KEY.slice(20)))).toBe(maskSecrets(lines(MOCK_STREAM_HOLD_MAX - 20) + KEY));
    const past = push(lines(MOCK_STREAM_HOLD_MAX - 19) + KEY.slice(0, 20));
    expect(past.closed || !past.settled.endsWith("\n")).toBe(false);
    expect(past.raw.length).toBeGreaterThanOrEqual(MOCK_STREAM_HOLD);
    expect(past.raw.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
    expect(text(pushStream(past, KEY.slice(20)))).toBe(maskSecrets(lines(MOCK_STREAM_HOLD_MAX - 19) + KEY));
    const line = push(words(MOCK_STREAM_HOLD_MAX));
    expect(text(line)).toBe(words(MOCK_STREAM_HOLD_MAX));
    expect(text(pushStream(line, "w"))).toBe(EXPIRED);
  });

  it("settles at another line end when the words after one need the line before it to be masked", () => {
    const line = "plain words of an answer\n";
    const second = "Zm9vYmFyQkFaMTIzNDU2Nzg5";
    expect(maskSecrets(second)).toBe(second);
    const broken = `${line.repeat(981)}${KEY}\n${second}\n${line.repeat(327)}`;
    expect(broken.slice(0, broken.length - MOCK_STREAM_HOLD).lastIndexOf("\n") + 1).toBe(line.length * 981 + KEY.length + 1);
    expect(text(push(broken))).toBe(maskSecrets(broken));
    expect(text(push(broken))).not.toContain(second);
    const login = "machine example.com login alice\n";
    const password = "password hunter2secret\n";
    expect(maskSecrets(password)).toBe(password);
    const netrc = `${line.repeat(982)}${login}${password}${line.repeat(327)}`;
    expect(netrc.slice(0, netrc.length - MOCK_STREAM_HOLD).lastIndexOf("\n") + 1).toBe(line.length * 982 + login.length);
    expect(text(push(netrc))).toBe(maskSecrets(netrc));
    expect(text(push(netrc))).not.toContain("hunter2secret");
  });

  it("masks an unended key block's body as it streams, and reads as the masker masks it once its END has come", () => {
    const begin = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n";
    const s = push(`The key:\n${begin}`, `${BODY}\n`, BODY.slice(0, 20));
    expect(text(s)).not.toMatch(/MIIEvQIB|AES-128-CBC,0123/);
    expect(text(s).startsWith("The key:\n")).toBe(true);
    const end = "-----END RSA PRIVATE KEY-----\nafter\n";
    expect(text(pushStream(pushStream(s, `${BODY.slice(20)}\n`), end))).toBe(maskSecrets(`The key:\n${begin}${BODY}\n${BODY}\n${end}`));
  });

  // CodeRabbit on #1092: the shell's `a_body_line_padded_with_blanks_keeps_an_unended_block_masked`.
  it("masks a body line padded with blanks before the END has come, and the body lines after it", () => {
    const begin = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n";
    const read = text(push(`The key:\n${begin}${BODY}  \t \n${BODY}\n`));
    expect(read).not.toMatch(/MIIEvQIB|C7VJTUt9Us8cKj/);
    expect(read.startsWith("The key:\n")).toBe(true);
  });

  // CodeRabbit on #1092: the shell's `bullets_the_words_held_beside_a_key_block_read_as_the_masker_masks_them`.
  it("reads bullets the words held beside a key block as the masker masks them, not one mask from the bullets on", () => {
    const read = text(push(`curl ${MASK} -u user:demo\n-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n`));
    expect(read.startsWith(`curl ${MASK} -u user:${MASK}\n`)).toBe(true);
  });

  // CodeRabbit on #1092: a run of CRs inside the line a block begins on was tried by `/[\r\n]+$/` at each of them, about 340 ms for
  // a held line of 32 Ki units before its read was written; the line end is now found by walking back over it, in under a millisecond.
  it("reads a block whose BEGIN line holds a long run of CRs within its budget, the CRs masked with the line", () => {
    expect([beforeLineEnd("a\r\rb\r\n"), beforeLineEnd("\r\n\r"), beforeLineEnd("ab"), beforeLineEnd("")]).toEqual([4, 0, 2, 0]);
    const said = `-----BEGIN RSA PRIVATE KEY----- a${"\r".repeat(MOCK_STREAM_HOLD_MAX - 64)}b\n`;
    expect(said.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
    text(push("-----BEGIN RSA PRIVATE KEY----- a\r\rb\n"));
    const at = performance.now();
    const read = text(push(said));
    expect(performance.now() - at).toBeLessThan(READ_BUDGET_MS);
    expect(read).not.toContain("\r");
  });

  // A second review of #1092's fix: blanks read both before and after words that may be empty tried every way to split a line of
  // blanks between the two runs, about N²/2 steps for N blanks and a stray character on the line after a BEGIN marker. The blanks
  // after are now read only after words, so no two runs meet and the line is refused in one pass.
  it("reads a line of blanks and a stray character after a BEGIN marker within its budget, the line no body", () => {
    const said = `-----BEGIN RSA PRIVATE KEY-----\n${" ".repeat(MOCK_STREAM_HOLD_MAX - 64)}!\n`;
    expect(said.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
    text(push("-----BEGIN RSA PRIVATE KEY-----\n  !\n"));
    const at = performance.now();
    const read = text(push(said));
    expect(performance.now() - at).toBeLessThan(READ_BUDGET_MS);
    // no line of it is a body, so the read is the masker's alone
    expect(read).toBe(maskSecrets(said));
  });

  it("holds a block a line begins after a whole block on it: the second block's encrypted body is masked as it streams", () => {
    const whole = "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0B\\n-----END PRIVATE KEY-----";
    const begin = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n";
    expect(text(push(`{"key": "${whole}"} ${begin}${BODY}\n`))).not.toMatch(/AES-128-CBC,0123|C7VJTUt9Us8cKj|MIIEvQ/);
  });

  it("keeps the settled words bounded, the newest from a whole line, and says older ones went", () => {
    const line = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.\n";
    let s = push();
    for (let i = 0; i < 40; i++) s = pushStream(s, line.repeat(MOCK_STREAM_HOLD / 64));
    const read = readStream(s);
    expect(read?.cut).toBe(true);
    expect(read?.text.length).toBeLessThanOrEqual(MOCK_STREAM_MAX);
    expect(read?.text.startsWith("0")).toBe(true);
    expect(s.settled.length).toBeLessThanOrEqual(MOCK_STREAM_MAX);
    expect(s.raw.length).toBeLessThanOrEqual(MOCK_STREAM_HOLD_MAX);
    // a cut never keeps the second half of a character
    const [kept, cut] = newest("\u{1F600}".repeat(MOCK_STREAM_MAX), MOCK_STREAM_MAX - 1);
    expect([cut, kept.length <= MOCK_STREAM_MAX - 1, kept.codePointAt(0)]).toEqual([true, true, 0x1f600]);
  });

  // CodeRabbit on #1092: the shell's `what_the_masker_reads_beside_a_key_blocks_body_stays_masked`.
  it("masks what the masker reads beside a key block's body: a password after a login on the BEGIN line, a key's rest after its first part", () => {
    const netrc = "-----BEGIN PRIVATE KEY----- machine example.com login alice\npassword hunter2secret\n";
    expect(maskSecrets(netrc)).not.toContain("hunter2secret");
    expect(text(push(netrc))).toBe(`${MASK}\npassword ${MASK}\n`);
    const piece = "Ij_Kl0123456789AbCd";
    const split = `-----BEGIN PRIVATE KEY----- ${KEY.slice(0, 24)}\n${piece}\n`;
    expect(maskSecrets(split)).not.toContain(piece);
    expect(text(push(split))).not.toContain(piece);
    expect(showsKey(text(push(split)))).toBe(false);
  });

  // CodeRabbit on #1092, its input to the stand-in core: the shell's `a_password_that_comes_after_a_settle_is_masked_with_its_login`.
  it("masks a password that comes after a settle with its login: a settle leaves MOCK_SETTLE_LINES whole lines after it", () => {
    const said = `${"plain words of an answer\n".repeat(1024)}machine example.com login alice\n${" ".repeat(8193)}`;
    const settled = push(said);
    expect([settled.settled === "", settled.closed]).toEqual([false, false]);
    const read = text(pushStream(settled, "password hunter2secret\n"));
    expect(read).not.toContain("hunter2secret");
    expect(read).toBe(maskSecrets(`${said}password hunter2secret\n`));
  });

  it("settles at a line end with exactly MOCK_SETTLE_LINES whole lines after it, and with one fewer expires, keeping the lines before", () => {
    const first = `${"a".repeat(4096)}\n`;
    for (const after of [MOCK_SETTLE_LINES, MOCK_SETTLE_LINES - 1]) {
      const ended = "x\n".repeat(after);
      const rest = words(MOCK_STREAM_HOLD_MAX + 1 - first.length - ended.length);
      const s = push(first + ended + rest);
      if (after === MOCK_SETTLE_LINES) expect([s.settled, s.closed, s.raw.length]).toEqual([first, false, ended.length + rest.length]);
      else expect([s.settled, s.closed]).toEqual([`${first}${ended}${MASK}\n`, true]);
    }
  });

  // CodeRabbit on #1092: 1,025 lines of 64 units kept 1,023, skipping the first line that fits.
  it("keeps the line a cut falls at the start of, and starts at the next line when a cut falls inside one", () => {
    const line = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.\n";
    const all = line.repeat(MOCK_STREAM_MAX / 64 + 1);
    expect(newest(all, MOCK_STREAM_MAX)).toEqual([all.slice(64), true]);
    expect(newest(`${all}!`, MOCK_STREAM_MAX)).toEqual([`${all}!`.slice(128), true]);
  });
});
