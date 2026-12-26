// The palette adds no power of its own. This file holds the registry to that: no action that settles an ask, and every
// action it lists is something the app already offers somewhere else.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { KEY_ACTIONS, resetKeys, setKeys } from "../app/keys";
import { ACTIONS, doRows, goRows, type PaletteCtx } from "./registry";
import { buildGroups, CHAT_LIMIT, flat } from "./groups";
import type { Places } from "./places";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}
const isTest = (p: string) => /\.test\.tsx?$/.test(p);
const code = files(src).filter((p) => /\.tsx?$/.test(p));
const appSource = code.filter((p) => !isTest(p) && !p.startsWith(here)).map((p) => readFileSync(p, "utf8")).join("\n");

const calls: string[] = [];
const spy = (name: string) => (...a: unknown[]) => void calls.push(`${name}(${a.join(",")})`);

function ctx(over: Partial<PaletteCtx> = {}, places: Places = {}): PaletteCtx {
  return {
    lang: "en",
    bots: [
      { name: "buddy", displayName: "Manut" },
      { name: "nam", displayName: "Nam" },
    ],
    buddy: { name: "buddy", displayName: "Manut" },
    people: false,
    places,
    openPage: spy("openPage"),
    openHistory: spy("openHistory"),
    openSettings: spy("openSettings"),
    newThread: spy("newThread"),
    setLanguage: spy("setLanguage"),
    openNewSessionMenu: spy("openNewSessionMenu"),
    openKeySheet: spy("openKeySheet"),
    openLaneSwitcher: spy("openLaneSwitcher"),
    toggleSide: spy("toggleSide"),
    workflows: [],
    runWorkflow: spy("runWorkflow"),
    ...over,
  };
}

/** Every place at once, each press recorded. */
const everyPlace = (): Places => ({
  box: { micLive: () => false, modeLive: () => false, spoken: () => "Thai", toggleMic: spy("toggleMic"), toggleMode: spy("toggleMode") },
  lane: { newLane: spy("newLane") },
  pause: { ask: spy("pauseAsk") },
  runtime: { mode: "practice", set: spy("setRuntime") },
});

beforeEach(() => {
  calls.length = 0;
  setLang("en");
});

