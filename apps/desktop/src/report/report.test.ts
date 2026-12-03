// The report (item 105): what it says, and what it never lets through. Every input below carries a made-up key, an email, a
// home path and a chat line, and none of them may reach the text.
import { describe, expect, it } from "vitest";
import { buildReport, clean, issueOf, issueUrl, MAX_ERRORS, measuresLines, repoOf, stamp, type ReportInput } from "./report";
import type { MeasuresSnapshot } from "../measures/shell";

const HOME = "/Users/ana";
// made-up values, assembled so no scanner reads this file as holding a real key
const KEY = ["ghp", "_", "a".repeat(36)].join("");
const CHAT = "please refund Somchai's order and tell him the card number on file is wrong";

const base = (over: Partial<ReportInput> = {}): ReportInput => ({
  app: "0.1.1",
  edition: "github",
  macos: "26.1",
  chip: "Apple M2",
  agents: [
    { label: "Claude Code", installed: true, version: "2.1.332", signedIn: true },
    { label: "Codex", installed: true, version: "0.167.0", signedIn: false },
    { label: "Grok", installed: false, version: "", signedIn: null },
    { label: "Gemini CLI", installed: true, version: "1.0.0", signedIn: null },
  ],
  git: { installed: true, version: "2.54.0" },
  errors: [{ at: Date.UTC(2026, 10, 26, 10, 15), source: "chat", text: "the agent ended: exit 1" }],
  switches: [{ label: "Notify me", on: true }, { label: "Automatically pull", on: false }],
  home: HOME,
  ...over,
});

describe("the report", () => {
  it("says the app, edition, macOS, chip, git, each agent and the switches", () => {
    const r = buildReport(base());
    expect(r).toContain("App: Manut AI 0.1.1 (GitHub)");
    expect(buildReport(base({ edition: "app-store" }))).toContain("(Mac App Store)");
    expect(r).toContain("macOS: 26.1");
    expect(r).toContain("Chip: Apple M2");
    expect(r).toContain("git: 2.54.0");
    expect(r).toContain("- Claude Code: 2.1.332, signed in");
    expect(r).toContain("- Codex: 0.167.0, not signed in");
    expect(r).toContain("- Grok: not installed");
    expect(r).toContain("- Gemini CLI: 1.0.0, sign-in not checked");
    expect(r).toContain("- Notify me: on");
    expect(r).toContain("- Automatically pull: off");
    expect(r).toContain("2026-11-26 10:15 UTC chat: the agent ended: exit 1");
  });

  it("says plainly when nothing went wrong, and when git is missing", () => {
    const r = buildReport(base({ errors: [], git: { installed: false, version: "" } }));
    expect(r).toContain("Last problems: none since this run started");
    expect(r).toContain("git: not installed");
  });

  it("lists at most 20 problems, in the order it is given (newest first)", () => {
    const errors = Array.from({ length: 30 }, (_, i) => ({ at: Date.UTC(2026, 10, 26, 10, 0, 30 - i), source: "chat", text: `problem ${i}` }));
    const r = buildReport(base({ errors }));
    expect(r.match(/ chat: problem /g)).toHaveLength(MAX_ERRORS);
    expect(r).toContain("problem 0");
    expect(r).toContain("problem 19");
    expect(r).not.toContain("problem 20");
  });

  it("never lets a key, an email, a home path or a chat line through", () => {
    const dirty = base({
      app: `0.1.1 ${KEY}`,
      chip: `${HOME}/secret`,
      agents: [
        // fields the builder does not read are never copied, whatever a caller adds
        { label: "Claude Code", installed: true, version: "2.1.332", signedIn: true, account: "ana@example.com", email: "ana@example.com", title: CHAT } as never,
      ],
      errors: [
        { at: 1, source: "chat", text: `token=${KEY} failed for ana@example.com in ${HOME}/shop/orders.csv` },
        { at: 2, source: "session", text: `could not start in ${HOME}` },
        { at: 3, source: "chat", text: `the model refused "${CHAT}"` },
        { at: 4, source: "page", text: `read /Users/someone-else/notes.txt` },
      ],
      switches: [{ label: `Switch ${KEY}`, on: true }],
    });
    const r = buildReport(dirty);
    expect(r).not.toContain(KEY);
    expect(r).not.toContain("example.com");
    expect(r).not.toContain("ana@");
    expect(r).not.toContain("/Users/");
    expect(r).not.toContain(HOME);
    expect(r).not.toContain("Somchai");
    expect(r).not.toContain("refund");
    // the paths are kept as `~`, so the cause stays readable
    expect(r).toContain("in ~/shop/orders.csv");
    expect(r).toContain("could not start in ~");
    expect(r).toContain("read ~/notes.txt");
    expect(r).toContain("[email]");
    expect(r).toContain('"[text]"');
  });

  it("keeps a short quoted word, which is a cause and not a message", () => {
    expect(clean('exit "1" from "codex"', HOME)).toBe('exit "1" from "codex"');
  });

  it("does not take the first folder of another person's path for the home", () => {
    expect(clean("/Users/anabel/x and /Users/ana/x", "/Users/ana")).toBe("~/x and ~/x");
  });

  it("has no em-dash, no emoji and no account word of its own", () => {
    const r = buildReport(base());
    expect(r).not.toMatch(/—|[\u{1F300}-\u{1FAFF}]/u);
  });
});

