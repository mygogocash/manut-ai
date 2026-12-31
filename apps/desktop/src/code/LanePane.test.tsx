// The pane beside a lane (src/code/LanePane.tsx, the design canvas's Code board, "What to look at"): the chips Diff, Preview and
// Tests, and what each shows. Drawn with react-dom/server from props, and its buttons read from the elements it returns (the view
// uses no hooks). The project is the canvas's northlight-portal, and the numbers are the canvas's (14 tests, `src/checkout.tsx`
// +6 -1).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICT, LANGS, setLang } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import { getStore } from "../state/store";
import { changeMark, type LaneReview } from "./laneFolder";
import type { PaneScopes } from "./PaneDiff";
import { newestFirst } from "./changes";
import { emptyLane, laneTests, noteLane, type LaneRecord } from "./lane";
import { isLaneChat } from "./laneStore";
import { buildRepairRevision, clearAllTestRepairState, MAX_REPAIR_PROMPT, reconcileTestRun } from "./testRepair";
import type { LanePreviewProps } from "./LanePreview";
import type { Need } from "./preview";
import { diffKey, OPEN_FILES, setViewed } from "./viewedDiff";
import { NOT_STARTED, SHOWN, type PreviewRun } from "./previewRun";
import type { PreviewRecord } from "./previewStore";
import { withoutTags } from "../withoutTags";

// A diff scrolls itself into view when it opens, by an effect that no server render runs: the two hooks it uses are stood in for, a ref
// whose element records the scroll and a layout effect that runs at once, so the pane can be seen not to scroll (it is not opened by a click).
const scrolled = vi.fn();
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useId: () => "id",
    useState: <T,>(initial: T | (() => T)) => [typeof initial === "function" ? (initial as () => T)() : initial, () => undefined],
    useMemo: (make: () => unknown) => make(),
    useRef: (initial: unknown) => ({ current: initial === null ? { scrollIntoView: scrolled } : initial }),
    useEffect: () => undefined,
    useLayoutEffect: (effect: () => void) => {
      effect();
    },
  };
});

const { LanePaneView, openCodeSettings, ownFolderOf, commitWordsFor, diffSignatureOf, repairSignalOf, buildPreviewFixPrompt, buildTestFixPrompt, applyLaneTryFix } = await import("./LanePane");
import { clearDrafts, draftLeftOut, getDraft, MAX_DRAFT, setDraft } from "../app/drafts";
import { listenForWords } from "../chat/parts/boxWords";
type LanePaneProps = Parameters<typeof LanePaneView>[0];

const KEY = ["sk", "FAKE0000000000000000TEST"].join("-");
const SHOP: Need = { name: "PROMPTPAY_ID", kind: "shop_id" };
const STRIPE: Need = { name: "STRIPE_SECRET_KEY", kind: "key" };

const file = (path: string, lines: string[], added: number, removed = 0, kind: DiffFile["kind"] = "update"): DiffFile => ({ path, kind, lines: ["@@ -12,3 +12,9 @@", ...lines], added, removed });
const CHECKOUT = file("src/checkout.tsx", ["   const total = invoice.items.reduce(sum, 0);", "-  return <PayByTransfer amount={total} />;", "+  const qr = promptPayQR(PAYEE_ID, total);"], 6, 1);
const PROMPTPAY = file("src/promptpay.ts", ["+export function promptPayQR(id: string, amount: number) {", "+  return `00020101${id}${amount}`;", "+}"], 38, 0, "add");

type Ev = { event: string; [k: string]: unknown };
const feed = (events: Ev[]): LaneRecord => events.reduce((lane, ev, i) => noteLane(lane, ev, new Date(2026, 10, 25, 10, 2, i).getTime()), emptyLane());
const ran = (command: string, ok: boolean, output?: string): Ev[] => [
  { event: "tool.start", tool_id: "t1", name: "terminal", detail: command },
  { event: "tool.end", tool_id: "t1", name: "", ok, ms: 40, ...(output === undefined ? {} : { output }) },
];
const PASS14 = " Test Files  2 passed (2)\n      Tests  14 passed (14)\n";
const FAIL1 = " FAIL  tests/promptpay.test.ts > locks the amount into the QR\n      Tests  1 failed | 13 passed (14)\n";
/** A real run's output, as testRun.test.ts reads it (__fixtures__/test-output). */
const fixture = (name: string) => readFileSync(join(__dirname, "__fixtures__", "test-output", `${name}.txt`), "utf8");

/** The lane's own folder, and the canvas's project in it: a Vite app whose `dev` script pnpm runs. */
const DIR = "/home/you/.manut/lanes/northlight-portal/promptpay-qr";
const PACKAGE = JSON.stringify({ scripts: { dev: "vite" } });
const record = (over: Partial<PreviewRecord> = {}): PreviewRecord => ({
  dir: DIR,
  reading: false,
  project: { packageJson: PACKAGE, files: ["package.json", "pnpm-lock.yaml"], envExample: null },
  plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev" },
  readWhy: null,
  run: NOT_STARTED,
  openFailed: false,
  token: 0,
  ...over,
});
const run = (over: Partial<PreviewRun>): PreviewRun => ({ ...NOT_STARTED, label: "pnpm run dev", since: 1, ...over });
/** The app's own page, as the desktop app on macOS serves it. */
const APP = { origin: "tauri://localhost", windows: false };
const previewOf = (over: Partial<LanePreviewProps> = {}): LanePreviewProps => ({
  dir: DIR,
  record: record(),
  samples: [],
  onStart: vi.fn(),
  onStop: vi.fn(),
  onOpen: vi.fn(),
  here: APP,
  reloads: 0,
  onReload: vi.fn(),
  ...over,
});

const props = (over: Partial<LanePaneProps> = {}): LanePaneProps => ({
  view: "diff",
  onView: vi.fn(),
  files: [],
  needs: [],
  asked: null,
  onAdd: vi.fn(),
  preview: previewOf(),
  tests: laneTests(emptyLane()),
  time: (ms) => `${new Date(ms).getHours()}:${String(new Date(ms).getMinutes()).padStart(2, "0")}`,
  ...over,
});

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "object" && "type" in el.type) {
    const inner = (el.type as { type: (props: unknown) => ReactNode }).type;
    // Every kit button is drawn inside one memo component that holds the `useId` of its reason (packages/ui-kit, `Reasoned`). It is
    // passed over to the button in its children, as a Fragment is, since a hook cannot be called outside a render.
    return drawn(inner.name === "Reasoned" ? (el.props.children as ReactNode) : inner(el.props));
  }
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byId = (p: LanePaneProps, id: string) => drawn(LanePaneView(p)).filter((e) => e.props["data-testid"] === id);
const html = (p: LanePaneProps) => renderToString(createElement(LanePaneView, p));
/** The text the pane says, once its markup is gone (the server's markers between two pieces of text too). */
const words = (p: LanePaneProps) => withoutTags(html(p).replace(/<!-- -->/g, "")).replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => scrolled.mockClear());
afterEach(() => {
  setLang("en");
  clearAllTestRepairState();
  clearDrafts();
});

describe("which chats are a lane's", () => {
  it("are the coding sessions that run as a chat in the app, and no other", () => {
    expect(isLaneChat("agent:s1")).toBe(true);
    expect(isLaneChat("agent:0d9a-77")).toBe(true);
    // a bot's own chat, a thread, a Hermes folder chat, and no chat at all
    for (const key of ["kami", "thread:kami/t1", "folder:/Users/fon/shop", "omh-tui", "agentx:s1", " agent:s1", "", null, undefined]) {
      expect(isLaneChat(key), String(key)).toBe(false);
    }
  });
});

describe("the pane's four chips", () => {
  it("are Diff, Preview, Tests and Files, in the group the canvas names What to look at", () => {
    const out = html(props());
    expect(out).toContain('aria-label="What to look at"');
    const chips = ["diff", "preview", "tests", "files"].map((v) => byId(props(), `lane-chip-${v}`)[0]);
    expect(chips.map((c) => (c.props.children as string))).toEqual(["Diff", "Preview", "Tests", "Files"]);
    expect(out.indexOf("Diff")).toBeLessThan(out.indexOf("Preview"));
    expect(out.indexOf("Preview")).toBeLessThan(out.indexOf("Tests"));
  });

  it("ends the chips' row with the lane's cost line once its agent reported what a turn used, and draws nothing before (item 247b)", async () => {
    const { CostLine } = await import("../chat/parts/Header");
    const cost = (spent: Parameters<typeof CostLine>[0]["spent"]) => props({ cost: createElement(CostLine, { spent }) });
    const out = html(cost({ turns: 2, tokens: 43_405 }));
    expect(words(cost({ turns: 2, tokens: 43_405 }))).toContain("Since opened: 43,405 tokens");
    // in the chips' group, after the last chip
    const group = out.slice(out.indexOf('role="group"'), out.indexOf("</div>", out.indexOf('role="group"')));
    expect(group.indexOf("Files")).toBeLessThan(group.indexOf('data-testid="head-cost"'));
    expect(html(cost(undefined))).not.toContain("head-cost");
    expect(html(cost({ turns: 1 }))).not.toContain("head-cost");
  });

  it("start the pane, as the board's do: Put up for review and Merge are the lane's top bar's (item 167e), and nothing offers a Commit, a Push or a Discard", () => {
    for (const view of ["diff", "preview", "tests"] as const) {
      // the Diff with its review's switches too (item 146), whose Commits and Not committed are views, not acts
      const p = props({ view, files: [CHECKOUT, PROMPTPAY], scopes: { scope: "all", onScope: vi.fn(), review: null, failed: false } });
      const out = html(p);
      expect(out.indexOf("<aside")).toBeLessThan(out.indexOf('role="group"'));
      // the chips are the pane's first thing: nothing stands between the pane's start and its group
      expect(out.slice(out.indexOf("<aside"), out.indexOf('role="group"'))).not.toContain("<button");
      for (const id of ["review", "review-start", "review-merge-start", "lane-step-button"]) expect(out, `${view} ${id}`).not.toContain(`data-testid="${id}"`);
      for (const b of drawn(LanePaneView(p)).filter((e) => e.type === "button")) {
        const name = withoutTags(renderToString(b));
        expect(name, view).not.toMatch(/\b(commit|push|discard|merge)\b|put up for review/i);
      }
    }
  });

  it("press the one that is shown, Diff when nothing was picked", () => {
    const pressed = (view: LanePaneProps["view"]) => ["diff", "preview", "tests", "files"].filter((v) => byId(props({ view }), `lane-chip-${v}`)[0].props["aria-pressed"] === true);
    expect(pressed("diff")).toEqual(["diff"]);
    expect(pressed("preview")).toEqual(["preview"]);
    expect(pressed("tests")).toEqual(["tests"]);
    expect(pressed("files")).toEqual(["files"]);
  });

  it("pick their view when pressed, and are buttons that submit nothing", () => {
    for (const v of ["diff", "preview", "tests", "files"] as const) {
      const p = props();
      const chip = byId(p, `lane-chip-${v}`)[0];
      expect(chip.type).toBe("button");
      expect(chip.props.type).toBe("button");
      (chip.props.onClick as () => void)();
      expect(p.onView).toHaveBeenCalledWith(v);
    }
  });

  it("show one view at a time, and say which in the pane's own mark", () => {
    // what each view says when it has nothing to show: said by that view alone
    const says = { diff: "lane-diff-none", preview: "lane-preview", tests: "lane-tests-none" } as const;
    for (const view of ["diff", "preview", "tests"] as const) {
      const out = html(props({ view }));
      expect(out).toContain(`data-view="${view}"`);
      for (const other of ["diff", "preview", "tests"] as const) {
        expect(out.includes(`data-testid="lane-view-${other}"`), `${view} holds the ${other} view`).toBe(other === view);
        expect(out.includes(`data-testid="${says[other]}"`), `${view} shows what ${other} says`).toBe(other === view);
      }
    }
  });
});

