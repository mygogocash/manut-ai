// Kit's lanes on the Code page, drawn with react-dom/server from props, and its buttons read from the elements it returns
// (the view uses no hooks). The project is the canvas's northlight-portal, and the lanes are the canvas's.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { emptyLane, noteLane, type LaneRecord } from "./lane";
import { sessionRowKey, type RowMarks } from "../sidebar/rows";
import { LaneLooksView, LanesView as ListView, helperGroups, jobGroups, laneBase, laneKey, laneNoteBase, laneRowOf, paneInMain, planProgress, type LaneRow, type LaneRowInput } from "./Lanes";
import { LOOK_VIEWS } from "./paneState";
import { withoutTags } from "../withoutTags";

type Ev = { event: string; [k: string]: unknown };
const feed = (events: Ev[]): LaneRecord => events.reduce((lane, ev, i) => noteLane(lane, ev, 1_000 + i), emptyLane());
const tests = (ok: boolean, output: string): Ev[] => [
  { event: "tool.start", tool_id: "t1", name: "terminal", detail: "pnpm test" },
  { event: "tool.end", tool_id: "t1", name: "", ok, ms: 40, output },
];
const PASS14 = " Test Files  2 passed (2)\n      Tests  14 passed (14)\n";
const FAIL1 = " FAIL  tests/promptpay.test.ts > locks the amount into the QR\n      Tests  1 failed | 13 passed (14)\n";

function input(over: Partial<LaneRowInput> = {}): LaneRowInput {
  return {
    rec: { id: "s1", agent: "claude", cwd: "/Users/fon/northlight-portal", status: "running", promptTitle: "PromptPay QR at checkout", lane: { name: "kit/promptpay-qr", base: "main" } },
    agent: "Claude Code",
    live: { branch: "kit/promptpay-qr" },
    lane: emptyLane(),
    turn: null,
    asks: [],
    ...over,
  };
}

describe("a lane's row", () => {
  const row = (over: Partial<LaneRowInput> = {}) => laneRowOf(input(over), (ms) => `at ${ms}`);

  it("is named as the session is: the person's name, the agent's, the first message's, else the folder", () => {
    expect(row().title).toBe("PromptPay QR at checkout");
    expect(row({ rec: { ...input().rec, title: "QR work", promptTitle: "x" } }).title).toBe("QR work");
    expect(row({ rec: { ...input().rec, promptTitle: undefined } }).title).toBe("northlight-portal");
  });

  it("keeps its marks by its own folder, else by the session's link id, so they last across a restart (item 94)", () => {
    const lane = { name: "kit/promptpay-qr", base: "main", dir: "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr", worktree: "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr" };
    expect(row({ rec: { ...input().rec, linkId: "k7m2p9q4", lane } }).rowKey).toBe("lane:/Users/fon/.manut/lanes/northlight-portal/promptpay-qr");
    expect(row({ rec: { ...input().rec, linkId: "k7m2p9q4" } }).rowKey).toBe("session:k7m2p9q4");
  });

  it("shows the branch Kit made for it, and says where it was made from", () => {
    expect(row().branch).toEqual({ name: "kit/promptpay-qr", kind: "own", base: "main" });
  });

  it("shows the folder of its own the lane works in, which its main-moved note reads", () => {
    const dir = "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr";
    const r = row({ rec: { ...input().rec, lane: { name: "kit/promptpay-qr", base: "main", dir, worktree: dir } } });
    expect(r.branch).toEqual({ name: "kit/promptpay-qr", kind: "own", base: "main", dir });
    expect(r.dir).toBe(dir);
    // a lane with no folder of its own works in the session's
    expect(row().dir).toBeNull();
  });

  it("shows the branch the folder is on when that is no longer the lane's", () => {
    expect(row({ live: { branch: "main" } }).branch).toEqual({ name: "main", kind: "moved", base: "main", lane: "kit/promptpay-qr" });
  });

  it("shows the folder's own branch, and says it has none of its own, for a lane that made none", () => {
    expect(row({ rec: { ...input().rec, lane: undefined }, live: { branch: "main" } }).branch).toEqual({ name: "main", kind: "folder" });
  });

  it("shows no branch outside a repository", () => {
    expect(row({ rec: { ...input().rec, lane: undefined }, live: {} }).branch).toBeNull();
    expect(row({ rec: { ...input().rec, lane: undefined }, live: undefined }).branch).toBeNull();
  });

  it("is Checked after a run that passed, with its count for the tag and what Kit did for the line (item 250)", () => {
    const r = row({ lane: feed(tests(true, PASS14)), files: 3 });
    expect(r.status).toBe("checked");
    expect(r.passed).toBe(14);
    expect(r.line).toEqual({ key: "lane.line.editedNRanN", vars: { files: 3, tests: 14 } });
    // a lane that changed no file says only what it ran, and so does one whose files were not counted
    expect(row({ lane: feed(tests(true, PASS14)), files: 0 }).line).toEqual({ key: "lane.line.ranN", vars: { tests: 14 } });
    expect(row({ lane: feed(tests(true, PASS14)) }).line).toEqual({ key: "lane.line.ranN", vars: { tests: 14 } });
  });

  it("carries a count only while it is Checked, and none for a run that gave none", () => {
    const go = [
      { event: "tool.start", tool_id: "t1", name: "terminal", detail: "go test ./..." },
      { event: "tool.end", tool_id: "t1", name: "", ok: true, ms: 40, output: "ok  \tshop/qr\t0.004s\n" },
    ];
    expect(row({ lane: feed(go), files: 2 })).toMatchObject({ status: "checked", passed: null, line: { key: "lane.line.editedNRanSome", vars: { files: 2 } } });
    // not Checked: a run that failed, a lane that waits on an ask, and a lane that works have no count to say
    expect(row({ lane: feed(tests(false, FAIL1)) })).not.toHaveProperty("passed");
    expect(row({ lane: feed(tests(true, PASS14)), asks: ["Which year?"], turn: { status: "", startedAt: 1 } })).not.toHaveProperty("passed");
    expect(row({ lane: feed(tests(true, PASS14)), turn: { status: "", startedAt: 1 } })).not.toHaveProperty("passed");
    expect(row()).not.toHaveProperty("passed");
  });

  it("is Tests failed after a run that failed, and names the test", () => {
    const r = row({ lane: feed(tests(false, FAIL1)) });
    expect(r.status).toBe("tests_failed");
    expect(r.line).toEqual({ key: "lane.line.failedOf", vars: { failed: 1, total: 14 } });
    expect(r.failed).toEqual({ names: ["locks the amount into the QR"], more: 0 });
  });

  it("is Working while a turn runs, with the step it names, when it began, and that it runs tests", () => {
    const turn = { status: "Reading the code", startedAt: 5_000 };
    expect(row({ turn })).toMatchObject({ status: "working", step: "Reading the code", since: 5_000, testing: false, line: { key: "lane.line.working" } });
    const running = feed([{ event: "tool.start", tool_id: "t1", name: "terminal", detail: "pnpm test" }]);
    expect(row({ turn, lane: running })).toMatchObject({ status: "working", testing: true });
    // with no branch of its own it does not say it works on a separate one
    expect(row({ turn, rec: { ...input().rec, lane: undefined } }).line).toEqual({ key: "lane.line.workingHere" });
    expect(row({ turn, live: { branch: "main" }, rec: { ...input().rec, lane: undefined } }).line).toEqual({ key: "lane.line.workingHere" });
  });

  it("is Needs you when an ask waits, and says it", () => {
    expect(row({ asks: ["Which year should customers see?"], turn: { status: "", startedAt: 1 } })).toMatchObject({ status: "needs_you", line: { key: "lane.line.asks", vars: { ask: "Which year should customers see?" } } });
  });

  it("is Reverted after a rewind, with the time", () => {
    const r = row({ lane: feed([...tests(true, PASS14), { event: "rewound" }]) });
    expect(r.status).toBe("reverted");
    expect(r.line).toEqual({ key: "lane.line.reverted", vars: { time: "at 1002" } });
  });

  it("is Failed for a session that ended in an error, with its own words", () => {
    const r = row({ rec: { ...input().rec, status: "failed", error: "Claude Code is not signed in." } });
    expect(r).toMatchObject({ status: "failed", line: null, error: "Claude Code is not signed in." });
    expect(row({ rec: { ...input().rec, status: "exited", error: "boom" } }).status).toBe("failed");
    expect(row({ rec: { ...input().rec, status: "exited" } }).status).toBe("not_run");
  });

  it("is Not confirmed when a run could not be read, and never Checked", () => {
    expect(row({ lane: feed(tests(true, "all done")) }).status).toBe("unconfirmed");
  });
});

