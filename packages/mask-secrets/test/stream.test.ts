import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import {
  auditStreamMaskerSpec,
  createStreamMasker,
  MASK,
  maskSecrets,
  STREAM_MASK_HOLD_MAX,
  type StreamMaskerSpec,
} from "../src/index";
import spec from "../src/secrets.json";
import table from "./secrets.cases.json";

/** Feeds `chunks` sequentially through a fresh streaming masker and returns the joined masked output. */
function runStream(chunks: readonly string[], maxHoldBytes?: number): { out: string; pieces: string[]; expired: boolean } {
  const masker = createStreamMasker(maxHoldBytes === undefined ? undefined : { maxHoldBytes });
  const pieces: string[] = [];
  for (const chunk of chunks) {
    const piece = masker.push(chunk);
    if (piece) pieces.push(piece);
  }
  const tail = masker.flush();
  if (tail) pieces.push(tail);
  // Idempotent second flush never emits anything more.
  expect(masker.flush()).toBe("");
  return { out: pieces.join(""), pieces, expired: masker.expired };
}

/** Splits `text` into single Unicode code points (one character at a time). */
function oneCharChunks(text: string): string[] {
  return [...text];
}

/** Splits `text` into single UTF-16 code units (stressing split surrogate pairs as well). */
function oneUnitChunks(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += 1) out.push(text.charAt(i));
  return out;
}