// item 251b: the canvas's Code board ends on this line, which says what the owner's view is and links to the setting that chooses it. The
// pane is the developer's view, so the line is the way to the other.
describe("the board's last line under the chips", () => {
  const marked = (out: string, id: string) => out.indexOf(`data-testid="${id}"`);

  it("is drawn once, between the chips and the view they pick, in the pane's own quiet text", () => {
    const out = html(props());
    expect(out.match(/data-testid="lane-pane-hint"/g)).toHaveLength(1);
    expect(marked(out, "lane-chip-files")).toBeLessThan(marked(out, "lane-pane-hint"));
    expect(marked(out, "lane-pane-hint")).toBeLessThan(marked(out, "lane-view-diff"));
    // the mark (`data-pane-hint`) is how a close heard from the other window finds out that the focus is on this line (code/paneHint.ts)
    expect(out).toMatch(/<p class="mut lp-hint" data-testid="lane-pane-hint" data-pane-hint="">/);
    expect(words(props())).toContain("An owner sees only Kit's note. A developer gets the Diff, the Preview and the Tests.");
  });

  it("is under every chip, since the chips are one group and the line belongs to the pane", () => {
    for (const view of ["diff", "preview", "tests", "files"] as const) expect(html(props({ view })), view).toContain('data-testid="lane-pane-hint"');
  });

  it("has no link until the pane is told where it goes, and then one, a button that submits nothing and sends the person there once", () => {
    expect(byId(props(), "lane-pane-hint-link")).toHaveLength(0);
    expect(html(props())).not.toContain("Change what you see in Settings");
    const onSettings = vi.fn();
    const link = byId(props({ onSettings }), "lane-pane-hint-link");
    expect(link).toHaveLength(1);
    expect(link[0].type).toBe("button");
    expect(link[0].props.type).toBe("button");
    expect(link[0].props.className).toBe("lk");
    expect(link[0].props.children).toBe("Change what you see in Settings");
    (link[0].props.onClick as () => void)();
    expect(onSettings).toHaveBeenCalledTimes(1);
    // the link ends the line it belongs to
    expect(words(props({ onSettings }))).toContain("the Tests. Change what you see in Settings");
  });

  it("goes to Settings › Under the hood › Code, where Show the code is", () => {
    openCodeSettings();
    const { ui } = getStore().getState();
    expect(ui.view).toBe("settings");
    expect(ui.settingsPage).toBe("code");
  });

  it("is said in each language with that language's own words, line and link", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = words(props({ onSettings: vi.fn() }));
      expect(out, lang).toContain(DICT[lang]["lane.pane.viewHint"]);
      expect(out, lang).toContain(DICT[lang]["lane.pane.viewLink"]);
      if (lang !== "en") {
        expect(DICT[lang]["lane.pane.viewHint"], lang).not.toBe(DICT.en["lane.pane.viewHint"]);
        expect(DICT[lang]["lane.pane.viewLink"], lang).not.toBe(DICT.en["lane.pane.viewLink"]);
      }
    }
  });

  // item 358: the line can be closed, and a closed line stays closed on this Mac (code/paneHint.ts, which the stateful pane reads)
  it("has no close until the pane is told what closing does, and then one that gives the pressed button to it", () => {
    expect(byId(props({ onSettings: vi.fn() }), "lane-pane-hint-close")).toHaveLength(0);
    const onHintClose = vi.fn();
    const close = byId(props({ onHintClose }), "lane-pane-hint-close");
    expect(close).toHaveLength(1);
    expect(close[0].type).toBe("button");
    expect(close[0].props.type).toBe("button");
    // a glyph on screen, and the words for a screen reader and the pointer's tooltip
    expect(close[0].props.children).toBe("×");
    expect(close[0].props["aria-label"]).toBe("Close this tip");
    expect(close[0].props.title).toBe("Close this tip");
    // it hands over the button that was pressed, so focus can leave it before the line goes
    const pressed = { id: "the button" } as unknown as HTMLElement;
    (close[0].props.onClick as (e: { currentTarget: HTMLElement }) => void)({ currentTarget: pressed });
    expect(onHintClose).toHaveBeenCalledTimes(1);
    expect(onHintClose).toHaveBeenCalledWith(pressed);
  });

  it("keeps its link beside the close while it shows, and the close is the line's last control", () => {
    const out = html(props({ onSettings: vi.fn(), onHintClose: vi.fn() }));
    expect(out).toContain('data-testid="lane-pane-hint-link"');
    expect(marked(out, "lane-pane-hint-link")).toBeLessThan(marked(out, "lane-pane-hint-close"));
  });

  it("is not drawn once it is closed, with its link and its close, and the chips and the view are as they were", () => {
    const shown = html(props({ onSettings: vi.fn(), onHintClose: vi.fn() }));
    const out = html(props({ onSettings: vi.fn(), onHintClose: vi.fn(), hintShown: false }));
    for (const gone of ["lane-pane-hint", "lane-pane-hint-link", "lane-pane-hint-close", "lp-hint"]) expect(out, gone).not.toContain(gone);
    for (const kept of ["lane-chip-diff", "lane-chip-preview", "lane-chip-tests", "lane-chip-files", "lane-view-diff"]) expect(out, kept).toContain(`data-testid="${kept}"`);
    // and the only difference is the line itself
    expect(out.length).toBeLessThan(shown.length);
  });

  it("names its close in each language's own words", () => {
    for (const lang of LANGS) {
      setLang(lang);
      expect(html(props({ onHintClose: vi.fn() })), lang).toContain(`aria-label="${DICT[lang]["lane.pane.viewClose"]}"`);
      if (lang !== "en") expect(DICT[lang]["lane.pane.viewClose"], lang).not.toBe(DICT.en["lane.pane.viewClose"]);
    }
  });
});

describe("Diff", () => {
  it("says Kit has changed no file yet when it has changed none", () => {
    const out = words(props());
    expect(out).toContain("Kit has not changed any file yet.");
    expect(byId(props(), "lane-diff-none")).toHaveLength(1);
    expect(html(props())).not.toContain("lane-diff-file");
  });

  it("shows each file the session changed with its added and removed counts, in the order given", () => {
    const out = html(props({ files: [CHECKOUT, PROMPTPAY] }));
    expect(out.match(/data-testid="lane-diff-file"/g)).toHaveLength(2);
    expect(out.indexOf("src/checkout.tsx")).toBeLessThan(out.indexOf("src/promptpay.ts"));
    expect(words(props({ files: [CHECKOUT] }))).toContain("src/checkout.tsx +6 −1");
    expect(words(props({ files: [PROMPTPAY] }))).toContain("src/promptpay.ts new +38");
    expect(words(props({ files: [CHECKOUT] }))).not.toContain("Kit has not changed any file yet.");
  });

  it("draws the changes as the timeline draws them, and numbers the lines: the added and removed lines, and the lines about them", () => {
    const out = html(props({ files: [CHECKOUT] }));
    expect(out).toContain('class="dv-l add n"');
    expect(out).toContain('class="dv-l del n"');
    expect(out).toContain('class="dv-l ctx n"');
    expect(out).toContain("const qr = promptPayQR(PAYEE_ID, total);");
    expect(out).toContain('class="dv-l hunk"');
  });

  it("does not scroll itself into view, as a diff opened by a click does: nothing opened this one", () => {
    html(props({ files: [CHECKOUT] }));
    expect(scrolled).not.toHaveBeenCalled();
  });

  it("has its own ids, so the timeline's diffs are the only ones the chat's own ids count", () => {
    const out = html(props({ files: [CHECKOUT] }));
    expect(out).toContain('data-testid="lane-diff-view"');
    expect(out).toContain('data-testid="lane-diff-body"');
    for (const own of ["diff-view", "diff-file", "diff-body"]) expect(out.includes(`data-testid="${own}"`), own).toBe(false);
  });

  it("hides a key in a changed line, as the timeline does", () => {
    const keyed = file("src/config.ts", [`+export const PROMPTPAY_KEY = "${KEY}";`, `-export const OLD = "${KEY}";`], 1, 1);
    const out = html(props({ files: [keyed] }));
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("sk-FAKE");
    expect(out).toContain("••••");
    // a key typed into a context line is hidden too
    const ctx = file("src/config.ts", [` const k = "${KEY}";`, "+x"], 1);
    expect(html(props({ files: [ctx] }))).not.toContain(KEY);
  });

  it("says how many lines of a long change were not sent", () => {
    expect(words(props({ files: [{ ...CHECKOUT, more: 40 }] }))).toContain("40 more lines");
  });
});

