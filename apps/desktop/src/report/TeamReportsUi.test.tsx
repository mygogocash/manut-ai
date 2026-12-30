// Direct UI tests for TeamReportCard, TeamReportOffer, and TeamReportsSettings.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { buildReportPayload } from "@manut/report-rules";
import { setLang, t } from "../i18n";
import { TeamReportCardView } from "./TeamReportCard";
import { TeamReportOffer } from "./TeamReportOffer";
import { TeamReportsSettings } from "./TeamReportsSettings";
import {
  closeTeamReportCard,
  defaultDraft,
  getTeamReportSnapshot,
  offerTeamReport,
  openTeamReportCard,
  resetTeamReportStore,
  sendActiveTeamReport,
  setTeamReportsAvailability,
} from "./teamReportStore";

const TEST_ORIGIN = "http://127.0.0.1:18787";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => { data.delete(k); },
    setItem: (k: string, v: string) => { data.set(k, v); },
  };
}

let storage: Storage;

beforeEach(() => {
  storage = memoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
  resetTeamReportStore(storage);
  setLang("en");
});

afterEach(() => {
  closeTeamReportCard();
  setLang("en");
});

describe("TeamReportCardView layout and safety states", () => {
  it("places the three text boxes above the folded category lists and places the wire preview above Send", () => {
    const draft = defaultDraft({
      type: "cannot_do",
      area: "fees_profit",
      stuckAt: "pdf",
      appVersion: "0.1.3",
      model: "gpt-6.1-terra",
      expected: "Read PDF price table cleanly",
      happened: "Columns shifted on row 3",
      workaround: "Copied row by row",
    });
    const payload = buildReportPayload(draft);
    const html = renderToString(
      <TeamReportCardView
        card={{ draft, sending: false, sent: false, error: null }}
        payload={payload}
        canSend
        namesState="ready"
        onSend={() => undefined}
      />,
    );

    const expectedAt = html.indexOf('data-testid="team-report-expected"');
    const happenedAt = html.indexOf('data-testid="team-report-happened"');
    const workaroundAt = html.indexOf('data-testid="team-report-workaround"');
    const detailsAt = html.indexOf('data-testid="team-report-details"');
    const metaAt = html.indexOf('data-testid="team-report-meta"');
    const previewAt = html.indexOf('data-testid="team-report-wire"');
    const sendAt = html.indexOf('data-testid="team-report-send"');

    expect(expectedAt).toBeGreaterThan(-1);
    expect(happenedAt).toBeGreaterThan(expectedAt);
    expect(workaroundAt).toBeGreaterThan(happenedAt);
    // Category pickers are folded (<details>) below the three text boxes.
    expect(detailsAt).toBeGreaterThan(workaroundAt);
    expect(html).not.toMatch(/<details[^>]*open[\s>]/);
    // Meta, exact wire preview, and Send appear in order below the folded details.
    expect(metaAt).toBeGreaterThan(detailsAt);
    expect(previewAt).toBeGreaterThan(metaAt);
    expect(sendAt).toBeGreaterThan(previewAt);
    expect(html).toContain("0.1.3");
    expect(html).toContain("gpt-6.1-terra");
  });

  it("holds Send disabled while known workspace names are loading, and warns with Retry when loading fails", () => {
    const draft = defaultDraft({ happened: "test" });
    const payload = buildReportPayload(draft);

    const loadingHtml = renderToString(
      <TeamReportCardView
        card={{ draft, sending: false, sent: false, error: null }}
        payload={payload}
        canSend={false}
        namesState="loading"
        onSend={() => undefined}
      />,
    );
    expect(loadingHtml).toContain('data-testid="team-report-names-loading"');
    expect(loadingHtml).toMatch(/<button[^>]*disabled=""[^>]*data-testid="team-report-send"/);

    const failedHtml = renderToString(
      <TeamReportCardView
        card={{ draft, sending: false, sent: false, error: null }}
        payload={payload}
        canSend={false}
        namesState="failed"
        onRetryNames={() => undefined}
        onSend={() => undefined}
      />,
    );
    expect(failedHtml).toContain('data-testid="team-report-names-failed"');
    expect(failedHtml).toContain('data-testid="team-report-names-retry"');
    expect(failedHtml).toMatch(/<button[^>]*disabled=""[^>]*data-testid="team-report-send"/);
  });

  it("renders the unconfirmed error copy when the response was lost", () => {
    const draft = defaultDraft({ happened: "test" });
    const payload = buildReportPayload(draft);
    const html = renderToString(
      <TeamReportCardView
        card={{ draft, sending: false, sent: false, error: "unconfirmed" }}
        payload={payload}
        canSend
        namesState="ready"
        onSend={() => undefined}
      />,
    );
    expect(html).toContain('data-testid="team-report-error"');
    expect(html).toContain("could not confirm");
  });
});