/** Constructs synthetic secret strings dynamically so static secret scanners never mistake fixtures for live keys. */
const synthetic = {
  ghp: (body = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8") => ["ghp", body.slice(0, 36)].join("_"),
  glpat: (body = "aB3dE5gH7jK9mN2pQ4rS") => ["glpat", body.slice(0, 20)].join("-"),
  anthropic: (body = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEf") => ["sk", "ant", "api03", body].join("-"),
  pemBegin: (alg = "") => `-----BEGIN ${alg}PRIVATE KEY-----`,
  pemEnd: (alg = "") => `-----END ${alg}PRIVATE KEY-----`,
  ssh2Begin: () => ["----", "BEGIN", "SSH2", "ENCRYPTED", "PRIVATE", "KEY", "----"].join(" "),
  ssh2End: () => ["----", "END", "SSH2", "ENCRYPTED", "PRIVATE", "KEY", "----"].join(" "),
};

describe("createStreamMasker: exhaustive parity with maskSecrets over secrets.cases.json", () => {
  const cases = table.cases.map((row) => {
    const [text, expected] = row;
    if (typeof text !== "string" || typeof expected !== "string") {
      throw new Error(`unexpected case row: ${JSON.stringify(row)}`);
    }
    return [text, expected] as const;
  });

  it("matches maskSecrets(whole) on EVERY row of secrets.cases.json cut at EVERY possible split point", () => {
    expect(cases.length).toBeGreaterThanOrEqual(119);
    for (const [text, expected] of cases) {
      expect(maskSecrets(text), `sanity: ${JSON.stringify(text)}`).toBe(expected);
      for (let at = 0; at <= text.length; at += 1) {
        const res = runStream([text.slice(0, at), text.slice(at)]);
        expect(res.out, `split at ${at} of ${JSON.stringify(text)}`).toBe(expected);
        expect(res.expired, `expired at ${at} of ${JSON.stringify(text)}`).toBe(false);
      }
    }
  });

  it("matches maskSecrets(whole) on EVERY row of secrets.cases.json fed 1 character and 1 UTF-16 unit at a time", () => {
    expect(cases.length).toBeGreaterThanOrEqual(119);
    for (const [text, expected] of cases) {
      const byChar = runStream(oneCharChunks(text));
      expect(byChar.out, `1-char stream of ${JSON.stringify(text)}`).toBe(expected);
      expect(byChar.expired).toBe(false);

      const byUnit = runStream(oneUnitChunks(text));
      expect(byUnit.out, `1-unit stream of ${JSON.stringify(text)}`).toBe(expected);
      expect(byUnit.expired).toBe(false);
    }
  });

  it("matches maskSecrets(whole) on combined multi-line texts and property-test credential families at every split point and 1 char at a time", () => {
    const body = "aB3dE5gH7jK9mN2pQ4rS6tU8vW0xY1zA2bC3dE4fG5hI6jK7lM8nO9pQ0rS1tU2v";
    const samples: string[] = [
      // All single-word provider families embedded in English and Thai prose.
      ...[
        ["sk", "live", body.slice(0, 24)].join("_"),
        ["rk", "test", body.slice(0, 24)].join("_"),
        ["whsec", body.slice(0, 24)].join("_"),
        `AIza${body.slice(0, 35)}`,
        `AQ.v1.${body.slice(0, 24)}`,
        ["xapp", "1", body.slice(0, 20)].join("-"),
        ["npm", body.slice(0, 32)].join("_"),
        ["hf", body.slice(0, 32)].join("_"),
        `pypi-AgEIcHlwaS5vcmc${body.slice(0, 20)}`,
        ["shpat", body.slice(0, 24).toLowerCase()].join("_"),
        ["dop", "v1", "0123456789abcdef".repeat(2)].join("_"),
        ["glrt", body.slice(0, 24)].join("-"),
        ["gsk", body.slice(0, 24)].join("_"),
        ["sbp", "0a1b2c3d4e".repeat(2)].join("_"),
        ["lin", "api", body.slice(0, 24)].join("_"),
        ["ntn", body.slice(0, 24)].join("_"),
        ["skey", "test", body.slice(0, 16)].join("_"),
        `SG.${body.slice(0, 20)}.${body.slice(20, 40)}`,
        `ASIA${body.slice(0, 16).toUpperCase()}`,
        `AKIA${body.slice(0, 16).toUpperCase()}`,
        `123456789:AA${body.slice(0, 32)}`,
        `eyJ${body.slice(0, 16)}.eyJ${body.slice(0, 16)}.${body.slice(0, 16)}`,
        ["re", body.slice(0, 8), body.slice(0, 24)].join("_"),
        ["r8", body.slice(0, 24)].join("_"),
        ["pplx", body.slice(0, 44)].join("-"),
        ["xai", body.slice(0, 62)].join("-"),
        ["dckr", "pat", body.slice(0, 24)].join("_"),
        `AGE-SECRET-KEY-1${body.slice(0, 54).toUpperCase()}`,
        ["GOCSPX", body.slice(0, 26)].join("-"),
        `ATATT3${body.slice(0, 44)}`,
        ["PMAK", body.slice(0, 24), body.slice(0, 32)].join("-"),
        ["nfp", body.slice(0, 32)].join("_"),
        `sk.eyJ${body.slice(0, 22)}.${body.slice(0, 14)}`,
      ].flatMap((tok) => [`prefix ${tok} suffix`, `คีย์คือ${tok}เสร็จ`]),
      // Multi-line and multi-word patterns.
      `machine api.example.test\n  login fon\n  password ${body.slice(0, 16)}\ndone`,
      `before ${synthetic.ghp(body).slice(0, 10)}\n${synthetic.ghp(body).slice(10, 24)}\n${synthetic.ghp(body).slice(24)} after`,
      `before ${synthetic.glpat(body).slice(0, 10)} ${synthetic.glpat(body).slice(10)} after`,
      `before ${synthetic.anthropic(body).slice(0, 22)}\n${synthetic.anthropic(body).slice(22)} after`,
      `curl -X POST https://api.example.test -u admin:${body.slice(0, 16)}`,
      `mysql -u root -p${body.slice(0, 16)} shop`,
      `Cookie: session=${body.slice(0, 16)}; theme=dark`,
      `{"Authorization": "Bearer ${body.slice(0, 20)}"}`,
      `the password: ${body.slice(0, 12)}\npassword: ${body.slice(0, 12)}\n  - secret: ${body.slice(0, 12)}`,
      `notes:\n${synthetic.pemBegin("RSA ")}\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\n${body.slice(0, 40)}\n${synthetic.pemEnd("RSA ")}\nafter`,
      `${synthetic.ssh2Begin()}\nComment: "test"\n${body.slice(0, 40)}\n${synthetic.ssh2End()}\nafter`,
      `a\u2028--password ${body.slice(0, 12)}\nสวัสดี--password ${body.slice(0, 12)}`,
      `export DB_PASSWORD=abc\u0085def\npostgres://admin:abc\u0085def@db/x\npassword=abc\ufeffdef`,
    ];

    for (const text of samples) {
      const expected = maskSecrets(text);
      expect(runStream(oneCharChunks(text)).out, `1-char: ${JSON.stringify(text)}`).toBe(expected);
      for (let at = 0; at <= text.length; at += 1) {
        expect(runStream([text.slice(0, at), text.slice(at)]).out, `split ${at}: ${JSON.stringify(text)}`).toBe(expected);
      }
    }
  });

  it("holds parity under fast-check arbitrary contexts and random chunk boundaries", () => {
    const bodyGen = fc
      .array(fc.constantFrom(...Array.from("abcdefABCDEF0123456789")), { minLength: 40, maxLength: 56 })
      .map((chars) => chars.join(""));
    const proseGen = fc.string({ maxLength: 40 });
    const cutCountGen = fc.array(fc.integer({ min: 1, max: 12 }), { minLength: 1, maxLength: 32 });

    fc.assert(
      fc.property(bodyGen, proseGen, proseGen, cutCountGen, (b, pre, post, sizes) => {
        const texts = [
          `${pre} ${synthetic.ghp(b)} ${post}`,
          `${pre}\nlogin alice\npassword ${b.slice(0, 16)}\n${post}`,
          `${pre} {"Authorization": "Bearer ${b.slice(0, 20)}"} ${post}`,
          `${pre}\n${synthetic.pemBegin()}\n${b}\n${synthetic.pemEnd()}\n${post}`,
        ];
        for (const text of texts) {
          const chunks: string[] = [];
          let pos = 0;
          let idx = 0;
          while (pos < text.length) {
            const step = sizes[idx % sizes.length]!;
            chunks.push(text.slice(pos, pos + step));
            pos += step;
            idx += 1;
          }
          expect(runStream(chunks).out).toBe(maskSecrets(text));
        }
      }),
      { ...propertyOptions, numRuns: Math.min(propertyOptions.numRuns ?? 50, 50) },
    );
  });
});

describe("createStreamMasker: incremental streaming, key blocks, and 32 KiB cap", () => {
  it("streams plain English word-by-word after ASCII whitespace and Thai/CJK smoothly after each non-ASCII character", () => {
    const english = createStreamMasker();
    expect(english.push("Hel")).toBe("");
    expect(english.push("lo ")).toBe("Hello ");
    expect(english.push("wor")).toBe("");
    expect(english.push("ld\t")).toBe("world\t");
    expect(english.push("done")).toBe("");
    expect(english.flush()).toBe("done");

    const thai = createStreamMasker();
    expect(thai.push("ส")).toBe("ส");
    expect(thai.push("วัส")).toBe("วัส");
    expect(thai.push("ดี")).toBe("ดี");
    expect(thai.push("ครับ")).toBe("ครับ");
    expect(thai.flush()).toBe("");

    const cjk = createStreamMasker();
    expect(cjk.push("你")).toBe("你");
    expect(cjk.push("好")).toBe("好");
    expect(cjk.push("世界")).toBe("世界");
    expect(cjk.flush()).toBe("");
  });

  it("holds private key blocks (PEM and SSH2) until matching END line and never leaks body chunks mid-stream", () => {
    const bodyLine = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
    for (const [begin, end] of [
      [synthetic.pemBegin("RSA "), synthetic.pemEnd("RSA ")],
      [synthetic.ssh2Begin(), synthetic.ssh2End()],
    ] as const) {
      const masker = createStreamMasker();
      expect(masker.push("Here is it:\n")).toBe("Here is it:\n");
      expect(masker.push(begin.slice(0, 6))).toBe("");
      expect(masker.push(`${begin.slice(6)}\n`)).toBe("");
      expect(masker.push("Proc-Type: 4,ENCRYPTED\n")).toBe("");
      expect(masker.push(`${bodyLine}\n`)).toBe("");
      const closed = masker.push(`${end}\n`);
      expect(closed).toBe(`${MASK}\n`);
      expect(closed).not.toContain(bodyLine.slice(0, 12));
      expect(masker.push("All done.\n")).toBe("All done.\n");
      expect(masker.flush()).toBe("");
    }
  });

  it("holds multi-line login/password and split tokens across line breaks without leaking mid-stream", () => {
    const secret = "hunter2secret99";
    const netrc = createStreamMasker();
    expect(netrc.push("machine api.example.test\n")).toBe("machine api.example.test\n");
    expect(netrc.push("  login fon\n")).toBe("");
    expect(netrc.push(`  password ${secret}\n`)).toBe("  login fon\n  password ••••\n");
    expect(netrc.flush()).toBe("");

    const tok = synthetic.ghp();
    const split = createStreamMasker();
    expect(split.push("before ")).toBe("before ");
    expect(split.push(`${tok.slice(0, 12)}\n`)).toBe("");
    expect(split.push(`${tok.slice(12)}\n`)).toBe("");
    // Released once enough lines pass or on flush; never leaks raw token.
    const rest = split.push("line2\nline3\nline4\nline5\n") + split.flush();
    expect(rest).toBe(`${MASK}\nline2\nline3\nline4\nline5\n`);
    expect(rest).not.toContain(tok.slice(4, 16));
  });

  it("enforces the 32 KiB hold cap: emits one mask line and emits nothing more until done", () => {
    expect(STREAM_MASK_HOLD_MAX).toBe(32 * 1024);

    // 1. Key split right across the 32 KiB boundary on a single line of leading spaces.
    const key = synthetic.anthropic();
    const m1 = createStreamMasker();
    const first = m1.push(`${" ".repeat(32760)}${key.slice(0, 20)}`);
    expect(first).toBe(`${MASK}\n`);
    expect(m1.expired).toBe(true);
    expect(m1.push(key.slice(20))).toBe("");
    expect(m1.push("\nlater plain words\n")).toBe("");
    expect(m1.flush()).toBe("");

    // 2. Open private key block exceeding 32 KiB emits one mask line after plain prefix, then silence.
    const m2 = createStreamMasker();
    expect(m2.push("Intro line.\n")).toBe("Intro line.\n");
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n";
    let emitted = "";
    emitted += m2.push(`${synthetic.pemBegin()}\n`);
    for (let i = 0; i < 600; i += 1) {
      emitted += m2.push(body);
    }
    expect(m2.expired).toBe(true);
    expect(emitted).toBe(`${MASK}\n`);
    expect(m2.push(`${synthetic.pemEnd()}\nafter\n`)).toBe("");
    expect(m2.flush()).toBe("");

    // 3. Normal prose well past 32 KiB streams incrementally and NEVER trips the hold cap.
    const m3 = createStreamMasker();
    let totalOut = "";
    const line = "Ordinary plain answer words here.\n";
    for (let i = 0; i < 1500; i += 1) {
      totalOut += m3.push(line);
    }
    totalOut += m3.flush();
    expect(m3.expired).toBe(false);
    expect(totalOut).toBe(line.repeat(1500));

    // 4. Mid-line expiry puts the mask on its own line.
    const m4 = createStreamMasker({ maxHoldBytes: 64 });
    expect(m4.push("Hello ")).toBe("Hello ");
    expect(m4.push("x".repeat(80))).toBe(`\n${MASK}\n`);
    expect(m4.expired).toBe(true);
    expect(m4.push("more")).toBe("");
    expect(m4.flush()).toBe("");
  });
  it("holds parity on U+2028/U+2029 line separators followed by leading spaces or YAML dashes before ^-anchored secrets", () => {
    const chunkedCases: readonly (readonly string[])[] = [
      ["a\u2028  password: secret", "\n"],
      ["a\u2028  p", "assword: secret\n"],
      ["\u2028- password: secret", "\n"],
      ["a\u2029  \"secret\" = abc12345", "\n"],
      ["hello\u2028  password = SuperSecret123456", "\n"],
      ["hello\u2029  password = SuperSecret123456", "\n"],
      ["\u2029- password: secret", "\n"],
      ["a\u2029  p", "assword: secret\n"],
      ["hello ", "\u2028  password: secret", "\n"],
      ["hello ", "\u2028  - secret: topsecret123", "\n"],
    ];

    for (const chunks of chunkedCases) {
      const whole = chunks.join("");
      const expected = maskSecrets(whole);
      expect(expected).toContain(MASK);
      expect(runStream(chunks).out, `chunks=${JSON.stringify(chunks)}`).toBe(expected);
      expect(runStream(oneCharChunks(whole)).out, `1-char=${JSON.stringify(whole)}`).toBe(expected);
      for (let at = 0; at <= whole.length; at += 1) {
        expect(runStream([whole.slice(0, at), whole.slice(at)]).out, `split ${at}: ${JSON.stringify(whole)}`).toBe(expected);
      }
    }
  });

  it("handles open key blocks over thousands of lines and pathological scheme prefixes in bounded linear time", () => {
    // 1. Open private key block followed by 5,000 short lines pushed line-by-line (linear, not O(M^3)).
    const line = "MIIEvQIBADANBgkq\n";
    const linesCount = 5_000;
    const begin = `${synthetic.pemBegin("RSA ")}\n`;
    const end = `${synthetic.pemEnd("RSA ")}\n`;
    const startBlock = performance.now();
    const blockMasker = createStreamMasker({ maxHoldBytes: 1_000_000 });
    let blockOut = blockMasker.push(begin);
    for (let i = 0; i < linesCount; i += 1) {
      blockOut += blockMasker.push(line);
    }
    blockOut += blockMasker.push(end);
    blockOut += blockMasker.flush();
    const blockMs = performance.now() - startBlock;
    expect(blockMasker.expired).toBe(false);
    expect(blockOut).toBe(`${MASK}\n`);
    expect(blockMs).toBeLessThan(1_000);

    // 2. Repeated `a-` prefix followed by ` ://` (no quadratic regex backtracking).
    const pathological = `${"a-".repeat(10_000)} ://`;
    const startScheme = performance.now();
    const schemeRes = runStream([pathological.slice(0, 10_000), pathological.slice(10_000)]);
    const schemeMs = performance.now() - startScheme;
    expect(schemeRes.out).toBe(maskSecrets(pathological));
    expect(schemeRes.expired).toBe(false);
    expect(schemeMs).toBeLessThan(1_000);
  });

  it("validates maxHoldBytes so non-finite or non-positive values fall back safely to STREAM_MASK_HOLD_MAX", () => {
    const key = synthetic.anthropic();
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1, 0.5]) {
      const m = createStreamMasker({ maxHoldBytes: invalid });
      const out = m.push(`${" ".repeat(STREAM_MASK_HOLD_MAX)}${key}`);
      expect(m.expired, `maxHoldBytes=${String(invalid)}`).toBe(true);
      expect(out, `maxHoldBytes=${String(invalid)}`).toBe(`${MASK}\n`);
      expect(m.flush()).toBe("");
    }
  });
});

