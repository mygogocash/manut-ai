import { appStrings, practiceBackend, type MobileLang } from "@manut/mobile-ui";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { OwnerShell } from "../src/app/OwnerShell";

describe("web mobile shell Thai locale and Morning Brief (items 334 & 350)", () => {
  it("renders Thai Morning Brief on Home and switches language in Settings without touching localStorage", async () => {
    localStorage.clear();
    const pretend = practiceBackend();
    const now = Date.now();
    const feed = [{ id: "sum-today", kind: "summary", at: now - 60_000, text: "เมื่อวานตอบลูกค้าครบ 14 รายการแล้ว" }];

    function Harness() {
      const [lang, setLang] = useState<MobileLang>("en");
      const [view, setView] = useState<"today" | "more">("today");
      const s = appStrings(lang);
      return (
        <>
          <button type="button" data-testid="go-more" onClick={() => setView("more")}>
            more
          </button>
          <button type="button" data-testid="go-home" onClick={() => setView("today")}>
            home
          </button>
          <OwnerShell
            s={s}
            view={view}
            signedIn
            waiting={0}
            practice={null}
            mode="fake"
            body={null}
            home={{ name: "ฝน", waiting: 0, oldest: null, read: true }}
            mac={{ backend: pretend, practice: pretend }}
            feed={feed}
            briefStorage={null}
            language={{ current: lang, choose: setLang }}
          />
        </>
      );
    }

    render(<Harness />);
    expect(screen.getByText("Morning brief")).toBeTruthy();

    fireEvent.click(screen.getByTestId("go-more"));
    fireEvent.click(screen.getByTestId("more-settings"));
    await screen.findByTestId("settings-sheet");
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "ไทย" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "ตั้งค่า" })).toBeTruthy());
    fireEvent.click(screen.getByTestId("settings-close"));

    fireEvent.click(screen.getByTestId("go-home"));
    await waitFor(() => expect(screen.getByText("สรุปเช้านี้")).toBeTruthy());
    expect(screen.getByText("เมื่อวานตอบลูกค้าครบ 14 รายการแล้ว")).toBeTruthy();
    expect(screen.getByLabelText("ปิดสรุปเช้านี้")).toBeTruthy();
    expect(localStorage.length).toBe(0);
  });
});
