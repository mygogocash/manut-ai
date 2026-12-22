import { describe, expect, it } from "vitest";
import { keyBlockBegin, keyBlockEnd, MASK, maskCommand, maskSecrets, type MaskSpan, maskSpans, revealHidden, sameShape, shellWords, showCommand } from "../src/index";
import table from "./secrets.cases.json";
import tableText from "./secrets.cases.json?raw";

const X = (n: number) => "X".repeat(n);

/** A row of the shared table as its texts: [text, masked] or [command, shown, notes], the notes empty when the row has none.
 *  A row that is not made of texts fails the test, naming it, rather than being read as an empty field. */
function texts(row: readonly unknown[]): [string, string, string] {
  const [text, want, notes = ""] = row;
  if (typeof text !== "string" || typeof want !== "string" || typeof notes !== "string") {
    throw new Error(`a row of secrets.cases.json is not texts: ${JSON.stringify(row)}`);
  }
  return [text, want, notes];
}

describe("maskSecrets (the one masker; patterns in secrets.json)", () => {
  it("masks every token family whole", () => {
    for (const tok of [`ghp_${X(36)}`, `gho_${X(36)}`, `ghu_${X(36)}`, `ghs_${X(36)}`, `ghr_${X(36)}`, `github_pat_${X(40)}`, `glpat-${X(20)}`, `sk-ant-${X(30)}`, `xoxb-${X(20)}`, `xoxp-${X(20)}`, `AKIA${X(16)}`]) {
      expect(maskSecrets(`before ${tok} after`)).toBe("before •••• after");
    }
  });

  it("masks the value of credential=, token=, password= and keeps the text around it readable", () => {
    expect(maskSecrets(`failure credential=ghp_${X(36)}`)).toBe("failure credential=••••");
    expect(maskSecrets("see [the docs](https://example.com/a?token=abc123&x=1) now")).toBe("see [the docs](https://example.com/a?token=••••&x=1) now");
    expect(maskSecrets("```sh\nexport GH_TOKEN=abc123def\nPASSWORD=hunter2 make\n```")).toBe("```sh\nexport GH_TOKEN=••••\nPASSWORD=•••• make\n```");
    expect(maskSecrets("x-api-key=k1 api_key=k2 secret=s")).toBe("x-api-key=•••• api_key=•••• secret=••••");
  });

  it("runs the shared table (secrets.cases.json, also run by mask.rs and the bridge)", () => {
    expect(table.cases.length).toBeGreaterThan(120);
    for (const [text, want] of table.cases.map(texts)) expect(maskSecrets(text), text).toBe(want);
  });

  it("runs the shared command table: what an approval shows (secrets.cases.json `command`, also run by mask.rs)", () => {
    expect(table.command.length).toBeGreaterThan(25);
    for (const [text, want, notes] of table.command.map(texts)) {
      const shown = showCommand(text);
      expect(shown.text, text).toBe(want);
      // a row's third field names the notes the card adds: `unmasked` when the line is shown as it is, `hidden` when it
      // holds characters that do not show, each replaced by a mark (item 121)
      expect(shown.unmasked, text).toBe(notes.split(" ").includes("unmasked"));
      expect(shown.hidden, text).toBe(notes.split(" ").includes("hidden"));
      expect(maskCommand(text), text).toBe(want);
    }
  });

  it("splits a shown command into the same shell words as the command, on every row of both tables (item 121)", () => {
    // a mask stands for part of one word and never for a blank, a quote, `#` or a second word, so the line a person
    // reads splits where the line that runs does
    for (const [text] of [...table.command, ...table.cases].map(texts)) {
      expect(shellWords(maskCommand(text)).length, text).toBe(shellWords(text).length);
    }
  });

  it("shows every direction and format character in an ask's text as a visible mark (item 121, secrets.cases.json `reveal`)", () => {
    expect(table.reveal.length).toBeGreaterThan(3);
    for (const [text, want] of table.reveal.map(texts)) expect(revealHidden(text), JSON.stringify(text)).toBe(want);
  });

  it("accepts a masked line only when its words are the command's, each with only a key's part replaced (item 121)", () => {
    expect(table.shape.length).toBeGreaterThan(8);
    for (const [before, after, same] of table.shape) expect(sameShape(before as string, after as string), `${before} -> ${after}`).toBe(same);
  });

  it("never hides a character the shell acts on, nor a line, in a command (item 117)", () => {
    // what the shell reads as structure must survive the masker exactly, in order, on every row of both tables. A value
    // also stops at a backslash; a key block on one line (a JSON string's `\n`) keeps its own, which escape only its own
    // masked characters, since the block starts and ends with its dashes.
    const shell = (s: string) => s.replace(/[^`$()|;&<>{}\n]/g, "");
    const block = /-{4,5} ?BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY/;
    for (const [text] of [...table.command, ...table.cases].map(texts)) {
      // a private key block keeps its BEGIN and END lines and shows its body as one line: only its body's line breaks go
      const out = maskCommand(text);
      const lines = (s: string) => (block.test(text) ? s.replace(/\n/g, "") : s);
      expect(lines(shell(out)), text).toBe(lines(shell(text)));
    }
  });

  it("holds no Stripe signing secret in the table's own text, though its rows still give the masker whole ones (item 203)", () => {
    // GitHub's secret scanning reads the file as text and raised an alert for a `whsec_` row of it. A JSON file cannot build a
    // value at run time, so each such row writes its underscore as the escape \u005f, which every reader of the table (this
    // test, mask.rs and the bridge) turns back into `_`: the rows below are the keys the masker is given. `tableText` is the
    // file as written (vite's `?raw`, declared in raw.d.ts), where `table` is what it parses to.
    expect(tableText).not.toMatch(/whsec_[A-Za-z0-9+/=_-]{16,}/);
    const given = [...table.cases, ...table.command].map(texts).filter(([row]) => /whsec_[A-Za-z0-9+/=]{20,}/.test(row));
    expect(given.length).toBeGreaterThanOrEqual(3);
  });

  it("masks an sk- key of 32 lowercase hex, built here so no scanner reads the table as a live key (item 117)", () => {
    const key = `sk-${"0a1b2c3d".repeat(4)}`;
    expect(maskSecrets(`deepseek ${key} done`)).toBe("deepseek •••• done");
    expect(maskCommand(`DEEPSEEK=${key} pnpm test`)).toBe("DEEPSEEK=•••• pnpm test");
  });

  it("masks a Slack refresh token, built here so no scanner reads the table as a live one (item 117)", () => {
    const token = ["xoxe", "1", "X".repeat(20)].join("-");
    expect(maskSecrets(`refresh ${token} done`)).toBe("refresh •••• done");
    expect(maskCommand(`SLACK_REFRESH=${token} node sync.js`)).toBe("SLACK_REFRESH=•••• node sync.js");
  });

  it("masks a token broken by a line break and keeps the prose after it", () => {
    expect(maskSecrets(`before ghp_XXXX\n${X(32)} after`)).toBe("before •••• after");
    expect(maskSecrets(`ghp_${X(36)}\nThe next line`)).toBe("••••\nThe next line");
  });

  it("leaves ordinary words alone", () => {
    for (const s of ["task-management works", "a risk-assessment", "ghp_ short", "the token is in the vault", "password: see wiki", "desk-lamp-shopping-list"]) {
      expect(maskSecrets(s)).toBe(s);
    }
  });
});

// crpm9a: a running turn's words find their private key blocks by these, as the shell's mask.rs twins do.
describe("keyBlockBegin and keyBlockEnd (where a private key block's markers are)", () => {
  it("finds a BEGIN marker a line opens a block with, and none when its END follows on the line", () => {
    const begin = "-----BEGIN RSA PRIVATE KEY-----";
    expect(keyBlockBegin(begin)).toEqual({ from: 0, to: begin.length });
    expect(keyBlockBegin(`The key: ${begin}\n`)).toEqual({ from: 9, to: 9 + begin.length });
    expect(keyBlockBegin(`${begin} MIIEvQ -----END RSA PRIVATE KEY-----`)).toBeNull();
    expect(keyBlockBegin("-----BEGIN PUBLIC KEY-----")).toBeNull();
    expect(keyBlockBegin("a private key begins with BEGIN")).toBeNull();
    // A line may hold a whole block, its line ends escaped as in a JSON value, and then begin another, whose body follows on
    // the next lines: the line opens that one, as the shell's `key_block_begin` reads it.
    const whole = `${begin}\\nMIIEvQ\\n-----END RSA PRIVATE KEY-----`;
    const at = whole.length + 1;
    expect(keyBlockBegin(`${whole} ${begin}\n`)).toEqual({ from: at, to: at + begin.length });
    expect(keyBlockBegin(`-----END RSA PRIVATE KEY----- ${begin}`)).toEqual({ from: 30, to: 30 + begin.length });
    expect(keyBlockBegin(`${whole} ${whole}`)).toBeNull();
    expect(keyBlockBegin(`${begin} ${begin} -----END RSA PRIVATE KEY-----`)).toBeNull();
  });

  it("finds the first END marker in a text", () => {
    const text = "MIIEvQ\n-----END PRIVATE KEY-----\nafter\n-----END PRIVATE KEY-----";
    expect(keyBlockEnd(text)).toEqual({ from: 7, to: 7 + "-----END PRIVATE KEY-----".length });
    expect(keyBlockEnd("MIIEvQ\n-----END PUBLIC KEY-----")).toBeNull();
  });
});

// crpm9a: the twin of the shell's `mask_spans` and its tests (mask.rs `mask_spans_are_mask_secrets_exactly`,
// `a_span_never_covers_the_framing_between_two_masks`).
describe("maskSpans (what maskSecrets replaces, as ranges of the text handed in)", () => {
  /** `t` with each of `spans` replaced by the mask: what `maskSpans` says `maskSecrets` does. */
  const spliced = (t: string, spans: readonly MaskSpan[]): string => {
    let out = "";
    let last = 0;
    for (const { from, to } of spans) {
      out += t.slice(last, from) + MASK;
      last = to;
    }
    return out + t.slice(last);
  };

  it("is maskSecrets exactly, in order and never overlapping, on every text of the shared table and on generated ones", () => {
    const all = [...table.cases, ...table.command, ...table.reveal].map((row) => texts(row)[0]);
    const bodies = ["AbCdEfGh0123456789AbCdEfGh0123456789AbCd", "0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b", "xY9_zW8-vU7tS6rQ5pO4nM3lK2jI1hG0fE9dC8bA"];
    // the characters JavaScript and Rust read differently around a key: a line end of either kind, a character outside the BMP,
    // Thai, a line separator, and one glued to the key
    const around = ["", "\n", "\r\n", "x=", "ไทย ", "emoji \u{1F600} ", "a\u{2028}b ", "word-"];
    for (const body of bodies) {
      const keys = [
        `ghp_${body.slice(0, 36)}`,
        `ghp_${body.slice(0, 12)}\n${body.slice(12, 36)}`,
        `eyJ${body}.eyJ${body}.${body}`,
        `token=${body}`,
        `"password": "${body}"`,
        `-----BEGIN RSA PRIVATE KEY-----\r\n${body}\r\n-----END RSA PRIVATE KEY-----`,
        `AKIA${X(16)} sk-ant-${body}`,
        `Authorization: Bearer ${body}`,
        `machine example.com login alice\npassword ${body}`,
        `curl --password alpha -u user:${body}`,
      ];
      for (const key of keys) for (const before of around) for (const after of around) all.push(`${before}${key}${after}`, `${before}${key} ${key}\n${after}`);
    }
    for (const t of all) {
      const spans = maskSpans(t);
      expect(spans.every((s, i) => s.from <= s.to && (i === 0 || spans[i - 1]!.to <= s.from)), JSON.stringify(t)).toBe(true);
      expect(spliced(t, spans), JSON.stringify(t)).toBe(maskSecrets(t));
    }
  });

  it("keeps the framing between two masks out of both spans", () => {
    const t = "curl --password alpha -u user:beta";
    expect(spliced(t, maskSpans(t))).toBe(maskSecrets(t));
    expect(maskSpans(t).map(({ from, to }) => t.slice(from, to))).toEqual(["alpha", "beta"]);
  });

  // CodeRabbit on #1092: bullets the words held before a masked value are no mask a pass wrote. The curl pass keeps
  // `curl •••• -u user:` and masks only `demo`; read from the text, the first bullets looked like its mask, and the span ran
  // from them to the end, so splicing it gave `curl ••••`. The shell's `bullets_the_words_held_stay_out_of_a_span`.
  it("keeps bullets the words held out of a span, before and after the mask a pass wrote", () => {
    for (const [t, secrets] of [
      [`curl ${MASK} -u user:demo`, ["demo"]],
      [`curl ${MASK} -u user:demo ${MASK}`, ["demo"]],
      [`curl ${MASK}${MASK} -u user:${MASK}demo`, [`${MASK}demo`]],
    ] as const) {
      expect(maskSecrets(t)).toBe(t.replace(secrets[0], MASK));
      expect(spliced(t, maskSpans(t))).toBe(maskSecrets(t));
      expect(maskSpans(t).map(({ from, to }) => t.slice(from, to))).toEqual(secrets);
    }
  });

  it("finds nothing in a text with no key, and a masked value's place in one with keys", () => {
    expect(maskSpans("plain words of an answer\n")).toEqual([]);
    const t = "machine example.com login alice\npassword hunter2secret\n";
    expect(maskSpans(t).map(({ from, to }) => t.slice(from, to))).toEqual(["hunter2secret"]);
  });
});
