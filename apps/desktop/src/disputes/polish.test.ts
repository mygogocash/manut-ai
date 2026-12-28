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
});
