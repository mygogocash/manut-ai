// The activity log, drawn with react-dom/server as smoke.test.tsx draws the first screen. The events are the demo runtime's
// own, started at 10:00 on Sunday 22 November, so what the page shows is what the canvas's Activity board shows, and the
// filters, the details, the customer's hidden message and the export are each drawn in their states.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { OWNER, type ActivityEvent } from "../runtime/mission";
import { MockHost, MockRuntime } from "../runtime/mock";
import { computerZone } from "../lib/zone";
import { EXPORT_START, NO_FILTERS, type ExportState, type Filters } from "./activity";
import { LOADING, type Load } from "./load";
import { ActivityView, activityWords, csvName, downloadCsv, readExportZone, type ActivityViewProps } from "./ActivityPage";
import { saveCsv } from "./saveFile";
import { withoutTags } from "../withoutTags";
import { MockHost as SessionMockHost, type MockGlobals } from "../sessions/host";

const BOOT = new Date(2026, 10, 22, 10, 0).getTime() / 1000;
const NOW = BOOT * 1000;

async function demoLog() {
  const rt = new MockRuntime(new MockHost({ now: () => BOOT }));
  await rt.connect();
  return rt.request("activity.list", {});
}

const words = (html: string) =>
  withoutTags(html)
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const count = (html: string, needle: string) => html.split(needle).length - 1;
/** What follows the opening tag that carries `testid`. */
const after = (html: string, testid: string) => html.slice(html.indexOf(`data-testid="${testid}"`)).replace(/^[^>]*>/, "");
const noop = () => {};

const PEOPLE = [
  { id: "buddy", label: "Manut" },
  { id: "nam", label: "Nam" },
  { id: "pim", label: "Pim" },
  { id: "ton", label: "Ton" },
  { id: "kit", label: "Kit" },
  { id: OWNER, label: "You" },
];
const WHO: Record<string, { name: string; role: string }> = {
  buddy: { name: "Buddy", role: "Your assistant" },
  nam: { name: "Nam", role: "Customer messages" },
  pim: { name: "Pim", role: "Content" },
  ton: { name: "Ton", role: "Books" },
  kit: { name: "Kit", role: "Engineer" },
  [OWNER]: { name: "You", role: "Fon, Northlight Studio" },
};

type Ready = Load<{ events: ActivityEvent[]; keptMonths: number | null }>;

function draw(over: Partial<ActivityViewProps> & { load: Ready }, filters: Partial<Filters> = {}, exporting: Partial<ExportState> = {}) {
  setLang("en");
  return renderToString(
    <ActivityView
      nowMs={NOW}
      filters={{ ...NO_FILTERS, ...filters }}
      onFilter={noop}
      people={PEOPLE}
      face={() => null}
      person={(who) => WHO[who] ?? { name: who, role: "" }}
      pickedId={null}
      onPick={noop}
      shown={new Set()}
      onShow={noop}
      onHide={noop}
      exporting={{ ...EXPORT_START, ...exporting }}
      onExport={noop}
      onDownload={noop}
      onBack={noop}
      onOpenJob={noop}
      {...over}
    />,
  );
}

afterEach(() => setLang("en"));

