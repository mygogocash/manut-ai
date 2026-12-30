// Unit tests for S5 own-key wording polish: fact-only payload, exact numeric-phrase preservation,
// all-script digit & Thai word-segmented number/date refusal, accusation/particle/link refusal, and stand-in model checks (item 391).
import { describe, expect, it, vi } from "vitest";
import type { KeyEvent, OwnKeyHost, Provider } from "../runtime/ownKey";
import {
  buildPolishPayload,
  resolveOwnKeyProvider,
  startOwnKeyPolish,
  validatePolishedStatement,
} from "./polish";
import { REASON_FACTS } from "./statement";

function fakeOwnKeyHost(replyChunks: readonly string[]): {
  host: Pick<OwnKeyHost, "ownKeyChat" | "ownKeyStop">;
  sent: { provider: Provider; system: string; text: string }[];
  stopped: number[];
} {
  const sent: { provider: Provider; system: string; text: string }[] = [];
  const stopped: number[] = [];
  const host: Pick<OwnKeyHost, "ownKeyChat" | "ownKeyStop"> = {
    async ownKeyChat(provider, system, lines, onEvent: (ev: KeyEvent) => void) {
      sent.push({ provider, system, text: lines.map((l) => l.text).join("\n") });
      queueMicrotask(() => {
        for (const chunk of replyChunks) onEvent({ event: "delta", text: chunk });
        onEvent({ event: "done" });
      });
      return 42;
    },
    async ownKeyStop(id) {
      stopped.push(id);
    },
  };
  return { host, sent, stopped };
}

