// QA round 2, problem 8: on Code, the Terminals band's "+" and the empty-state row beside it were both named "New chat or
// terminal", so a screen reader listed two identical buttons. The band's button now says what it does to the list.
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang, t } from "../i18n";
import { SessionsHeader } from "./SessionsSection";

describe("the Terminals band's new button", () => {
  it("has its own accessible name, apart from the row's text", () => {
    setLang("en");
    const html = renderToString(<SessionsHeader />);
    const button = html.match(/<button[^>]*data-testid="session-new"[^>]*>/)?.[0] ?? "";
    expect(button).toContain(`aria-label="${t("sessions.newBand")}"`);
    expect(t("sessions.newBand")).not.toBe(t("sessions.new"));
    // the tooltip keeps the short words and the key, as the keys-shown spec reads it
    expect(button).toMatch(/title="New chat or terminal/);
  });

  it("is said in every language, differently from the row", () => {
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      expect(t("sessions.newBand")).not.toBe("sessions.newBand");
      expect(t("sessions.newBand")).not.toBe(t("sessions.new"));
    }
    setLang("en");
  });
});