describe("the registry holds no action that settles an ask or does anything that costs", () => {
  const forbidden = /approve|allow|deny|decline|reject|answer|settle|send|submit|remove|delete|discard|pay|buy|publish|post|resume|restart|kill|stop-run|interrupt/i;

  it("names no such action, by id or by row", () => {
    for (const a of ACTIONS) expect(a.id, a.id).not.toMatch(forbidden);
    for (const r of doRows(ctx({}, everyPlace()))) expect(r.id, r.id).not.toMatch(forbidden);
  });

  it("never reaches the code that settles an ask, sends, removes or pays", () => {
    const own = files(here).filter((p) => /\.tsx?$/.test(p) && !isTest(p));
    expect(own.length).toBeGreaterThan(4);
    const text = own.map((p) => readFileSync(p, "utf8")).join("\n");
    // the one ask path (settleApproval), the answer to a question, a chat's send, a removal and the pause's own
    // confirm and resume: the palette may open the Pause question, never press its buttons
    for (const bad of [/settleApproval/, /resolveAsk/, /chat\/cards/, /threadSend/, /\.send\(/, /removeBot/, /teamPause/, /teamResume/, /onPause\b/, /onResume\b/, /approval-core/]) {
      expect(text, String(bad)).not.toMatch(bad);
    }
  });

  it("offers the Pause question, which asks, and not the pause itself", () => {
    const rows = doRows(ctx({}, everyPlace()));
    const pause = rows.find((r) => r.id === "do:pause-question");
    expect(pause).toBeDefined();
    pause!.run();
    expect(calls).toEqual(["pauseAsk()"]);
  });
});

describe("every action it lists is reachable elsewhere in the app", () => {
  it("has a place in the app's own files for each definition", () => {
    for (const a of ACTIONS) {
      const found = a.elsewhere.includes("(") ? appSource.includes(a.elsewhere) : new RegExp(`test[iI]d=["'{\`]+${a.elsewhere}["'\`}]`).test(appSource);
      expect(found, `${a.id} names "${a.elsewhere}"`).toBe(true);
    }
  });

  it("has unique ids", () => {
    const ids = ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("goes to pages the app has: each menu row's page and each Settings page", () => {
    const rows = goRows(ctx({ people: true }));
    for (const r of rows) r.run();
    const pages = calls.filter((c) => c.startsWith("openPage")).sort();
    expect(pages).toEqual(["openPage(artifacts)", "openPage(code)", "openPage(customize)", "openPage(history)", "openPage(home)", "openPage(needs)", "openPage(team)"]);
    const settings = calls.filter((c) => c.startsWith("openSettings"));
    expect(settings).toEqual([
      "openSettings(general)", "openSettings(bots)", "openSettings(bot:buddy)", "openSettings(bot:nam)", "openSettings(people)", "openSettings(appearance)", "openSettings(shortcuts)", "openSettings(ai)", "openSettings(voice)", "openSettings(updates)", "openSettings(answers)", "openSettings(sharing)", "openSettings(remote)", "openSettings(machines)",
      "openSettings(terminal)", "openSettings(code)", "openSettings(providers)", "openSettings(computer)", "openSettings(worktrees)", "openSettings(source)", "openSettings(artifacts)", "openSettings(mcp)", "openSettings(workflows)", "openSettings(developer)", "openSettings(report)",
    ]);
  });

  it("names what the team made Library, as the menu does, and finds it by the name it had and by its page's own title (item 381b)", () => {
    const row = goRows(ctx({})).find((r) => r.id === "go:artifacts")!;
    expect(row).toMatchObject({ label: "Library", icon: "folder", keywords: ["Artifacts", "What your team made"] });
    row.run();
    expect(calls.at(-1)).toBe("openPage(artifacts)");
  });

  it("lists Settings › People only where Settings does", () => {
    expect(goRows(ctx({ people: false })).some((r) => r.id === "go:settings:people")).toBe(false);
    expect(goRows(ctx({ people: true })).some((r) => r.id === "go:settings:people")).toBe(true);
  });

  it("lists Settings › Permission only where Settings does, for a shop the person owns, after People (item 232)", () => {
    expect(goRows(ctx({ people: true })).some((r) => r.id === "go:settings:consent")).toBe(false);
    expect(goRows(ctx({ people: true, consent: false })).some((r) => r.id === "go:settings:consent")).toBe(false);
    const rows = goRows(ctx({ people: true, consent: true }));
    const ids = rows.map((r) => r.id);
    expect(ids.indexOf("go:settings:consent")).toBe(ids.indexOf("go:settings:people") + 1);
    const row = rows.find((r) => r.id === "go:settings:consent")!;
    expect(row).toMatchObject({ label: "Settings › Permission", icon: "shield-check" });
    row.run();
    expect(calls.at(-1)).toBe("openSettings(consent)");
  });
});

describe("an action that needs a place that is not open is not listed", () => {
  it("lists only what no place is needed for when none is open", () => {
    const ids = doRows(ctx()).map((r) => r.id);
    expect(ids).toContain("do:new-chat");
    expect(ids).toContain("do:new-session");
    for (const gone of ["do:new-lane", "do:microphone", "do:voice-mode", "do:pause-question"]) expect(ids, gone).not.toContain(gone);
    expect(ids.some((i) => i.startsWith("do:runtime"))).toBe(false);
  });

  it("lists each once its place is open, and presses the button's own function", () => {
    const rows = doRows(ctx({}, everyPlace()));
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of ["do:new-lane", "do:microphone", "do:voice-mode", "do:pause-question", "do:runtime:connected"]) byId.get(id)!.run();
    expect(calls).toEqual(["newLane()", "toggleMic()", "toggleMode()", "pauseAsk()", "setRuntime(connected)"]);
  });

  it("offers Open in its own window for the lane in view only while the switch lets it, with the key the person set (item 163n)", () => {
    expect(doRows(ctx()).map((r) => r.id)).not.toContain("do:lane-window");
    expect(doRows(ctx({ laneWindow: null })).map((r) => r.id)).not.toContain("do:lane-window");
    const row = doRows(ctx({ laneWindow: { open: spy("openWindow") } })).find((r) => r.id === "do:lane-window")!;
    expect(row.label).toBe("Open in its own window");
    // the key is the person's own: none by default, so no new default key collides with a lane's (docs/second-window.md)
    expect(row.keyAction).toBe("open-window");
    row.run();
    expect(calls).toContain("openWindow()");
  });

  it("offers Return for a lane open in its own window only while there is one, and presses the same call as its More menu's (item 163g)", () => {
    expect(doRows(ctx()).map((r) => r.id)).not.toContain("do:lane-return");
    expect(doRows(ctx({ laneAway: null })).map((r) => r.id)).not.toContain("do:lane-return");
    const rows = doRows(ctx({ laneAway: { back: spy("back") } }));
    const row = rows.find((r) => r.id === "do:lane-return")!;
    expect(row.label).toBe("Bring this lane back to this window");
    expect(row.icon).toBeTruthy();
    // it offers no key of its own: no new default key collides with a lane's (docs/second-window.md)
    expect(row.keyAction).toBeUndefined();
    row.run();
    expect(calls).toEqual(["back()"]);
  });

  it("draws Open in <editor> by the editor's own logo, every other row by an icon of the set (item 122)", () => {
    const rows = doRows(ctx({ editor: { id: "zed", label: "Zed" } }, { ...everyPlace(), editorProject: { open: spy("editorProject") }, editorSession: { open: spy("editorSession") } }));
    const marked = rows.filter((r) => r.mark);
    expect(marked.map((r) => [r.id, r.mark])).toEqual([
      ["do:open-editor:project", { id: "zed", title: "Zed" }],
      ["do:open-editor:session", { id: "zed", title: "Zed" }],
    ]);
    for (const r of rows) expect(r.icon, r.id).toBeTruthy();
  });

  it("names the microphone and voice mode by their state, as their buttons do", () => {
    const on = everyPlace();
    on.box = { ...on.box!, micLive: () => true, modeLive: () => true };
    const labels = doRows(ctx({}, on)).map((r) => r.label);
    expect(labels).toContain("Stop listening (Esc)");
    expect(labels).toContain("Stop voice mode (Esc)");
    expect(doRows(ctx({}, everyPlace())).map((r) => r.label)).toContain("Speak your message (Thai)");
  });

  it("offers the other runtime and the other languages only", () => {
    const places = everyPlace();
    expect(doRows(ctx({}, places)).map((r) => r.id)).toContain("do:runtime:connected");
    places.runtime = { mode: "connected", set: spy("setRuntime") };
    expect(doRows(ctx({}, places)).map((r) => r.id)).toContain("do:runtime:practice");
    expect(doRows(ctx()).filter((r) => r.id.startsWith("do:language:")).map((r) => r.id)).toEqual(LANGS.filter((l) => l !== "en").map((l) => `do:language:${l}`));
  });

  it("offers Run workflow for each workflow Settings › Workflows offers Run now for, and presses that Run now", () => {
    expect(doRows(ctx()).some((r) => r.id.startsWith("do:workflow:"))).toBe(false);
    const rows = doRows(ctx({ workflows: [{ file: "nightly.json", name: "Nightly tests" }, { file: "weekly.json", name: "Weekly tidy" }] })).filter((r) => r.id.startsWith("do:workflow:"));
    expect(rows.map((r) => r.label)).toEqual(["Run workflow: Nightly tests", "Run workflow: Weekly tidy"]);
    rows[1].run();
    expect(calls).toEqual(["runWorkflow(weekly.json)"]);
  });

  it("offers no new chat when Buddy cannot be reached", () => {
    expect(doRows(ctx({ buddy: null })).map((r) => r.id)).not.toContain("do:new-chat");
    const row = doRows(ctx()).find((r) => r.id === "do:new-chat")!;
    expect(row.label).toBe("New chat with Manut");
    row.run();
    expect(calls).toEqual(["newThread(buddy)"]);
  });

  it("offers Make with Kit as a new chat with Kit, and nothing while Kit cannot be reached (item 237l)", () => {
    expect(doRows(ctx()).map((r) => r.id)).not.toContain("do:new-chat-kit");
    expect(doRows(ctx({ kit: null })).map((r) => r.id)).not.toContain("do:new-chat-kit");
    const row = doRows(ctx({ kit: { name: "kit", displayName: "Kit" } })).find((r) => r.id === "do:new-chat-kit")!;
    expect(row.label).toBe("Make with Kit");
    row.run();
    expect(calls).toEqual(["newThread(kit)"]);
  });

  it("offers Add a member only where the page has an Add, and it opens that page's dialog (item 237l)", () => {
    expect(doRows(ctx()).map((r) => r.id)).not.toContain("do:add-member");
    const row = doRows(ctx({ addMember: spy("addMember") })).find((r) => r.id === "do:add-member")!;
    expect(row.label).toBe("Add a member");
    row.run();
    // one call to the page's own opener: the palette adds nobody
    expect(calls).toEqual(["addMember()"]);
  });
});

describe("a row shows the key of its action (item 167d)", () => {
  it("offers the switcher by name when lanes exist, even without a default key", () => {
    const lanes = { codeMode: false, current: null, rows: [{ id: "s1", title: "Checkout", branch: null, status: "working", notLooked: false }] as never, open: spy("openLane") };
    const row = flat(buildGroups(ctx({ lanes }), "Switch lanes", [])).find((r) => r.id === "do:lane-switcher");
    expect(row).toMatchObject({ label: "Switch lanes", keyAction: "lane-switcher" });
    row!.run();
    expect(calls).toEqual(["openLaneSwitcher()"]);
    expect(doRows(ctx({ lanes: { ...lanes, rows: [] } })).some((r) => r.id === "do:lane-switcher")).toBe(false);
  });
  it("names the action only for the rows whose action is that key's: New session, Settings, the side menu and the key sheet", () => {
    const rows = [...goRows(ctx({ people: true })), ...doRows(ctx({}, everyPlace()))];
    const keyed = rows.filter((r) => r.keyAction).map((r) => [r.id, r.keyAction]);
    expect(keyed).toEqual([
      ["go:settings:general", "settings"],
      ["do:new-session", "new-session"],
      ["do:side-menu", "sidebar"],
      ["do:key-sheet", "key-sheet"],
    ]);
    // each names an action keys.ts registers, so Settings' list and the sheet hold the key the row shows
    for (const [, a] of keyed) expect(KEY_ACTIONS).toContain(a);
  });

  it("opens the key sheet and switches the side menu: what Settings' button and the menu's Hide press", () => {
    const rows = new Map(doRows(ctx()).map((r) => [r.id, r]));
    rows.get("do:key-sheet")!.run();
    rows.get("do:side-menu")!.run();
    expect(calls).toEqual(["openKeySheet()", "toggleSide()"]);
    expect(rows.get("do:key-sheet")!.label).toBe("Show every shortcut");
    expect(rows.get("do:side-menu")!.label).toBe("Show or hide the side menu");
    expect(rows.get("do:key-sheet")!.icon).toBe("keyboard");
  });

  it("finds them by the words shown", () => {
    const found = (q: string) => flat(buildGroups(ctx(), q, [])).map((r) => r.id);
    expect(found("every shortcut")).toContain("do:key-sheet");
    expect(found("side menu")).toContain("do:side-menu");
  });
});

describe("the pane's Diff, Preview and Tests from the palette (item 249)", () => {
  const lanes = (current: string | null) => ({ codeMode: true, current, rows: [{ id: "s1", title: "Shop checkout", branch: { name: "kit/qr" }, status: "working", notLooked: false }] as never, open: spy("openLane") });
  const looks = (c: PaletteCtx) => doRows(c).filter((r) => r.id.startsWith("do:lane-pane:"));

  it("lists the three looks, in the pane's order, only while the lane in view has its pane in this window", () => {
    expect(looks(ctx())).toEqual([]);
    expect(looks(ctx({ lanePane: null }))).toEqual([]);
    expect(looks(ctx({ lanePane: { show: spy("show") } })).map((r) => [r.id, r.label])).toEqual([
      ["do:lane-pane:diff", "Show the Diff"],
      ["do:lane-pane:preview", "Show the Preview"],
      ["do:lane-pane:tests", "Show the Tests"],
    ]);
  });

  it("presses the chip's own function for each look, and shows the key the person set for that chip", () => {
    const rows = looks(ctx({ lanePane: { show: spy("show") } }));
    for (const r of rows) r.run();
    expect(calls).toEqual(["show(diff)", "show(preview)", "show(tests)"]);
    // the pane's keys do what these rows do, so each names its chip's key, which the key list and the key sheet hold
    expect(rows.map((r) => r.keyAction)).toEqual(["pane-diff", "pane-preview", "pane-tests"]);
    for (const r of rows) expect(KEY_ACTIONS).toContain(r.keyAction);
    for (const r of rows) expect(r.icon, r.id).toBeTruthy();
  });

  it("puts them with the open lane's other actions, after Open in the editor, and not among Do", () => {
    const c = ctx({ lanes: lanes("s1"), lanePane: { show: spy("show") }, editor: { id: "zed", label: "Zed" } }, { editorSession: { open: spy("editorSession") } });
    const groups = buildGroups(c, "", []);
    expect(groups.find((g) => g.key === "lane-actions")!.rows.map((r) => r.id)).toEqual(["do:open-editor:session", "do:lane-pane:diff", "do:lane-pane:preview", "do:lane-pane:tests"]);
    expect(groups.find((g) => g.key === "do")!.rows.some((r) => r.id.startsWith("do:lane-pane:"))).toBe(false);
  });

  it("finds each by the words shown, and settles, sends and removes nothing", () => {
    const c = ctx({ lanes: lanes("s1"), lanePane: { show: spy("show") } });
    for (const [q, id] of [["show the diff", "do:lane-pane:diff"], ["show the preview", "do:lane-pane:preview"], ["show the tests", "do:lane-pane:tests"]] as const) {
      expect(flat(buildGroups(c, q, []))[0].id, q).toBe(id);
    }
    flat(buildGroups(c, "", [])).filter((r) => r.id.startsWith("do:lane-pane:")).forEach((r) => r.run());
    expect(calls.every((x) => x.startsWith("show("))).toBe(true);
  });

  it("is said in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const rows = looks(ctx({ lang, lanePane: { show: spy("show") } }));
      expect(rows.map((r) => r.label), lang).toEqual([t("lane.show.diff"), t("lane.show.preview"), t("lane.show.tests")]);
    }
  });
});