describe("own-key wording polish validation and payload hygiene", () => {
  it("resolves saved own-key provider or returns null when no key is set", () => {
    expect(resolveOwnKeyProvider({ openai: false, anthropic: false }, "openai")).toBeNull();
    expect(resolveOwnKeyProvider({ openai: true, anthropic: false }, "anthropic")).toBe("openai");
    expect(resolveOwnKeyProvider({ openai: true, anthropic: true }, "anthropic")).toBe("anthropic");
    expect(resolveOwnKeyProvider(null, "openai")).toBeNull();
  });

  it("refuses stolen file numbers, swapped weights, multi-script/Thai/CJK numbers, calendar words, accusations, particles, links, and refusals while accepting faithful Thai rewrites", () => {
    const singleWeightFact = [
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม ตรงกับจำนวนสินค้าครบชุด",
    ];
    const twoWeightFacts = [
      "บันทึกคลิปวิดีโอขณะเปิดพัสดุคืนแบบต่อเนื่องไม่ตัดต่อ",
      "น้ำหนักพัสดุตอนจัดส่ง 520 กรัม และน้ำหนักพัสดุที่ได้รับคืน 110 กรัม",
    ];

    // Faithful rewrites preserving exact numeric phrases and containing "สามารถ" (not misread as "สาม") -> accepted!
    expect(
      validatePolishedStatement(
        twoWeightFacts,
        "มีการบันทึกวิดีโอขณะเปิดพัสดุคืนอย่างต่อเนื่องโดยสามารถตรวจสอบได้ว่า น้ำหนักพัสดุตอนจัดส่ง 520 กรัม และน้ำหนักพัสดุที่ได้รับคืน 110 กรัม",
      ).ok,
    ).toBe(true);
    expect(
      validatePolishedStatement(
        singleWeightFact,
        "ขอชี้แจงข้อเท็จจริงว่า น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม ตรงตามรายการสินค้าครบชุด",
      ).ok,
    ).toBe(true);

    // Numbers not in facts (e.g. trying to invent counts from file metadata 2, 3, 12) -> refused.
    for (const bad of [
      "บรรจุสินค้าครบ 2 ชิ้น น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "พบความแตกต่าง 3 ชิ้น น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "จำนวน 12 ชิ้น น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม และมูลค่า 999 บาท",
    ]) {
      expect(validatePolishedStatement(singleWeightFact, bad), bad).toEqual({
        ok: false,
        reason: "invented_number_or_date",
      });
    }

    // Swapped sent and returned weights (110 <-> 520) -> refused because exact numeric phrases must survive verbatim!
    expect(
      validatePolishedStatement(
        twoWeightFacts,
        "น้ำหนักพัสดุตอนจัดส่ง 110 กรัม และน้ำหนักพัสดุที่ได้รับคืน 520 กรัม",
      ),
    ).toEqual({ ok: false, reason: "invented_number_or_date" });

    // Non-ASCII decimal digits (Thai ๕, Lao ໗, Arabic-Indic ٧, full-width ２), CJK (七), and Thai/English number words -> refused!
    for (const bad of [
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม จำนวน สองชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม จำนวน สิบห้าชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม และขาด ๕ ชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม และขาด ໗ ชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม และขาด ٧ ชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม และขาด ２ ชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม และขาด 七 ชิ้น",
      "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม missing two items",
    ]) {
      expect(validatePolishedStatement(singleWeightFact, bad), bad).toEqual({
        ok: false,
        reason: "invented_number_or_date",
      });
    }

    // Calendar, weekday, month, and relative-day words -> refused!
    for (const bad of [
      "ตรวจสอบวันพฤหัส น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "ได้รับพัสดุวานนี้ น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "จัดส่งเมื่อเดือนที่แล้ว น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "เปิดกล่องเมื่อคืน น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "รับพัสดุวันที่ 12 น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "ตรวจสอบเมื่อ 26/12/2026 น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "ได้รับพัสดุเดือนธันวาคม น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
      "Checked yesterday น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม",
    ]) {
      expect(validatePolishedStatement(singleWeightFact, bad), bad).toEqual({
        ok: false,
        reason: "invented_number_or_date",
      });
    }

    // Accusations, polite particles, URLs, HTML, AI refusals, and truncated stubs -> refused!
    expect(
      validatePolishedStatement(singleWeightFact, "ผู้ซื้อโกง น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม"),
    ).toEqual({ ok: false, reason: "unsafe_content" });
    expect(
      validatePolishedStatement(singleWeightFact, "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม ค่ะ"),
    ).toEqual({ ok: false, reason: "unsafe_content" });
    expect(
      validatePolishedStatement(singleWeightFact, "ดูเพิ่มเติมที่ https://example.com น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม"),
    ).toEqual({ ok: false, reason: "unsafe_content" });
    expect(
      validatePolishedStatement(singleWeightFact, "<script>x</script> น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม"),
    ).toEqual({ ok: false, reason: "unsafe_markup" });
    expect(
      validatePolishedStatement(singleWeightFact, "ขออภัย ไม่สามารถช่วยได้"),
    ).toEqual({ ok: false, reason: "unusable_reply" });
    expect(
      validatePolishedStatement(singleWeightFact, "น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม..."),
    ).toEqual({ ok: false, reason: "unusable_reply" });
  });

  it("sends only ticked facts (never files, metadata, order number, or names) and rejects stand-in model hallucinations", async () => {
    const facts = ["สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป"];
    const payload = buildPolishPayload(facts, "SHP-SECRET-ORDER-999");

    expect(payload.userText).not.toContain("SHP-SECRET-ORDER-999");
    expect(payload.userText).not.toContain("แนบหลักฐาน");
    expect(payload.userText).not.toContain(".jpg");

    expect(() => buildPolishPayload(["คำสั่งซื้อ SHP-SECRET-ORDER-999"], "SHP-SECRET-ORDER-999")).toThrow(
      "order_number_in_payload",
    );

    const badFake = fakeOwnKeyHost(["สินค้าที่ได้รับคืนไม่ตรงกับที่ส่งไป ขาดหาย 3 ชิ้น"]);
    const badRes = await startOwnKeyPolish(badFake.host, "openai", payload).promise;
    expect(badRes).toEqual({ ok: false, kind: "validation", reason: "invented_number_or_date" });

    const goodFake = fakeOwnKeyHost(["สินค้าที่ได้รับคืนไม่ตรงกับรายการที่จัดส่งออกไป", "ตามข้อเท็จจริง"]);
    const goodRes = await startOwnKeyPolish(goodFake.host, "anthropic", payload).promise;
    expect(goodRes).toEqual({
      ok: true,
      text: "สินค้าที่ได้รับคืนไม่ตรงกับรายการที่จัดส่งออกไปตามข้อเท็จจริง",
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await startOwnKeyPolish(goodFake.host, "openai", payload).promise;
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("ignores non-fatal near_limit warning events and completes the wording polish stream", async () => {
    const facts = ["สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป"];
    const payload = buildPolishPayload(facts, "SHP-WARN-001");
    const host: Pick<OwnKeyHost, "ownKeyChat" | "ownKeyStop"> = {
      async ownKeyChat(_provider, _system, _lines, onEvent: (ev: KeyEvent) => void) {
        queueMicrotask(() => {
          onEvent({ event: "warning", kind: "near_limit" });
          onEvent({ event: "delta", text: "สินค้าที่ได้รับคืนไม่ตรงกับรายการที่จัดส่งออกไปตามข้อเท็จจริง" });
          onEvent({ event: "done" });
        });
        return 77;
      },
      async ownKeyStop() {},
    };

    const res = await startOwnKeyPolish(host, "gemini", payload).promise;
    expect(res).toEqual({
      ok: true,
      text: "สินค้าที่ได้รับคืนไม่ตรงกับรายการที่จัดส่งออกไปตามข้อเท็จจริง",
    });
  });

  it("rejects bare URLs, circled digits, hidden bidi control characters, and dropped or inverted ticked facts while accepting faithful rewrites", () => {
    const mismatchFact = ["สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป"];
    const multiFacts = [
      "ก่อนจัดส่ง สินค้าที่บรรจุลงกล่องตรงตามรายการคำสั่งซื้อ",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
    ];

    // Valid faithful rewrites preserving every ticked fact and critical phrase -> accepted.
    expect(
      validatePolishedStatement(
        mismatchFact,
        "ขอชี้แจงว่าสินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
      ).ok,
    ).toBe(true);
    expect(
      validatePolishedStatement(
        multiFacts,
        "ก่อนจัดส่งทางร้านบรรจุสินค้าลงกล่องตรงตามรายการคำสั่งซื้อ แต่สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
      ).ok,
    ).toBe(true);

    // Removing or altering `ไม่ตรงกับ` (inversion or weakening) -> rejected fail-closed.
    for (const bad of [
      "สินค้าที่ได้รับคืนตรงกับรายการสินค้าที่จัดส่งออกไป",
      "สินค้าที่ได้รับคืนแตกต่างจากรายการสินค้าที่จัดส่งออกไป",
      "สินค้าที่ได้รับคืนมีลักษณะคล้ายรายการสินค้าที่จัดส่งออกไป",
    ]) {
      expect(validatePolishedStatement(mismatchFact, bad), bad).toEqual({
        ok: false,
        reason: "missing_or_altered_fact",
      });
    }

    // Dropping one of multiple ticked facts -> rejected fail-closed.
    expect(
      validatePolishedStatement(
        multiFacts,
        "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
      ),
    ).toEqual({ ok: false, reason: "missing_or_altered_fact" });
    expect(
      validatePolishedStatement(
        multiFacts,
        "ก่อนจัดส่ง สินค้าที่บรรจุลงกล่องตรงตามรายการคำสั่งซื้อ",
      ),
    ).toEqual({ ok: false, reason: "missing_or_altered_fact" });

    // Inverting a positive ticked fact by introducing negation -> rejected fail-closed.
    expect(
      validatePolishedStatement(
        ["ก่อนจัดส่ง สินค้าที่บรรจุลงกล่องตรงตามรายการคำสั่งซื้อ"],
        "ก่อนจัดส่ง สินค้าที่บรรจุลงกล่องไม่ตรงตามรายการคำสั่งซื้อ",
      ),
    ).toEqual({ ok: false, reason: "missing_or_altered_fact" });

    // Dropping a number/amount or inverting an English negation phrase -> rejected fail-closed.
    expect(
      validatePolishedStatement(
        ["น้ำหนักพัสดุขณะจัดส่งอยู่ที่ 520 กรัม ตรงกับจำนวนสินค้าครบชุด"],
        "น้ำหนักพัสดุขณะจัดส่งตรงกับจำนวนสินค้าครบชุด",
      ),
    ).toEqual({ ok: false, reason: "invented_number_or_date" });
    expect(
      validatePolishedStatement(
        ["The returned item does not match the order."],
        "The returned item matches the order.",
      ),
    ).toEqual({ ok: false, reason: "missing_or_altered_fact" });

    // Bare URLs / schemeless domains -> rejected as unsafe_content.
    for (const badUrl of [
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ดูที่ example.com/foo",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป www.foo.com",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไปดูwww.foo.com",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป shopee.co.th",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป bit.ly/abc",
    ]) {
      expect(validatePolishedStatement(mismatchFact, badUrl), badUrl).toEqual({
        ok: false,
        reason: "unsafe_content",
      });
    }

    // Circled / enclosed digits (`①`-`⑳`, `⓪` `\u24EA`, dingbat circled `\u2776`-`\u2793`) -> rejected.
    for (const badDigit of [
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ③ ชิ้น",
      "① สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ⑳",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป \u24EA",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป \u2776",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป \u2793",
    ]) {
      expect(validatePolishedStatement(mismatchFact, badDigit), badDigit).toEqual({
        ok: false,
        reason: "invented_number_or_date",
      });
    }

    // Hidden Unicode bidi / text-direction control characters -> rejected.
    for (const ch of ["\u202A", "\u202E", "\u2066", "\u2069", "\u200E", "\u200F", "\u061C"]) {
      expect(
        validatePolishedStatement(
          mismatchFact,
          `สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป${ch}`,
        ),
        `U+${ch.codePointAt(0)!.toString(16).toUpperCase()}`,
      ).toEqual({ ok: false, reason: "unsafe_content" });
    }
  });

  it("accepts all 24 statement.ts templates verbatim and rejects Thai/English polarity inversions, invisible smuggling, extended URL bypasses, and Roman numerals", () => {
    const mismatchFact = ["สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป"];

    // 1. All 24 statement.ts templates (20 non-numeric + 4 numeric variants, including carrier_no_pickup) pass verbatim without false positives.
    const allTemplates: string[] = [];
    for (const specs of Object.values(REASON_FACTS)) {
      for (const spec of specs) {
        allTemplates.push(spec.thaiSentence({}));
        if (spec.numericFields) {
          allTemplates.push(
            spec.thaiSentence({
              sentWeightGrams: 520,
              receivedWeightGrams: 110,
              expectedQty: 3,
              receivedQty: 1,
            }),
          );
        }
      }
    }
    expect(allTemplates).toHaveLength(24);
    for (const tpl of allTemplates) {
      expect(validatePolishedStatement([tpl], tpl), tpl).toEqual({ ok: true, text: tpl });
    }

    // Legitimate decimals and alphanumeric IDs without domains stay accepted when present in source facts.
    expect(
      validatePolishedStatement(
        ["น้ำหนักพัสดุ 100.50 กรัม รหัสสินค้า SKU-1234 ตรงตามรายการ"],
        "ขอชี้แจงว่าน้ำหนักพัสดุ 100.50 กรัม รหัสสินค้า SKU-1234 ตรงตามรายการ",
      ).ok,
    ).toBe(true);

    // 2. Thai single and double polarity inversions across real statement.ts templates -> rejected fail-closed.
    const thaiInversions: readonly [string, string][] = [
      [
        "บันทึกคลิปวิดีโอขณะเปิดพัสดุคืนแบบต่อเนื่องไม่ตัดต่อ",
        "บันทึกคลิปวิดีโอขณะเปิดพัสดุคืนแบบต่อเนื่องมีการตัดต่อ",
      ],
      [
        "สินค้าที่ได้รับคืนมีร่องรอยการใช้งานหรือความเสียหายตามภาพแนบ",
        "สินค้าที่ได้รับคืนไม่มีร่องรอยการใช้งานหรือความเสียหายตามภาพแนบ",
      ],
      [
        "มีหลักฐานขณะแพ็กสินค้าครบถ้วนก่อนจัดส่ง",
        "ไม่มีหลักฐานขณะแพ็กสินค้าครบถ้วนก่อนจัดส่ง",
      ],
      [
        "สินค้าก่อนจัดส่งอยู่ในสภาพสมบูรณ์และยังไม่ผ่านการใช้งาน",
        "สินค้าก่อนจัดส่งไม่อยู่ในสภาพสมบูรณ์และยังไม่ผ่านการใช้งาน",
      ],
      [
        "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
        "ไม่พบว่าสินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป",
      ],
      [
        "ใบปะหน้าพัสดุขณะแพ็กสินค้าตรงกับคำสั่งซื้อที่จัดส่ง",
        "ใบปะหน้าพัสดุขณะแพ็กสินค้าไม่ได้ตรงกับคำสั่งซื้อที่จัดส่ง",
      ],
      [
        "ใบปะหน้าพัสดุขณะแพ็กสินค้าตรงกับคำสั่งซื้อที่จัดส่ง",
        "ใบปะหน้าพัสดุขณะแพ็กสินค้าไม่ใช่คำสั่งซื้อที่จัดส่ง",
      ],
      [
        "ตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
        "ไม่เคยตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
      ],
      [
        "ตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
        "มิได้ตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
      ],
      [
        "ตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
        "ยังไม่ตรวจสอบสภาพภายนอกพัสดุที่ส่งคืนแล้ว",
      ],
      [
        "ขนส่งไม่ได้เข้ารับพัสดุตามเวลานัดหมาย",
        "ขนส่งเข้ารับพัสดุตามเวลานัดหมาย",
      ],
    ];
    for (const [source, inverted] of thaiInversions) {
      expect(validatePolishedStatement([source], inverted), inverted).toEqual({
        ok: false,
        reason: "missing_or_altered_fact",
      });
    }

    // 3. English contractions (straight & curly apostrophes) and multi-fact negation parity flips -> rejected.
    const englishInversions: readonly [readonly string[], string][] = [
      [["The item was intact before shipping."], "The item wasn't intact before shipping."],
      [["The item was intact before shipping."], "The item wasn\u2019t intact before shipping."],
      [["The label matched the order."], "The label didn't match the order."],
      [["The label matched the order."], "The label didn\u2019t match the order."],
      [["The parcel can be verified from video."], "The parcel cannot be verified from video."],
      [["The parcel can be verified from video."], "The parcel can't be verified from video."],
      [
        ["The item was not damaged.", "The return parcel was not delivered."],
        "The item was damaged and the return parcel was not delivered.",
      ],
    ];
    for (const [sources, inverted] of englishInversions) {
      expect(validatePolishedStatement(sources, inverted), inverted).toEqual({
        ok: false,
        reason: "missing_or_altered_fact",
      });
    }

    // 4. Invisible, zero-width, separator, and Unicode tag smuggling characters -> rejected.
    const invisibleSmuggling: readonly string[] = [
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป โก\u200Bง",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ค\u200Bรับ",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ส\u200Bอง",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป evil\u200B.com",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u200C",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u200D",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u2060",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\uFEFF",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u00AD",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u034F",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u180E",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u2028",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u2029",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u2061",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u2064",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u{E0001}",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป\u{E007F}",
    ];
    for (const bad of invisibleSmuggling) {
      expect(validatePolishedStatement(mismatchFact, bad), bad).toEqual({
        ok: false,
        reason: "unsafe_content",
      });
    }

    // 5. Trailing-dot bare domains, Thai/shortener/abuse TLDs, Thai IDN, dangerous URI schemes, and fullwidth/ideographic dots -> rejected.
    const urlBypasses: readonly string[] = [
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป example.com.",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป shopee.co.th.",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป shp.ee",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป shp.ee.",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป lin.ee/abc",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป files.zip",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป promo.tk",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป site.ru",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป deal.top",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป โอนเงิน.ไทย",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป โอนเงิน.ไทย.",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป evil\uFF0Ecom/pay",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป \uFF45\uFF56\uFF49\uFF4C.\uFF43\uFF4F\uFF4D",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป evil\u3002com",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป evil\uFF61com",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป javascript:alert(1)",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป data:text/html,x",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป vbscript:msgbox(1)",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป file:///etc/passwd",
      "สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป blob:https://example.com/1",
    ];
    for (const badUrl of urlBypasses) {
      expect(validatePolishedStatement(mismatchFact, badUrl), badUrl).toEqual({
        ok: false,
        reason: "unsafe_content",
      });
    }

    // 6. Unicode Roman numerals (`\p{Nl}`) -> rejected as invented_number_or_date.
    for (const roman of ["\u2162", "\u2163", "\u2172"]) {
      expect(
        validatePolishedStatement(
          mismatchFact,
          `สินค้าที่ได้รับคืนไม่ตรงกับรายการสินค้าที่จัดส่งออกไป ${roman}`,
        ),
        roman,
      ).toEqual({ ok: false, reason: "invented_number_or_date" });
    }
  });
});