describe("Health and mode gate on TeamReportOffer and TeamReportsSettings", () => {
  it("renders nothing for TeamReportsSettings and TeamReportOffer while Practice or server switch is off", () => {
    // Default (Practice, unavailable): zero output, zero consent wording leaked into DOM.
    expect(renderToString(<TeamReportsSettings />)).toBe("");
    expect(renderToString(<TeamReportOffer chatKey="buddy" items={[]} running={false} model={null} />)).toBe("");

    // Connected, but server /v1/health reports off: still zero output.
    storage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: TEST_ORIGIN }));
    setTeamReportsAvailability(false, TEST_ORIGIN);
    expect(renderToString(<TeamReportsSettings />)).toBe("");
    expect(renderToString(<TeamReportOffer chatKey="buddy" items={[]} running={false} model={null} />)).toBe("");
  });

  it("renders TeamReportsSettings with local-only sent copies (no fake server statuses) and TeamReportOffer when Connected + on", async () => {
    storage.setItem("manut.runtime", JSON.stringify({ mode: "connected", origin: TEST_ORIGIN }));
    setTeamReportsAvailability(true, TEST_ORIGIN);

    // Seed one sent copy locally.
    expect(openTeamReportCard({ happened: "Row total drifted" })).toBe(true);
    const payload = buildReportPayload(getTeamReportSnapshot().activeCard!.draft);
    await sendActiveTeamReport(
      payload.wire,
      payload.report,
      async () => ({ ok: true, id: "rep_abcdef0123456789abcdef0123456789" }),
      Date.UTC(2026, 11, 30, 5, 0),
    );
    closeTeamReportCard();

    const settingsHtml = renderToString(<TeamReportsSettings />);
    expect(settingsHtml).toContain('data-testid="set-team-reports"');
    expect(settingsHtml).toContain('data-testid="team-report-sent-list"');
    expect(settingsHtml).toContain("Row total drifted");
    expect(settingsHtml).toContain(t("trp.deleteOne"));
    expect(settingsHtml).toContain(t("trp.deleteAll"));
    // Discrepancy rule: never show fake server triage statuses for anonymous reports.
    expect(settingsHtml).not.toContain("รับเรื่องแล้ว");
    expect(settingsHtml).not.toContain("กำลังดู");
    expect(settingsHtml).not.toContain("แก้แล้วในรุ่น");

    // Seed a waiting offer and render TeamReportOffer.
    expect(
      offerTeamReport(
        { trigger: "cannot_do", problemKey: "cannot_do:pdf", chatKey: "buddy" },
        Date.UTC(2026, 11, 30, 5, 1),
      ),
    ).toBe(true);
    const offerHtml = renderToString(<TeamReportOffer chatKey="buddy" items={[]} running={false} model={null} />);
    expect(offerHtml).toContain('data-testid="team-report-offer"');
    expect(offerHtml).toContain('data-testid="team-report-offer-open"');
  });
});