/** The list with every row's details open (item 353): most of this file asserts the lines a lane says about itself, which a row keeps behind its
 *  chevron. The row as it is closed has its own tests (LaneRowLine.test.tsx). */
const LanesView = (p: Parameters<typeof ListView>[0]) => ListView({ detailsOpen: p.rows.map((r) => r.id), ...p });

// ---- drawn ---------------------------------------------------------------------------------------------------------

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  // The stack chip has its own hook tests; a lane's menu keeps state of its own (item 76: Pin, Snooze, Done for now, Archive), so it is drawn by its own test and not called here
  if (typeof el.type === "function") return ["LaneMore", "RequestStackChip"].includes(el.type.name) ? [] : drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byId = (rows: LaneRow[], id: string, onOpen = vi.fn()) => drawn(LanesView({ rows, now: 100_000, onOpen })).filter((e) => e.props["data-testid"] === id);
const html = (rows: LaneRow[]) => renderToString(createElement(LanesView, { rows, now: 100_000, onOpen: vi.fn() }));

/** The canvas's Code board: three lanes in northlight-portal, each in the state its Lanes band draws. */
const canvas = (): LaneRow[] => [
  // the board's first lane edited 3 files and ran 14 tests (item 250): the tag says the tests, the line says both
  laneRowOf(input({ lane: feed(tests(true, PASS14)), files: 3 })),
  laneRowOf(input({ rec: { id: "s2", agent: "claude", cwd: "/x", status: "running", promptTitle: "Fix invoice sync with Xero", lane: { name: "kit/fix-invoice-sync-xero", base: "main" } }, live: { branch: "kit/fix-invoice-sync-xero" }, turn: { status: "Running the tests", startedAt: 28_000 } })),
  laneRowOf(input({ rec: { id: "s3", agent: "claude", cwd: "/x", status: "running", promptTitle: "Thai date format", lane: { name: "kit/thai-date-format", base: "main" } }, live: { branch: "kit/thai-date-format" }, asks: ["Which year should customers see: 2026 or 2569?"], turn: { status: "", startedAt: 1 } })),
];

afterEach(() => setLang("en"));

it("says once on the row that sparse setup fell back to whole, with a masked git message", () => {
  const r = laneRowOf(input({ rec: { ...input().rec, lane: { name: "kit/qr", base: "main", sparseError: "refused credential=made-up-value" } } }));
  const html = renderToString(createElement(LanesView, { rows: [r], now: 100_000, onOpen: vi.fn() }));
  expect(html.split('data-testid="lane-sparse-fallback"')).toHaveLength(2);
  expect(html).toContain("Whole checkout: git refused the chosen folders. refused credential=••••");
  expect(html).not.toContain("made-up-value");
  const quiet = renderToString(createElement(LanesView, { rows: [laneRowOf(input())], now: 100_000, onOpen: vi.fn() }));
  expect(quiet).not.toContain('data-testid="lane-sparse-fallback"');
});

describe("the Lanes band", () => {
  it("draws nothing when the project has no lane", () => {
    expect(html([])).toBe("");
  });

  it("draws New lane in the band, with the lanes under it, and presses it", () => {
    const onNew = vi.fn();
    const els = drawn(LanesView({ rows: canvas(), now: 100_000, onOpen: vi.fn(), onNew }));
    const link = els.filter((e) => e.props["data-testid"] === "lane-new");
    expect(link).toHaveLength(1);
    expect(link[0].type).toBe("button");
    expect(link[0].props.className).toBe("lk");
    expect(link[0].props.title).toBe("Start a lane: choose an agent and a folder. It starts with your first message.");
    (link[0].props.onClick as () => void)();
    expect(onNew).toHaveBeenCalledTimes(1);
    const out = renderToString(createElement(LanesView, { rows: canvas(), now: 100_000, onOpen: vi.fn(), onNew }));
    expect(out).toContain("New lane");
    expect(out.indexOf("New lane")).toBeLessThan(out.indexOf('data-testid="lanes"'));
  });

  it("names the + menu's key in New lane's tooltip, and draws it beside the link only while the project has no lane (item 167d)", () => {
    const key = { caps: ["⌘", "N"], text: "⌘N", aria: "Meta+N" };
    const link = (rows: LaneRow[]) => drawn(LanesView({ rows, now: 100_000, onOpen: vi.fn(), onNew: vi.fn(), newKey: key })).filter((e) => e.props["data-testid"] === "lane-new")[0]!;
    expect(link(canvas()).props.title).toBe("Start a lane: choose an agent and a folder. It starts with your first message. (⌘N)");
    const caps = (rows: LaneRow[]) => renderToString(createElement(LanesView, { rows, now: 100_000, onOpen: vi.fn(), onNew: vi.fn(), newKey: key })).includes('data-testid="keycaps"');
    // with lanes the key is in the tooltip only; with none, the empty state shows it beside what it opens
    expect(caps(canvas())).toBe(false);
    expect(caps([])).toBe(true);
    expect(renderToString(createElement(LanesView, { rows: [], now: 100_000, onOpen: vi.fn(), onNew: vi.fn(), newKey: key }))).toMatch(/<kbd class="kcap">⌘<\/kbd><kbd class="kcap">N<\/kbd><\/span><button[^>]*data-testid="lane-new"/);
    // no key, no cap and the tooltip as it was
    expect(drawn(LanesView({ rows: [], now: 100_000, onOpen: vi.fn(), onNew: vi.fn(), newKey: null })).filter((e) => e.props["data-testid"] === "keycaps")).toHaveLength(0);
    expect(link([]).props.title).toContain("(⌘N)");
  });

  it("draws the band with only New lane while the project has no lane, since a person with none needs it most", () => {
    const out = renderToString(createElement(LanesView, { rows: [], now: 100_000, onOpen: vi.fn(), onNew: vi.fn() }));
    expect(out).toContain("Lanes");
    expect(out).toContain("New lane");
    expect(out).not.toContain('data-testid="lanes"');
  });

  it("has no link, and no band for no lane, where the page gives it nothing to open", () => {
    expect(drawn(LanesView({ rows: canvas(), now: 100_000, onOpen: vi.fn() })).filter((e) => e.props["data-testid"] === "lane-new")).toHaveLength(0);
  });

  it("names New lane in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = renderToString(createElement(LanesView, { rows: [], now: 100_000, onOpen: vi.fn(), onNew: vi.fn() }));
      expect(out, lang).toContain(t("lane.new"));
      expect(out, lang).toContain(t("lane.newTip"));
    }
  });

  it("draws the canvas's three lanes: Checked, Working with its step and time, and Needs you with Answer Kit", () => {
    const out = html(canvas());
    for (const words of ["Lanes", "PromptPay QR at checkout", "Fix invoice sync with Xero", "Thai date format", "Kit · Claude Code", "kit/promptpay-qr", "kit/fix-invoice-sync-xero", "Checked: 14 tests passed", "Edited 3 files and ran 14 tests.", "Running the tests", "1m 12s", "Kit works on a separate branch. Nothing is live.", "Needs you", "Kit asks: Which year should customers see: 2026 or 2569?", "Answer Kit"]) expect(out, words).toContain(words);
    // the kit's tag (item 328), in the tone of each lane's mark: the mark's own tone is `data-mark`, and the tag's, which draws it, `data-tone`
    expect(byId(canvas(), "lane-state").map((e) => [e.props.className, e.props["data-mark"], e.props["data-tone"]])).toEqual([["k-tag", "ok", "ok"], ["k-tag", "run", "work"], ["k-tag", "warn", "wait"]]);
  });

  it("draws Tests failed with the test it names, and says what could not be read", () => {
    const failed = html([laneRowOf(input({ lane: feed(tests(false, FAIL1)) }))]);
    for (const words of ["Tests failed", "1 of 14 tests failed. Nothing is live.", "locks the amount into the QR"]) expect(failed, words).toContain(words);
    const unread = html([laneRowOf(input({ lane: feed(tests(true, "all done")) }))]);
    expect(unread).toContain("Not confirmed");
    expect(unread).toContain("Kit ran the tests, but the result could not be read. Nothing is marked as passed.");
    expect(unread).not.toContain("Checked");
  });

  it("draws Reverted and Not run yet in the plain tag, and Failed with the session's own words", () => {
    const reverted = byId([laneRowOf(input({ lane: feed([{ event: "rewound" }]) }))], "lane-state");
    expect([reverted[0].props.className, reverted[0].props["data-mark"], reverted[0].props["data-tone"]]).toEqual(["k-tag", "plain", "idle"]);
    expect(html([laneRowOf(input({ lane: feed([{ event: "rewound" }]) }))])).toContain("The files stay as they are.");
    expect(html([laneRowOf(input())])).toContain("Not run yet");
    const failed = html([laneRowOf(input({ rec: { ...input().rec, status: "failed", error: "Claude Code is not signed in." } }))]);
    expect(failed).toContain("Failed");
    expect(failed).toContain("Claude Code is not signed in.");
  });

  it("names the failing tests, three at most, and counts the rest", () => {
    const names = Array.from({ length: 5 }, (_, i) => ` FAIL  a.test.ts > case ${i}`).join("\n");
    const out = html([laneRowOf(input({ lane: feed(tests(false, `${names}\n      Tests  5 failed (9)\n`)) }))]);
    expect(out).toContain("case 0");
    expect(out).toContain("case 2");
    expect(out).not.toContain("case 3");
    expect(out).toContain("and 2 more");
  });

  it("opens the lane's session from its row and from Answer Kit", () => {
    const onOpen = vi.fn();
    const rows = canvas();
    const buttons = drawn(LanesView({ rows, now: 100_000, onOpen })).filter((e) => {
      const id = e.props["data-testid"];
      return e.type === "button" && !(typeof id === "string" && (id.startsWith("lane-view-") || id === "lane-expand"));
    });
    // one row button and, for the lane that needs Kit's answer, its one next step on the row (the chevron only shows details)
    expect(buttons).toHaveLength(4);
    for (const b of buttons) (b.props.onClick as () => void)();
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(["s1", "s2", "s3", "s3"]);
  });

  it("says what its branch is: made from where and in which folder, moved, or the folder's own", () => {
    const title = (r: LaneRow) => byId([r], "lane-branch")[0].props.title as string;
    expect(title(laneRowOf(input()))).toBe("Made from main. Kit never pushes or merges from here.");
    const dir = "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr";
    expect(title(laneRowOf(input({ rec: { ...input().rec, lane: { name: "kit/promptpay-qr", base: "main", dir, worktree: dir } } })))).toBe(
      `Made from main, in a folder of its own: ${dir}. Kit never pushes or merges from here.`,
    );
    expect(title(laneRowOf(input({ live: { branch: "main" } })))).toBe("Kit made kit/promptpay-qr for this lane, but the folder is on main now.");
    expect(title(laneRowOf(input({ rec: { ...input().rec, lane: undefined }, live: { branch: "main" } })))).toContain("no branch of its own");
  });

  it("says its words in Korean, Japanese and Chinese", () => {
    setLang("ko");
    expect(html(canvas())).toContain("확인됨: 테스트 14개 통과");
    expect(html(canvas())).toContain("파일 3개를 바꾸고 테스트 14개를 실행했어요.");
    setLang("ja");
    expect(html(canvas())).toContain("確認済み: テスト 14 件成功");
    expect(html(canvas())).toContain("ファイル 3 件を変更し、テスト 14 件を実行しました。");
    setLang("zh");
    const out = html(canvas());
    expect(out).toContain("已检查：14 个测试通过");
    expect(out).toContain("改了 3 个文件，并运行了 14 个测试。");
    expect(out).toContain("Kit 询问：Which year should customers see: 2026 or 2569?");
  });
});

