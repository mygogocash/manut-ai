import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyOptions } from "../../../test/property-options";
import { MASK, maskCommand, maskSecrets, revealHidden, showCommand } from "../src/index";
import examples from "./secrets.cases.json";

const context = fc.string({ unit: "binary", maxLength: 120 });
const body = fc.array(fc.constantFrom(...Array.from("abcdefABCDEF0123456789")), { minLength: 64, maxLength: 96 }).map((s) => s.join(""));

// These grammars come from the failing examples of items 113 and 117, independently of the production regexes.
const families: readonly [string, (s: string) => string][] = [
  ...["ghp_", "gho_", "ghu_", "ghs_", "ghr_"].map((prefix): [string, (s: string) => string] => [prefix, (s) => prefix + s.slice(0, 36)]),
  ...["github_pat_", "glpat-", "sk-ant-api03-", "xoxb-", "xoxp-", "sk_live_", "rk_test_", "whsec_", "AIza", "xapp-1-", "npm_", "hf_", "pypi-AgEIcHlwaS5vcmc", "glrt-", "gsk_", "lin_api_", "ntn_", "skey_test_", "r8_", "pplx-", "xai-", "dckr_pat_", "GOCSPX-", "ATATT3", "nfp_"].map((prefix): [string, (s: string) => string] => [prefix, (s) => prefix + s]),
  ...["shpat_", "shpss_", "shpca_", "shppa_", "dop_v1_", "doo_v1_", "dor_v1_", "sbp_"].map((prefix): [string, (s: string) => string] => [prefix, (s) => prefix + s.toLowerCase()]),
  ["AKIA", (s) => "AKIA" + s.slice(0, 16).toUpperCase()],
  ["ASIA", (s) => "ASIA" + s.slice(0, 16).toUpperCase()],
  ["JWT", (s) => `eyJ${s}.eyJ${s}.${s}`],
  ["SendGrid", (s) => `SG.${s}.${s}`],
  ["Telegram", (s) => `123456789:AA${s}`],
  ["Resend", (s) => `re_${s.slice(0, 8)}_${s}`],
  ["age", (s) => "AGE-SECRET-KEY-1" + s.toUpperCase()],
  ["Postman", (s) => `PMAK-${s}-${s}`],
  ["Mapbox", (s) => `sk.eyJ${s}.${s}`],
];

