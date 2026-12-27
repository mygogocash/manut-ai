// Private problem reports to the Manut team (item 402):
// - Settings › General: "Ask me each time" (default) and "Never", proposed Thai ask text, local copies & delete
// - Report card: live scrubbing of Thai private details + known workspace name, exact byte-for-byte wire preview === sent body
// - Chat offer + "Never" cancels waiting offers and sends nothing
// - Keyboard Escape closes card and restores focus
// - "Draft an issue" stays under Under the hood › Report
import { expect, test } from "@playwright/test";
import { chatOpen, leaveSettings, openSettings } from "./start";
import { MOCK_PORT } from "./mockPort";

async function mock(op: string, params: Record<string, unknown> = {}): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${MOCK_PORT}/?token=e2e`);
  await new Promise<void>((res, rej) => {
    ws.onopen = () => res();
    ws.onerror = () => rej(new Error("mock websocket error"));
  });
  await new Promise<void>((res) => {
    ws.onmessage = () => res();
    ws.send(JSON.stringify({ id: "trp1", op, ...params }));
  });
  ws.close();
}

test.beforeEach(async ({ page }) => {
  await mock("mock.reset");
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__sentReports = [];
    w.__manutReportTransport = async (wireBody: string) => {
      (w.__sentReports as string[]).push(wireBody);
      return { ok: true, id: `rep_e2e_${(w.__sentReports as string[]).length}` };
    };
    // Seed a made-up workspace profile so known workspace and owner names are passed to the scrubber.
    localStorage.setItem(
      "manut.shop",
      JSON.stringify({
        person: "คุณนภา",
        shop: "บ้านกาแฟดาวเหนือ",
        sells: "กาแฟคั่ว",
        does: ["food"],
        places: ["line"],
        main: "line",
      }),
    );
  });
  await page.goto("/");
  await chatOpen(page);
});

test("card preview scrubs private Thai details, sends exact byte-for-byte body on Send, and saves deletable local copy", async ({ page }) => {
  await openSettings(page, "general");
  const pref = page.getByTestId("team-report-pref");
  await expect(pref).toBeVisible();
  await expect(pref.getByRole("radio", { name: "Ask me each time" })).toHaveAttribute("aria-checked", "true");

  // Open the report card via Settings › General › Write a report.
  await page.getByTestId("team-report-write").click();
  const card = page.getByTestId("team-report-card");
  await expect(card).toBeVisible();

  await page.getByTestId("team-report-type").selectOption("cannot_do");
  await page.getByTestId("team-report-area").selectOption("fees_profit");
  await page.getByTestId("team-report-stuck").selectOption("spreadsheet");
  await page.getByTestId("team-report-expected").fill("อยากให้คำนวณค่าธรรมเนียมของบ้านกาแฟดาวเหนือให้ตรง");
  await page
    .getByTestId("team-report-happened")
    .fill("คุณนภา โทร 081-234-5678 บัตร 1100701234569 ยอด 15,400 บาท ไลน์ @napa99");
  await page.getByTestId("team-report-workaround").fill("ตรวจตารางเอง");

  await expect(page.getByTestId("team-report-redacted")).toBeVisible();
  const displayedWire = await page.getByTestId("team-report-wire").innerText();
  expect(displayedWire).not.toContain("081-234-5678");
  expect(displayedWire).not.toContain("1100701234569");
  expect(displayedWire).not.toContain("15,400");
  expect(displayedWire).not.toContain("@napa99");
  expect(displayedWire).not.toContain("บ้านกาแฟดาวเหนือ");
  expect(displayedWire).not.toContain("นภา");

  // Nothing has been sent before pressing Send.
  const beforeSend = await page.evaluate(() => (window as unknown as { __sentReports: string[] }).__sentReports);
  expect(beforeSend).toHaveLength(0);

  // Press Send and verify the request body equals the card preview byte for byte.
  await page.getByTestId("team-report-send").click();
  await expect(card).toHaveAttribute("data-step", "sent");
  const afterSend = await page.evaluate(() => (window as unknown as { __sentReports: string[] }).__sentReports);
  expect(afterSend).toHaveLength(1);
  expect(afterSend[0]).toBe(displayedWire);

  // Close the confirmation card; local copy appears in Settings › General and can be deleted.
  await page.getByTestId("team-report-done").click();
  await expect(page.getByTestId("team-report-card")).toHaveCount(0);
  await expect(page.getByTestId("team-report-sent-item")).toHaveCount(1);
  await page.getByTestId("team-report-delete-one").click();
  await expect(page.getByTestId("team-report-sent-item")).toHaveCount(0);
});

test("shows the proposed Thai ask text in Thai locale, Escape closes card with focus restored, and Draft an issue stays under Under the hood", async ({ page }) => {
  await openSettings(page, "general");

  // Switch to Thai and verify the exact proposed consent wording and choices.
  await page.getByTestId("language").getByRole("radio", { name: "ไทย" }).click();
  const group = page.getByTestId("set-team-reports");
  await expect(group).toContainText(
    "ช่วยให้ Manut เก่งขึ้นไหม เวลา Manut ทำงานไม่สำเร็จ เราอยากรู้ว่าติดเรื่องอะไร เราจะไม่เห็นแชท ไฟล์ หรือข้อมูลลูกค้าของคุณ",
  );
  await expect(page.getByTestId("team-report-pref").getByRole("radio", { name: "ถามฉันทุกครั้ง" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByTestId("team-report-pref").getByRole("radio", { name: "ไม่ส่ง" })).toBeVisible();

  // Keyboard Escape closes the card and restores focus to the Write button.
  const writeBtn = page.getByTestId("team-report-write");
  await writeBtn.focus();
  await writeBtn.click();
  await expect(page.getByTestId("team-report-card")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("team-report-card")).toHaveCount(0);
  await expect(writeBtn).toBeFocused();

  // "Draft an issue" is not in General, and stays under Under the hood › Report.
  await expect(page.getByTestId("report-issue")).toHaveCount(0);
  await openSettings(page, "report");
  await expect(page.getByTestId("report-issue")).toBeVisible();
  await expect(page.getByTestId("report-hood-note")).toBeVisible();
});

test("switching to Never cancels any waiting offer and sends nothing", async ({ page }) => {
  // Trigger a waiting offer directly in the open chat.
  const offered = await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/report/teamReportStore.ts" as string)) as {
      offerTeamReport(input: { trigger: string; problemKey: string; chatKey: string }): boolean;
    };
    return mod.offerTeamReport({ trigger: "job_failed", problemKey: "job_failed:e2e", chatKey: "kami" });
  });
  expect(offered).toBe(true);
  await expect(page.getByTestId("team-report-offer")).toBeVisible();

  // Switch to Never in Settings › General while the offer is waiting.
  await openSettings(page, "general");
  await page.getByTestId("team-report-pref").getByRole("radio", { name: "Never" }).click();
  await expect(page.getByTestId("team-report-write")).toBeDisabled();
  await leaveSettings(page);

  // The waiting offer is gone and zero requests were sent.
  await expect(page.getByTestId("team-report-offer")).toHaveCount(0);
  const sent = await page.evaluate(() => (window as unknown as { __sentReports: string[] }).__sentReports);
  expect(sent).toHaveLength(0);
});