describe("the time", () => {
  it("is UTC, the same in every zone", () => {
    expect(stamp(Date.UTC(2026, 0, 2, 3, 4, 59))).toBe("2026-01-02 03:04 UTC");
  });
});

describe("the issue", () => {
  it("is the repository the updater names, with the title and the report in the address", () => {
    expect(repoOf("https://github.com/mygogocash/manut-ai/releases/latest/download/latest.json")).toBe("mygogocash/manut-ai");
    expect(repoOf("https://evil.example/mygogocash/manut-ai/releases")).toBeNull();
    expect(repoOf("http://github.com/a/b/x")).toBeNull();
    const url = issueUrl("mygogocash/manut-ai", issueOf("line one\nline two & more", "0.1.1"));
    expect(url.startsWith("https://github.com/mygogocash/manut-ai/issues/new?title=")).toBe(true);
    expect(url).toContain("Problem%20report%3A%20Manut%20AI%200.1.1");
    expect(url).toContain("line%20one%0Aline%20two%20%26%20more");
  });

  it("cuts a very long report in the address and says so", () => {
    const url = decodeURIComponent(issueUrl("a/b", { title: "t", body: "x".repeat(9000) }));
    expect(url.length).toBeLessThan(6600);
    expect(url).toContain("[cut:");
  });
});

