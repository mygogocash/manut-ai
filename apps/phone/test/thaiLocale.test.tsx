import { practiceBackend } from "@manut/mobile-ui";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { grantFloor } from "../src/grantFloor";
import { PhoneApp } from "../src/PhoneApp";
import { phoneSetup, VaultWatch } from "../src/setup";
import { phoneStrings, phoneWordsFor } from "../src/strings";

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ relay: "on" }), { status: 200, headers: { "content-type": "application/json" } }));
});

afterEach(() => {
  document.documentElement.lang = "en";
  vi.unstubAllGlobals();
});

describe("phone Thai locale (items 334 & 350)", () => {
  it("provides Thai frame, mfeed, settings, and Morning Brief copy from desktop th dictionaries", () => {
    const words = phoneWordsFor("th");
    const strings = phoneStrings("th");
    expect(strings.locale).toBe("th");
    expect(words.frame["phone.home"]).toBe("หน้าแรก");
    expect(words.frame["phone.more"]).toBe("เพิ่มเติม");
    expect(words.frame["phone.needsYou"]).toBe("รอคุณอยู่");
    expect(words.frame["phone.brief"]).toBe("สรุปเช้านี้");
    expect(words.frame["phone.briefDismiss"]).toBe("ปิดสรุปเช้านี้");
    expect(words.frame["phone.briefMark"]).toBe("สรุปประจำวัน");
    expect(words.feed["mfeed.title"]).toBe("อัปเดต");
    expect(words.feed["mfeed.kind.summary.skipped"]).toBe("ข้ามสรุปประจำวันนี้: วงเงิน AI หมดแล้ว");
    expect(words.settings["phone.set.title"]).toBe("ตั้งค่า");
    expect(words.settings["phone.set.language"]).toBe("ภาษา");
  });

  it("switches live between English and Thai inside Settings", async () => {
    const watch = new VaultWatch();
    const base = phoneSetup({
      apiOrigin: undefined,
      label: "Your Mac",
      reason: "Unlock",
      userAgent: "iPhone",
      watch,
    });
    const setup = {
      ...base,
      practice: () => {
        const pretend = practiceBackend({ paired: true });
        return { backend: grantFloor(pretend), practice: pretend };
      },
    };
    render(<PhoneApp s={phoneStrings("en")} words={phoneWordsFor("en")} setup={setup} watch={watch} />);
    await screen.findByTestId("phone-sheet");
    fireEvent.click(screen.getByTestId("phone-sheet-later"));
    await waitFor(() => expect(screen.queryByTestId("phone-sheet")).toBeNull());
    fireEvent.click(screen.getByTestId("shell-tab-more"));
    fireEvent.click(await screen.findByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "ไทย" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "ตั้งค่า" })).toBeTruthy());
    expect(document.documentElement.lang).toBe("th");
  });
});