describe("the branch a lane's main-moved note reads", () => {
  it("is the lane's own branch and the one it was made from, while the folder is on it", () => {
    expect(laneBase(laneRowOf(input()))).toEqual({ branch: "kit/promptpay-qr", base: "main" });
    // in its own folder, read for the branch it was made from
    const dir = "/Users/fon/.manut/lanes/northlight-portal/promptpay-qr";
    expect(laneBase(laneRowOf(input({ rec: { ...input().rec, lane: { name: "kit/promptpay-qr", base: "develop", dir, worktree: dir } } })))).toEqual({ branch: "kit/promptpay-qr", base: "develop" });
  });

  it("is none for a lane with no branch of its own, and for one whose branch the folder has left", () => {
    expect(laneBase(laneRowOf(input({ rec: { ...input().rec, lane: undefined }, live: { branch: "main" } })))).toBeNull();
    expect(laneBase(laneRowOf(input({ rec: { ...input().rec, lane: undefined }, live: {} })))).toBeNull();
    // the shell answers for the checked-out branch, which is not this lane's
    expect(laneBase(laneRowOf(input({ live: { branch: "main" } })))).toBeNull();
  });
});

describe("the branch a lane's main-moved note reads once Kit switched the folder", () => {
  it("is still the lane's own, named so the shell reads its commits (item 253)", () => {
    expect(laneNoteBase(laneRowOf(input({ live: { branch: "main" } })))).toEqual({ branch: "kit/promptpay-qr", base: "main" });
    expect(laneNoteBase(laneRowOf(input()))).toEqual({ branch: "kit/promptpay-qr", base: "main" });
    expect(laneNoteBase(laneRowOf(input({ rec: { ...input().rec, lane: undefined }, live: { branch: "main" } })))).toBeNull();
  });
});

