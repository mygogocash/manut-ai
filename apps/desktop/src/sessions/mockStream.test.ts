// crpm9a: the stand-in core's running-turn masker, held to the shell's `agent_chat/stream.rs` tests of the same names.
import { describe, expect, it } from "vitest";
import { MASK, maskSecrets } from "../lib/secrets";
import { emptyStream, MOCK_STREAM_HOLD, MOCK_STREAM_HOLD_MAX, MOCK_STREAM_MAX, newest, pushStream, readStream, type MockStream } from "./mockStream";

/** A provider-prefixed key, built here so no scanner reads the source as holding one. */
const KEY = ["sk", "ant", "api03", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl"].join("-");
const BODY = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
const EXPIRED = `${MASK}\n`;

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
});