describe("masking properties from the security reads", () => {
  for (const [name, token] of families) {
    it(`removes a ${name} credential in arbitrary Unicode text`, () => {
      fc.assert(fc.property(body, context, context, (value, before, after) => {
        const secret = token(value);
        expect(maskSecrets(secret)).toBe(MASK);
        expect(maskSecrets(`${before}\n${secret}\n${after}`)).not.toContain(secret);
      }), propertyOptions);
    });
  }

  it("removes fixed-length GitHub and GitLab credentials across every generated split", () => {
    fc.assert(fc.property(body, fc.integer({ min: 1, max: 19 }), fc.constantFrom(" ", "\n", "\r\n", "\n "), (value, at, separator) => {
      for (const [prefix, length] of [["ghp_", 36], ["glpat-", 20]] as const) {
        const secret = `${prefix}${value.slice(0, at)}${separator}${value.slice(at, length)}`;
        expect(maskSecrets(`before ${secret}\nafter`)).toBe(`before ${MASK}\nafter`);
      }
    }), propertyOptions);
  });

  it("hides generated named credentials while retaining their framing", () => {
    fc.assert(fc.property(body, (secret) => {
      for (const [before, after] of [
        ["token=", ""], ["DB_PASS = ", ""], ["MYSQL_PWD=", ""], ["APP_KEY=", ""],
        ['"password": "', '"'], ["password: '", "'"], ["Authorization: Bearer ", ""],
        ["X-Api-Key: ", ""], ["Cookie: session=", "; secure"], ["postgres://user:", "@example.test/db"],
        ["curl -u user:", " https://example.test"], ["mysql -p", " db"], ["login example.test password ", ""],
        ["cli --password ", ""], ['{"key":"', '"}'], ["https://hooks.slack.com/services/", ""],
        ["https://discord.com/api/webhooks/123456789/", ""],
      ]) {
        expect(maskSecrets(`${before}${secret}${after}`)).not.toContain(secret);
      }
    }), propertyOptions);
  });

  it("generalizes the shared regression table's synthetic payloads", () => {
    // Cases without an `X{2,}` run are invariant under payload substitution, so verify those once and run the property
    // generator over every parameterized case without re-checking constant strings `numRuns` times.
    const staticCases: Array<[string, string]> = [];
    const dynamicCases: Array<[string, string]> = [];
    for (const [text, expected] of examples.cases) {
      if (/X{2,}/.test(text!) || /X{2,}/.test(expected!)) dynamicCases.push([text!, expected!]);
      else staticCases.push([text!, expected!]);
    }
    for (const [text, expected] of staticCases) expect(maskSecrets(text)).toBe(expected);
    expect(dynamicCases.length).toBeGreaterThan(0);
    fc.assert(fc.property(body, (value) => {
      // Uppercase payload runs stay token-shaped across wraps; a literal X in a provider prefix stays unchanged.
      const upper = value.toUpperCase();
      const replace = (s: string) => s.replace(/X{2,}/g, (run) => upper.repeat(Math.ceil(run.length / upper.length)).slice(0, run.length));
      for (const [text, expected] of dynamicCases) {
        expect(maskSecrets(replace(text))).toBe(replace(expected));
      }
    }), propertyOptions);
  });

  it("removes private key bodies with generated algorithms, line endings and wrapping", () => {
    fc.assert(fc.property(body, fc.constantFrom("", "RSA ", "EC ", "OPENSSH ", "PGP "), fc.constantFrom("\n", "\r\n", "\\n"), (value, algorithm, nl) => {
      const block = `-----BEGIN ${algorithm}PRIVATE KEY-----${nl}${value}${nl}-----END ${algorithm}PRIVATE KEY-----`;
      expect(maskSecrets(block)).toBe(MASK);
    }), propertyOptions);
  });

  it("masks a key block a writer is handed, whatever its line ends, and keeps its shape (205a)", () => {
    // Before item 205a a block with `\r\n` line ends was shown whole: the mask line's fixed `\n` broke its shape, and a
    // heredoc's terminator word kept the `\r` the lexer could not read.
    const line = fc.constantFrom("\n", "\r\n");
    fc.assert(fc.property(body, line, fc.boolean(), (value, nl, ended) => {
      const lines = [value.slice(0, 40), value.slice(40)];
      const block = ["-----BEGIN RSA PRIVATE KEY-----", ...lines, ...(ended ? ["-----END RSA PRIVATE KEY-----"] : [])].join(nl);
      for (const command of [`echo "${block}${ended ? "" : nl}" > k.pem`, `cat > k.pem <<'EOF'${nl}${block}${nl}EOF${nl}`, `cat > k.pem <<EOF${nl}${block}${nl}EOF`]) {
        if (!ended && command.startsWith("cat")) continue;
        const shown = showCommand(command);
        expect(shown.unmasked).toBe(false);
        for (const l of lines) expect(shown.text).not.toContain(l);
        expect(shown.text).toContain(`-----BEGIN RSA PRIVATE KEY-----${nl}${MASK}`);
      }
    }), propertyOptions);
  });

  it("keeps ordinary references and prose readable for arbitrary names", () => {
    fc.assert(fc.property(fc.array(fc.constantFrom(...Array.from("abcdefghijklmnopqrstuvwxyz")), { minLength: 1, maxLength: 30 }).map((s) => s.join("")), (name) => {
      const text = `the token is in the vault\npassword: see ${name}\nTOKEN=\${${name.toUpperCase()}_TOKEN}\nsk-css-${name}-styles`;
      expect(maskSecrets(text)).toBe(text);
    }), propertyOptions);
  });

  it("reveals every generated hidden code point without changing other Unicode text", () => {
    // The ranges are the regression's invisible and direction controls, not the masker's shared table.
    const hidden = fc.oneof(fc.integer({ min: 0x200b, max: 0x200f }), fc.integer({ min: 0x2028, max: 0x202e }), fc.integer({ min: 0x2060, max: 0x206f }), fc.integer({ min: 0xe0000, max: 0xe0fff }));
    fc.assert(fc.property(context, hidden, context, (before, point, after) => {
      const shown = revealHidden(before + String.fromCodePoint(point) + after);
      expect(shown).toBe(revealHidden(before) + `⟨U+${point.toString(16).toUpperCase().padStart(4, "0")}⟩` + revealHidden(after));
      expect(revealHidden(shown)).toBe(shown);
    }), propertyOptions);
  });

  it("command masking never hides the next operand, option or shell action (117, 121)", () => {
    fc.assert(fc.property(body, fc.constantFrom(" ", "\t", "\n", ";", "|", "&&", "#", "*", "?", "[0-9]", "$()", "`true`"), (secret, boundary) => {
      const command = `git push -o cookie:s=${secret}${boundary}--force origin main`;
      const shown = showCommand(command);
      expect(shown.text).toContain(`${boundary}--force origin main`);
      expect(shown.text).toContain("git push -o cookie:");
      expect(shown.text.includes(secret)).toBe(shown.unmasked);
    }), propertyOptions);
  });

  it("a token-shaped program or file path is shown whole, whatever its payload (121)", () => {
    fc.assert(fc.property(body, (value) => {
      for (const token of [`ghp_${value.slice(0, 36)}`, `npm_${value}`, `whsec_${value}`]) {
        for (const command of [`./${token}/deploy.sh`, `rm -rf ./${token}`, `cat ${token}/notes.txt`]) {
          expect(maskCommand(command)).toBe(command);
        }
      }
    }), propertyOptions);
  });

  it("an existing mask always falls back to the full command when another credential needs masking", () => {
    fc.assert(fc.property(body, (secret) => {
      const command = `echo ${MASK} && API_KEY=${secret} pnpm test`;
      expect(showCommand(command)).toEqual({ text: command, unmasked: true, hidden: false });
    }), propertyOptions);
  });
});