describe("Bring it back on a lane's row", () => {
  /** A lane a Rewind took back to a named message, whose files the shell still keeps. */
  const rewound = feed([...tests(true, PASS14), { event: "rewound", id: "m-1", text: "PromptPay QR at checkout" }]);
  const row = (over: Partial<LaneRowInput> = {}) => laneRowOf(input({ lane: rewound, canBringBack: true, ...over }), (ms) => `at ${ms}`);
  const under = (r: LaneRow) => createElement("p", { "data-testid": "under" }, `under ${r.id}`);
  const view = (rows: LaneRow[], over: Partial<Parameters<typeof LanesView>[0]> = {}) => ({ rows, now: 100_000, onOpen: vi.fn(), ...over });

  it("is offered on a lane a Rewind put the files back for, while the shell keeps them", () => {
    expect(row()).toMatchObject({ status: "reverted", canBringBack: true });
    expect(row().line).toEqual({ key: "lane.line.revertedFiles", vars: { time: "at 1002" } });
  });

  it("is not offered once the shell keeps nothing, after the agent's own rewind (which left the files), or on a lane that is not reverted", () => {
    expect(row({ canBringBack: false }).canBringBack).toBe(false);
    expect(row({ canBringBack: undefined }).canBringBack).toBe(false);
    expect(row({ lane: feed([...tests(true, PASS14), { event: "rewound" }]) })).toMatchObject({ status: "reverted", canBringBack: false });
    expect(laneRowOf(input({ lane: feed(tests(true, PASS14)), canBringBack: true })).canBringBack).toBe(false);
    // a turn that is running replaces Reverted, so nothing is offered then either
    expect(row({ turn: { status: "Reading the code", startedAt: 1 } })).toMatchObject({ status: "working", canBringBack: false });
  });

  it("reads by its tests after the files came back, and says the chat did not", () => {
    const back = feed([...tests(true, PASS14), { event: "rewound", id: "m-1" }, { event: "files.back" }]);
    const r = laneRowOf(input({ lane: back, canBringBack: false }), (ms) => `at ${ms}`);
    expect(r.status).toBe("not_run");
    expect(r.line).toEqual({ key: "lane.line.broughtBack", vars: { time: "at 1003" } });
    expect(r.canBringBack).toBe(false);
    expect(html([r])).toContain("You brought the files back at");
    expect(html([r])).toContain("The chat stays where the rewind left it.");
    expect(html([r])).not.toContain("Bring it back");
  });

  it("draws Bring it back at the end of the Reverted line, and opens or shuts the panel from it", () => {
    const onBack = vi.fn();
    const link = (open: string | null) => drawn(LanesView(view([row()], { onBack, backOpen: open }))).filter((e) => e.props["data-testid"] === "lane-back");
    expect(link(null)).toHaveLength(1);
    expect(link(null)[0].props["aria-expanded"]).toBe(false);
    expect(link("s1")[0].props["aria-expanded"]).toBe(true);
    (link(null)[0].props.onClick as () => void)();
    expect(onBack).toHaveBeenCalledWith("s1");
    const out = renderToString(createElement(LanesView, view([row()])));
    expect(out).toContain("You rewound this turn at at 1002. The files are back as they were.");
    expect(out).toContain("Bring it back");
  });

  it("draws no link for a lane that cannot bring its files back", () => {
    const rows = [row({ canBringBack: false }), laneRowOf(input({ lane: feed(tests(true, PASS14)) }))];
    expect(drawn(LanesView(view(rows))).filter((e) => e.props["data-testid"] === "lane-back")).toHaveLength(0);
    expect(renderToString(createElement(LanesView, view(rows)))).not.toContain("Bring it back");
  });

  it("draws what the page puts under each row, under that row", () => {
    const other = laneRowOf(input({ rec: { id: "s2", agent: "claude", cwd: "/x", status: "running", promptTitle: "Thai date format", lane: { name: "kit/thai-date-format", base: "main" } }, live: { branch: "kit/thai-date-format" } }));
    const els = drawn(LanesView(view([row(), other], { below: under })));
    expect(els.filter((e) => e.props["data-testid"] === "under").map((e) => e.props.children)).toEqual(["under s1", "under s2"]);
  });

  it("says its words in Korean, Japanese and Chinese", () => {
    for (const [lang, words] of [["ko", "되살리기"], ["ja", "復元する"], ["zh", "找回"]] as const) {
      setLang(lang);
      expect(renderToString(createElement(LanesView, view([row()]))), lang).toContain(words);
    }
    setLang("zh");
    const back = laneRowOf(input({ lane: feed([...tests(true, PASS14), { event: "rewound", id: "m-1" }, { event: "files.back" }]) }), (ms) => `at ${ms}`);
    expect(html([back])).toContain("聊天仍停留在回退后的位置。");
  });
});

describe("pinned, settled, snoozed and archived lanes (item 76)", () => {
  const NOW = 100_000;
  const ids = (marks: RowMarks, over: { away?: boolean } = {}) => {
    const out = renderToString(createElement(LanesView, { rows: canvas(), now: NOW, onOpen: vi.fn(), marks, ...over }));
    return [...out.matchAll(/data-testid="lane-(s\d)"/g)].map((m) => m[1]);
  };

  it("keeps the order it was given when nothing is marked", () => {
    expect(ids({})).toEqual(["s1", "s2", "s3"]);
  });

  it("puts a pinned lane on top, in the order pinned, and a settled one last", () => {
    expect(ids({ [sessionRowKey({ id: "s3" })]: { pinned: 2 }, [sessionRowKey({ id: "s2" })]: { pinned: 1 } })).toEqual(["s2", "s3", "s1"]);
    expect(ids({ [sessionRowKey({ id: "s1" })]: { settled: true } })).toEqual(["s2", "s3", "s1"]);
  });

  it("puts a snoozed and an archived lane away behind one line that counts them, and shows them when it is open", () => {
    const marks: RowMarks = { [sessionRowKey({ id: "s1" })]: { snoozed: NOW + 60_000 }, [sessionRowKey({ id: "s2" })]: { archived: 5 } };
    expect(ids(marks)).toEqual(["s3"]);
    const closed = renderToString(createElement(LanesView, { rows: canvas(), now: NOW, onOpen: vi.fn(), marks }));
    expect(closed).toContain("Snoozed and archived (2)");
    expect(closed).toContain('data-testid="lane-away"');
    expect(closed).not.toContain('data-testid="lane-away-s1"');
    expect(ids(marks, { away: true })).toEqual(["s3", "s1", "s2"]);
  });

  it("never puts away a lane that asks something: the Needs you lane stays in its place, snoozed or settled", () => {
    const marks: RowMarks = { [sessionRowKey({ id: "s3" })]: { snoozed: NOW + 60_000 }, [sessionRowKey({ id: "s1" })]: { settled: true } };
    expect(ids(marks)).toEqual(["s2", "s3", "s1"]);
    expect(renderToString(createElement(LanesView, { rows: canvas(), now: NOW, onOpen: vi.fn(), marks }))).not.toContain("lane-away");
  });

  it("marks a pinned lane with its pin and a settled one as settled", () => {
    const out = renderToString(createElement(LanesView, { rows: canvas(), now: NOW, onOpen: vi.fn(), marks: { [sessionRowKey({ id: "s1" })]: { pinned: 1 }, [sessionRowKey({ id: "s2" })]: { settled: true } } }));
    expect(out).toContain('data-testid="lane-pin"');
    expect(out).toMatch(/class="lane lane-rowed settled"[^>]*data-testid="lane-s2"/);
  });

  it("says on a lane settled by itself why, and nothing on one the person settled (item 94)", () => {
    setLang("en");
    const rows = canvas();
    const out = renderToString(createElement(LanesView, { rows, now: NOW, onOpen: vi.fn(), marks: { [laneKey(rows[0]!)]: { settled: true, why: "merged" }, [laneKey(rows[1]!)]: { settled: true } } }));
    expect(out.match(/data-testid="lane-why"/g)?.length).toBe(1);
    expect(out).toContain("Done: its pull request merged");
  });

  it("counts a lane's quiet days from its last message, else from when it started (item 94)", () => {
    const rec = { ...input().rec, startedAt: 5_000 };
    expect(laneRowOf(input({ rec })).lastAt).toBe(5_000);
    expect(laneRowOf(input({ rec, lastMessage: 9_000 })).lastAt).toBe(9_000);
  });
});

describe("the pull request on a lane's row (item 76)", () => {
  const withPull = (): LaneRow[] => canvas().map((r, i) => (i === 0 ? { ...r, pull: { source: "github", repo: "o/r", number: 12, state: "open", title: "PromptPay QR" } } : r));

  it("shows its number and state quietly, as a link to Tasks, on the lane that has one only", () => {
    const out = renderToString(createElement(LanesView, { rows: withPull(), now: 100_000, onOpen: vi.fn() }));
    expect(out).toContain("Pull request #12 (Open)");
    expect(out.split('data-testid="lane-pr"').length - 1).toBe(1);
    expect(renderToString(createElement(LanesView, { rows: canvas(), now: 100_000, onOpen: vi.fn() }))).not.toContain("lane-pr");
  });

  it("calls the Code page with the request when it is pressed, and says Draft for a draft", () => {
    const onPull = vi.fn();
    const els = drawn(LanesView({ rows: withPull(), now: 100_000, onOpen: vi.fn(), onPull })).filter((e) => e.props["data-testid"] === "lane-pr");
    expect(els).toHaveLength(1);
    (els[0].props.onClick as () => void)();
    expect(onPull).toHaveBeenCalledWith({ source: "github", repo: "o/r", number: 12, state: "open", title: "PromptPay QR" }, "s1");
    const draft = withPull();
    draft[0] = { ...draft[0], pull: { source: "github", repo: "o/r", number: 12, state: "draft", title: "x" } };
    expect(renderToString(createElement(LanesView, { rows: draft, now: 100_000, onOpen: vi.fn() }))).toContain("Pull request #12 (Draft)");
  });
});