describe("Put up for review and the terminals from the palette (item 354)", () => {
  const rowOf = (c: PaletteCtx, id: string) => doRows(c).find((r) => r.id === id);
  const lanes = { codeMode: true, current: "s1", rows: [{ id: "s1", title: "Shop checkout", branch: { name: "kit/qr" }, status: "working", notLooked: false }] as never, open: spy("openLane") };

  it("offers Put up for review only while the lane in view has its button, and runs the lane's own press", () => {
    expect(rowOf(ctx(), "do:lane-review")).toBeUndefined();
    expect(rowOf(ctx({ laneReview: null }), "do:lane-review")).toBeUndefined();
    const row = rowOf(ctx({ laneReview: { start: spy("start") } }), "do:lane-review")!;
    expect(row.label).toBe("Put up for review");
    // the lane's button has no key of its own, so the row shows none
    expect(row.keyAction).toBeUndefined();
    expect(row.fixedKey).toBeUndefined();
    row.run();
    expect(calls).toEqual(["start()"]);
  });

  it("puts it with the open lane's actions, and finds it by 'review'", () => {
    const c = ctx({ lanes, laneReview: { start: spy("start") } });
    expect(buildGroups(c, "", []).find((g) => g.key === "lane-actions")!.rows.map((r) => r.id)).toEqual(["do:lane-review"]);
    expect(flat(buildGroups(c, "review", []))[0].id).toBe("do:lane-review");
    expect(flat(buildGroups(ctx(), "put up for review", [])).some((r) => r.id === "do:lane-review")).toBe(false);
  });

  it("offers Show terminals while the panel is hidden and Hide terminals while it shows, with the key the person set for it", () => {
    expect(rowOf(ctx(), "do:terminals")).toBeUndefined();
    const hidden = rowOf(ctx({ terminals: { open: false, toggle: spy("toggle") } }), "do:terminals")!;
    const shown = rowOf(ctx({ terminals: { open: true, toggle: spy("toggle") } }), "do:terminals")!;
    expect([hidden.label, shown.label]).toEqual(["Show terminals", "Hide terminals"]);
    expect([hidden.keyAction, shown.keyAction]).toEqual(["terminal", "terminal"]);
    hidden.run();
    shown.run();
    expect(calls).toEqual(["toggle()", "toggle()"]);
  });

  it("is said in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const c = ctx({ lang, laneReview: { start: spy("start") }, terminals: { open: false, toggle: spy("toggle") } });
      expect([rowOf(c, "do:lane-review")!.label, rowOf(c, "do:terminals")!.label], lang).toEqual([t("review.start"), t("pal.terminalsShow")]);
    }
  });
});

