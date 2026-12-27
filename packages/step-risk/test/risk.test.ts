import { describe, expect, it } from "vitest";
import {
  classify,
  classifyMenu,
  DEFAULT_SPEC,
  hasUnlistedScript,
  isFormatCodePoint,
  MAX_MENU_SEGMENTS,
  MAX_NAME_CHARS,
  normalize,
  type RiskSpec,
} from "../src/index";
import table from "./names.cases.json";

interface CaseRow {
  readonly name: string;
  readonly role?: string;
  readonly subrole?: string;
  readonly risk: string;
  readonly matches?: readonly string[];
  readonly lang?: string;
}

const cases = table.cases as readonly CaseRow[];

describe("step-risk (one list of risk words shared with computer/risk.rs)", () => {
  it("runs the shared table (at least 200 control names, at least 100 Thai)", () => {
    expect(cases.length).toBeGreaterThanOrEqual(200);
    const thaiCount = cases.filter((c) => c.lang === "th").length;
    expect(thaiCount).toBeGreaterThanOrEqual(100);

    for (const row of cases) {
      const verdict = classify(row.name, row.role ?? "", row.subrole ?? "");
      expect(verdict.risk, `${row.name} (${row.role ?? ""})`).toBe(row.risk);
      if (row.matches) {
        expect(
          verdict.matches.map((m) => m.word),
          `matches for ${row.name}`,
        ).toEqual(row.matches);
      }
    }
  });

  it("keeps words.json valid, normalized, duplicate-free, without Thai polite particles or English 'shop'", () => {
    const orderSet = new Set<string>(DEFAULT_SPEC.order);
    const langSet = new Set<string>(DEFAULT_SPEC.languages);

    const seenWords = new Set<string>();
    const byWord = new Map<string, string>();
    for (const w of DEFAULT_SPEC.words) {
      expect(orderSet.has(w.class), w.word).toBe(true);
      expect(langSet.has(w.lang), w.word).toBe(true);
      expect(normalize(w.word), w.word).toBe(w.word);
      if (w.lang === "en") {
        expect(w.word).toBe(w.word.toLowerCase());
        expect(w.word).not.toMatch(/\bshop\b/i);
      }
      if (w.lang === "th") {
        expect(w.word).not.toMatch(/ค่ะ|คะ|ครับ|นะ/);
      }
      const key = `${w.lang}:${w.word}`;
      expect(seenWords.has(key), `duplicate word ${key}`).toBe(false);
      seenWords.add(key);
      // A shared Han word in ja and zh must agree on its class.
      const prev = byWord.get(w.word);
      if (prev) expect(prev, w.word).toBe(w.class);
      byWord.set(w.word, w.class);
    }

    const seenPlain = new Set<string>();
    for (const p of DEFAULT_SPEC.plain) {
      expect(langSet.has(p.lang), p.word).toBe(true);
      expect(normalize(p.word), p.word).toBe(p.word);
      const key = `${p.lang}:${p.word}`;
      expect(seenPlain.has(key), `duplicate plain ${key}`).toBe(false);
      seenPlain.add(key);
      if (p.lang === "en") expect(p.word).not.toMatch(/\bshop\b/i);
      if (p.lang === "th") expect(p.word).not.toMatch(/ค่ะ|คะ|ครับ|นะ/);
      // No plain word may ever match a risk word.
      expect(classify(p.word).risk, `plain word ${p.word}`).toBe("plain");
    }

    const seenExcept = new Set<string>();
    const noExceptSpec: RiskSpec = { ...DEFAULT_SPEC, except: [] };
    for (const ex of DEFAULT_SPEC.except) {
      expect(langSet.has(ex.lang), ex.phrase).toBe(true);
      expect(normalize(ex.phrase), ex.phrase).toBe(ex.phrase);
      const key = `${ex.lang}:${ex.phrase}`;
      expect(seenExcept.has(key), `duplicate except ${key}`).toBe(false);
      seenExcept.add(key);
      if (ex.lang === "th") expect(ex.phrase).not.toMatch(/ค่ะ|คะ|ครับ|นะ/);
      // Every except phrase must actually cancel at least one risk match (no dead entries) and never equal a risk word.
      expect(byWord.has(ex.phrase), `except equals risk word: ${ex.phrase}`).toBe(false);
      expect(classify(ex.phrase, "", "", noExceptSpec).matches.length, `dead except: ${ex.phrase}`).toBeGreaterThan(0);
      expect(classify(ex.phrase).matches.length, `uncanceled except: ${ex.phrase}`).toBe(0);
    }
  });

  it("fails the shared cases when any single Thai risk word is removed", () => {
    const thaiWords = DEFAULT_SPEC.words.filter((w) => w.lang === "th");
    expect(thaiWords.length).toBeGreaterThanOrEqual(40);

    for (const removed of thaiWords) {
      const reduced: RiskSpec = {
        ...DEFAULT_SPEC,
        words: DEFAULT_SPEC.words.filter((w) => !(w.lang === "th" && w.word === removed.word)),
      };
      const anyFailed = cases.some((row) => {
        const verdict = classify(row.name, row.role ?? "", row.subrole ?? "", reduced);
        if (verdict.risk !== row.risk) return true;
        if (row.matches) {
          const got = verdict.matches.map((m) => m.word);
          if (got.length !== row.matches.length || got.some((w, i) => w !== row.matches![i])) return true;
        }
        return false;
      });
      expect(anyFailed, `removing Thai word "${removed.word}" (${removed.class}) did not fail any shared case`).toBe(
        true,
      );
    }
  });

  it("never classifies an action or state-changing control with an unlisted word as plain", () => {
    const unlisted = [
      "Save",
      "Export",
      "Download",
      "Upload",
      "Connect",
      "Login",
      "Logout",
      "Open account",
      "Next step",
      "View balance",
      "Search orders",
      "Open 123",
      "Next ฿100",
      "123",
      "✕",
      "+",
      "บันทึก",
      "เปิดบัญชี",
      "ดูยอดเงิน",
      "เชื่อมต่อ",
      "เข้าสู่ระบบ",
      "ออกจากระบบ",
      "ปรับราคา",
      "หน้าถัดไป",
      "ตั้งค่าบัญชี",
      "開くファイル",
      "계정 열기",
      "打开账单",
      "Открыть",
    ];
    for (const name of unlisted) {
      expect(classify(name).risk, name).not.toBe("plain");
      expect(classify(name, "AXButton").risk, name).not.toBe("plain");
      expect(classify(name, "AXMenuItem").risk, name).not.toBe("plain");
    }
  });

  it("normalizes NFC, split sara am, doubled sara e, Thai digits, curly apostrophe and FORMAT characters", () => {
    expect(normalize("ช\u0E4D\u0E32ระ")).toBe("ชำระ");
    expect(normalize("ส\u0E4D\u0E48\u0E32")).toBe("ส\u0E48\u0E33");
    expect(normalize("ส\u0E48\u0E4D\u0E32")).toBe("ส\u0E48\u0E33");
    expect(normalize("เเชร์")).toBe("แชร์");
    expect(normalize("เเทนที่")).toBe("แทนที่");
    expect(normalize("ซ\u0E49\u0E37อ")).toBe("ซื้อ");
    expect(normalize("ส\u0E48\u0E48ง")).toBe("ส่ง");
    expect(normalize("จ\u0E48\u0E45ย")).toBe("จ่าย");
    expect(normalize("ฤๅ")).toBe("ฤๅ");
    expect(normalize("๐๑๒๓๔๕๖๗๘๙")).toBe("0123456789");
    expect(normalize("Don\u2019t\u200B  Save\uFEFF")).toBe("Don't Save");
    expect(normalize("コ\u200B\u3099ミ箱")).toBe("ゴミ箱");
    expect(normalize("\u1100\u200B\u1167\u11AF\u110C\u1166")).toBe("결제");
    expect(normalize("  \t\n\u3000 ")).toBe("");
    // Thai combining mark canonical ordering (mai ek CCC 107 before sara u CCC 103 -> sara u then mai ek).
    expect(normalize("ก\u0E48\u0E38")).toBe("ก\u0E38\u0E48");
    expect(isFormatCodePoint(0x200b)).toBe(true);
    expect(isFormatCodePoint(0x202e)).toBe(true);
    expect(isFormatCodePoint(0x0041)).toBe(false);
    expect(hasUnlistedScript("Удалить")).toBe(true);
    expect(hasUnlistedScript("ชำระเงิน")).toBe(false);
    expect(hasUnlistedScript("Home ⭐\uFE0F")).toBe(false);
    expect(hasUnlistedScript("P\uFE0Fay")).toBe(true);
    expect(hasUnlistedScript("P\u0001ay")).toBe(true);
    expect(hasUnlistedScript("P\u2065ay")).toBe(true);
    expect(hasUnlistedScript("P\u20DDay")).toBe(true);
    expect(hasUnlistedScript("ส\u0E48\uFE0Fง")).toBe(true);
  });

  it("classifies menu paths across every segment and handles repeated exception spans efficiently", () => {
    expect(classifyMenu(["File", "Open"]).risk).toBe("plain");
    expect(classifyMenu(["ไฟล์", "เปิด"]).risk).toBe("plain");
    expect(classifyMenu(["Account", "Close"]).risk).toBe("unknown");
    expect(classifyMenu(["Subscription", "Cancel"]).risk).toBe("unknown");
    expect(classifyMenu(["File", "Save…"]).risk).toBe("unknown");
    expect(classifyMenu(["File", "Print…"]).risk).toBe("print");
    expect(classifyMenu(["File", "Move to Trash"]).risk).toBe("delete");
    expect(classifyMenu(["Payment", "Confirm"]).risk).toBe("pay");
    expect(classifyMenu(["Payment", "Confirm"]).matches.map((m) => m.word)).toEqual(["payment", "confirm"]);
    expect(classifyMenu(["ไฟล์", "สั่งพิมพ์"]).risk).toBe("print");
    expect(classifyMenu(["แก้ไข", "แทนที่…"]).risk).toBe("overwrite");
    expect(classifyMenu(["Файл", "Open"]).risk).toBe("unknown");
    expect(classifyMenu(["", "Delete"]).risk).toBe("delete");
    expect(classifyMenu([]).risk).toBe("unknown");
    // Repeated exception phrases stay fast (O(n log k)) and still catch trailing risk words.
    const repeated = "order history ".repeat(500);
    expect(classify(repeated).risk).toBe("unknown");
    expect(classify(`${repeated}pay`).risk).toBe("pay");
    // Oversized names and menu paths return conservative `unknown` before normalization or scanning (never `plain`).
    const overPlain = "open ".repeat(Math.floor(MAX_NAME_CHARS / 5) + 2);
    expect(classify(overPlain, "AXButton").risk).toBe("unknown");
    expect(classify("a".repeat(MAX_NAME_CHARS + 1), "AXTab").risk).toBe("unknown");
    expect(classify("a".repeat(MAX_NAME_CHARS), "AXTab").risk).toBe("plain");
    expect(classifyMenu(["File", overPlain]).risk).toBe("unknown");
    expect(classifyMenu(["Pay", overPlain]).risk).toBe("pay");
    expect(classifyMenu(Array.from({ length: MAX_MENU_SEGMENTS + 1 }, () => "File")).risk).toBe("unknown");
  });
});