describe("a job's row (Ask several agents, item 102a)", () => {
  const lane = (id: string, agent: string, over: Partial<LaneRowInput> = {}, startedAt = 1_000) =>
    laneRowOf(input({ rec: { id, agent: agent as never, cwd: "/Users/fon/northlight-portal", status: "running", promptTitle: "Add the PromptPay QR", startedAt, job: "jk7m2", lane: { name: `kit/${id}`, base: "main" } }, agent, live: { branch: `kit/${id}` }, ...over }));
  const job = (): LaneRow[] => [lane("s3", "codex", { turn: { status: "", startedAt: 1 }, asks: ["Allow npm install?"] }, 3_000), lane("s2", "claude", {}, 2_000), lane("s1", "claude", {}, 1_000)];

  it("is saved on the row, and the lane's start, so the lanes keep their order", () => {
    expect(lane("s1", "claude").job).toBe("jk7m2");
    expect(lane("s1", "claude").startedAt).toBe(1_000);
    expect(laneRowOf(input()).job).toBeUndefined();
  });

  it("groups the lanes of one job into one row placed where the first stands, the others drawn under it in the order they started", () => {
    const g = jobGroups(job());
    expect([...g.head.keys()]).toEqual(["s3"]);
    expect([...g.skip]).toEqual(["s2", "s1"]);
    expect(g.head.get("s3")!.lanes.map((l) => l.id)).toEqual(["s1", "s2", "s3"]);
    expect(g.head.get("s3")!.title).toBe("Add the PromptPay QR");
  });

  it("does not group a job with one lane left, nor a lane with no job", () => {
    expect(jobGroups([lane("s1", "claude")]).head.size).toBe(0);
    expect(jobGroups(canvas()).head.size).toBe(0);
  });

  it("is one row that says how many agents and the message, with each agent's state, and no lane row until it is opened", () => {
    const out = renderToString(createElement(LanesView, { rows: job(), now: 100_000, onOpen: vi.fn() }));
    expect(out).toContain("3 agents: Add the PromptPay QR");
    expect(out.split('data-testid="lane-job-agent-').length - 1).toBe(3);
    expect(out).toContain("Needs you");
    expect(out).not.toContain('data-testid="lane-s1"');
    expect(out).toContain('aria-expanded="false"');
  });

  it("says in each agent's tag how many tests passed, when it passed, as the lane's own row does (item 250)", () => {
    const rows = [lane("s3", "codex", { lane: feed(tests(true, PASS14)) }, 3_000), lane("s2", "claude", { lane: feed(tests(false, FAIL1)) }, 2_000), lane("s1", "claude", {}, 1_000)];
    const out = renderToString(createElement(LanesView, { rows, now: 100_000, onOpen: vi.fn() }));
    expect(out).toContain("Checked: 14 tests passed");
    expect(out).toContain("Tests failed");
    expect(out).toContain("Not run yet");
  });

  it("opens to show its lanes as ordinary rows that open each lane, and the press toggles it", () => {
    const onOpen = vi.fn();
    const onJob = vi.fn();
    const els = drawn(LanesView({ rows: job(), now: 100_000, onOpen, jobOpen: ["jk7m2"], onJob }));
    expect(els.filter((e) => /^lane-s\d$/.test(String(e.props["data-testid"]))).map((e) => e.props["data-testid"])).toEqual(["lane-s1", "lane-s2", "lane-s3"]);
    const rowButtons = els.filter((e) => e.type === "button" && e.props.title === t("lane.open"));
    expect(rowButtons).toHaveLength(3);
    (rowButtons[0].props.onClick as () => void)();
    expect(onOpen).toHaveBeenCalledWith("s1");
    (els.find((e) => e.props["data-testid"] === "lane-job-toggle")!.props.onClick as () => void)();
    expect(onJob).toHaveBeenCalledWith("jk7m2");
  });

  it("opens the side-by-side view when the row is pressed (item 102b), and the chevron before it still shows or hides the lanes", () => {
    const onJob = vi.fn();
    const onJobView = vi.fn();
    const els = drawn(LanesView({ rows: job(), now: 100_000, onOpen: vi.fn(), onJob, onJobView }));
    (els.find((e) => e.props["data-testid"] === "lane-job-open")!.props.onClick as () => void)();
    expect(onJobView).toHaveBeenCalledWith("jk7m2");
    expect(onJob).not.toHaveBeenCalled();
    // without a view to open the row toggles the lanes, as it did
    const bare = drawn(LanesView({ rows: job(), now: 100_000, onOpen: vi.fn(), onJob }));
    (bare.find((e) => e.props["data-testid"] === "lane-job-open")!.props.onClick as () => void)();
    expect(onJob).toHaveBeenCalledWith("jk7m2");
  });

  it("leaves a lane of no job as it was, beside the job", () => {
    const own = canvas().map((r) => ({ ...r, id: `c${r.id}` }));
    const out = renderToString(createElement(LanesView, { rows: [...job(), ...own], now: 100_000, onOpen: vi.fn() }));
    for (const r of own) expect(out).toContain(`data-testid="lane-${r.id}"`);
    expect(out).toContain("lane-job-jk7m2");
    expect(out.split('data-testid="lane-job-agent-').length - 1).toBe(3);
  });

  it("reads in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(renderToString(createElement(LanesView, { rows: job(), now: 100_000, onOpen: vi.fn() })), lang).toContain(t("several.jobRow", { n: 3, title: "Add the PromptPay QR" }));
    }
  });
});

describe("helper lanes under their lead (item 102h)", () => {
  const LEAD = "Add the PromptPay QR";
  const lead = laneRowOf(input({ rec: { id: "s1", agent: "claude", cwd: "/Users/fon/northlight-portal", status: "running", promptTitle: LEAD, startedAt: 1_000, lane: { name: "kit/promptpay-qr", base: "main" } } }));
  const helper = (id: string, index: number, agent: string, over: Partial<LaneRowInput> = {}) =>
    laneRowOf(
      input({
        rec: { id, agent: agent as never, cwd: "/Users/fon/northlight-portal", status: "running", title: `Part ${index + 1}`, startedAt: 2_000 + index, lane: { name: `kit/promptpay-qr-help-${index + 1}`, base: "kit/promptpay-qr" }, helperOf: { lead: "s1", job: "jk7m2", round: "r1", index } },
        agent,
        live: { branch: `kit/promptpay-qr-help-${index + 1}` },
        leadTitle: LEAD,
        ...over,
      }),
    );
  const rows = (): LaneRow[] => [helper("s3", 1, "Codex", { turn: { status: "Running pnpm test", startedAt: 1 } }), lead, helper("s2", 0, "Claude Code", { asks: ["Allow pnpm add qrcode?"] })];

  it("keeps its lead and its number on the row", () => {
    expect(helper("s2", 0, "Claude Code").helper).toEqual({ lead: "s1", n: 1, leadTitle: LEAD });
    expect(lead.helper).toBeUndefined();
  });

  it("draws each helper lane indented under its lead's row, in its round's order, each saying whose helper it is", () => {
    const g = helperGroups(rows());
    expect(g.of.get("s1")!.map((r) => r.id)).toEqual(["s2", "s3"]);
    expect([...g.under].sort()).toEqual(["s2", "s3"]);
    const out = renderToString(createElement(LanesView, { rows: rows(), now: 100_000, onOpen: vi.fn() }));
    const block = out.slice(out.indexOf('data-testid="lane-helpers-s1"'));
    expect(block.indexOf('data-testid="lane-s2"')).toBeGreaterThan(-1);
    expect(block.indexOf('data-testid="lane-s2"')).toBeLessThan(block.indexOf('data-testid="lane-s3"'));
    // the lead's row comes first, then its helper lanes under it
    expect(out.indexOf('data-testid="lane-s1"')).toBeLessThan(out.indexOf('data-testid="lane-helpers-s1"'));
    expect(out.split('data-testid="lane-helper-of"').length - 1).toBe(2);
    expect(out).toContain("Helper 1 of Add the PromptPay QR");
    expect(out).toContain("Helper 2 of Add the PromptPay QR");
    expect(out).toContain('data-helper-of="s1"');
    // a helper lane's ask reads Needs you on its own row, as any lane's does
    expect(out).toMatch(/data-testid="lane-s2"[^>]*data-status="needs_you"/);
  });

  it("a lead that is a lane of a job (102b's row): the row still opens the side-by-side view, and its helper lanes sit under it once the job's lanes are shown", () => {
    const inJob = (id: string, startedAt: number) =>
      laneRowOf(input({ rec: { id, agent: "claude", cwd: "/Users/fon/northlight-portal", status: "running", promptTitle: LEAD, startedAt, job: "jk7m2", lane: { name: `kit/${id}`, base: "main" } } }));
    const rows = [inJob("s1", 1_000), inJob("s9", 1_500), helper("s2", 0, "Claude Code")];
    const onJobView = vi.fn();
    const closed = drawn(LanesView({ rows, now: 100_000, onOpen: vi.fn(), onJobView }));
    (closed.find((e) => e.props["data-testid"] === "lane-job-open")!.props.onClick as () => void)();
    expect(onJobView).toHaveBeenCalledWith("jk7m2");
    // the job's lanes hidden: its lead's helper lane is not drawn as a loose row either
    expect(renderToString(createElement(LanesView, { rows, now: 100_000, onOpen: vi.fn(), onJobView }))).not.toContain('data-testid="lane-s2"');
    const open = renderToString(createElement(LanesView, { rows, now: 100_000, onOpen: vi.fn(), onJobView, jobOpen: ["jk7m2"] }));
    const block = open.slice(open.indexOf('data-testid="lane-helpers-s1"'));
    expect(open.indexOf('data-testid="lane-helpers-s1"')).toBeGreaterThan(-1);
    expect(block).toContain('data-testid="lane-s2"');
    expect(open).toContain("Helper 1 of Add the PromptPay QR");
  });

  it("draws a helper lane whose lead is not listed as an ordinary row that still names its lead", () => {
    const out = renderToString(createElement(LanesView, { rows: [helper("s2", 0, "Claude Code")], now: 100_000, onOpen: vi.fn() }));
    expect(out).toContain('data-testid="lane-s2"');
    expect(out).not.toContain("lane-helpers-");
    expect(out).toContain("Helper 1 of Add the PromptPay QR");
  });

  it("reads in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(renderToString(createElement(LanesView, { rows: rows(), now: 100_000, onOpen: vi.fn() })), lang).toContain(t("helpers.run.laneOf", { n: 1, lead: LEAD }));
    }
  });
});