describe("Preview", () => {
  const preview = (over: Partial<LanePaneProps> = {}) => props({ view: "preview", ...over });
  const withRun = (r: Partial<PreviewRun>, over: Partial<PreviewRecord> = {}) => preview({ preview: previewOf({ record: record({ run: run(r), ...over }) }) });
  // a press is handed the click as React hands it: the kit's button, held while it works, turns that click away with it
  const click = { preventDefault: () => undefined };
  const press = (p: LanePaneProps, id: string) => (byId(p, id)[0].props.onClick as (e: typeof click) => void)(click);
  const ids = (p: LanePaneProps) => drawn(LanePaneView(p)).map((e) => e.props["data-testid"]).filter(Boolean);

  it("names the exact command before anything runs, with Start, which is what starts it", () => {
    const p = preview();
    const out = words(p);
    expect(out).toContain("Start runs this in the lane's own folder, with a sample for each secret:");
    expect(byId(p, "lane-preview-command")[0].props.children).toEqual(["$ ", "pnpm run dev"]);
    expect(byId(p, "lane-preview-start")).toHaveLength(1);
    expect(words(p)).toContain(" Start ");
    press(p, "lane-preview-start");
    expect(p.preview.onStart).toHaveBeenCalledTimes(1);
    expect(byId(p, "lane-preview")[0].props["data-phase"]).toBe("idle");
    // `dev` is only a name: what it runs is said under it, from package.json
    expect(byId(p, "lane-preview-script")).toHaveLength(0);
    const said = preview({ preview: previewOf({ record: record({ plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev", script: { name: "dev", text: "vite --port 5173" } } }) }) });
    expect(words(said)).toContain("The dev script runs: vite --port 5173");
  });

  it("offers no Start in the developer's own folder, and says the preview runs only in a lane's own folder", () => {
    const p = preview({ preview: previewOf({ dir: null }) });
    expect(words(p)).toContain("The preview runs only in a lane's own folder. This session works in your own folder, which can hold your real .env.local, so nothing is started here.");
    expect(byId(p, "lane-preview-start")).toHaveLength(0);
    expect(byId(p, "lane-preview-command")).toHaveLength(0);
  });

  it("says why there is no command in plain words, and offers no Start", () => {
    const said = {
      no_package_json: "This folder has no package.json, so there is nothing to start.",
      unreadable: "Its package.json could not be read, so there is nothing to start.",
      no_script: "Its package.json has no dev, start, preview or serve script to start.",
      refused: "Its start scripts look like they publish or deploy, so the app does not run them.",
    } as const;
    for (const [why, line] of Object.entries(said)) {
      const p = preview({ preview: previewOf({ record: record({ plan: { none: why as keyof typeof said } }) }) });
      expect(words(p), why).toContain(line);
      expect(byId(p, "lane-preview-start"), why).toHaveLength(0);
      expect(byId(p, "lane-preview-command"), why).toHaveLength(0);
    }
  });

  it("says it is reading the folder until it has, and why it could not", () => {
    expect(words(preview({ preview: previewOf({ record: record({ plan: null, project: null, reading: true }) }) }))).toContain("Reading the project…");
    const unread = preview({ preview: previewOf({ record: record({ plan: null, project: null, readWhy: "not_a_lane" }) }) });
    expect(byId(unread, "lane-preview-unread")[0].props.children).toBe("this is not a lane's own folder.");
    expect(byId(unread, "lane-preview-start")).toHaveLength(0);
  });

  it("while it starts, says so with its command and Stop, and offers no second Start", () => {
    const p = withRun({ phase: "starting", id: 3 });
    expect(byId(p, "lane-preview-state")[0].props.children).toBe("Starting…");
    expect(byId(p, "lane-preview-command")[0].props.children).toEqual(["$ ", "pnpm run dev"]);
    expect(byId(p, "lane-preview-start")).toHaveLength(0);
    press(p, "lane-preview-stop");
    expect(p.preview.onStop).toHaveBeenCalledTimes(1);
  });

  it("running, says where with Reload, Open in browser and Stop, and draws the page at that very address in a sandboxed frame", () => {
    const p = withRun({ phase: "running", id: 3, url: "http://localhost:5173/" });
    expect(byId(p, "lane-preview-state")[0].props.children).toBe("Running at http://localhost:5173/");
    const buttons = drawn(LanePaneView(p)).filter((e) => e.type === "button" && String(e.props["data-testid"]).startsWith("lane-preview-"));
    expect(buttons.map((b) => b.props["data-testid"])).toEqual(["lane-preview-reload", "lane-preview-open", "lane-preview-stop"]);
    expect(words(p)).toContain(" Reload Open in browser Stop ");
    press(p, "lane-preview-reload");
    expect(p.preview.onReload).toHaveBeenCalledTimes(1);
    press(p, "lane-preview-open");
    expect(p.preview.onOpen).toHaveBeenCalledTimes(1);
    press(p, "lane-preview-stop");
    expect(p.preview.onStop).toHaveBeenCalledTimes(1);
    const [frame] = byId(p, "lane-preview-frame");
    expect(frame.type).toBe("iframe");
    expect(frame.props).toMatchObject({
      src: "http://localhost:5173/",
      sandbox: "allow-scripts allow-same-origin allow-forms",
      referrerPolicy: "no-referrer",
      title: "The page at http://localhost:5173/",
    });
    // the one frame, and nothing else of the project's: no webview, object, embed, form or link of its own
    expect(html(p).match(/<iframe/g)).toHaveLength(1);
    expect(html(p)).not.toMatch(/<(webview|object|embed|form|a )/);
    expect(byId(p, "lane-preview-frame-note")[0].props.children).toBe("Pop-ups, downloads and links to other sites do not open here. Open in browser shows the whole page.");
    expect(byId(p, "lane-preview-noframe")).toHaveLength(0);
    expect(byId(p, "lane-preview-open-failed")).toHaveLength(0);
    const failed = withRun({ phase: "running", id: 3, url: "http://localhost:5173/" }, { openFailed: true });
    expect(byId(failed, "lane-preview-open-failed")[0].props.children).toBe("The browser could not be opened.");
  });

  it("keeps the same sandbox and loopback rule for a discovered silent preview", () => {
    const silent = (detectedUrl: string | null) => preview({ preview: previewOf({ record: record({
      run: run({ phase: "quiet", id: 3, url: null }), detectedUrl,
    }) }) });
    const p = silent("http://localhost:3000/");
    expect(byId(p, "lane-preview-frame")[0].props).toMatchObject({
      src: "http://localhost:3000/", sandbox: "allow-scripts allow-same-origin allow-forms", referrerPolicy: "no-referrer",
    });
    expect(byId(silent(null), "lane-preview-frame")).toHaveLength(0);
    expect(byId(silent("https://another.example/"), "lane-preview-frame")).toHaveLength(0);
  });

  it("makes the frame again at the same address on each Reload, and puts it under the preview's box, before the samples", () => {
    const at = (reloads: number) => {
      const p = preview({ preview: previewOf({ reloads, record: record({ run: run({ phase: "running", id: 3, url: "http://localhost:5173/" }) }) }) });
      return byId(p, "lane-preview-frame")[0];
    };
    expect(at(0).key).toBe("http://localhost:5173/#0");
    expect(at(1).key).toBe("http://localhost:5173/#1");
    expect(at(1).props.src).toBe("http://localhost:5173/");
    const p = preview({ preview: previewOf({ samples: ["PROMPTPAY_ID"], record: record({ run: run({ phase: "running", id: 3, url: "http://localhost:5173/" }) }) }) });
    const order = ids(p).filter((id) => ["lane-preview", "lane-preview-page", "lane-preview-frame-note", "lane-preview-samples"].includes(String(id)));
    expect(order).toEqual(["lane-preview", "lane-preview-page", "lane-preview-frame-note", "lane-preview-samples"]);
  });

  it("draws the frame only while it runs at an address: not while it starts, prints none, is being stopped, or after it ended", () => {
    for (const r of [
      { phase: "starting", id: 3 },
      { phase: "quiet", id: 3, lines: ["Compiling…"] },
      { phase: "stopping", id: 3, url: "http://localhost:5173/" },
      { phase: "stopped", url: "http://localhost:5173/" },
      { phase: "ended", code: 1, url: "http://localhost:5173/", lines: ["Error"] },
      { phase: "failed", why: "running" },
      { phase: "running", id: 3, url: null },
    ] as Partial<PreviewRun>[]) {
      const p = withRun(r);
      expect(html(p), r.phase).not.toContain("<iframe");
      expect(byId(p, "lane-preview-reload"), r.phase).toHaveLength(0);
      expect(byId(p, "lane-preview-frame-note"), r.phase).toHaveLength(0);
    }
  });

  it("keeps Open in browser and says why when the address cannot be shown inside the app", () => {
    const said = {
      unnamed: [{ url: "http://[::1]:5173/" }, APP, "The app shows a page inside it only at localhost. Open this one in your browser."],
      own: [{ url: "http://localhost:5207/" }, { origin: "http://localhost:5207", windows: false }, "This is the app's own address, so the page is not shown inside the app."],
      windows: [{ url: "http://localhost:5173/" }, { origin: "http://tauri.localhost", windows: true }, "On Windows the page is not shown inside the app yet. Open it in your browser."],
      not_loopback: [{ url: "http://192.168.1.5:5173/" }, APP, "This is not an address of this computer, so the page is not shown here."],
    } as const;
    for (const [why, [r, here, line]] of Object.entries(said)) {
      const p = preview({ preview: previewOf({ here, record: record({ run: run({ phase: "running", id: 3, ...r }) }) }) });
      expect(html(p), why).not.toContain("<iframe");
      expect(byId(p, "lane-preview-noframe")[0].props["data-why"], why).toBe(why);
      expect(byId(p, "lane-preview-noframe")[0].props.children, why).toBe(line);
      expect(byId(p, "lane-preview-reload"), why).toHaveLength(0);
      expect(byId(p, "lane-preview-open"), why).toHaveLength(1);
      expect(byId(p, "lane-preview-stop"), why).toHaveLength(1);
    }
  });

  it("stopping, its Stop is busy and pressing it again does nothing", () => {
    const p = withRun({ phase: "stopping", id: 3 });
    const stop = byId(p, "lane-preview-stop")[0];
    expect(stop.props["aria-busy"]).toBe(true);
    // still focusable, so the keyboard is not thrown out of the place it was in, and unavailable to assistive technology
    expect(stop.props["aria-disabled"]).toBe(true);
    expect(stop.props.disabled).toBeUndefined();
    // the kit's button holds both of its faces and shows the one that is not hidden: the verb, as the hand-built one said it
    const shown = drawn(stop.props.children as ReactNode).filter((e) => e.props.className === "k-face" && e.props["aria-hidden"] === undefined);
    expect(shown.map((f) => withoutTags(renderToString(f), ""))).toEqual(["Stopping"]);
    press(p, "lane-preview-stop");
    expect(p.preview.onStop).not.toHaveBeenCalled();
    expect(byId(p, "lane-preview-start")).toHaveLength(0);
  });

  it("stopped, says so and offers Start again with the command it would run", () => {
    const p = withRun({ phase: "stopped" });
    expect(byId(p, "lane-preview-state")[0].props.children).toBe("Stopped.");
    expect(byId(p, "lane-preview-start")[0].props.children).toBe("Start again");
    press(p, "lane-preview-start");
    expect(p.preview.onStart).toHaveBeenCalledTimes(1);
  });

  it("ended by itself, says its exit code and its last few lines with any key hidden, and offers Start again", () => {
    const lines = [...Array.from({ length: 10 }, (_, i) => `line ${i}`), "Error: Cannot find module 'vite'", `- loaded with STRIPE_SECRET_KEY ${KEY}`];
    const p = withRun({ phase: "ended", code: 1, lines });
    expect(byId(p, "lane-preview-state")[0].props.children).toBe(
      "It ended by itself (exit 1). The preview server stopped unexpectedly. Press Start again to restart it.",
    );
    const shown = byId(p, "lane-preview-lines")[0].props.children as string;
    expect(shown.split("\n")).toHaveLength(SHOWN);
    expect(shown).toContain("Error: Cannot find module 'vite'");
    expect(shown).not.toContain(KEY);
    expect(shown).toContain("••••");
    expect(shown).not.toContain("line 0");
    expect(html(p)).not.toContain(KEY);
    expect(byId(p, "lane-preview-start")[0].props.children).toBe("Start again");
    expect(byId(withRun({ phase: "ended", code: null }), "lane-preview-state")[0].props.children).toBe(
      "It ended by itself. The preview server stopped unexpectedly. Press Start again to restart it.",
    );
  });

  it("that could not start, says why in words, and offers Start again", () => {
    const said: [string, string][] = [
      ["missing:pnpm", "Could not start: pnpm is not installed on this computer."],
      ["changed", "Could not start: package.json changed after it was read. Look at the command again and press Start."],
      ["running", "Could not start: a preview of this lane is running already."],
      ["unsupported", "Could not start: the preview runs on macOS and Linux for now."],
      [`spawn: Permission denied ${KEY}`, "Could not start: spawn: Permission denied ••••"],
    ];
    for (const [why, line] of said) {
      const p = withRun({ phase: "failed", why });
      expect(byId(p, "lane-preview-state")[0].props.children, why).toBe(line);
      expect(byId(p, "lane-preview-start")[0].props.children, why).toBe("Start again");
    }
  });

  it("that printed no address in its first minute, says so with its last lines and Stop", () => {
    const p = withRun({ phase: "quiet", id: 3, lines: ["Compiling the first build…"] });
    expect(byId(p, "lane-preview-state")[0].props.children).toBe("It is running, but has not printed an address the app can open.");
    expect(byId(p, "lane-preview-lines")[0].props.children).toBe("Compiling the first build…");
    expect(byId(p, "lane-preview-stop")).toHaveLength(1);
    expect(byId(p, "lane-preview-open")).toHaveLength(0);
  });

  it("offers no Start again once the folder has no command, and says why instead", () => {
    const p = withRun({ phase: "stopped" }, { plan: { none: "no_script" } });
    expect(byId(p, "lane-preview-start")).toHaveLength(0);
    expect(words(p)).toContain("Its package.json has no dev, start, preview or serve script to start.");
  });

  it("names the secrets it runs on samples, and never a value", () => {
    const p = preview({ preview: previewOf({ samples: ["PROMPTPAY_ID", "STRIPE_SECRET_KEY"] }), needs: [SHOP, STRIPE] });
    expect(byId(p, "lane-preview-samples")[0].props.children).toBe("Secrets run on samples: PROMPTPAY_ID and STRIPE_SECRET_KEY.");
    const out = html(p);
    expect(out).not.toContain("0000000000");
    expect(out).not.toContain("sample-value");
    expect(out).not.toContain("sample-stripe_secret_key");
    // none to name: no line
    expect(byId(preview(), "lane-preview-samples")).toHaveLength(0);
  });

  it("shows a Sample row for each secret Kit's changed code reads, as the Code page does", () => {
    const out = words(preview({ needs: [SHOP, STRIPE] }));
    expect(out).toContain("Sample");
    expect(out).toContain("The preview has no merchant ID yet, so the QR code is a sample.");
    expect(out).toContain("Add the merchant ID");
    expect(out).toContain("The preview has no value for STRIPE_SECRET_KEY yet, so what needs it is a sample.");
    expect(byId(preview({ needs: [SHOP, STRIPE] }), "kit-sample")).toHaveLength(2);
  });

  it("shows no Sample row when the code reads no secret, and does not name the band that the chip already names", () => {
    expect(byId(preview(), "kit-sample")).toHaveLength(0);
    expect(html(preview({ needs: [SHOP] }))).not.toContain('class="band"');
  });

  it("answers Add the merchant ID with the vault's note under that secret only, and nothing is added", () => {
    const p = preview({ needs: [SHOP, STRIPE] });
    (byId(p, "kit-sample-add")[0].props.onClick as () => void)();
    expect(p.onAdd).toHaveBeenCalledWith("PROMPTPAY_ID");
    expect(words(preview({ needs: [SHOP, STRIPE] }))).not.toContain("keychain");
    const asked = words(preview({ needs: [SHOP, STRIPE], asked: "PROMPTPAY_ID" }));
    expect(asked).toContain("A real value is kept in this Mac's keychain");
    expect(html(preview({ needs: [SHOP, STRIPE], asked: "PROMPTPAY_ID" })).match(/data-testid="kit-sample-vault"/g)).toHaveLength(1);
    expect(p.preview.onStart).not.toHaveBeenCalled();
  });

  it("has Start as its only button that runs anything: the rest are the chips and Add", () => {
    const buttons = drawn(LanePaneView(preview({ needs: [SHOP, STRIPE] }))).filter((e) => e.type === "button");
    expect(buttons.map((b) => b.props["data-testid"])).toEqual(["lane-chip-diff", "lane-chip-preview", "lane-chip-tests", "lane-chip-files", "lane-preview-start", "kit-sample-add", "kit-sample-add"]);
    expect(ids(preview())).toContain("lane-preview");
  });

  it("never shows a sample value or a secret's value: only the name", () => {
    const out = html(preview({ needs: [SHOP, STRIPE] }));
    expect(out).not.toContain("0000000000");
    expect(out).not.toContain("sample-value");
  });
});

describe("Tests", () => {
  const tests = (events: Ev[]) => props({ view: "tests", tests: laneTests(feed(events)) });

  it("says no tests have run when the lane has run none", () => {
    expect(words(props({ view: "tests" }))).toContain("No tests have run in this lane yet.");
    expect(byId(props({ view: "tests" }), "lane-tests-none")).toHaveLength(1);
    expect(html(props({ view: "tests" }))).not.toContain("lane-tests-last");
    // and no box for a run in progress either
    expect(html(props({ view: "tests" }))).not.toContain("lane-tests-running");
  });

  it("shows a run that passed: its command, how many passed, and when it finished", () => {
    const p = tests(ran("pnpm test", true, PASS14));
    const out = words(p);
    expect(out).toContain("$ pnpm test");
    expect(out).toContain("14 tests passed.");
    expect(out).toContain("Finished at 10:02.");
    expect(byId(p, "lane-tests-result")[0].props["data-tone"]).toBe("ok");
    expect(html(p)).not.toContain("lane-tests-stale");
    expect(html(p)).not.toContain("lane-tests-why");
    expect(html(p)).not.toContain("lane-tests-names");
    expect(html(p)).not.toContain("lane-tests-running");
  });

  it("shows a run that failed: how many of how many, and the failing test by its name", () => {
    const p = tests(ran("pnpm test", false, FAIL1));
    const out = words(p);
    expect(out).toContain("1 of 14 tests failed. Nothing is live.");
    expect(byId(p, "lane-tests-result")[0].props["data-tone"]).toBe("err");
    expect(byId(p, "lane-tests-names")).toHaveLength(1);
    expect(out).toContain("locks the amount into the QR");
    expect(out).not.toContain("and 0 more");
  });

  it("counts the failing tests it does not name", () => {
    const many = Array.from({ length: 12 }, (_, i) => ` FAIL  a.test.ts > case ${i}`).join("\n");
    const p = tests(ran("vitest run", false, `${many}\n      Tests  12 failed (14)\n`));
    // the names the run is told by, not its output, which lists every one
    const named = withoutTags(renderToString(byId(p, "lane-tests-names")[0]));
    expect(named).toContain("case 9");
    expect(named).not.toContain("case 10");
    expect(named).toContain("and 2 more");
    expect(words(p)).toContain("case 10");
  });

  it("shows what the runner said was wrong under the failing test, as it printed it and with nothing worked out from it (item 250)", () => {
    const p = tests(ran("pnpm test", false, fixture("vitest-fail")));
    const wrong = byId(p, "lane-tests-wrong");
    expect(wrong).toHaveLength(1);
    expect(wrong[0].type).toBe("pre");
    expect(wrong[0].props.children).toBe(["AssertionError: expected '59.00' to be '590.00' // Object.is equality", 'Expected: "590.00"', 'Received: "59.00"'].join("\n"));
    // under the test's name, inside the list that names it
    const list = renderToString(byId(p, "lane-tests-names")[0]);
    expect(list).toContain("locks the amount into the QR");
    expect(list.indexOf("locks the amount into the QR")).toBeLessThan(list.indexOf("lane-tests-wrong"));
    // a run that said nothing about what was wrong has no block for it
    expect(html(tests(ran("pnpm test", false, FAIL1)))).not.toContain("lane-tests-wrong");
    expect(html(tests(ran("pnpm test", true, PASS14)))).not.toContain("lane-tests-wrong");
  });

  it("shows a run that could not be read as not confirmed, with why in words, and marks nothing as passed", () => {
    const out = words(tests(ran("pnpm test", true, "all done")));
    expect(out).toContain("Kit ran the tests, but the result could not be read. Nothing is marked as passed.");
    expect(out).toContain("What it printed has no test summary that the app can read.");
    // the sentences that say tests passed are not there: only the one that says nothing is marked as passed
    expect(out).not.toMatch(/\d+ tests? passed\.|The tests passed\./);
    const none = tests(ran("pnpm test", true));
    expect(words(none)).toContain("The agent did not hand on what the run printed.");
    expect(byId(none, "lane-tests-result")[0].props["data-tone"]).toBe("");
    // a run whose output says it passed but whose command ended in an error is no pass either
    expect(words(tests(ran("pnpm test", false, PASS14)))).toContain("The command ended with an error.");
  });

  it("says a file changed since, so the result is of older code, and keeps the result", () => {
    const p = tests([...ran("pnpm test", true, PASS14), { event: "tool.diff", tool_id: "e1", files: [] }]);
    const out = words(p);
    expect(out).toContain("A file changed after this run, so the result is of older code.");
    expect(out).toContain("14 tests passed.");
    expect(byId(p, "lane-tests-stale")).toHaveLength(1);
  });

  it("says a run is in progress with its command, above the last result", () => {
    const p = tests([...ran("pnpm test", true, PASS14), { event: "tool.start", tool_id: "t2", name: "terminal", detail: "vitest run src/promptpay.test.ts" }]);
    const out = words(p);
    expect(out).toContain("A test run is in progress.");
    expect(out).toContain("$ vitest run src/promptpay.test.ts");
    expect(out).toContain("14 tests passed.");
    expect(html(p).indexOf("lane-tests-running")).toBeLessThan(html(p).indexOf("lane-tests-last"));
    // with no run behind it, it is the only thing there, and the lane has not said it ran none
    const first = tests([{ event: "tool.start", tool_id: "t2", name: "terminal", detail: "pnpm test" }]);
    expect(words(first)).toContain("A test run is in progress.");
    expect(words(first)).not.toContain("No tests have run in this lane yet.");
    expect(html(first)).not.toContain("lane-tests-last");
  });

  it("says a run that came back with the lane's replay finished before the lane was taken up again, not at a time it never had (item 267)", () => {
    const replayed = tests(ran("pnpm test", true, PASS14).map((ev) => ({ ...ev, replay: true })));
    expect(words(replayed)).toContain("Tests 14 passed (14)");
    expect(words(replayed)).toContain("Finished before this lane was taken up again.");
    expect(words(replayed)).not.toContain("Finished at");
    expect(words(tests(ran("pnpm test", true, PASS14)))).toContain("Finished at");
  });

  it("never shows a key: not in the command that ran, nor the one that runs, nor a test's name", () => {
    const named = ` FAIL  a.test.ts > sends ${KEY} to the api\n      Tests  1 failed (1)\n`;
    const out = html(tests([...ran(`API_KEY=${KEY} pnpm test`, false, named), { event: "tool.start", tool_id: "t2", name: "terminal", detail: `vitest run --token ${KEY}` }]));
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("sk-FAKE");
    expect(out).toContain("••••");
  });

  it("shows the end of the run's output under a fold that is closed until it is opened, with any key in it hidden (item 250)", () => {
    const noisy = `${PASS14}\nprinted by a test: ${KEY} and more words\n`;
    const p = tests(ran("pnpm test", true, noisy));
    const fold = byId(p, "lane-tests-output");
    expect(fold).toHaveLength(1);
    expect(fold[0].type).toBe("details");
    expect(fold[0].props.open).toBe(false);
    const out = html(p);
    expect(out).toContain("The end of what the run printed");
    expect(out).not.toContain(KEY);
    expect(out).toContain("printed by a test: ••••");
    expect(words(p)).toContain("Tests 14 passed (14)");
    // the output sits before when the run finished, inside the same box
    expect(out.indexOf("lane-tests-output")).toBeLessThan(out.indexOf("lane-tests-at"));
    // a step that handed on no output has no fold, and a view with no run has none either
    expect(html(tests(ran("pnpm test", true)))).not.toContain("lane-tests-output");
    expect(html(props({ view: "tests" }))).not.toContain("lane-tests-output");
  });

  it("draws the fold open where the person opened it, and tells what a press on it did, so the choice outlives a run that printed nothing", () => {
    // The fold is gone from a run that handed on no output, and what is gone keeps nothing: the choice is the pane's (LanePane keeps it, as
    // it keeps the Diff's folds), and the view draws the fold from it and says what a press did.
    const events = ran("pnpm test", true, PASS14);
    const quiet = ran("pnpm test", true);
    const withFold = (e: Ev[], outputOpen: boolean, onOutputOpen = vi.fn()) => props({ view: "tests", tests: laneTests(feed(e)), outputOpen, onOutputOpen });
    expect(byId(withFold(events, true), "lane-tests-output")[0].props.open).toBe(true);
    expect(html(withFold(events, true))).toMatch(/<details[^>]*data-testid="lane-tests-output"[^>]* open=""/);
    expect(byId(withFold(events, false), "lane-tests-output")[0].props.open).toBe(false);
    expect(html(withFold(events, false))).not.toMatch(/<details[^>]* open=""/);
    // a run with no output draws no fold, whatever the choice, and the next run that has one draws it as chosen
    expect(html(withFold(quiet, true))).not.toContain("lane-tests-output");
    expect(html(withFold(events, true))).toContain("lane-tests-output");
    // a press on the fold says which way it went, as the browser has left the element
    const said = vi.fn();
    const toggle = byId(withFold(events, false, said), "lane-tests-output")[0].props.onToggle as (e: { currentTarget: { open: boolean } }) => void;
    toggle({ currentTarget: { open: true } });
    toggle({ currentTarget: { open: false } });
    expect(said.mock.calls).toEqual([[true], [false]]);
    // a view drawn with no choice given has the fold shut, as it was before the choice was kept
    expect(byId(tests(events), "lane-tests-output")[0].props.open).toBe(false);
  });

  it("never shows a key in what was wrong, or in the output, whatever the test printed", () => {
    const out = html(tests(ran("pnpm test", false, fixture("vitest-fail").replaceAll("59.00", KEY))));
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("sk-FAKE");
    expect(out).toContain("••••");
    expect(byId(tests(ran("pnpm test", false, fixture("vitest-fail").replaceAll("59.00", KEY))), "lane-tests-wrong")[0].props.children).toContain("expected '••••' to be '590.00'");
  });

  it("shows what the board's Tests box shows, drawn from the result that was read: the command, then the count", () => {
    const out = words(tests(ran("pnpm test", true, PASS14)));
    expect(out.indexOf("$ pnpm test")).toBeLessThan(out.indexOf("14 tests passed."));
  });
});

describe("the pane's words", () => {
  it("are in all four languages, for the chips and for each view", () => {
    const passed = props({ view: "tests", tests: laneTests(feed(ran("pnpm test", true, PASS14))) });
    for (const [lang, chips, line, fold] of [
      ["ko", ["Diff", "미리보기", "테스트"], "테스트 14개가 통과했어요.", "실행이 출력한 내용의 끝부분"],
      ["ja", ["Diff", "プレビュー", "テスト"], "テスト 14 件が成功しました。", "実行が出力した内容の末尾"],
      ["zh", ["Diff", "预览", "测试"], "14 个测试通过。", "这次运行输出内容的末尾"],
    ] as const) {
      setLang(lang);
      const out = html(passed);
      for (const chip of chips) expect(out, `${lang} ${chip}`).toContain(chip);
      expect(out, lang).toContain(line);
      expect(out, lang).toContain(fold);
      expect(html(props()), lang).not.toContain("Kit has not changed any file yet.");
      expect(html(props({ view: "preview" })), lang).not.toContain("Start runs this in the lane's own folder");
      const running = props({ view: "preview", preview: previewOf({ record: record({ run: run({ phase: "running", id: 3, url: "http://localhost:5173/" }) }) }) });
      expect(html(running), lang).toContain("http://localhost:5173/");
      expect(html(running), lang).not.toContain("Running at");
      expect(html(running), lang).not.toContain("Reload");
      expect(html(running), lang).not.toContain("Open in browser");
      expect(html(running), lang).not.toContain("Pop-ups, downloads");
      expect(html(running), lang).not.toContain("The page at");
    }
  });

  it("say Reload, Open in browser and what does not open in the frame in all four languages", () => {
    const running = props({ view: "preview", preview: previewOf({ record: record({ run: run({ phase: "running", id: 3, url: "http://localhost:5173/" }) }) }) });
    for (const [lang, reload, open, title] of [
      ["en", "Reload", "Open in browser", "The page at http://localhost:5173/"],
      ["ko", "새로고침", "브라우저에서 열기", "http://localhost:5173/ 페이지"],
      ["ja", "再読み込み", "ブラウザで開く", "http://localhost:5173/ のページ"],
      ["zh", "重新加载", "在浏览器中打开", "http://localhost:5173/ 的页面"],
    ] as const) {
      setLang(lang);
      expect(byId(running, "lane-preview-reload")[0].props.children, lang).toBe(reload);
      expect(byId(running, "lane-preview-open")[0].props.children, lang).toBe(open);
      expect(byId(running, "lane-preview-frame")[0].props.title, lang).toBe(title);
      expect(String(byId(running, "lane-preview-frame-note")[0].props.children).length, lang).toBeGreaterThan(10);
    }
  });
});

// The Diff as a review (item 146): scopes, the unified and side by side layouts, one file at a time, and the lane's commits and
// uncommitted work as sections. The sections hold state (whether a commit is open), so they are read from the markup, not from the
// elements the view returns.
describe("the Diff as a review", () => {
  const REVIEW: LaneReview = {
    uncommitted: { files: [PROMPTPAY], moreFiles: 0 },
    commits: [
      { id: "3f2a1bcd9e01", subject: "Add the PromptPay QR", files: [CHECKOUT, PROMPTPAY], moreFiles: 1, unread: false },
      { id: "9c8d7e6f5a43", subject: "Start the checkout page", files: [file("src/start.ts", ["+export const a = 1;"], 1)], moreFiles: 0, unread: false },
      { id: "5b4a39281706", subject: "Old commit", files: [], moreFiles: 0, unread: true },
      { id: "0f1e2d3c4b5a", subject: "An empty one", files: [], moreFiles: 0, unread: false },
    ],
    moreCommits: 2,
  };
  const scopes = (over: Partial<PaneScopes> = {}): PaneScopes => ({ scope: "all", onScope: vi.fn(), review: null, failed: false, ...over });
  const diff = (over: Partial<LanePaneProps> = {}) => props({ files: [CHECKOUT, PROMPTPAY], scopes: scopes(), ...over });
  const radios = (p: LanePaneProps, id: string) => drawn(byId(p, id)[0]).filter((e) => e.props.role === "radio");
  const prefs = (layout: "unified" | "split", one = false) => ({ layout, one });

  it("numbers the lines from the hunk's header: old and new beside a line of context, the old alone beside a removed line, the new alone beside an added one", () => {
    const out = html(diff());
    // CHECKOUT's hunk starts at 12 on both sides: the context line is 12 | 12, the removed line is 13 in the old file and the added one 13 in the new
    expect(out).toContain('data-kind="ctx" data-row="1" data-old="12" data-new="12"');
    expect(out).toContain('data-kind="del" data-row="2" data-old="13"');
    expect(out).not.toMatch(/data-kind="del" data-row="2" data-old="13" data-new/);
    expect(out).toContain('data-kind="add" data-row="3" data-new="13"');
    expect(out).not.toMatch(/data-kind="add" data-row="3" data-old/);
    // the file is named on its box, for a note on its lines
    expect(out).toContain('data-path="src/checkout.tsx"');
  });

  it("draws side by side as pairs: the removed line on the left against the added line on the right, a line of context on both", () => {
    const out = html(diff({ prefs: prefs("split") }));
    expect(out).toContain('class="dv-sr"');
    const rows = out.split('<div class="dv-sr">').slice(1);
    // the first row of CHECKOUT after the rule is its line of context: one line, on both sides
    expect(rows[0]).toContain('class="dv-l ctx n s" data-kind="ctx" data-row="1" data-side="old"');
    expect(rows[0]).toContain('class="dv-l ctx n s" data-kind="ctx" data-row="1" data-side="new"');
    // the change is one row: removed on the left, added on the right
    const change = rows.find((r) => r.includes('data-kind="del"'))!;
    expect(change).toContain('data-kind="del" data-row="2" data-side="old"');
    expect(change).toContain('data-kind="add" data-row="3" data-side="new"');
    expect(change.indexOf('data-kind="del"')).toBeLessThan(change.indexOf('data-kind="add"'));
    // one number on each side
    expect(change).toContain('<span class="dv-n" aria-hidden="true">13</span>');
  });

  it("gives the split layout's empty cell to a line only one file has", () => {
    const lone = file("src/lone.ts", ["+only added"], 1);
    const out = html(diff({ files: [lone], prefs: prefs("split") }));
    expect(out).toContain('class="dv-l n s empty" aria-hidden="true"');
    expect(out.indexOf("dv-l n s empty")).toBeLessThan(out.indexOf('data-kind="add"'));
  });

  it("gives the pane room for side by side while it is chosen, and only then", () => {
    expect(html(diff({ prefs: prefs("split") }))).toContain("data-wide");
    expect(html(diff({ prefs: prefs("unified") }))).not.toContain("data-wide");
    expect(html(diff({ prefs: prefs("split"), view: "tests" }))).not.toContain("data-wide");
  });

  it("switches between unified and side by side with a radio group that says which is chosen, and calls back with the other", () => {
    const onPrefs = vi.fn();
    const unified = diff({ onPrefs });
    expect(radios(unified, "lane-diff-layout").map((r) => [r.props.children, r.props["aria-checked"]])).toEqual([
      ["Unified", true],
      ["Side by side", false],
    ]);
    (radios(unified, "lane-diff-layout")[1].props.onClick as () => void)();
    expect(onPrefs).toHaveBeenLastCalledWith({ layout: "split" });
    (radios(unified, "lane-diff-layout")[0].props.onClick as () => void)();
    expect(onPrefs).toHaveBeenCalledTimes(1);
    const split = diff({ onPrefs, prefs: prefs("split") });
    expect(radios(split, "lane-diff-layout").map((r) => r.props["aria-checked"])).toEqual([false, true]);
    (radios(split, "lane-diff-layout")[0].props.onClick as () => void)();
    expect(onPrefs).toHaveBeenLastCalledWith({ layout: "unified" });
  });

  it("offers the layout and the list or one at a time only when there is a file to show", () => {
    expect(byId(diff({ files: [] }), "lane-diff-layout")).toHaveLength(0);
    expect(byId(diff({ files: [] }), "lane-diff-show")).toHaveLength(0);
    expect(byId(diff(), "lane-diff-layout")).toHaveLength(1);
    expect(byId(diff(), "lane-diff-show")).toHaveLength(1);
  });

  it("shows the whole list by default, with no Prev and Next, and every file", () => {
    const out = html(diff());
    expect(out.match(/data-testid="lane-diff-file"/g)).toHaveLength(2);
    expect(out).not.toContain("lane-diff-prev");
    expect(out).toContain('data-one="false"');
  });

  it("shows one file at a time with its place, and Prev and Next that stop at the ends", () => {
    const first = diff({ prefs: prefs("unified", true) });
    const out = html(first);
    const firstOne = out.slice(out.indexOf('data-testid="lane-diff-one"'));
    expect(out.match(/data-testid="lane-diff-file"/g)).toHaveLength(1);
    expect(firstOne).toContain("src/checkout.tsx");
    expect(firstOne).not.toContain("src/promptpay.ts");
    // the file column beside it still lists both files and marks the shown one selected
    expect(byId(first, "lane-diff-files-row").map((r) => [r.props["data-path"], r.props["aria-selected"]])).toEqual([
      ["src/checkout.tsx", true],
      ["src/promptpay.ts", false],
    ]);
    expect(words(first)).toContain("1 of 2");
    expect(byId(first, "lane-diff-prev")[0].props.disabled).toBe(true);
    expect(byId(first, "lane-diff-next")[0].props.disabled).toBe(false);
    expect(words(first)).toContain("Prev");
    expect(words(first)).toContain("Next");
    // the file takes the height its lines need
    expect(out).toContain('class="dv tall"');
    // Next goes to the second file, by its key and its place
    const onCurrent = vi.fn();
    (byId(diff({ prefs: prefs("unified", true), onCurrent }), "lane-diff-next")[0].props.onClick as () => void)();
    expect(onCurrent).toHaveBeenLastCalledWith({ key: "all\u0000src/promptpay.ts", was: 1 });
    // on the second file the place says so, Prev is back and Next is not
    const second = diff({ prefs: prefs("unified", true), current: { key: "all\u0000src/promptpay.ts", was: 1 }, onCurrent });
    const secondOut = html(second);
    const secondOne = secondOut.slice(secondOut.indexOf('data-testid="lane-diff-one"'));
    expect(words(second)).toContain("2 of 2");
    expect(secondOne).toContain("src/promptpay.ts");
    expect(secondOne).not.toContain("src/checkout.tsx");
    expect(byId(second, "lane-diff-files-row").map((r) => [r.props["data-path"], r.props["aria-selected"]])).toEqual([
      ["src/checkout.tsx", false],
      ["src/promptpay.ts", true],
    ]);
    expect(byId(second, "lane-diff-prev")[0].props.disabled).toBe(false);
    expect(byId(second, "lane-diff-next")[0].props.disabled).toBe(true);
    (byId(second, "lane-diff-prev")[0].props.onClick as () => void)();
    expect(onCurrent).toHaveBeenLastCalledWith({ key: "all\u0000src/checkout.tsx", was: 0 });
  });

  it("follows the file it shows when the list is read again and it has moved, and holds its place when it is gone", () => {
    const moved = diff({ files: [PROMPTPAY, CHECKOUT], prefs: prefs("unified", true), current: { key: "all\u0000src/checkout.tsx", was: 0 } });
    expect(words(moved)).toContain("2 of 2");
    expect(html(moved)).toContain("src/checkout.tsx");
    const gone = diff({ files: [PROMPTPAY], prefs: prefs("unified", true), current: { key: "all\u0000src/checkout.tsx", was: 1 } });
    expect(words(gone)).toContain("1 of 1");
  });

  it("starts one at a time at the first file when it is chosen, and says so by the switch", () => {
    const onCurrent = vi.fn();
    const onPrefs = vi.fn();
    const p = diff({ onCurrent, onPrefs });
    expect(radios(p, "lane-diff-show").map((r) => [r.props.children, r.props["aria-checked"]])).toEqual([
      ["List", true],
      ["One at a time", false],
    ]);
    (radios(p, "lane-diff-show")[1].props.onClick as () => void)();
    expect(onCurrent).toHaveBeenLastCalledWith({ key: "all\u0000src/checkout.tsx", was: 0 });
    expect(onPrefs).toHaveBeenLastCalledWith({ one: true });
  });

  it("has three scopes where the shell can read the folder, none where it cannot, and says which is chosen", () => {
    expect(radios(diff(), "lane-diff-scope").map((r) => [r.props.children, r.props["aria-checked"]])).toEqual([
      ["All changes", true],
      ["Not committed", false],
      ["Commits", false],
    ]);
    expect(byId(diff({ scopes: null }), "lane-diff-scope")).toHaveLength(0);
    // the list is as it always was where the folder cannot be read
    expect(html(diff({ scopes: null })).match(/data-testid="lane-diff-file"/g)).toHaveLength(2);
    const onScope = vi.fn();
    (radios(diff({ scopes: scopes({ onScope }) }), "lane-diff-scope")[2].props.onClick as () => void)();
    expect(onScope).toHaveBeenCalledWith("commits");
  });

  it("lists the work not committed under its own heading, with its files", () => {
    const p = diff({ scopes: scopes({ scope: "uncommitted", review: REVIEW }) });
    const out = html(p);
    expect(out).toContain('data-section="uncommitted"');
    expect(words(p)).toContain("Not committed yet 1 file");
    expect(out.match(/data-testid="lane-diff-file"/g)).toHaveLength(1);
    expect(out).toContain("src/promptpay.ts");
    expect(out).not.toContain("src/checkout.tsx");
  });

  it("lists each commit as a section with its short id, its subject and how many files it has, the newest open and the rest shut", () => {
    const p = diff({ scopes: scopes({ scope: "commits", review: REVIEW }) });
    const out = html(p);
    expect(out.match(/data-testid="lane-diff-commit"/g)).toHaveLength(4);
    const text = words(p);
    expect(text).toContain("3f2a1bcd9e01 Add the PromptPay QR 3 files");
    expect(text).toContain("9c8d7e6f5a43 Start the checkout page 1 file");
    // only the newest commit's files are drawn: its two, and the one more it could not list is counted
    expect(out.match(/data-testid="lane-diff-file"/g)).toHaveLength(2);
    expect(out).toContain('aria-expanded="true"');
    expect(out.match(/aria-expanded="false"/g)).toHaveLength(3);
    expect(text).toContain("and 1 more files");
    expect(text).toContain("and 2 more commits");
    // the second commit's section is shut in the diff list, while the file column lists its file so a click opens it directly
    expect(out.slice(out.indexOf('data-testid="lane-diff-list"'))).not.toContain("src/start.ts");
    expect(out.slice(0, out.indexOf('data-testid="lane-diff-list"'))).toContain("src/start.ts");
  });

  it("says in words for a commit whose files could not be read, and for one that changed none, when they are opened", () => {
    // each of those two is the newest in a review of its own, so it is open
    const unread = diff({ scopes: scopes({ scope: "commits", review: { ...REVIEW, commits: [REVIEW.commits[2]], moreCommits: 0 } }) });
    expect(words(unread)).toContain("This commit's files could not be read.");
    expect(html(unread)).toContain('data-testid="lane-diff-unread"');
    const retry = vi.fn();
    const retryable = { ...unread, scopes: { ...unread.scopes!, retry, busy: true } };
    expect(words(retryable)).toContain("Try again");
    expect(html(retryable)).toContain('disabled=""');
    const empty = diff({ scopes: scopes({ scope: "commits", review: { ...REVIEW, commits: [REVIEW.commits[3]], moreCommits: 0 } }) });
    expect(words(empty)).toContain("This commit changed no file.");
  });

  it("walks the files of every commit one at a time, a file changed in two commits being two of them", () => {
    const p = diff({ prefs: prefs("unified", true), scopes: scopes({ scope: "commits", review: REVIEW }) });
    // the commits hold 2 + 1 + 0 + 0 files that were listed: three
    expect(words(p)).toContain("1 of 3");
    expect(words(p)).toContain("3f2a1bcd9e01 Add the PromptPay QR");
    const third = diff({ prefs: prefs("unified", true), current: { key: "9c8d7e6f5a43\u0000src/start.ts", was: 2 }, scopes: scopes({ scope: "commits", review: REVIEW }) });
    expect(words(third)).toContain("3 of 3");
    expect(words(third)).toContain("9c8d7e6f5a43 Start the checkout page");
    expect(html(third)).toContain("src/start.ts");
  });

  it("says it is reading the folder until it has, and that it could not when it could not, in a scope that needs the review", () => {
    expect(byId(diff({ scopes: scopes({ scope: "commits" }) }), "lane-diff-reading")).toHaveLength(1);
    expect(words(diff({ scopes: scopes({ scope: "commits" }) }))).toContain("Reading the lane's folder…");
    expect(words(diff({ scopes: scopes({ scope: "uncommitted", failed: true }) }))).toContain("The lane's folder could not be read just now.");
    expect(byId(diff({ scopes: scopes({ scope: "uncommitted", failed: true }) }), "lane-diff-failed")).toHaveLength(1);
    // not for All changes, which needs no review
    expect(byId(diff(), "lane-diff-reading")).toHaveLength(0);
  });

  it("says in words when a scope has nothing to list", () => {
    const none: LaneReview = { uncommitted: { files: [], moreFiles: 0 }, commits: [], moreCommits: 0 };
    expect(words(diff({ scopes: scopes({ scope: "uncommitted", review: none }) }))).toContain("Nothing is waiting to be committed.");
    expect(words(diff({ scopes: scopes({ scope: "commits", review: none }) }))).toContain("This lane has no commits of its own yet.");
    expect(words(diff({ files: [], scopes: scopes() }))).toContain("Kit has not changed any file yet.");
    // the scope switch stays, so a lane with nothing net can still be looked at by commit
    expect(byId(diff({ files: [], scopes: scopes() }), "lane-diff-scope")).toHaveLength(1);
  });

  it("hides a key in a commit's subject and in its lines", () => {
    const keyed = file("src/config.ts", [`+export const K = "${KEY}";`], 1);
    const review: LaneReview = { uncommitted: { files: [], moreFiles: 0 }, commits: [{ id: "aaaaaaaaaaaa", subject: `use ${KEY} here`, files: [keyed], moreFiles: 0, unread: false }], moreCommits: 0 };
    const out = html(diff({ scopes: scopes({ scope: "commits", review }) }));
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("sk-FAKE");
    expect(out).toContain("••••");
  });

  it("keeps a long subject to one line and the whole of it in the markup", () => {
    const long = "x".repeat(300);
    const review: LaneReview = { uncommitted: { files: [], moreFiles: 0 }, commits: [{ id: "bbbbbbbbbbbb", subject: long, files: [], moreFiles: 0, unread: false }], moreCommits: 0 };
    expect(html(diff({ scopes: scopes({ scope: "commits", review }) }))).toContain(long);
  });
});


describe("Viewed and folded files (item 167h)", () => {
  const diff = (over: Partial<LanePaneProps> = {}) => props({ files: [CHECKOUT, PROMPTPAY], ...over });

  it("puts a Viewed box on every header, counts the listed versions, and hides nothing when marked", () => {
    const viewed = setViewed(setViewed(new Set(), CHECKOUT, true), PROMPTPAY, true);
    const onViewed = vi.fn();
    const p = diff({ viewed, onViewed });
    expect(byId(p, "lane-diff-viewed").map((e) => e.props.checked)).toEqual([true, true]);
    expect(words(p)).toContain("2 of 2 viewed");
    expect(byId(p, "lane-diff-body")).toHaveLength(2);
    const changed = { ...CHECKOUT, lines: [...CHECKOUT.lines, "+changed again"] };
    const next = diff({ files: [changed, PROMPTPAY], viewed });
    expect(words(next)).toContain("1 of 2 viewed");
    expect(byId(next, "lane-diff-viewed").map((e) => e.props.checked)).toEqual([false, true]);
    (byId(p, "lane-diff-viewed")[0].props.onChange as (e: unknown) => void)({ currentTarget: { checked: false } });
    expect(onViewed).toHaveBeenCalledExactlyOnceWith(CHECKOUT, false);
    expect(viewed.has(diffKey(PROMPTPAY))).toBe(true);
  });

  it("Collapse all keeps every header and mark, Expand all restores every body, and each file can be opened alone", () => {
    let p = diff();
    const onFolds = vi.fn((folds) => { p = { ...p, folds }; });
    p.onFolds = onFolds;
    (byId(p, "lane-diff-collapse-all")[0].props.onClick as () => void)();
    expect(byId(p, "lane-diff-body")).toHaveLength(0);
    expect(byId(p, "lane-diff-viewed")).toHaveLength(2);
    expect(byId(p, "lane-diff-fold").map((e) => e.props["aria-expanded"])).toEqual([false, false]);
    (byId(p, "lane-diff-fold")[0].props.onClick as () => void)();
    expect(byId(p, "lane-diff-body")).toHaveLength(1);
    (byId(p, "lane-diff-expand-all")[0].props.onClick as () => void)();
    expect(byId(p, "lane-diff-body")).toHaveLength(2);
    expect(byId(p, "lane-diff-fold").every((e) => e.props["aria-expanded"])).toBe(true);
  });

  it("folds generated files under one counted row, opens on a press, and includes them in Viewed and the bulk controls", () => {
    const lock = { ...CHECKOUT, path: "pnpm-lock.yaml", note: "too_large" as const, lines: [] };
    const min = { ...PROMPTPAY, path: "dist/a.min.js" };
    const map = { ...PROMPTPAY, path: "dist/a.js.map" };
    let p = diff({ files: [CHECKOUT, lock, min, map], viewed: setViewed(new Set(), lock, true) });
    p.onFolds = (folds) => { p = { ...p, folds }; };
    expect(words(p)).toContain("3 generated files");
    expect(words(p)).toContain("1 of 4 viewed");
    expect(byId(p, "lane-diff-file")).toHaveLength(1);
    const listHtml = html(p);
    expect(listHtml.slice(listHtml.indexOf('data-testid="lane-diff-list"'))).not.toContain("pnpm-lock.yaml");
    const head = byId(p, "lane-diff-generated-head")[0];
    expect(head.props["aria-expanded"]).toBe(false);
    (head.props.onClick as () => void)();
    expect(byId(p, "lane-diff-file")).toHaveLength(4);
    expect(words(p)).toContain("Too large to show.");
    expect(byId(p, "lane-diff-viewed").map((e) => e.props.checked)).toEqual([false, true, false, false]);
    (byId(p, "lane-diff-collapse-all")[0].props.onClick as () => void)();
    expect(byId(p, "lane-diff-file")).toHaveLength(1);
    expect(byId(p, "lane-diff-body")).toHaveLength(0);
    (byId(p, "lane-diff-expand-all")[0].props.onClick as () => void)();
    expect(byId(p, "lane-diff-file")).toHaveLength(4);
    expect(byId(p, "lane-diff-body")).toHaveLength(4);
  });

  it("keeps generated files folded when walking one at a time and counts the whole scope", () => {
    const lock = { ...CHECKOUT, path: "Cargo.lock" };
    const p = diff({ files: [lock, PROMPTPAY], prefs: { layout: "split", one: true } });
    expect(words(p)).toContain("1 generated file");
    expect(words(p)).toContain("0 of 2 viewed");
    expect(words(p)).toContain("1 of 2");
    expect(byId(p, "lane-diff-file")).toHaveLength(0);
    expect(byId(p, "lane-diff-generated-head")[0].props["aria-expanded"]).toBe(false);
    const open = { ...p, folds: { ...OPEN_FILES, expandedGroups: new Set(["all"]) } };
    expect(html(open)).toContain('class="dv tall"');
    expect(byId(open, "lane-diff-file")).toHaveLength(1);
  });

  it("says when either read failed, offers Try again once, disables it while reading, and keeps the old files visible", () => {
    for (const scope of ["all", "uncommitted", "commits"] as const) {
      const retry = vi.fn();
      const files = { files: [CHECKOUT], moreFiles: 0 };
      const review: LaneReview = { uncommitted: files, commits: [{ id: "abc", subject: "Change", unread: false, ...files }], moreCommits: 0 };
      const p = diff({ prefs: { layout: "unified", one: true }, read: { failed: true, busy: false, retry }, scopes: { scope, onScope: vi.fn(), review, failed: true, retry } });
      expect(words(p)).toContain("The lane's folder could not be read just now.");
      expect(byId(p, "lane-diff-retry")).toHaveLength(1);
      expect(html(p)).toContain("src/checkout.tsx");
      (byId(p, "lane-diff-retry")[0].props.onClick as () => void)();
      expect(retry).toHaveBeenCalledTimes(1);
      const busy = { ...p, read: { ...p.read!, busy: true }, scopes: { ...p.scopes!, busy: true } };
      expect(byId(busy, "lane-diff-retry")[0].props.disabled).toBe(true);
      const empty = diff({ files: [], read: p.read });
      expect(byId(empty, "lane-diff-none")).toHaveLength(0);
    }
  });
});

describe("keys on the pane chips", () => {
  it("shows each saved key and no hint when a chip has no key", async () => {
    const { defaultKeys, parseChord, isMacHere } = await import("../app/keys");
    const keys = { ...defaultKeys(false), "pane-diff": [parseChord("Ctrl+KeyB")!], "pane-tests": [] };
    const p = props({ keys });
    expect(html(p)).toContain(`title="Diff (${isMacHere() ? '⌃B' : 'Ctrl+B'})"`);
    expect(html(p)).toContain('aria-keyshortcuts="Control+B"');
    const tests = byId(p, "lane-chip-tests")[0];
    expect(tests.props.title).toBe("Tests");
    expect(tests.props["aria-keyshortcuts"]).toBeUndefined();
  });
});

describe("a file changed more than once shows its total (item 249)", () => {
  const edit = (lines: string[], added: number, removed: number): DiffFile => ({ path: "src/cart.ts", kind: "update", lines, added, removed });
  const FIRST = edit(["@@ -1,2 +1,4 @@", " const a = 1;", "+const b = 2;", "+const c = 3;"], 2, 0);
  const SECOND = edit(["@@ -20,3 +22,3 @@", " end();", "-const old = 1;", "+const fresh = 1;"], 1, 1);

  it("adds up what each change did, and draws the lines of every change and not only the newest", () => {
    const out = words(props({ files: newestFirst([[FIRST], [SECOND]]) }));
    // +2 and +1, -0 and -1: the newest change alone is +1 -1
    expect(out).toContain("src/cart.ts +3 −1");
    expect(out).not.toContain("src/cart.ts +1 −1");
    for (const line of ["const b = 2;", "const c = 3;", "const fresh = 1;"]) expect(out, line).toContain(line);
  });

  it("is one file in the list however many times it changed, in the place of its newest change", () => {
    const other = { ...edit(["@@ -1 +1 @@", "-x", "+y"], 1, 1), path: "src/other.ts" };
    const p = props({ files: newestFirst([[FIRST], [other], [SECOND]]) });
    expect(html(p).match(/data-testid="lane-diff-file"/g)).toHaveLength(2);
    expect(html(p).indexOf("src/cart.ts")).toBeLessThan(html(p).indexOf("src/other.ts"));
  });
});

describe("a line of the Diff opens its file in the editor (item 249)", () => {
  const go = vi.fn();
  const open = { name: "Visual Studio Code", go };
  const diff = (over: Partial<LanePaneProps> = {}) => props({ files: [CHECKOUT], open, ...over });
  const presses = (p: LanePaneProps) => byId(p, "lane-diff-open-line");
  const press = (b: ReactElement<Record<string, unknown>>) => (b.props.onClick as () => void)();
  // the hunk starts at 10 in the file before and at 20 in the file now, so a number taken from the wrong side is not the right one
  const SHIFTED: DiffFile = { path: "src/shift.ts", kind: "update", lines: ["@@ -10,3 +20,3 @@", " a", "-b", "+c", " d"], added: 1, removed: 1 };
  beforeEach(() => go.mockClear());

  it("makes each line's number a button named for the file, the line and the editor", () => {
    expect(presses(diff()).map((b) => b.props["aria-label"])).toEqual([12, 13, 13].map((n) => `Open src/checkout.tsx at line ${n} in Visual Studio Code`));
    expect(presses(diff()).every((b) => b.props.type === "button")).toBe(true);
  });

  it("opens the file at the line of the number pressed: the new file's, and for a removed line where its text stood", () => {
    presses(diff()).forEach(press);
    expect(go.mock.calls).toEqual([[CHECKOUT, 12], [CHECKOUT, 13], [CHECKOUT, 13]]);
  });

  it("opens at the line in the file as it is now, never the number the file had before the change", () => {
    const shifted = presses(diff({ files: [SHIFTED] }));
    // the removed line shows the number it had (11) and opens where its text stood (21), the context lines show and open the new numbers
    expect(shifted.map((b) => [b.props.children, b.props["aria-label"]])).toEqual([
      [20, "Open src/shift.ts at line 20 in Visual Studio Code"],
      [11, "Open src/shift.ts at line 21 in Visual Studio Code"],
      [21, "Open src/shift.ts at line 21 in Visual Studio Code"],
      [22, "Open src/shift.ts at line 22 in Visual Studio Code"],
    ]);
    shifted.forEach(press);
    expect(go.mock.calls.map(([, line]) => line)).toEqual([20, 21, 21, 22]);
    expect(go.mock.calls.every(([f]) => f === SHIFTED)).toBe(true);
  });

  it("has one button for each line side by side, on the side that has the line in the file now", () => {
    const split = presses(diff({ files: [SHIFTED], prefs: { layout: "split", one: false } }));
    expect(split.map((b) => b.props["aria-label"])).toEqual([20, 21, 21, 22].map((n) => `Open src/shift.ts at line ${n} in Visual Studio Code`));
    split.forEach(press);
    expect(go.mock.calls.map(([, line]) => line)).toEqual([20, 21, 21, 22]);
  });

  it("draws plain numbers where no editor opens the file, as the events' diffs are drawn", () => {
    const out = html(props({ files: [CHECKOUT] }));
    expect(out).not.toContain("lane-diff-open-line");
    expect(out).toContain('<span class="dv-n" aria-hidden="true">13</span>');
    expect(presses(props({ files: [CHECKOUT] }))).toHaveLength(0);
  });

  it("offers no button for a file that was deleted, nor for a line no hunk header placed", () => {
    const gone: DiffFile = { path: "src/gone.ts", kind: "delete", lines: ["@@ -1,2 +0,0 @@", "-a", "-b"], added: 0, removed: 2 };
    expect(presses(diff({ files: [gone] }))).toHaveLength(0);
    const unplaced: DiffFile = { path: "src/loose.ts", kind: "update", lines: ["-x", "+y"], added: 1, removed: 1 };
    expect(presses(diff({ files: [unplaced] }))).toHaveLength(0);
  });

  it("opens one file at a time as the list does", () => {
    const p = diff({ files: [PROMPTPAY, CHECKOUT], prefs: { layout: "unified", one: true }, current: { key: null, was: 1 } });
    expect(presses(p).map((b) => b.props["aria-label"])).toEqual([12, 13, 13].map((n) => `Open src/checkout.tsx at line ${n} in Visual Studio Code`));
  });

  it("offers no button in a commit's section, whose numbers are the file's as it was then, and keeps them in the lists of the folder as it is now", () => {
    const review: LaneReview = { uncommitted: { files: [CHECKOUT], moreFiles: 0 }, commits: [{ id: "3f2a1bcd9e01", subject: "Add the QR", files: [CHECKOUT], moreFiles: 0, unread: false }], moreCommits: 0 };
    const scoped = (scope: PaneScopes["scope"]) => html(diff({ scopes: { scope, onScope: vi.fn(), review, failed: false } }));
    // the commit is drawn, open, its lines numbered, and none of the numbers presses: later commits and uncommitted work may have moved them
    expect(scoped("commits")).toContain('data-commit="3f2a1bcd9e01"');
    expect(scoped("commits")).toContain('data-kind="add" data-row="3" data-new="13"');
    expect(scoped("commits")).not.toContain("lane-diff-open-line");
    // the work not committed yet and the whole list are the file as it is now
    expect(scoped("uncommitted")).toContain("lane-diff-open-line");
    expect(scoped("all")).toContain("lane-diff-open-line");
  });

  it("says why the last press opened nothing, in the words it was given, and says nothing before", () => {
    expect(byId(diff(), "lane-diff-open-failed")).toHaveLength(0);
    const failed = byId(diff({ openFailed: "No editor was found on this computer, so nothing was opened." }), "lane-diff-open-failed");
    expect(failed).toHaveLength(1);
    expect(failed[0].props.role).toBe("alert");
    expect(words(diff({ openFailed: "No editor was found on this computer, so nothing was opened." }))).toContain("No editor was found on this computer");
  });

  it("names the button in each language with the file, the line and the editor", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const label = String(presses(diff())[0].props["aria-label"]);
      for (const part of ["src/checkout.tsx", "12", "Visual Studio Code"]) expect(label, `${lang} ${part}`).toContain(part);
      expect(label, lang).not.toMatch(/^[\x20-\x7e]+$/);
    }
  });
});

describe("the folder a session with no lane is read in (item 249)", () => {
  const rec = { cwd: "/Users/fon/shop", startedAt: 1_700_000_123_456 };

  it("is the folder the session works in, with when it began in seconds", () => {
    expect(ownFolderOf(rec)).toEqual({ dir: "/Users/fon/shop", since: 1_700_000_123 });
  });

  it("is the session's folder for a lane that has no folder of its own", () => {
    expect(ownFolderOf({ ...rec, lane: { name: "kit/fix", base: "main" } })).toEqual({ dir: "/Users/fon/shop", since: 1_700_000_123 });
  });

  it("is none for a lane with a folder of its own, which is read there, and for a session with no folder", () => {
    expect(ownFolderOf({ ...rec, lane: { name: "kit/fix", base: "main", dir: "/lanes/fix", worktree: "/lanes/fix" } })).toBeNull();
    expect(ownFolderOf({ cwd: "", startedAt: 1 })).toBeNull();
  });
});

describe("the Diff's file column (item 367)", () => {
  const DELETED = file("src/old.ts", ["-export const old = 1;"], 0, 1, "delete");
  const diff = (over: Partial<LanePaneProps> = {}) => props({ files: [CHECKOUT, PROMPTPAY, DELETED], ...over });

  it("lists every file in the scope with its M, A or D mark, and omits the column when empty or waiting", () => {
    const p = diff();
    expect(byId(p, "lane-diff-files")).toHaveLength(1);
    expect(byId(p, "lane-diff-files-row").map((r) => [r.props["data-path"], r.props["data-mark"], r.props["aria-selected"]])).toEqual([
      ["src/checkout.tsx", "M", false],
      ["src/promptpay.ts", "A", false],
      ["src/old.ts", "D", false],
    ]);
    expect(byId(props({ files: [] }), "lane-diff-files")).toHaveLength(0);
    expect(byId(diff({ scopes: { scope: "commits", onScope: vi.fn(), review: null, failed: false } }), "lane-diff-files")).toHaveLength(0);
  });

  it("picking a file switches to one at a time at that entry and expands it if folded", () => {
    const onCurrent = vi.fn();
    const onPrefs = vi.fn();
    const onFolds = vi.fn();
    const key = "all\u0000src/promptpay.ts";
    const p = diff({ onCurrent, onPrefs, onFolds, folds: { ...OPEN_FILES, collapsed: new Set([key]) } });
    const rows = byId(p, "lane-diff-files-row");
    (rows[1].props.onClick as () => void)();
    expect(onCurrent).toHaveBeenCalledExactlyOnceWith({ key, was: 1 });
    expect(onPrefs).toHaveBeenCalledExactlyOnceWith({ one: true });
    expect(onFolds).toHaveBeenCalledTimes(1);
    expect(onFolds.mock.calls[0][0].collapsed.has(key)).toBe(false);
    // when already one at a time and not collapsed, picking another file only moves current
    onCurrent.mockClear();
    onPrefs.mockClear();
    onFolds.mockClear();
    const one = diff({ prefs: { layout: "unified", one: true }, onCurrent, onPrefs, onFolds });
    (byId(one, "lane-diff-files-row")[2].props.onClick as () => void)();
    expect(onCurrent).toHaveBeenCalledExactlyOnceWith({ key: "all\u0000src/old.ts", was: 2 });
    expect(onPrefs).not.toHaveBeenCalled();
    expect(onFolds).not.toHaveBeenCalled();
  });

  it("keeps the file column visible when a refresh fails and masks secrets in commit group headings", () => {
    const failed = diff({ read: { failed: true, busy: false, retry: vi.fn() } });
    expect(byId(failed, "lane-diff-files")).toHaveLength(1);
    expect(byId(failed, "lane-diff-files-row")).toHaveLength(3);
    const review: LaneReview = {
      uncommitted: { files: [], moreFiles: 0 },
      commits: [{ id: "deadbeef", subject: `rotate ${KEY}`, files: [CHECKOUT], moreFiles: 0, unread: false }],
      moreCommits: 0,
    };
    const out = html(diff({ scopes: { scope: "commits", onScope: vi.fn(), review, failed: false } }));
    expect(out).toContain('data-testid="lane-diff-files-group"');
    expect(out).not.toContain(KEY);
    expect(out).toContain("••••");
  });
});

describe("the commit message's box (items 262 and 262b)", () => {
  const host = { titleRun: async () => ({ title: "Add it", body: "" }) };
  it("is drawn for a folder when titles are on, whether a lane's worktree or the developer's own folder", () => {
    const make = commitWordsFor("/home/dev/shop", host, true);
    const el = make?.([]) as ReactElement<{ worktree: string }>;
    expect(el.props.worktree).toBe("/home/dev/shop");
    expect(el.key).toBe("/home/dev/shop");
  });
  it("is not drawn when titles are off or the session has no folder", () => {
    expect(commitWordsFor("/home/dev/shop", host, false)).toBeUndefined();
    expect(commitWordsFor(null, host, true)).toBeUndefined();
  });
});

describe("test-repair revision stability and full-diff change detection", () => {
  it("keeps verdicts across running -> idle + :pending re-read -> settled unchanged, and flips stale on disk edits or failed folder reads", () => {
    const runningChat = {
      turn: {} as never,
      items: [
        {
          kind: "activity" as const,
          id: "a1",
          ts: 1,
          turn: { id: "t1", startedAt: 1, status: "", steps: [{ id: "s1", name: "patch", detail: "", startedAt: 1, diff: [CHECKOUT] }], skills: [], streaming: "" },
        },
      ],
    };
    const idleChat = {
      turn: null,
      items: [
        {
          kind: "activity" as const,
          id: "a1",
          ts: 1,
          turn: { id: "t1", startedAt: 1, endedAt: 2, status: "", steps: [{ id: "s1", name: "patch", detail: "", startedAt: 1, diff: [CHECKOUT] }], skills: [], streaming: "" },
        },
      ],
    };
    // changeMark must still move on turn.end so folder re-reads continue working.
    expect(changeMark(runningChat)).not.toBe(changeMark(idleChat));

    const first = { ...CHECKOUT, path: "apps/desktop/src/checkout-screen.tsx", diffHash: "hash-first-stable" };
    const secondA = { ...PROMPTPAY, path: "apps/desktop/src/promptpay-qr.ts", diffHash: "hash-second-a" };
    const secondB = { ...PROMPTPAY, path: "apps/desktop/src/promptpay-qr.ts", diffHash: "hash-second-b" };

    const sigA = diffSignatureOf([first, secondA], 0);
    const sigB = diffSignatureOf([first, secondB], 0);
    expect(sigA.slice(0, 24)).toBe(sigB.slice(0, 24));
    expect(sigA).not.toBe(sigB);

    const tests = laneTests(feed(ran("pnpm test", false, FAIL1)));

    // 1. Settled failure recorded while turn is running, then turn.end triggers a :pending background re-read and settles unchanged.
    const runSettled = repairSignalOf({ diffDir: DIR, folderFailed: false, folderSettled: true, diffSig: sigA, reloads: 0, testsStale: tests.stale });
    const idleRereading = repairSignalOf({ diffDir: DIR, folderFailed: false, folderSettled: false, diffSig: sigA, reloads: 0, testsStale: tests.stale });
    const idleSettledSame = repairSignalOf({ diffDir: DIR, folderFailed: false, folderSettled: true, diffSig: sigA, reloads: 0, testsStale: tests.stale });
    expect(idleRereading.revision).toBe(`${runSettled.revision}:pending`);
    expect(idleSettledSame).toEqual(runSettled);

    expect(reconcileTestRun("agent:pane-unchanged", { last: tests.last, ...runSettled, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun("agent:pane-unchanged", { last: tests.last, ...idleRereading, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun("agent:pane-unchanged", { last: tests.last, ...idleSettledSame, summaryText: "1 failed" }).verdict).toBe("initial_failure");

    // 2. If a 2nd file past 24 chars changed on disk during the re-read, settling flips stale.
    const idleSettledEdited = repairSignalOf({ diffDir: DIR, folderFailed: false, folderSettled: true, diffSig: sigB, reloads: 0, testsStale: tests.stale });
    expect(reconcileTestRun("agent:pane-unchanged", { last: tests.last, ...idleSettledEdited, summaryText: "1 failed" }).verdict).toBe("stale");

    // 3. Failed folderRead fails closed immediately (forces stale: true even while testsSnap.stale is false and folderSettled is false).
    const readFailed = repairSignalOf({ diffDir: DIR, folderFailed: true, folderSettled: false, diffSig: sigA, reloads: 0, testsStale: false });
    expect(readFailed.stale).toBe(true);
    expect(reconcileTestRun("agent:pane-read-failed", { last: tests.last, ...runSettled, summaryText: "1 failed" }).verdict).toBe("initial_failure");
    expect(reconcileTestRun("agent:pane-read-failed", { last: tests.last, ...readFailed, summaryText: "1 failed" }).verdict).toBe("stale");

    // Without a diffDir, folderFailed does not force staleness.
    expect(repairSignalOf({ diffDir: null, folderFailed: true, folderSettled: false, diffSig: sigA, reloads: 0, testsStale: false })).toEqual({
      revision: buildRepairRevision({ diffSig: sigA, reloads: 0, pending: false }),
      stale: false,
    });
  });

  it("includes note, rename source (from), kind, and truncated moreFiles count in diffSignatureOf", () => {
    const emptyDiffHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    const base = { path: "assets/logo.png", kind: "update" as const, added: 0, removed: 0, diffHash: emptyDiffHash };

    const sigPlain = diffSignatureOf([base], 0);
    const sigBinary = diffSignatureOf([{ ...base, note: "binary" as const }], 0);
    const sigTooLarge = diffSignatureOf([{ ...base, note: "too_large" as const }], 0);
    const sigLeftOut = diffSignatureOf([{ ...base, note: "left_out" as const }], 0);
    const sigRenamed = diffSignatureOf([{ ...base, from: "assets/old-logo.png" }], 0);
    const sigDeleted = diffSignatureOf([{ ...base, kind: "delete" as const }], 0);
    const sigMore1 = diffSignatureOf([base], 1);
    const sigMore4 = diffSignatureOf([base], 4);

    const unique = new Set([sigPlain, sigBinary, sigTooLarge, sigLeftOut, sigRenamed, sigDeleted, sigMore1, sigMore4]);
    expect(unique.size).toBe(8);

    // Empty diff with 0 moreFiles stays empty (maps to :clean), while non-zero moreFiles is non-empty.
    expect(diffSignatureOf([], 0)).toBe("");
    expect(diffSignatureOf([], 2)).not.toBe("");
  });
});

describe("user-gated Try fixing on failed previews and tests, and disabled rerun reasons", () => {
  it("masks secrets in preview fix prompts and only offers them on failed or ended previews", () => {
    expect(buildPreviewFixPrompt(record({ run: NOT_STARTED }))).toBeNull();
    expect(buildPreviewFixPrompt(record({ run: run({ phase: "running", url: "http://127.0.0.1:5173" }) }))).toBeNull();
    expect(buildPreviewFixPrompt(record({ run: run({ phase: "stopped" }) }))).toBeNull();

    const ended = record({ run: run({ phase: "ended", code: 1, lines: [`Error: bad token ${KEY}`, "at server.ts:12"] }) });
    const prompt = buildPreviewFixPrompt(ended);
    expect(prompt).not.toBeNull();
    expect(prompt).not.toContain(KEY);
    expect(prompt).toContain("••••");
    expect(prompt).toContain("pnpm run dev");

    const failed = record({ run: run({ phase: "failed", why: `missing key ${KEY}` }) });
    const failPrompt = buildPreviewFixPrompt(failed);
    expect(failPrompt).not.toBeNull();
    expect(failPrompt).not.toContain(KEY);
    expect(failPrompt).toContain("••••");

    // Clean stopped preview ignores stale readWhy / openFailed
    expect(buildPreviewFixPrompt(record({ run: run({ phase: "stopped" }), readWhy: "not_a_lane", openFailed: true }))).toBeNull();
  });

  it("masks multi-line PEM private keys (>6 lines), wrapped tokens, .netrc credentials, control chars, and bidi before slicing", () => {
    const pemBegin = ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" ");
    const pemEnd = ["-----END", "RSA PRIVATE KEY-----"].join(" ");
    const pemBody = Array.from({ length: 8 }, (_, i) => `MIIEowIBAAKCAQEAline${String(i).padStart(2, "0")}SecretPayloadValueABCDEF0123456789`);
    const ghpPart1 = ["ghp", "A1b2C3d4E5f6G7h8I9"].join("_");
    const ghpPart2 = "J0k1L2m3N4o5P6q7R8";

    const pemPreview = record({
      run: run({
        phase: "ended",
        code: 1,
        lines: ["Starting server", pemBegin, ...pemBody, pemEnd, "Crash\x07\u202Ehere"],
      }),
    });
    const previewPrompt = buildPreviewFixPrompt(pemPreview);
    expect(previewPrompt).not.toBeNull();
    for (const line of pemBody) expect(previewPrompt).not.toContain(line);
    expect(previewPrompt).not.toContain(pemBegin);
    expect(previewPrompt).not.toContain("\x07");
    expect(previewPrompt).not.toContain("\u202E");
    expect(previewPrompt).toContain("U+202E");

    const wrappedPreview = record({
      run: run({
        phase: "ended",
        code: 1,
        lines: ["Auth failed:", ghpPart1, ghpPart2, "machine api.example.com", "login deploy", "password SuperSecretNetrc99"],
      }),
    });
    const wrappedPrompt = buildPreviewFixPrompt(wrappedPreview);
    expect(wrappedPrompt).not.toBeNull();
    expect(wrappedPrompt).not.toContain(ghpPart1);
    expect(wrappedPrompt).not.toContain(ghpPart2);
    expect(wrappedPrompt).not.toContain("SuperSecretNetrc99");

    // Multi-line PEM inside raw test output (>6 lines) is masked before slicing to trailing lines
    const rawTestOut = ` FAIL  tests/keys.test.ts > loads key\n${pemBegin}\n${pemBody.join("\n")}\n${pemEnd}\n      Tests  1 failed (1)\n`;
    const failedTests = laneTests(feed(ran("pnpm test", false, rawTestOut)));
    const testPrompt = buildTestFixPrompt(failedTests, "kit/keys");
    expect(testPrompt).not.toBeNull();
    for (const line of pemBody) expect(testPrompt).not.toContain(line);
    expect(testPrompt).not.toContain(pemBegin);

    // Long single output lines are bounded after masking
    const longLinePrompt = buildPreviewFixPrompt(record({ run: run({ phase: "ended", code: 1, lines: ["A".repeat(400)] }) }));
    expect(longLinePrompt).not.toBeNull();
    expect(longLinePrompt!.split("\n").every((l) => l.length <= 245)).toBe(true);
  });

  it("omits Try fixing in PreviewPane when preview.dir is null (developer's own folder)", () => {
    const onTryFix = vi.fn();
    const ended = record({ run: run({ phase: "ended", code: 1, lines: ["boom"] }) });
    const p = props({ view: "preview", preview: previewOf({ dir: null, record: ended }), onTryFix });
    expect(byId(p, "lane-preview-try-fix")).toHaveLength(0);
  });

  it("applyLaneTryFix masks, caps length, preserves near-cap user drafts via putWordsBack, and never auto-sends", () => {
    const existing = "U".repeat(MAX_DRAFT - 100);
    const filler = "please inspect the failing server output. ".repeat(50);
    setDraft("agent:lane-draft", existing);
    expect(applyLaneTryFix("agent:lane-draft", `Fix ${KEY} and ${filler}`)).toBe(true);
    const merged = getDraft("agent:lane-draft");
    expect(merged).not.toContain(KEY);
    expect(merged).toContain(existing);
    expect(draftLeftOut("agent:lane-draft")).toBe(true);

    const received: string[][] = [];
    const stop = listenForWords("agent:lane-live", (w) => received.push([...w]));
    try {
      expect(applyLaneTryFix("agent:lane-live", `Fix ${KEY} and ${filler}`)).toBe(true);
      expect(received).toHaveLength(1);
      expect(received[0][0]).not.toContain(KEY);
      expect(received[0][0].length).toBeLessThanOrEqual(MAX_REPAIR_PROMPT);
      expect(received[0][0].length).toBe(MAX_REPAIR_PROMPT);
    } finally {
      stop();
    }
  });

  it("shows Try fixing on failed or ended previews and calls onTryFix with masked text without auto-sending", () => {
    const onTryFix = vi.fn();
    // Healthy preview: no Try fixing button
    expect(byId(props({ view: "preview", onTryFix }), "lane-preview-try-fix")).toHaveLength(0);

    const ended = record({ run: run({ phase: "ended", code: 1, lines: [`Crash with ${KEY}`] }) });
    const p = props({ view: "preview", preview: previewOf({ record: ended }), onTryFix });
    const btns = byId(p, "lane-preview-try-fix");
    expect(btns).toHaveLength(1);
    (btns[0].props.onClick as () => void)();
    expect(onTryFix).toHaveBeenCalledTimes(1);
    expect(onTryFix.mock.calls[0][0]).not.toContain(KEY);
    expect(onTryFix.mock.calls[0][0]).toContain("••••");
  });

  it("masks secrets in test fix prompts and shows Try fixing on failed test runs", () => {
    const passed = laneTests(feed(ran("pnpm test", true, PASS14)));
    expect(buildTestFixPrompt(passed)).toBeNull();
    expect(byId(props({ view: "tests", tests: passed, onTryFix: vi.fn(), tryFixReady: "tests" }), "lane-tests-try-fix")).toHaveLength(0);
    expect(html(props({ view: "tests", tests: passed, onTryFix: vi.fn(), tryFixReady: "tests" }))).not.toContain("lane-tests-try-fix-ready");

    const failedOut = ` FAIL  tests/auth.test.ts > rejects bad key\nAssertionError: got ${KEY}\n      Tests  1 failed (1)\n`;
    const failed = laneTests(feed(ran("pnpm test", false, failedOut)));
    const prompt = buildTestFixPrompt(failed, "kit/auth");
    expect(prompt).not.toBeNull();
    expect(prompt).not.toContain(KEY);
    expect(prompt).toContain("••••");

    const onTryFix = vi.fn();
    const p = props({ view: "tests", tests: failed, onTryFix });
    const btns = byId(p, "lane-tests-try-fix");
    expect(btns).toHaveLength(1);
    (btns[0].props.onClick as () => void)();
    expect(onTryFix).toHaveBeenCalledTimes(1);
    expect(onTryFix.mock.calls[0][0]).not.toContain(KEY);
    expect(onTryFix.mock.calls[0][0]).toContain("••••");
  });

  it("explains why the disabled test re-run button is off with accessible aria-describedby and visible reason", () => {
    const baseRepair: NonNullable<LanePaneProps["testRepair"]> = {
      laneLabel: "kit/fix",
      scripts: [{ id: "s1", name: "Unit tests", commands: ["pnpm test"], folder: DIR, kind: "test" } as never],
      ledger: { selectedScriptId: null, initialFailure: null, pendingRerun: null, records: [], verdict: "idle", draftText: "", draftTestName: null },
      failures: [],
      rerunBusy: false,
      rerunError: "",
      openSourceError: "",
      draftApplied: false,
      onSelectScript: vi.fn(),
      onRerun: vi.fn(),
      onOpenSource: vi.fn(),
      onDraftRepair: vi.fn(),
      onEditDraft: vi.fn(),
      onApplyDraft: vi.fn(),
      onResetDraft: vi.fn(),
    };
    const noPickHtml = html(props({ view: "tests", testRepair: baseRepair }));
    expect(noPickHtml).toContain("Choose a saved test command first to re-run.");
    expect(noPickHtml).toMatch(/aria-describedby="[^"]+"[^>]*data-testid="test-repair-rerun"|data-testid="test-repair-rerun"[^>]*aria-describedby="[^"]+"/);

    const busyHtml = html(props({ view: "tests", testRepair: { ...baseRepair, ledger: { ...baseRepair.ledger, selectedScriptId: "s1" }, rerunBusy: true } }));
    expect(busyHtml).toContain("A test re-run is already starting.");
  });
});