describe("the activity log while it waits and when it cannot be shown", () => {
  it("says it is loading, in a status the page announces, with History's tabs to leave by", () => {
    const html = draw({ load: LOADING });
    expect(html).toContain('data-testid="page-activity"');
    expect(html).toMatch(/role="status"[^>]*data-testid="act-loading"|data-testid="act-loading"[^>]*role="status"/);
    expect(words(html)).toContain("Loading the activity log");
    expect(words(html)).toContain("Jobs and chats");
    expect(html).not.toContain('data-testid="act-count"');
  });

  it("says why when the runtime cannot show it, in the runtime's own words", () => {
    const html = draw({ load: { kind: "unavailable", code: "not_yet", message: "Not yet: Connected mode cannot show this for now. It comes in a later version." } });
    expect(html).toMatch(/role="alert"[^>]*data-testid="act-unavailable"|data-testid="act-unavailable"[^>]*role="alert"/);
    expect(words(html)).toContain("The activity log cannot be shown");
    expect(words(html)).toContain("Not yet: Connected mode cannot show this for now. It comes in a later version.");
    expect(html).not.toContain('data-testid="act-row"');
  });

  it("says in the system-states board's words that the page did not load, with Try again, and keeps a raw error under Details (item 85i)", () => {
    const html = draw({ load: { kind: "unavailable", code: "internal", message: "TypeError: cannot read properties of undefined" } });
    expect(html).toContain('data-testid="act-failed"');
    expect(html).not.toContain('data-testid="act-unavailable"');
    expect(html).toMatch(/<div class="banner err" role="alert"><span class="grow">This page did not load. Nothing was changed.<\/span><button[^>]*data-testid="act-failed-retry"[^>]*>Try again<\/button>/);
    // the raw words only inside a shut Details, never as the page's text
    expect(html).toMatch(/<details class="failed-d"><summary>Details<\/summary><code data-testid="act-failed-details">TypeError: cannot read properties of undefined<\/code><\/details>/);
    expect(html.split("TypeError").length - 1).toBe(1);
  });

  it("says what will be here when the shop has no activity at all", () => {
    const html = draw({ load: { kind: "ready", value: { events: [], keptMonths: 12 } } });
    expect(html).toContain('data-testid="act-empty"');
    expect(words(html)).toContain("No activity yet");
    expect(words(html)).toContain("What the team does, and what you change, is listed here, newest first.");
    expect(html).not.toContain('data-testid="act-count"');
  });
});

describe("the activity log as the canvas draws it", () => {
  it("has History's two tabs with the log current, a search box named for what it does, and Export CSV", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } });
    const text = words(html);
    expect(html).toMatch(/<h1[^>]*class="vh"[^>]*>Activity log<\/h1>/);
    expect(html).toMatch(/role="group" aria-label="History"/);
    expect(html).toMatch(/<button[^>]*data-testid="act-tab-jobs"[^>]*>Jobs and chats<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-current="page"[^>]*data-testid="act-tab-log"[^>]*>Activity log<\/button>/);
    expect(html).toMatch(/<label[^>]*for="act-find"[^>]*>Search the activity log<\/label>/);
    expect(html).toMatch(/<input[^>]*id="act-find"[^>]*placeholder="Search events, orders, branches"[^>]*data-testid="act-find"/);
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"[^>]*data-testid="act-export"[^>]*>.*Export CSV<\/button>/);
    expect(text).toContain("Kept for 12 months, then deleted for good.");
  });

  it("offers filters for who, kind and date, each pressed where it stands, and counts what they keep", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } });
    const text = words(html);
    expect(text).toMatch(/Who Everyone Manut Nam Pim Ton Kit You/);
    expect(text).toMatch(/Kind All kinds Messages Money Posts Code Sign-ins Settings/);
    expect(text).toMatch(/Date Today 7 days 30 days Custom/);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="act-who-all"/);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="act-kind-all"/);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="act-range-7"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*data-testid="act-range-30"/);
    // twelve of the fourteen events fall in the last seven days, and no filter is on to clear
    expect(words(after(html, "act-count"))).toMatch(/^ *12 events in the last 7 days/);
    expect(html).not.toContain('data-testid="act-clear"');
  });

  it("groups the events by day, newest first, with the time, who, what, the kind, the item, who approved and how it ended", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } });
    const text = words(html);
    expect(text.indexOf("Today Sunday 22 November")).toBeLessThan(text.indexOf("Yesterday Saturday 21 November"));
    expect(text.indexOf("Yesterday Saturday 21 November")).toBeLessThan(text.indexOf("Friday 20 November"));
    expect(count(html, 'data-testid="act-row"')).toBe(12);
    expect(text).toContain("09:30");
    expect(text).toContain("Kit pushed 2 changes to the client portal branch Code kit/client-portal No approval needed Checked");
    expect(text).toContain("Nam sent 3 email replies about overdue invoices Messages Replies about overdue invoices You approved it Sent");
    expect(html).toMatch(/<span class="tag warn">Needs you<\/span>/);
    expect(html).toMatch(/<span class="tag ok">Posted<\/span>/);
    expect(html).toMatch(/<span class="tag">Changed<\/span>/);
    // the events before the seven days are not in the list
    expect(text).not.toContain("You added the Accounting portal sign-in to the vault");
    // each day groups its events inside a U6 surface card
    expect(html).toContain('class="u6-act-card"');
  });
});

