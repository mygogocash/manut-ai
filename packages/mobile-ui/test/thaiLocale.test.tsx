import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { appStrings, appTh, detectMobileLang, MOBILE_LANG_NAMES, MOBILE_LANGS, plainWords } from "../src";
import { SettingsSheet } from "../src/settings/SettingsSheet";
import { macEn } from "../src/strings/mac";

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
  else if (value && typeof value === "object") for (const item of Object.values(value)) collectStrings(item, out);
  return out;
}

describe("mobile-ui Thai locale (items 334 & 350)", () => {
  it("detects Thai from browser language preferences and falls back to English", () => {
    expect(detectMobileLang(["th-TH", "en-US"])).toBe("th");
    expect(detectMobileLang(["th"])).toBe("th");
    expect(detectMobileLang(["en-GB", "th-TH"])).toBe("en");
    expect(detectMobileLang(["fr-FR"])).toBe("en");
    expect(detectMobileLang([])).toBe("en");
  });

  it("exposes Thai strings including Morning Brief, glossary verbs, and plain card sentences", () => {
    const s = appStrings("th");
    expect(s).toBe(appTh);
    expect(s.locale).toBe("th");
    expect(s.shell.brief).toBe("สรุปเช้านี้");
    expect(s.shell.briefDismiss).toBe("ปิดสรุปเช้านี้");
    expect(s.shell.briefMark).toBe("สรุปประจำวัน");
    expect(s.briefTitle).toBe("สรุปเช้านี้จาก Manut");
    expect(s.shell.home).toBe("หน้าแรก");
    expect(s.shell.more).toBe("เพิ่มเติม");
    expect(s.shell.allClear).toBe("ไม่มีอะไรรอคุณ");
    expect(s.settings["phone.set.title"]).toBe("ตั้งค่า");
    expect(s.settings["phone.set.language"]).toBe("ภาษา");
    expect(plainWords.th.run).toBe("รันคำสั่งบน Mac เครื่องนี้?");
    expect(s.greeting("morning", "ฝน")).toBe("สวัสดีตอนเช้า ฝน");
    expect(s.needYou(3)).toBe("รอคุณอยู่ 3 รายการ");
  });

  it("keeps appTh free of polite particles, Buddy, shop words, em-dashes, and emojis", () => {
    const { mac: _mac, ...thaiOnly } = appTh;
    const all = [
      ...collectStrings(thaiOnly),
      ...collectStrings(plainWords.th),
      ...collectStrings(appTh.mac.attach),
    ];
    expect(all.length).toBeGreaterThan(200);
    for (const text of all) {
      expect(text, text).not.toMatch(/(ค่ะ|คะ|ครับ)(?![\u0e00-\u0e7f])/);
      expect(text, text).not.toMatch(/buddy/i);
      expect(text, text).not.toContain("ร้าน");
      expect(text, text).not.toContain("\u2014");
      expect(text, text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it("renders an interactive English/Thai language picker in SettingsSheet", () => {
    const choose = vi.fn();
    render(
      <SettingsSheet
        words={appTh.settings}
        m={macEn}
        host={{
          version: "0.1.0",
          languagePicker: {
            current: "th",
            options: MOBILE_LANGS.map((code) => ({ value: code, label: MOBILE_LANG_NAMES[code] })),
            choose,
          },
        }}
        machines={null}
        close={() => undefined}
      />,
    );
    expect(screen.getByRole("dialog", { name: "ตั้งค่า" })).toBeTruthy();
    const picker = screen.getByTestId("settings-language");
    expect(picker.textContent).toContain("English");
    expect(picker.textContent).toContain("ไทย");
    fireEvent.click(screen.getByRole("radio", { name: "English" }));
    expect(choose).toHaveBeenCalledWith("en");
  });
});