// ---- one mark a lane, and a lane the person has not looked at (item 167b) -------------------------------------------

describe("a lane's row when the person has not looked at it", () => {
  const row = (over: Partial<LaneRowInput> = {}) => laneRowOf(input(over), (ms) => `at ${ms}`);
  /** A run that passed and a turn that ended, at 1002 as the lane saw it. */
  const finished = () => feed([...tests(true, PASS14), { event: "turn.end", outcome: "done" }]);

  it("is not looked at when the sessions store says its turn ended unseen, and says when the lane saw the turn end", () => {
    const r = row({ lane: finished(), unseen: true });
    expect(r).toMatchObject({ status: "checked", notLooked: true, finishedAt: 1_002 });
    // the same lane, looked at: the mark is still Checked, and nothing else changes
    expect(row({ lane: finished(), unseen: false })).toMatchObject({ status: "checked", notLooked: false });
    expect(row({ lane: finished() })).toMatchObject({ notLooked: false });
    expect("finishedAt" in row({ lane: finished(), unseen: false })).toBe(false);
  });

  it("keeps the state's own mark and line, whatever it is: a lane that was not looked at has no state of its own", () => {
    for (const [lane, status] of [
      [feed([...tests(false, FAIL1), { event: "turn.end", outcome: "done" }]), "tests_failed"],
      [feed([...tests(true, "all done"), { event: "turn.end", outcome: "done" }]), "unconfirmed"],
      [feed([{ event: "turn.end", outcome: "done" }]), "not_run"],
      [feed([...tests(true, PASS14), { event: "rewound" }]), "reverted"],
    ] as const) {
      const seen = row({ lane, unseen: false });
      const unseen = row({ lane, unseen: true });
      expect(unseen.status, status).toBe(status);
      expect(unseen.notLooked, status).toBe(true);
      expect({ ...unseen, notLooked: seen.notLooked, finishedAt: undefined }).toEqual({ ...seen, finishedAt: undefined });
    }
  });

  it("falls back to the last message's time, then the start, when the lane never saw a turn end (a program that ended by itself)", () => {
    const base = { rec: { ...input().rec, status: "exited" as const, startedAt: 5_000 }, unseen: true };
    expect(row({ ...base, lastMessage: 9_000 })).toMatchObject({ status: "not_run", notLooked: true, finishedAt: 9_000 });
    expect(row(base)).toMatchObject({ notLooked: true, finishedAt: 5_000 });
    // nothing known, nothing said
    expect("finishedAt" in row({ rec: { ...input().rec, status: "exited" as const }, unseen: true })).toBe(false);
  });

  it("is never one for a lane that asks, a lane whose turn runs, or a session that failed, whatever the store says", () => {
    expect(row({ asks: ["Which year?"], turn: { status: "", startedAt: 1 }, unseen: true })).toMatchObject({ status: "needs_you", notLooked: false });
    expect(row({ turn: { status: "Reading the code", startedAt: 1 }, unseen: true })).toMatchObject({ status: "working", notLooked: false });
    expect(row({ rec: { ...input().rec, status: "failed", error: "Claude Code is not signed in." }, unseen: true })).toMatchObject({ status: "failed", notLooked: false });
  });
});

describe("the Lanes band draws one mark a lane, and a lane not looked at as the brand's one emphasis", () => {
  const NOW = new Date(2026, 10, 28, 15, 0).getTime();
  const at = new Date(2026, 10, 28, 14, 32).getTime();
  const done = (id: string, title: string, over: Partial<LaneRowInput> = {}) =>
    laneRowOf(input({ rec: { id, agent: "claude", cwd: "/x", status: "running", promptTitle: title, lane: { name: `kit/${id}`, base: "main" } }, live: { branch: `kit/${id}` }, ...over }));
  const finished = () => noteLane(feed(tests(true, PASS14)), { event: "turn.end", outcome: "done" }, at);
  const draw = (rows: LaneRow[]) => renderToString(createElement(LanesView, { rows, now: NOW, onOpen: vi.fn() }));
  /** One lane's row in the drawn band: from its box to the next lane's `data-row-key` (each box has one). */
  const lane = (html: string, id: string) => {
    const start = html.indexOf(`data-testid="lane-${id}" data-row-key`);
    const next = html.indexOf(" data-row-key=", html.indexOf(" data-row-key=", start) + 10);
    return html.slice(start, next < 0 ? undefined : next).replaceAll("<!-- -->", "");
  };

  it("draws exactly one state tag in each lane's row, in the tone of its mark", () => {
    const rows = [done("a", "Checked one", { lane: finished(), unseen: true }), done("b", "Working one", { turn: { status: "Reading", startedAt: NOW - 5_000 } }), done("c", "Asking one", { asks: ["Which year?"], turn: { status: "", startedAt: 1 } }), done("d", "Not run one")];
    const out = draw(rows);
    expect(out.split('data-testid="lane-state"').length - 1).toBe(4);
    expect(byId(rows, "lane-state").map((e) => [e.props["data-mark"], e.props["data-tone"]])).toEqual([["ok", "ok"], ["run", "work"], ["warn", "wait"], ["plain", "idle"]]);
  });

  it("puts a lane not looked at in weight 600 (the title's `unread`) and says when it finished in front of what its state says", () => {
    const out = draw([done("a", "Checked one", { lane: finished(), unseen: true, files: 3 }), done("b", "Looked at one", { lane: finished(), unseen: false, files: 3 })]);
    const a = lane(out, "a");
    const b = lane(out, "b");
    expect(a).toContain('data-not-looked="true"');
    expect(a).toMatch(/class="grow l1 unread"[^>]*data-testid="lane-title"/);
    expect(a).toContain('data-testid="lane-finished">Finished at 14:32.</span> Edited 3 files and ran 14 tests.');
    // the mark is the same Checked tag, with no tone of its own, and it says how many tests passed
    expect(a).toMatch(/class="k-tag" data-mark="ok" data-tone="ok" data-testid="lane-state"[^>]*><i aria-hidden="true"><\/i>Checked: 14 tests passed</);
    expect(b).not.toContain("data-not-looked");
    expect(b).toMatch(/class="grow l1"[^>]*data-testid="lane-title"/);
    expect(b).not.toContain("lane-finished");
    expect(b).toContain("Edited 3 files and ran 14 tests.");
  });

  it("says when it finished alone for a lane that has nothing else to say (Not run yet), and never over an ask or a failure", () => {
    const quiet = draw([done("a", "Quiet one", { lane: noteLane(emptyLane(), { event: "turn.end", outcome: "done" }, at), unseen: true })]);
    expect(quiet).toContain('data-testid="lane-line"');
    expect(quiet).toContain("Finished at 14:32.");
    const ask = draw([done("a", "Asking one", { asks: ["Which year?"], turn: { status: "", startedAt: 1 }, lane: finished(), unseen: true })]);
    expect(ask).not.toContain("lane-finished");
    expect(ask).not.toContain("unread");
    const failed = draw([done("a", "Failed one", { rec: { id: "a", agent: "claude", cwd: "/x", status: "failed", error: "Claude Code is not signed in." }, lane: finished(), unseen: true })]);
    expect(failed).not.toContain("lane-finished");
    expect(failed).not.toContain("unread");
  });

  it("writes the day first when it finished on another day, and says it in every language", () => {
    const yesterday = noteLane(feed(tests(true, PASS14)), { event: "turn.end", outcome: "done" }, new Date(2026, 10, 27, 22, 10).getTime());
    expect(draw([done("a", "Late one", { lane: yesterday, unseen: true })])).toMatch(/Finished at [^<]*22:10\./);
    expect(draw([done("a", "Late one", { lane: yesterday, unseen: true })])).not.toContain("Finished at 22:10.");
    for (const lang of LANGS) {
      setLang(lang);
      expect(draw([done("a", "Late one", { lane: finished(), unseen: true })]), lang).toContain(t("lane.line.finished", { when: "14:32" }));
    }
  });
});

