// Plain-sentence powers rules for a member's own page (item 386a):
// - Every capability in DEFAULT_ROSTER renders as a plain sentence in all 5 locales.
// - Write powers offer strictly ["ask", "never"] (never "allowed").
// - Read powers offer zero controls (choices: [], hasControl: false).
// - Runtime reads distinguish static (unknown_op/not_found), hidden (not_owner), and failed reads.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_ROSTER, MAX_NEVER_POWERS, type WriteChoice } from "@manut/member-grants";
import { afterEach, describe, expect, it } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import {
  changeMemberPower,
  choosesMemberPowers,
  memberPowerRows,
  memberPowerRowsFromBase,
  parseMemberPowers,
  powerSentence,
  readMemberPowers,
} from "./memberPowers";
import { powerRows } from "./addMemberRules";

afterEach(() => setLang("en"));

describe("member page plain-sentence powers (item 386a)", () => {
  it("produces plain sentences for every roster capability in all 5 locales, with reads control-free and writes strictly ask/never", () => {
    for (const lang of LANGS) {
      setLang(lang);
      for (const m of DEFAULT_ROSTER) {
        const display = m.id === "buddy" ? "Manut" : m.id[0].toUpperCase() + m.id.slice(1);
        const rows = memberPowerRows(m.id, display);
        expect(rows, `${lang} ${m.id}`).toHaveLength(m.capabilities.length);
        for (const r of rows) {
          expect(r.sentence, `${lang} ${m.id}.${r.id}`).toContain(display);
          expect(r.sentence, `${lang} ${m.id}.${r.id}`).not.toContain(r.id);
          if (r.access === "read") {
            expect(r.answer).toBe("allowed");
            expect(r.choices).toEqual([]);
            expect(r.hasControl).toBe(false);
          } else {
            expect(r.answer).toBe("ask");
            expect(r.choices).toEqual(["ask", "never"]);
            expect(r.choices as readonly string[]).not.toContain("allowed");
            expect(r.hasControl).toBe(true);
            const neverText = powerSentence(r.id, "never", display);
            expect(neverText, `${lang} never ${r.id}`).toBeTruthy();
            expect(neverText).toContain(display);
            expect(neverText).not.toBe(r.sentence);
          }
        }
      }
    }
  });

  it("updates write sentences when set to Never and never grants a read a control or changes its sentence", () => {
    const rows = memberPowerRows("nam", "Nam", ["reply_customers", "read_orders"]);
    const read = rows.find((r) => r.id === "read_orders")!;
    const reply = rows.find((r) => r.id === "reply_customers")!;
    const place = rows.find((r) => r.id === "place_orders")!;

    expect(read.hasControl).toBe(false);
    expect(read.choices).toEqual([]);
    expect(reply.answer).toBe("never");
    expect(reply.sentence).toBe("Nam never replies to customers.");
    expect(reply.choices).toEqual(["ask", "never"]);
    expect(place.answer).toBe("ask");
    expect(place.sentence).toBe("Nam asks you first before placing orders.");
    expect(place.choices).toEqual(["ask", "never"]);
  });

  it("respects an empty base list and enforces read/write invariants on synthetic base rows", () => {
    expect(memberPowerRowsFromBase("nam", "Nam", [])).toEqual([]);
    expect(memberPowerRowsFromBase("someone-new", "New", powerRows("someone-new"))).toEqual([]);

    const synthetic = memberPowerRowsFromBase(
      "custom",
      "Custom",
      [
        {
          id: "read_notes",
          label: "Read notes",
          standing: "allowed",
          choices: [
            { answer: "allowed", may: true },
            { answer: "ask", may: true },
            { answer: "never", may: true },
          ],
        },
        {
          id: "delete_files",
          label: "Delete files",
          standing: "ask",
          choices: [
            { answer: "allowed", may: false },
            { answer: "ask", may: true },
            { answer: "never", may: true },
          ],
        },
      ],
      ["delete_files"],
    );
    expect(synthetic[0]).toMatchObject({ id: "read_notes", access: "read", answer: "allowed", choices: [], hasControl: false });
    expect(synthetic[1]).toMatchObject({ id: "delete_files", access: "write", answer: "never", choices: ["ask", "never"], hasControl: true });

    // A mislabelled write row claiming standing:"allowed" with allowed may:false, or a cross-member write id, fails closed as write.
    const mislabelled = memberPowerRowsFromBase(
      "nam",
      "Nam",
      [
        {
          id: "publish_posts",
          label: "Publish posts",
          standing: "allowed",
          choices: [
            { answer: "allowed", may: true },
            { answer: "ask", may: true },
            { answer: "never", may: true },
          ],
        },
        {
          id: "custom_write",
          label: "Send webhook",
          standing: "allowed",
          choices: [
            { answer: "allowed", may: false },
            { answer: "ask", may: true },
            { answer: "never", may: true },
          ],
        },
      ],
      ["publish_posts"],
    );
    expect(mislabelled[0]).toMatchObject({ id: "publish_posts", access: "write", answer: "never", choices: ["ask", "never"], hasControl: true });
    expect(mislabelled[1]).toMatchObject({ id: "custom_write", access: "write", answer: "ask", choices: ["ask", "never"], hasControl: true });

    // Corrupted non-iterable `never` prop never throws TypeError in memberPowerRowsFromBase.
    const safe = memberPowerRowsFromBase("nam", "Nam", powerRows("nam"), "not-an-array" as unknown as readonly string[]);
    expect(safe.find((r) => r.id === "reply_customers")?.answer).toBe("ask");
  });

  it("validates team.powers and team.setPower replies strictly, failing closed on wrong-member, malformed, or oversized payloads", async () => {
    expect(parseMemberPowers({ member: "nam", never: ["reply_customers"] }, "nam")).toEqual(["reply_customers"]);
    expect(parseMemberPowers({ member: "pim", never: [] }, "nam")).toBeNull();
    expect(parseMemberPowers({ member: "nam", never: "reply_customers" }, "nam")).toBeNull();
    expect(parseMemberPowers({ member: "nam", never: [123] }, "nam")).toBeNull();
    expect(parseMemberPowers({ member: "nam", never: Array.from({ length: MAX_NEVER_POWERS + 1 }, () => "reply_customers") }, "nam")).toBeNull();
    expect(parseMemberPowers(null, "nam")).toBeNull();

    const make = (fn: () => Promise<unknown>) => ({ request: () => fn() }) as never;
    expect(await readMemberPowers(make(async () => ({ member: "pim", never: [] })), "nam", "s")).toEqual({ kind: "failed" });
    expect(await readMemberPowers(make(async () => ({ member: "nam", never: null })), "nam", "s")).toEqual({ kind: "failed" });
    expect(
      await readMemberPowers(
        make(async () => ({ member: "nam", never: Array.from({ length: MAX_NEVER_POWERS + 1 }, () => "reply_customers") })),
        "nam",
        "s",
      ),
    ).toEqual({ kind: "failed" });
    expect(await changeMemberPower(make(async () => ({ member: "pim", never: [] })), "nam", "s", "reply_customers", "never")).toEqual({
      kind: "unsure",
    });
  });

  it("chooses editable powers only for template members and maps runtime read errors honestly", async () => {
    expect(choosesMemberPowers("nam")).toBe(true);
    expect(choosesMemberPowers("pim")).toBe(true);
    expect(choosesMemberPowers("ton")).toBe(true);
    expect(choosesMemberPowers("buddy")).toBe(false);
    expect(choosesMemberPowers("kit")).toBe(false);

    const make = (fn: () => Promise<unknown>) => ({ request: () => fn() }) as never;
    expect(await readMemberPowers(make(async () => ({ member: "nam", never: ["reply_customers"] })), "nam", "s")).toEqual({
      kind: "ready",
      never: ["reply_customers"],
    });
    expect(await readMemberPowers(make(async () => { throw { code: "unknown_op" }; }), "nam", "s")).toEqual({ kind: "static" });
    expect(await readMemberPowers(make(async () => { throw { code: "not_found" }; }), "kit", "s")).toEqual({ kind: "static" });
    expect(await readMemberPowers(make(async () => { throw { code: "not_owner" }; }), "nam", "s")).toEqual({ kind: "hidden" });
    expect(await readMemberPowers(make(async () => { throw { code: "unavailable" }; }), "nam", "s")).toEqual({ kind: "failed" });
  });

  it("fails closed when asked to set a write power to allowed without calling the runtime", async () => {
    let called = 0;
    const client = {
      request: async () => {
        called += 1;
        return { member: "nam", never: [] };
      },
    } as never;
    const out = await changeMemberPower(client, "nam", "s", "reply_customers", "allowed" as unknown as WriteChoice);
    expect(out.kind).toBe("refused");
    expect(called).toBe(0);
  });

  it("keeps mpow copy free of retired nouns, machinery terms, shop wording, Buddy, Thai polite particles and Traditional Chinese", () => {
    const keys = Object.keys(DICT.en).filter((k) => k.startsWith("mpow.")) as (keyof typeof DICT.en)[];
    expect(keys.length).toBeGreaterThanOrEqual(30);
    const retiredEn = /\b(bots?|threads?|teammates?|agents?|conversations?|gateways?|runtimes?|vaults?|outposts?|operators?|hosts?|tokens?|sessions?|shops?|buddy)\b/i;
    const traditional = /[們這個說時麼對會還點開關發連線帳號設處於與為將應單選擇檔顯視鍵輸]/;
    for (const k of keys) {
      const enVal = DICT.en[k].replace(/\{[A-Za-z0-9_]+\}/g, "");
      expect(enVal, k).not.toMatch(retiredEn);
      expect(enVal, k).not.toContain("—");
      for (const l of LANGS) {
        const v = DICT[l][k];
        expect(v.trim(), `${l} ${k}`).not.toBe("");
        expect(v, `${l} ${k}`).not.toMatch(/buddy/i);
        expect(v, `${l} ${k}`).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0E00-\u0E7F])/);
      }
      expect(DICT.zh[k], `zh ${k}`).not.toMatch(traditional);
    }
  });

  it("keeps memberPowers.css compliant with semantic tokens, 13px floor and Thai-safe line-heights", () => {
    const css = readFileSync(join(__dirname, "memberPowers.css"), "utf8");
    expect(css).not.toMatch(/var\(--fs-(?:9|10|11|12)(?:-\d)?\)/);
    expect(css).not.toMatch(/font-size:\s*(?:[0-9]|1[0-7])(?:\.\d+)?px/);
    expect(css).not.toMatch(/line-height:\s*(?:1\.35|1\.45)\b/);
    expect(css).not.toMatch(/\blinear\(/);
    expect(css).not.toMatch(/--aui-(?:on-)?yes\b/);
    expect(css).not.toMatch(/@font-face/i);
    expect(css).not.toContain("--bad");
    expect(css).not.toMatch(/rgba\(/);
    expect(css).toContain("@media (max-width: 520px)");
    expect(css).toContain("min-height: 44px");
    for (const m of css.matchAll(/border-radius:\s*([^;]+);/g)) {
      expect((m[1] ?? "").trim()).toMatch(/^(?:var\(--rad(?:-(?:xs|sm|lg|xl|pill))?\)|50%|30%|0|inherit)$/);
    }
  });
});