describe("an event's details", () => {
  it("open on the first event until another is picked, saying who, when, what kind, the item, who approved, where and whether it can be undone", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } });
    const text = words(after(html, "act-details"));
    expect(html).toMatch(/<aside[^>]*id="act-detail"[^>]*aria-label="Event details"/);
    expect(text).toContain("Event details");
    expect(text).toContain("Kit Engineer");
    expect(text).toContain("Kit pushed 2 changes to the client portal branch");
    expect(text).toMatch(/When Today, Sunday 22 November at 09:30/);
    expect(text).toMatch(/Kind Code/);
    expect(text).toMatch(/Item kit\/client-portal/);
    expect(text).toMatch(/Approved No approval needed/);
    expect(text).toMatch(/Where GitHub, project studio-site/);
    expect(text).toMatch(/Can it be undone Yes\. The branch keeps every earlier version\./);
    expect(text).toContain("14 tests passed. Clients see nothing until you put the page live.");
    // an item that is not a job is not a link, so no button pretends it opens something
    expect(html).not.toContain('data-testid="act-open-job"');
  });

  it("marks the picked row, and opens a job when the event's item is one", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() }, pickedId: "e2" });
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="act-pick-e2"/);
    expect(html).toMatch(/aria-pressed="false"[^>]*data-testid="act-pick-e1"/);
    expect(words(after(html, "act-details"))).toContain("Nam Customer messages");
    expect(html).toMatch(/<button[^>]*data-testid="act-open-job"[^>]*>Open Replies about overdue invoices<\/button>/);
  });

  it("hides a customer's message, and says it stays out of exports unless chosen", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() }, pickedId: "e2" });
    const text = words(after(html, "act-details"));
    expect(text).toContain("Customer message text is hidden");
    expect(text).toContain("It stays out of exports unless you choose it.");
    expect(html).toMatch(/<button[^>]*data-testid="act-show"[^>]*>Show the message<\/button>/);
    // the words themselves are nowhere in the page, hidden or not
    expect(html).not.toContain("Hi Ploy, a gentle reminder that invoice 118 is now two weeks overdue");
  });

  it("shows the message once the owner asks, as it was sent, with a way to hide it again", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() }, pickedId: "e2", shown: new Set(["e2"]) });
    const text = words(after(html, "act-details"));
    expect(text).toContain("The message as sent");
    expect(html).toContain("Hi Ploy, a gentle reminder that invoice 118 is now two weeks overdue");
    expect(html).toMatch(/<button[^>]*data-testid="act-hide"[^>]*>Hide<\/button>/);
    expect(html).not.toContain('data-testid="act-show"');
    expect(text).not.toContain("Customer message text is hidden");
  });

  it("shows the shop's own post text as it is, with nothing to hide", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() }, pickedId: "e7" });
    expect(words(after(html, "act-details"))).toContain("Post text");
    expect(html).toContain("The spring portfolio is almost here");
    expect(html).not.toContain('data-testid="act-hide"');
    expect(html).not.toContain('data-testid="act-show"');
  });

  it("falls back to the first event listed when the picked one is no longer there", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() }, pickedId: "e13" });
    expect(words(after(html, "act-details"))).toContain("Kit pushed 2 changes");
  });
});

describe("the filters at work", () => {
  it("keep one person's events, and say how many", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } }, { who: "nam" });
    expect(count(html, 'data-testid="act-row"')).toBe(4);
    expect(words(after(html, "act-count"))).toMatch(/^ *4 events in the last 7 days/);
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="act-who-nam"/);
    expect(html).toMatch(/<button[^>]*data-testid="act-clear"[^>]*>Clear filters<\/button>/);
  });

  it("say one event, not one events, and name today and a custom range in words", async () => {
    const value = await demoLog();
    expect(words(after(draw({ load: { kind: "ready", value } }, { kind: "money" }), "act-count"))).toMatch(/^ *1 event in the last 7 days/);
    expect(words(after(draw({ load: { kind: "ready", value } }, { range: "today" }), "act-count"))).toMatch(/^ *6 events today/);
    expect(words(after(draw({ load: { kind: "ready", value } }, { range: "30" }), "act-count"))).toMatch(/^ *14 events in the last 30 days/);
    const custom = draw({ load: { kind: "ready", value } }, { range: "custom", from: "2026-11-16", to: "2026-11-19" });
    expect(words(after(custom, "act-count"))).toMatch(/^ *2 events from Nov 16 to Nov 19/);
    expect(custom).toMatch(/<input[^>]*id="act-from"[^>]*type="date"[^>]*value="2026-11-16"/);
    expect(custom).toMatch(/<input[^>]*id="act-to"[^>]*type="date"[^>]*value="2026-11-19"/);
    expect(draw({ load: { kind: "ready", value } })).not.toContain('id="act-from"');
  });

  it("search by words, and say nothing matches, in the canvas's words, with a way to clear", async () => {
    const value = await demoLog();
    const found = draw({ load: { kind: "ready", value } }, { query: "photo" });
    expect(found).toContain('value="photo"');
    expect(count(found, 'data-testid="act-row"')).toBe(1);
    const none = draw({ load: { kind: "ready", value } }, { who: "kit", kind: "post" });
    const text = words(none);
    expect(none).toContain('data-testid="act-none"');
    expect(text).toContain("Nothing matches these filters");
    expect(text).toContain("Try another person, kind or date, or clear the search.");
    expect(none).toMatch(/<button[^>]*data-testid="act-clear-empty"[^>]*>Clear filters<\/button>/);
    expect(none).not.toContain('data-testid="act-row"');
    expect(words(after(none, "act-count"))).toMatch(/^ *0 events in the last 7 days/);
  });
});