it("shows quiet listener chips outside the lane-opening button", () => {
  const r = { ...canvas()[0], ports: [{ port: 3000, label: "Web", target: "s1" }] };
  expect(html([r])).toContain('data-testid="lane-port"');
  expect(html([r])).toContain('data-port="3000"');
  expect(html([r])).toContain("Web");
  const chip = byId([r], "lane-port")[0];
  expect(chip.type).toBe("button");
});


it.each(["list", "board"] as const)("keeps other machines visible in %s view even without local lanes", (view) => {
  const out = renderToString(createElement(LanesView, { rows: [], now: 100_000, onOpen: vi.fn(), view, machines: createElement("span", { "data-testid": "remote-lane" }, "Shop Mac") }));
  expect(out).toContain('data-testid="remote-lane"');
  expect(renderToString(createElement(LanesView, { rows: canvas(), now: 100_000, onOpen: vi.fn(), view, machines: createElement("span", { "data-testid": "remote-lane" }) }))).toContain('data-testid="remote-lane"');
});

describe("Diff, Preview and Tests from a lane's row (item 249)", () => {
  const draw = (show = vi.fn(), done = vi.fn()) => createElement(LaneLooksView, { show, done });
  const entries = (show = vi.fn(), done = vi.fn()) => {
    const out: ReactElement<Record<string, unknown>>[] = [];
    const walk = (n: ReactNode): void => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (isValidElement(n)) {
        const el = n as ReactElement<Record<string, unknown>>;
        if (typeof el.type === "function") walk((el.type as (p: unknown) => ReactNode)(el.props));
        else {
          if (el.type === "button") out.push(el);
          walk(el.props.children as ReactNode);
        }
      }
    };
    walk(draw(show, done));
    return out;
  };

  it("are three menu items, in the pane's own order, each named for what it shows", () => {
    const out = renderToString(draw());
    expect(out.match(/role="menuitem"/g)).toHaveLength(3);
    expect(LOOK_VIEWS).toEqual(["diff", "preview", "tests"]);
    expect(entries().map((b) => b.props["data-testid"])).toEqual(["lane-show-diff", "lane-show-preview", "lane-show-tests"]);
    expect(withoutTags(out).replace(/\s+/g, " ").trim()).toBe("Show the Diff Show the Preview Show the Tests");
    // buttons that submit nothing
    expect(entries().every((b) => b.props.type === "button")).toBe(true);
  });

  it("close the menu and then show the look they name, each its own", () => {
    const order: string[] = [];
    const show = vi.fn((view: string) => void order.push(`show ${view}`));
    const done = vi.fn(() => void order.push("done"));
    for (const b of entries(show, done)) (b.props.onClick as () => void)();
    expect(order).toEqual(["done", "show diff", "done", "show preview", "done", "show tests"]);
  });

  it("are named in every language, and offer nothing that sends, merges or removes", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const text = withoutTags(renderToString(draw()));
      for (const key of ["lane.show.diff", "lane.show.preview", "lane.show.tests"] as const) expect(text, `${lang} ${key}`).toContain(t(key));
      expect(text, lang).not.toMatch(/\b(commit|push|discard|merge|remove|delete|send)\b/i);
    }
  });

  it("are offered only while the lane's pane is beside its chat in this window", () => {
    const chat = { view: "chat" as const };
    expect(paneInMain(chat, false, "developer")).toBe(true);
    // its terminal is showing, so there is no pane to put a chip on: the keys for the chips leave such a session alone too
    expect(paneInMain({ view: "terminal" }, false, "developer")).toBe(false);
    // the lane is in its own window, whose pane is drawn there
    expect(paneInMain(chat, true, "developer")).toBe(false);
    // a session that is gone
    expect(paneInMain(undefined, false, "developer")).toBe(false);
  });

  // item 251b: the owner's view draws no pane, so a press that would show a chip on it would show nothing
  it("are not offered in the owner's view, whatever else is true of the lane", () => {
    const chat = { view: "chat" as const };
    expect(paneInMain(chat, false, "owner")).toBe(false);
    expect(paneInMain(chat, true, "owner")).toBe(false);
    expect(paneInMain({ view: "terminal" }, false, "owner")).toBe(false);
    expect(paneInMain(undefined, false, "owner")).toBe(false);
  });
});

// ---- the row as the canvas draws it (item 252) -----------------------------------------------------------------------