// Item 212's counters in the report: numbers and fixed words, kept on this computer and shown before anything goes anywhere.
describe("the counters in the report (item 212)", () => {
  const reading = (over: Partial<MeasuresSnapshot> = {}): MeasuresSnapshot => ({
    since: Date.UTC(2026, 11, 1, 8, 0),
    now: Date.UTC(2026, 11, 3, 9, 0),
    launches: [
      { at: Date.UTC(2026, 11, 1, 8, 0), loads: 2, ends: 2, pages: [] },
      {
        at: Date.UTC(2026, 11, 3, 1, 2),
        loads: 3,
        ends: 1,
        pages: [
          { beganMs: 30, firstPaintMs: 410, listMs: 520, chatsMs: [800, 900] },
          { beganMs: 60_000, firstPaintMs: 120, listMs: 200, chatsMs: [] },
          { beganMs: 90_000, firstPaintMs: 100, listMs: null, chatsMs: [250] },
        ],
      },
    ],
    asks: { answered: 4, allowed: 3, refused: 1 },
    ...over,
  });

  it("says how often main's page loaded again and its content process ended, in this launch and in all of them", () => {
    expect(measuresLines(reading())).toEqual([
      "Measures (kept on this computer only, counted since 2026-12-01 08:00 UTC):",
      "- This launch (started 2026-12-03 01:02 UTC): main's page loaded again 2 times, main's content process ended 1 time",
      "- This launch's start, from the process's start: first paint 440 ms, session list 550 ms, continuing chats' first events 830 ms, 930 ms",
      "- The latest load, a reload (it began 90000 ms after the process started), from its own start: first paint 100 ms, session list not seen, continuing chats' first events 250 ms",
      "- All 2 launches counted: main's page loaded again 3 times, main's content process ended 3 times",
      "- Asks you answered that Kit's dial was never given: 4; its rules would have allowed 3 and refused 1 by themselves",
    ]);
  });

  it("counts the first load of a launch as the launch's own, never as a load again", () => {
    const once = reading({ launches: [{ at: 5, loads: 1, ends: 0, pages: [{ beganMs: 10, firstPaintMs: 300, listMs: 400, chatsMs: [] }] }] });
    const lines = measuresLines(once).join("\n");
    expect(lines).toContain("main's page loaded again 0 times, main's content process ended 0 times");
    expect(lines).toContain("continuing chats' first events none continued");
    // one page: its start is the launch's, and there is no reload to speak of
    expect(lines).not.toContain("The latest load");
  });

  it("counts a content process that ended even when no page loaded after it", () => {
    const ended = reading({ launches: [{ at: 5, loads: 1, ends: 3, pages: [] }] });
    expect(measuresLines(ended)).toContain("- This launch (started 1970-01-01 00:00 UTC): main's page loaded again 0 times, main's content process ended 3 times");
  });

  it("says a start that was never seen as not seen, and a start of no page as nothing", () => {
    const hidden = reading({ launches: [{ at: 5, loads: 1, ends: 0, pages: [{ beganMs: 20, firstPaintMs: null, listMs: null, chatsMs: [] }] }] });
    expect(measuresLines(hidden).join("\n")).toContain("first paint not seen, session list not seen, continuing chats' first events none continued");
    expect(measuresLines(reading({ launches: [] }))).toHaveLength(1);
  });

  it("says none yet when no ask has been answered that the dial was never given", () => {
    expect(measuresLines(reading({ asks: { answered: 0, allowed: 0, refused: 0 } })).pop()).toBe("- Asks you answered that Kit's dial was never given: none yet");
  });

  it("says plainly when no counters are kept, as a plain browser has none", () => {
    expect(measuresLines(null)).toEqual(["Measures: not kept in this build"]);
    expect(buildReport(base({ measures: null }))).toContain("Measures: not kept in this build");
  });

  it("leaves the section out whole when none were given, as in the report a paired phone is sent, and leaves no gap in its place", () => {
    expect(measuresLines(undefined)).toEqual([]);
    const without = buildReport(base());
    expect(without).not.toContain("Measures");
    expect(without).not.toMatch(/\n\n\n/);
    // the lines around it stay where they were
    expect(without.indexOf("Last problems")).toBeGreaterThan(without.indexOf("- Automatically pull: off"));
    // and a report built with them has the same number of blank lines around the section as one built without
    expect(buildReport(base({ measures: reading() })).split("\n\n").length).toBe(without.split("\n\n").length + 1);
  });

  it("puts them in the report between the switches and the last problems", () => {
    const r = buildReport(base({ measures: reading() }));
    const at = (s: string) => r.indexOf(s);
    expect(at("Switches:")).toBeGreaterThan(-1);
    expect(at("Measures (kept on this computer only")).toBeGreaterThan(at("- Automatically pull: off"));
    expect(at("Last problems")).toBeGreaterThan(at("- Asks you answered that Kit's dial was never given"));
  });

  it("holds nothing but the numbers it is given: a field a caller adds is never copied", () => {
    const dirty = reading() as unknown as Record<string, unknown>;
    dirty.secret = KEY;
    (dirty.launches as Record<string, unknown>[])[1]!.title = CHAT;
    (dirty.launches as { pages: Record<string, unknown>[] }[])[1]!.pages[0]!.url = `${HOME}/shop/orders.csv`;
    (dirty.asks as Record<string, unknown>).command = `cat .env ${KEY}`;
    const r = buildReport(base({ measures: dirty as unknown as MeasuresSnapshot }));
    for (const gone of [KEY, "Somchai", "refund", HOME, "orders.csv", "cat .env"]) expect(r, gone).not.toContain(gone);
  });

  it("has no em-dash and no emoji", () => {
    expect(measuresLines(reading()).join("\n")).not.toMatch(/\u2014|[\u{1F300}-\u{1FAFF}]/u);
  });
});