describe("auditStreamMaskerSpec: structural meta-test for secrets.json coverage", () => {
  it("passes on the real secrets.json table", () => {
    expect(auditStreamMaskerSpec()).toEqual({ ok: true });
  });

  it("FAILS when a new kept pattern is added to secrets.json without a matching hold rule", () => {
    const mutated: StreamMaskerSpec = {
      ...spec,
      kept: [...spec.kept, ["(\\bvault_pass[ \\t]+)([^\\s]+)( )", ""]],
    };
    const result = auditStreamMaskerSpec(mutated);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.length).toBeGreaterThan(0);
  });

  it("FAILS when a new split pattern is added to secrets.json without a matching hold rule", () => {
    const mutated: StreamMaskerSpec = {
      ...spec,
      split: [...spec.split, ["\\b(?:custom_)([A-Za-z0-9]+(?:\\r?\\n[A-Za-z0-9]+){1,2})", 20]],
    };
    const result = auditStreamMaskerSpec(mutated);
    expect(result.ok).toBe(false);
  });

  it("FAILS when tokens is widened to read across more line breaks than the hold rule waits for", () => {
    const mutated: StreamMaskerSpec = {
      ...spec,
      tokens: spec.tokens.replace("{0,4}", "{0,6}").replace("{1,4}", "{1,6}"),
    };
    const result = auditStreamMaskerSpec(mutated);
    expect(result.ok).toBe(false);
  });

  it("FAILS when a whole pattern can match whitespace or newlines without being the registered key block", () => {
    const mutated: StreamMaskerSpec = {
      ...spec,
      whole: [...spec.whole, ["\\bMYSECRET[ \\t]+[A-Za-z0-9]{12,}", "", "word"]],
    };
    const result = auditStreamMaskerSpec(mutated);
    expect(result.ok).toBe(false);
  });

  it("FAILS when assigned is modified to span whitespace or line breaks without updating its rule", () => {
    const mutated: StreamMaskerSpec = {
      ...spec,
      assigned: `${spec.assigned}(?:\\n\\S+)?`,
    };
    const result = auditStreamMaskerSpec(mutated);
    expect(result.ok).toBe(false);
  });

  it("FAILS when a word-mode pattern or single-line negated class can cross a lone carriage return (\\r)", () => {
    const withLoneCr: StreamMaskerSpec = {
      ...spec,
      whole: [...spec.whole, ["\\bCRSECRET\\r[A-Za-z0-9]{12,}", "", "word"]],
    };
    expect(auditStreamMaskerSpec(withLoneCr).ok).toBe(false);

    const missingCrInNegated: StreamMaskerSpec = {
      ...spec,
      whole: [...spec.whole, ["\\bCRNEG=[^\\n]{12,}", "", "word"]],
    };
    expect(auditStreamMaskerSpec(missingCrInNegated).ok).toBe(false);
  });
});