describe("Export to CSV", () => {
  it("stays closed until it is asked for", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } });
    expect(html).not.toContain('role="dialog"');
  });

  it("asks for a date range, what is included and whether to include customer message text, which is left out unless ticked", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } }, {}, { open: true });
    const text = words(after(html, "act-export-dialog"));
    expect(html).toMatch(/<div[^>]*role="dialog"[^>]*aria-labelledby="exp-title"[^>]*data-testid="act-export-dialog"/);
    expect(text).toContain("Export to CSV");
    expect(text).toContain("One row per event: the time, who did it, what happened, the item and who approved it.");
    expect(text).toMatch(/Date range Today 7 days 30 days Custom/);
    expect(text).toMatch(/What is included Messages Money Posts Code Sign-ins Settings/);
    expect(text).toContain("Include customer message text");
    expect(text).toContain("Left out unless you tick this. Every other detail of each event is included.");
    // the customer's text is not ticked, and every kind is
    expect(html).toMatch(/aria-checked="false"[^>]*data-testid="act-export-text"/);
    expect(count(html, 'aria-checked="true"')).toBe(6);
    expect(text).toMatch(/12 rows in the file/);
    expect(text).toContain("Cancel");
    expect(html).toMatch(/<button[^>]*data-testid="act-export-go"[^>]*>Download CSV<\/button>/);
  });

  it("shows a ticked customer text, a custom range's dates and a changed count", async () => {
    const value = await demoLog();
    const html = draw({ load: { kind: "ready", value } }, {}, { open: true, text: true, range: "custom", from: "2026-11-21", to: "2026-11-21", kinds: ["msg", "post"] });
    expect(html).toMatch(/aria-checked="true"[^>]*data-testid="act-export-text"/);
    expect(html).toMatch(/<input[^>]*id="exp-from"[^>]*type="date"[^>]*value="2026-11-21"/);
    expect(words(after(html, "act-export-dialog"))).toMatch(/2 rows in the file/);
  });

  it("asks for a kind when none is chosen, and does not let the file be made", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } }, {}, { open: true, kinds: [] });
    expect(words(after(html, "act-export-dialog"))).toContain("Choose at least one kind");
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="act-export-go"/);
  });

  it("says saving a file is not yet possible here, honestly, once Download CSV is pressed", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } }, {}, { open: true, note: "not_yet" });
    expect(html).toMatch(/role="status"[^>]*data-testid="act-export-notyet"|data-testid="act-export-notyet"[^>]*role="status"/);
    expect(words(html)).toContain("Not yet: this version cannot save a file here, so nothing was exported.");
  });

  it("says a save that failed saved nothing, and says it apart from the not-yet note", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } }, {}, { open: true, note: "failed" });
    expect(html).toContain('data-testid="act-export-failed"');
    expect(html).not.toContain('data-testid="act-export-notyet"');
    expect(words(html)).toContain("The file could not be saved, so nothing was exported. Try another folder.");
  });
});