describe("a lane's row: the dial's level, a failing check and whose plan it is (item 252)", () => {
  const failing = (over: Partial<LaneRow> = {}): LaneRow[] =>
    canvas().map((r, i) => (i === 0 ? { ...r, effort: "high", pull: { source: "github", repo: "o/r", number: 12, state: "open", title: "x", checks: { passed: 3, failed: 1, pending: 0, total: 4 } }, ...over } : r));

  it("takes the effort the agent reported, else the one the person picked, and none when neither is known", () => {
    expect(laneRowOf(input({ live: { branch: "kit/promptpay-qr", effort: "xhigh" }, rec: { ...input().rec, effort: "low" } })).effort).toBe("xhigh");
    expect(laneRowOf(input({ rec: { ...input().rec, effort: "low" } })).effort).toBe("low");
    expect("effort" in laneRowOf(input())).toBe(false);
  });

  it("says the level beside the agent in the agent's own word, English in every language", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = renderToString(createElement(LanesView, { rows: failing({ effort: "xhigh" }), now: 100_000, onOpen: vi.fn() }));
      expect(out, lang).toContain("Extra High");
    }
    setLang("en");
    expect(renderToString(createElement(LanesView, { rows: canvas(), now: 100_000, onOpen: vi.fn() }))).not.toContain("lane-effort");
  });

  it("offers Ask Kit to fix it, with the effort word, only for a failing check and only where the page can send it", () => {
    const onFix = vi.fn();
    const out = renderToString(createElement(LanesView, { rows: failing(), now: 100_000, onOpen: vi.fn(), onFix }));
    expect(out).toContain("Ask Kit to fix it");
    expect(out).toContain('data-testid="lane-fix-effort"');
    expect(renderToString(createElement(LanesView, { rows: failing(), now: 100_000, onOpen: vi.fn() }))).not.toContain("lane-fix");
    const passing = failing({ pull: { source: "github", repo: "o/r", number: 12, state: "open", title: "x", checks: { passed: 4, failed: 0, pending: 0, total: 4 } } });
    expect(renderToString(createElement(LanesView, { rows: passing, now: 100_000, onOpen: vi.fn(), onFix }))).not.toContain("lane-fix");
    const els = drawn(LanesView({ rows: failing(), now: 100_000, onOpen: vi.fn(), onFix })).filter((e) => e.props["data-testid"] === "lane-fix");
    expect(els).toHaveLength(1);
    (els[0].props.onClick as () => void)();
    expect(onFix).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }));
  });

  it("says a working lane costs nothing from the AI budget, and says nothing of it for a lane that is not working", () => {
    const working = canvas().map((r, i) => (i === 0 ? { ...r, status: "working" as const, step: "", since: 1 } : { ...r, status: "checked" as const }));
    const out = renderToString(createElement(LanesView, { rows: working, now: 100_000, onOpen: vi.fn() }));
    expect(out).toContain("Costs nothing from the AI budget.");
    expect(out.split('data-testid="lane-plan"').length - 1).toBe(1);
  });

  it("says a lane stopped at the plan's limit spends nothing from the AI budget, and offers no way to spend it (item 293)", () => {
    const rows = canvas().map((r, i) => (i === 0 ? { ...r, status: "checked" as const, atLimit: true } : { ...r, status: "checked" as const }));
    const out = renderToString(createElement(LanesView, { rows, now: 100_000, onOpen: vi.fn() }));
    expect(out).toContain("Stopped at your plan&#x27;s limit. Nothing comes from the AI budget.");
    expect(out.split('data-testid="lane-at-limit"').length - 1).toBe(1);
    // the owner's call: the job waits for the plan, so no button anywhere on the row offers the budget
    expect(out).not.toMatch(/use the AI budget/i);
    // once a new turn is working, the working line speaks instead
    const again = rows.map((r, i) => (i === 0 ? { ...r, status: "working" as const, step: "", since: 1 } : r));
    expect(renderToString(createElement(LanesView, { rows: again, now: 100_000, onOpen: vi.fn() }))).not.toContain("lane-at-limit");
  });
});

describe("how far a lane Kit is building has got (item 328)", () => {
  const row = (over: Partial<LaneRowInput> = {}) => laneRowOf(input(over), (ms) => `at ${ms}`);
  const plan = (...done: boolean[]) => done.map((d) => ({ status: d ? ("completed" as const) : ("pending" as const) }));

  it("is the count of the steps its agent's own list marks done, of all of them", () => {
    expect(planProgress(plan(true, true, true, false, false))).toEqual({ done: 3, total: 5 });
    // a step at work is not yet done
    expect(planProgress([{ status: "completed" }, { status: "in_progress" }, { status: "pending" }])).toEqual({ done: 1, total: 3 });
    expect(planProgress(plan(false))).toEqual({ done: 0, total: 1 });
  });

  it("is not known while the agent keeps no list, so nothing claims a number", () => {
    expect(planProgress(undefined)).toBeNull();
    expect(planProgress([])).toBeNull();
  });

  it("is on a lane's row only while it is working, from its turn's list", () => {
    expect(row({ turn: { status: "Running the tests", startedAt: 1, plan: plan(true, true, true, false, false) } })).toMatchObject({ status: "working", progress: { done: 3, total: 5 } });
    expect(row({ turn: { status: "Running the tests", startedAt: 1 } })).not.toHaveProperty("progress");
    // a lane that asks, or one whose turn ended, has no progress, whatever its list said
    expect(row({ asks: ["Which year?"], turn: { status: "", startedAt: 1, plan: plan(true, false) } })).not.toHaveProperty("progress");
    expect(row({ turn: null })).not.toHaveProperty("progress");
  });
});

describe("each check named on a lane's row (item 237r)", () => {
  const rowWithChecks = (checks: NonNullable<LaneRow["pull"]>["checks"], extra: Partial<LaneRow> = {}): LaneRow[] =>
    canvas().map((r, i) =>
      i === 0
        ? {
            ...r,
            effort: "high",
            pull: { source: "github", repo: "o/r", number: 12, state: "open", title: "PromptPay QR", checks },
            ...extra,
          }
        : r,
    );

  it("names failing and passing checks beside the pull request link, matching the canvas", () => {
    const out = renderToString(
      createElement(LanesView, {
        rows: rowWithChecks({
          passed: 1,
          failed: 1,
          pending: 0,
          total: 2,
          items: [
            { name: "lint", state: "failed" },
            { name: "Tests", state: "passed" },
          ],
        }),
        now: 100_000,
        onOpen: vi.fn(),
        onFix: vi.fn(),
      }),
    );
    expect(out).toContain("Pull request #12 (Open)");
    expect(out).toContain('data-testid="lane-pr-checks"');
    expect(out).toContain('data-tone="fail"');
    expect(out).toContain("lint failed. Tests passed.");
    expect(out).toContain("Ask Kit to fix it");
  });

  it("uses semantic tones for running and passing named checks, falls back to counts when names are absent, and omits empty checks", () => {
    const running = renderToString(
      createElement(LanesView, {
        rows: rowWithChecks({
          passed: 1,
          failed: 0,
          pending: 1,
          total: 2,
          items: [
            { name: "e2e", state: "pending" },
            { name: "lint", state: "passed" },
          ],
        }),
        now: 100_000,
        onOpen: vi.fn(),
      }),
    );
    expect(running).toContain('data-tone="run"');
    expect(running).toContain("e2e running. lint passed.");

    const passed = renderToString(
      createElement(LanesView, {
        rows: rowWithChecks({ passed: 1, failed: 0, pending: 0, total: 1, items: [{ name: "Tests", state: "passed" }] }),
        now: 100_000,
        onOpen: vi.fn(),
      }),
    );
    expect(passed).toContain('data-tone="ok"');
    expect(passed).toContain("Tests passed.");

    const countOnly = renderToString(
      createElement(LanesView, {
        rows: rowWithChecks({ passed: 2, failed: 1, pending: 0, total: 3 }),
        now: 100_000,
        onOpen: vi.fn(),
      }),
    );
    expect(countOnly).toContain("1 failing");

    const none = renderToString(createElement(LanesView, { rows: rowWithChecks({ passed: 0, failed: 0, pending: 0, total: 0 }), now: 100_000, onOpen: vi.fn() }));
    expect(none).not.toContain("lane-pr-checks");
    const unknown = renderToString(createElement(LanesView, { rows: rowWithChecks(null), now: 100_000, onOpen: vi.fn() }));
    expect(unknown).not.toContain("lane-pr-checks");
  });

  it("masks secrets in check names and draws cleanly in all four languages", () => {
    const secret = `ghp_${"D".repeat(36)}`;
    const masked = renderToString(
      createElement(LanesView, {
        rows: rowWithChecks({
          passed: 0,
          failed: 1,
          pending: 0,
          total: 1,
          items: [{ name: `lint ${secret}`, state: "failed" }],
        }),
        now: 100_000,
        onOpen: vi.fn(),
      }),
    );
    expect(masked).not.toContain(secret);
    expect(masked).toContain("lint •••• failed.");

    const named = rowWithChecks({
      passed: 1,
      failed: 1,
      pending: 0,
      total: 2,
      items: [
        { name: "lint", state: "failed" },
        { name: "Tests", state: "passed" },
      ],
    });
    for (const lang of LANGS) {
      setLang(lang);
      const out = renderToString(createElement(LanesView, { rows: named, now: 100_000, onOpen: vi.fn() }));
      expect(out, lang).toContain("lint");
      expect(out, lang).toContain("Tests");
      expect(out, lang).not.toMatch(/prs\.checks\.|\{[a-z]+\}/);
    }
    setLang("en");
  });
});