describe("the list for what is typed", () => {
  it("puts lanes and the open lane's existing actions first in code mode, and searches titles and branches on the same score", () => {
    const c = ctx({ lanes: { codeMode: true, current: "s1", rows: [
      { id: "s1", title: "Shop checkout", branch: { name: "kit/qr" }, status: "needs_you", notLooked: false },
      { id: "s2", title: "My team", branch: null, status: "working", notLooked: false },
    ] as never, open: spy("openLane") }, editor: { id: "zed", label: "Zed" } }, { editorSession: { open: spy("editorSession") } });
    expect(buildGroups(c, "", []).map((g) => g.key).slice(0, 2)).toEqual(["lanes", "lane-actions"]);
    const rows = flat(buildGroups(c, "kit/qr", []));
    expect(rows[0].id).toBe("lane:s1");
    rows[0].run();
    expect(calls).toEqual(["openLane(s1)"]);
    // Typed results keep visible source groups (Chats before Actions), and rank within each group by Paradev's score.
    expect(flat(buildGroups(c, "my team", [])).slice(0, 2).map((r) => r.id)).toEqual(["lane:s2", "go:team"]);
    c.lanes!.rows = [
      { ...c.lanes!.rows[1], id: "s2", title: "My team plans" },
      { ...c.lanes!.rows[1], id: "s3", title: "My team" },
    ];
    expect(buildGroups(c, "my team", []).find((g) => g.key === "chats")!.rows.map((r) => r.id)).toEqual(["lane:s3", "lane:s2"]);
    c.lanes!.codeMode = false;
    c.lanes!.current = null;
    expect(buildGroups(c, "", []).some((g) => g.key === "lanes")).toBe(false);
    expect(flat(buildGroups(c, "My team plans", []))[0].id).toBe("lane:s2");
  });
  const chat = (n: number) => ({ id: `chat:${n}`, label: `Refund ${n}`, hint: "Nam", run: spy(`chat${n}`) });

  it("is short with nothing typed: the newest chats (item 323), the menu's pages and what can be done, no Settings pages", () => {
    const groups = buildGroups(ctx(), "", [chat(1)]);
    expect(groups.map((g) => g.key)).toEqual(["recent", "go", "do"]);
    expect(groups.find((g) => g.key === "go")!.rows.every((r) => !r.id.startsWith("go:settings:"))).toBe(true);
    // no chat yet: no Recent
    expect(buildGroups(ctx(), "", []).map((g) => g.key)).toEqual(["go", "do"]);
  });

  it("groups typed results into Chats, Actions and Settings, then offers History, and finds by the words shown", () => {
    const groups = buildGroups(ctx({}, everyPlace()), "e", [chat(1), chat(2)]);
    expect(groups.map((g) => g.key)).toEqual(["chats", "actions", "settings", "history"]);
    const settings = buildGroups(ctx(), "voice", []).find((g) => g.key === "settings")!;
    expect(settings.rows.map((r) => r.label)).toEqual(["Settings › Voice"]);
  });

  it("finds Settings pages by their names in each language", () => {
    setLang("ja");
    expect(flat(buildGroups(ctx(), "音声", [])).some((r) => r.id === "go:settings:voice")).toBe(true);
    setLang("zh");
    expect(flat(buildGroups(ctx(), "语音", [])).some((r) => r.id === "go:settings:voice")).toBe(true);
  });

  it("shows the chats History's search found, at most the first few, and ends with a row that searches History", () => {
    const found = Array.from({ length: CHAT_LIMIT + 3 }, (_, i) => chat(i));
    const groups = buildGroups(ctx(), "refund", found);
    expect(groups.find((g) => g.key === "chats")!.rows.filter((r) => r.id.startsWith("chat:"))).toHaveLength(CHAT_LIMIT);
    const last = flat(groups).at(-1)!;
    expect(last.label).toBe('Search History for "refund"');
    last.run();
    expect(calls).toEqual(["openHistory(refund)"]);
  });

  it("keeps the History row alone when nothing else matches", () => {
    const groups = buildGroups(ctx(), "zzzz", []);
    expect(groups.map((g) => g.key)).toEqual(["history"]);
  });

  it("keeps preview hits and applies the chat cap after ranking, so a later exact title survives", () => {
    const chats = Array.from({ length: CHAT_LIMIT }, (_, i) => ({ id: `chat:${i}`, label: `Parcel ${i}`, keywords: ["refund needed"], run: spy("openChat") }));
    chats.push({ id: "chat:exact", label: "Refund", keywords: [], run: spy("openExact") });
    const rows = flat(buildGroups(ctx(), "refund", chats)).filter((r) => r.id.startsWith("chat:"));
    expect(rows).toHaveLength(CHAT_LIMIT);
    expect(rows[0].id).toBe("chat:exact");
    expect(rows[1].id).toBe("chat:0");
  });
});