describe("making the file", () => {
  const ctx = async (zone = computerZone() ?? "UTC") => {
    const { events } = await demoLog();
    return { events, zone, words: activityWords((who) => WHO[who]?.name ?? who, zone) };
  };

  it("names the file activity-YYYY-MM.csv for the month in the chosen time zone (item 360b)", () => {
    expect(csvName(NOW)).toBe("activity-2026-11.csv");
    expect(csvName(Date.UTC(2026, 11, 31, 17, 30), "Asia/Bangkok")).toBe("activity-2027-01.csv");
    expect(csvName(Date.UTC(2026, 11, 31, 17, 30), "UTC")).toBe("activity-2026-12.csv");
  });

  it("hands the saver the file with the customer's message left out, and asks nothing of it when no kind is chosen", async () => {
    // BOOT is a local Date, independent of the pinned fallback zone.
    const { events, zone, words } = await ctx(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const saved: { name: string; text: string }[] = [];
    const save = async (name: string, text: string) => {
      saved.push({ name, text });
      return "saved" as const;
    };
    expect(await downloadCsv(events, EXPORT_START, NOW, words, save, zone)).toBe("saved");
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("activity-2026-11.csv");
    expect(saved[0].text.split("\r\n")).toHaveLength(1 + 12);
    const clock = zone === "UTC" ? "Time" : `Time (${zone})`;
    expect(saved[0].text.startsWith(`Date,${clock},Time (UTC),Who,Kind,Event,Item,Approved,Status,Where,Can it be undone,Note,Text\r\n`)).toBe(true);
    // the demo's clock is this computer's, so its UTC cell is that moment in UTC (the unit test in activity.test.ts fixes the instants)
    expect(saved[0].text.split("\r\n")[1]).toMatch(/^2026-11-22,09:30,\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z,Kit,Code,/);
    expect(saved[0].text).not.toContain("Hi Ploy, a gentle reminder that invoice 118 is now two weeks overdue");
    expect(saved[0].text).toContain("The spring portfolio is almost here");
    expect(await downloadCsv(events, { ...EXPORT_START, kinds: [] }, NOW, words, save, zone)).toBe("nothing");
    expect(saved).toHaveLength(1);
  });

  it("distinguishes the clock from the full UTC timestamp when both use UTC", () => {
    expect(activityWords((who) => who, "UTC").header.slice(0, 3)).toEqual(["Date", "Time", "Time (UTC)"]);
  });

  it("clears the timeout when the saved zone arrives first", async () => {
    vi.useFakeTimers();
    try {
      const summary = { updatedAt: "2026-12-20T15:00:00Z", timeZone: "Asia/Tokyo" };
      expect(await readExportZone("pilot:a", async () => ({ shop: "pilot:a", summary }))).toBe("Asia/Tokyo");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves the workspace zone only when shop matches and Intl accepts it, falling back on error or timeout", async () => {
    const local = computerZone() ?? "UTC";
    const summary = { updatedAt: "2026-12-20T15:00:00Z", timeZone: "Asia/Tokyo" };
    expect(await readExportZone("pilot:a", async () => ({ shop: "pilot:a", summary }))).toBe("Asia/Tokyo");
    expect(await readExportZone("pilot:a", async () => ({ shop: "pilot:other", summary }))).toBe(local);
    expect(await readExportZone("pilot:a", async () => ({ shop: "pilot:a", summary: { ...summary, timeZone: "Not/A_Zone" } }))).toBe(local);
    expect(await readExportZone("pilot:a", async () => ({ shop: "pilot:a", summary: null }))).toBe(local);
    expect(await readExportZone("pilot:a", async () => Promise.reject(new Error("offline")))).toBe(local);
    expect(await readExportZone(null, async () => ({ shop: "pilot:a", summary }))).toBe(local);

    vi.useFakeTimers();
    try {
      const pending = readExportZone("pilot:a", () => new Promise(() => {}), 2_000);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await pending).toBe(local);
    } finally {
      vi.useRealTimers();
    }
  });

  it("includes the customer's message only when that export asks for it", async () => {
    const { events, words } = await ctx();
    let text = "";
    await downloadCsv(events, { ...EXPORT_START, text: true }, NOW, words, async (_name, body) => {
      text = body;
      return "saved";
    });
    expect(text).toContain("Hi Ploy, a gentle reminder that invoice 118 is now two weeks overdue");
  });

  it("saves through the host's save command, naming no path, and reads its answers", async () => {
    const sent: [string, string][] = [];
    const host = (answer: "saved" | "cancelled" | Error) => ({
      saveCsv: async (name: string, text: string) => {
        sent.push([name, text]);
        if (answer instanceof Error) throw answer;
        return answer;
      },
    });
    expect(await saveCsv("x.csv", "a,b", host("saved"))).toBe("saved");
    expect(sent).toEqual([["x.csv", "a,b"]]);
    expect(await saveCsv("x.csv", "a,b", host("cancelled"))).toBe("cancelled");
    expect(await saveCsv("x.csv", "a,b", host(new Error("write_failed: PermissionDenied")))).toBe("failed");
  });

  it("says not yet where the host has no save command (a plain browser, or a shell older than the item)", async () => {
    expect(await saveCsv("x.csv", "a,b", {})).toBe("not_yet");
  });

  it("through the mock host, the file is saved with the customer's text left out, and a cancel or a failed write is told apart", async () => {
    const { events, words } = await ctx();
    const g: MockGlobals = {};
    const host = new SessionMockHost(g);
    const save = (name: string, text: string) => saveCsv(name, text, host);
    expect(await downloadCsv(events, EXPORT_START, NOW, words, save)).toBe("saved");
    const call = g.__manutSessionCalls?.[0];
    expect(call?.name).toBe("activity-2026-11.csv");
    expect(call?.data).not.toContain("ขออภัยที่พัสดุล่าช้านะคะ");
    g.__manutSaveCsv = "cancelled";
    expect(await downloadCsv(events, EXPORT_START, NOW, words, save)).toBe("cancelled");
    g.__manutSaveCsv = "write_failed";
    expect(await downloadCsv(events, EXPORT_START, NOW, words, save)).toBe("failed");
  });
});

// Item 360: a failed action is a line of the log in red words, an action nobody can confirm is a line in amber that is neither
// failed nor done, and the export says each in the same words and heads its UTC column (flows/more.md, Activity).
describe("failures in the log (item 360)", () => {
  const line = (over: Partial<ActivityEvent> = {}): ActivityEvent => ({
    id: "x",
    at: BOOT - 600,
    who: "nam",
    kind: "msg",
    title: "Nam’s reply on LINE did not go out",
    item: "Reply to Khun Nok",
    job: "task-1",
    approval: "You approved it",
    status: "sent",
    where: "LINE Official Account",
    undo: "",
    note: "",
    text: null,
    ...over,
  });
  const log = (...events: ActivityEvent[]): Ready => ({ kind: "ready", value: { events, keptMonths: null } });

  it("draws a failed line in red words, one nobody can confirm in amber, and what went out in green", () => {
    const html = draw({ load: log(line({ id: "a", status: "sent" }), line({ id: "b", status: "failed", at: BOOT - 500 }), line({ id: "c", status: "unconfirmed", at: BOOT - 400 })) });
    expect(count(html, 'data-testid="act-row"')).toBe(3);
    // the words are the app's, in the owner's language, never the runtime's own word for the status
    expect(html).toMatch(/<span class="tag err">Failed<\/span>/);
    expect(html).toMatch(/<span class="tag warn">Not confirmed<\/span>/);
    expect(html).toMatch(/<span class="tag ok">Sent<\/span>/);
    expect(html).not.toContain(">failed<");
    expect(html).not.toContain(">unconfirmed<");
    // red is for failed alone: an outcome nobody can confirm is never drawn as a failure, and never as done
    expect(html).not.toMatch(/<span class="tag err">Not confirmed<\/span>/);
    expect(html).not.toMatch(/<span class="tag ok">Not confirmed<\/span>/);
  });

  it("shows a failed line's tag, who allowed it and its undo in the details", () => {
    const html = draw({ load: log(line({ id: "b", status: "failed", approval: "Allowance: you said this may go out without asking", undo: "Nothing to undo. It did not go out." })), pickedId: "b" });
    const details = after(html, "act-details");
    expect(details).toMatch(/<span class="tag err">Failed<\/span>/);
    expect(words(details)).toContain("Allowance: you said this may go out without asking");
    expect(words(details)).toContain("Nothing to undo. It did not go out.");
  });

  it("does not call a message that did not go out 'as sent'", () => {
    const text = { body: "Your order ships tomorrow morning.", private: true };
    const details = (status: ActivityEvent["status"]) => words(after(draw({ load: log(line({ id: "a", status, text })), pickedId: "a", shown: new Set(["a"]) }), "act-details"));
    expect(details("sent")).toContain("The message as sent");
    for (const status of ["failed", "unconfirmed", "needs_you"] as const) {
      expect(details(status), status).not.toContain("as sent");
      expect(details(status), status).toContain("The message");
      expect(details(status), status).toContain("Your order ships tomorrow morning.");
    }
  });

  it("says each status in the export in the same words, and heads the zone and UTC columns in every language", () => {
    setLang("en");
    const w = activityWords((who) => who, "Asia/Bangkok");
    expect([w.status("failed"), w.status("unconfirmed"), w.status("sent")]).toEqual(["Failed", "Not confirmed", "Sent"]);
    expect(w.header.slice(0, 4)).toEqual(["Date", "Time (Asia/Bangkok)", "Time (UTC)", "Who"]);
    expect(w.header).toHaveLength(13);
    for (const lang of ["en", "ja", "ko", "zh"] as const) {
      setLang(lang);
      // UTC is the one word the same everywhere, and the column must still be told from the zoned Time column beside it
      const header = activityWords((who) => who, "Asia/Bangkok").header;
      expect(header[1], lang).toContain("Asia/Bangkok");
      expect(header[2], lang).toContain("UTC");
      expect(header[2], lang).not.toBe(header[1]);
      expect(activityWords((who) => who, "Asia/Bangkok").status("failed").trim(), lang).not.toBe("");
      expect(activityWords((who) => who, "Asia/Bangkok").status("unconfirmed").trim(), lang).not.toBe("");
    }
  });
});

describe("how long the log keeps an event", () => {
  it("says the span the runtime keeps, and claims none when it keeps no fixed one (the connected runtime's tasks)", async () => {
    const log = await demoLog();
    expect(words(draw({ load: { kind: "ready", value: log } }))).toContain(`Kept for ${log.keptMonths} months, then deleted for good.`);
    const html = draw({ load: { kind: "ready", value: { ...log, keptMonths: null } } });
    expect(words(html)).not.toContain("Kept for");
    expect(words(html)).not.toContain("deleted for good");
  });
});

describe("the Date filter (item 307)", () => {
  it("keeps the label and its chips in one group, so a narrow window moves them together", async () => {
    const html = draw({ load: { kind: "ready", value: await demoLog() } });
    expect(html).toMatch(/<div class="datel-group"><span class="lab datel" id="act-date-l">Date<\/span><div role="group" aria-labelledby="act-date-l" class="fgroup">/);
  });
});

describe("Downloaded confirmation after CSV save (item 237v)", () => {
  it("keeps a polite status live region mounted before save and announces Downloaded once saved", async () => {
    const log = await demoLog();
    const before = draw({ load: { kind: "ready", value: log } });
    expect(before).toMatch(/<p class="vh" role="status" aria-live="polite" data-testid="act-export-saved"><\/p>/);

    const afterSave = draw({
      load: { kind: "ready", value: log },
      exporting: { ...EXPORT_START, saved: true },
    });
    expect(afterSave).toMatch(/<p class="act-saved" role="status" aria-live="polite" data-testid="act-export-saved">Downloaded<\/p>/);
    // Never claim a fixed Downloads folder or unverified filename because the person picks both in the save dialog.
    expect(words(afterSave)).not.toContain("Downloads folder");
    expect(words(afterSave)).not.toContain("in your Downloads");
  });

  it("announces Downloaded in every language the app supports", async () => {
    const log = await demoLog();
    for (const [lang, expected] of [
      ["en", "Downloaded"],
      ["ja", "ダウンロードしました"],
      ["ko", "다운로드됨"],
      ["zh", "已下载"],
    ] as const) {
      setLang(lang);
      const html = renderToString(
        <ActivityView
          load={{ kind: "ready", value: log }}
          nowMs={NOW}
          filters={NO_FILTERS}
          onFilter={() => {}}
          people={[]}
          face={() => null}
          person={(w) => ({ name: w, role: "" })}
          pickedId={null}
          onPick={() => {}}
          shown={new Set()}
          onShow={() => {}}
          onHide={() => {}}
          exporting={{ ...EXPORT_START, saved: true }}
          onExport={() => {}}
          onDownload={() => {}}
          onBack={() => {}}
          onOpenJob={() => {}}
        />,
      );
      expect(words(html), lang).toContain(expected);
    }
    setLang("en");
  });
});