vi.mock("../sessions/newMenu", () => ({ openNewSessionMenu: () => {} }));

it("offers each saved script in bar order, with its Control key and the bar's own run", () => {
  const run = vi.fn();
  const rows = Array.from({ length: 10 }, (_, i) => ({ id: `script-${i}`, name: `Command ${i}`, commands: ["pwd"], folder: { kind: "focused" as const }, mode: "sequence" as const }));
  const offered = doRows(ctx({ scripts: { rows, run } })).filter((r) => r.id.startsWith("do:terminal-script:"));
  expect(offered.map((r) => r.label)).toEqual(rows.map((s) => `Run ${s.name}`));
  expect(offered.slice(0, 9).map((r) => r.fixedKey?.aria)).toEqual(Array.from({ length: 9 }, (_, i) => `Control+${i + 1}`));
  expect(offered[9].fixedKey).toBeNull();
  offered[2].run(); expect(run).toHaveBeenCalledWith("script-2");
});

it("shows the key the person set for the scripts on each script's row, and none when they gave the scripts none (item 99)", () => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ id: `script-${i}`, name: `Command ${i}`, commands: ["pwd"], folder: { kind: "focused" as const }, mode: "sequence" as const }));
  const offered = () => doRows(ctx({ scripts: { rows, run: vi.fn() } })).filter((r) => r.id.startsWith("do:terminal-script:"));
  try {
    expect(setKeys("script", [{ meta: false, ctrl: false, alt: true, shift: false, code: "Digit1" }], false)).toEqual({ ok: true });
    expect(offered().map((r) => r.fixedKey?.aria)).toEqual(["Alt+1", "Alt+2", "Alt+3"]);
    expect(setKeys("script", [], false)).toEqual({ ok: true });
    expect(offered().map((r) => r.fixedKey)).toEqual([null, null, null]);
  } finally {
    resetKeys();
  }
});
