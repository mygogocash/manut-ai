// Kit on the Code page, drawn with react-dom/server from props, and its buttons read from the elements it returns (the
// view uses no hooks). The project is the canvas's northlight-portal.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { forgetKeys } from "../app/keys";
import { NextStepView, OWNER_STARTERS, simpleHead } from "./NextStep";
import { KitPanel, KitPanelView, LanesEmpty, OwnerEmpty, codeProjects, onlyInOwnFolders, type KitPanelProps } from "./KitPanel";
import { getSessions } from "../sessions/sessions";
import { resetCodeView, setCodeView, type CodeView } from "./codeView";
import { laneRowOf } from "./Lanes";
import { emptyLane, noteLane } from "./lane";
import { emptyProject } from "./project";

// Machine rows subscribe to the app's client; these pure panel tests supply them separately in machines/screens.test.tsx.
vi.mock("../machines/MachineRows", () => ({ MachineRows: () => createElement("div", { "data-testid": "remote-machines" }) }));

const root = "/Users/fon/northlight-portal";

function props(over: Partial<KitPanelProps> = {}): KitPanelProps {
  return {
    root,
    projects: [root],
    project: { ...emptyProject(), level: "edits_and_safe_commands" },
    keys: [],
    home: "/Users/fon",
    onProject: vi.fn(),
    onLevel: vi.fn(),
    onAllow: vi.fn(),
    onDropRule: vi.fn(),
    onDropFolder: vi.fn(),
    onOpenSession: vi.fn(),
    ...over,
  };
}

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  // a lane's menu keeps state of its own (item 76: Pin, Snooze, Done for now, Archive), so it is drawn by its own test and not called here
  if (typeof el.type === "function") return el.type.name === "LaneMore" ? [] : drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
const byId = (p: KitPanelProps, id: string) => drawn(KitPanelView(p)).filter((e) => e.props["data-testid"] === id);
const html = (p: KitPanelProps) => renderToString(createElement(KitPanelView, p));

afterEach(() => setLang("en"));

it("places the existing kept folders inside Removed only in Board view, and passes the view switch through", () => {
  const onLaneView = vi.fn();
  const kept = createElement("div", { "data-testid": "kept-stand-in" }, "kit/old");
  const p = props({ laneView: "board", onLaneView, onNewLane: vi.fn(), kept });
  const out = html(p);
  expect(out.match(/data-testid="kept-stand-in"/g)).toHaveLength(1);
  expect(out.indexOf('data-testid="lane-column-removed"')).toBeLessThan(out.indexOf('data-testid="kept-stand-in"'));
  (byId(p, "lane-view-list")[0].props.onClick as () => void)();
  expect(onLaneView).toHaveBeenCalledWith("list");
  const list = html({ ...p, laneView: "list" });
  expect(list).not.toContain('data-testid="lane-board"');
  expect(list.match(/data-testid="kept-stand-in"/g)).toHaveLength(1);
});

describe("how much Kit does alone", () => {
  it("draws the canvas's four stops with one pressed, its line, and that going live always asks", () => {
    const out = html(props());
    for (const words of ["How much Kit does alone", "Asks every time", "Edits alone", "Edits and safe commands", "Everything in this project"]) expect(out).toContain(words);
    expect(out).toContain("Kit edits files and runs tests alone. Anything that installs, deletes or pushes asks first.");
    expect(out).toContain("Going live always asks, at every level.");
    const pressed = byId(props(), "kit-dial")[0];
    expect(drawn(pressed.props.children as ReactNode).map((b) => b.props["aria-pressed"])).toEqual([false, false, true, false]);
  });

  it("sets the level a stop names", () => {
    const p = props();
    (byId(p, "kit-level-everything_in_project")[0].props.onClick as () => void)();
    expect(p.onLevel).toHaveBeenCalledWith("everything_in_project");
  });

  it("names the project, and offers the others when the page lists several", () => {
    expect(html(props())).toContain("northlight-portal");
    expect(byId(props(), "kit-project")).toHaveLength(0);
    const p = props({ projects: [root, "/Users/fon/storefront"] });
    expect(byId(p, "kit-project")).toHaveLength(1);
    expect(html(p)).toContain("storefront");
  });

  it("tells two projects of one name apart in the picker by the folder each is in, with no path, in both views", () => {
    for (const view of ["owner", "developer"] as const) {
      const out = html(props({ projects: ["/Users/fon/code/shop", "/Users/fon/work/shop"], root: "/Users/fon/code/shop", view }));
      expect(out, view).toMatch(/<option value="\/Users\/fon\/code\/shop"[^>]*>shop \(in code\)<\/option>/);
      expect(out, view).toMatch(/<option value="\/Users\/fon\/work\/shop"[^>]*>shop \(in work\)<\/option>/);
    }
  });

  it("is in all four languages", () => {
    for (const [lang, words] of [
      ["ko", "편집과 안전한 명령은 혼자"],
      ["ja", "編集と安全なコマンドはひとりで"],
      ["zh", "独自编辑和运行安全命令"],
    ] as const) {
      setLang(lang);
      expect(html(props())).toContain(words);
    }
  });
});

describe("what was stopped, and what is allowed", () => {
  it("shows a read stopped outside the project, with Allow this folder", () => {
    const p = props({ project: { ...emptyProject(), blocked: [{ what: "read", path: "~/Documents/tax-2026.xlsx", folder: "/Users/fon/Documents", at: 1 }] } });
    const out = html(p);
    expect(out).toContain("Blocked");
    expect(out).toContain("Kit tried to read a file outside northlight-portal. It was stopped.");
    expect(out).toContain("~/Documents/tax-2026.xlsx");
    (byId(p, "kit-allow-folder")[0].props.onClick as () => void)();
    expect(p.onAllow).toHaveBeenCalledWith("/Users/fon/Documents");
  });

  it("offers no Allow this folder for a folder the project is in", () => {
    const p = props({ project: { ...emptyProject(), blocked: [{ what: "command", path: "~", folder: "/Users/fon", at: 1 }] } });
    expect(byId(p, "kit-allow-folder")).toHaveLength(0);
    expect(html(p)).toContain("Kit tried to run a command outside northlight-portal. It was stopped.");
  });

  it("says a lane's stopped step was outside the lane's own folder", () => {
    const p = props({ project: { ...emptyProject(), blocked: [{ what: "edit", path: `${root}/src/a.ts`, folder: `${root}/src`, at: 1, lane: true }] } });
    expect(html(p)).toContain("Kit&#x27;s lane tried to change a file outside its own folder. It was stopped.");
    // allowing a folder of the developer's lets a lane read there; a change still stays inside the lane's own folder
    expect(byId(p, "kit-allow-folder")).toHaveLength(1);
    // the developer's folder itself is the project: nothing to allow
    expect(byId(props({ project: { ...emptyProject(), blocked: [{ what: "read", path: `${root}/a.ts`, folder: root, at: 1, lane: true }] } }), "kit-allow-folder")).toHaveLength(0);
  });

  it("lists the rules and folders kept, each of which can be taken back", () => {
    const p = props({ project: { ...emptyProject(), rules: [{ words: ["pnpm", "add"] }], folders: ["/Users/fon/Documents"] } });
    const out = html(p);
    expect(out).toContain("Always allowed in this project");
    expect(out).toContain("pnpm add …");
    expect(out).toContain("Folders Kit may read");
    expect(out).toContain("~/Documents");
    const takeBack = drawn(KitPanelView(p)).filter((e) => e.props.children === "Take back");
    expect(takeBack).toHaveLength(2);
    (takeBack[0].props.onClick as () => void)();
    expect(p.onDropRule).toHaveBeenCalledWith({ words: ["pnpm", "add"] });
    (takeBack[1].props.onClick as () => void)();
    expect(p.onDropFolder).toHaveBeenCalledWith("/Users/fon/Documents");
  });

  it("says nothing of rules, folders or stops while there are none", () => {
    const out = html(props());
    for (const words of ["Stopped outside the project", "Always allowed in this project", "Folders Kit may read"]) expect(out).not.toContain(words);
  });
});

describe("a key typed into the code", () => {
  it("says which file, and opens the session that holds the change", () => {
    const p = props({ keys: [{ session: "s1", files: ["src/config.ts"] }] });
    expect(html(p)).toContain("A key was typed into src/config.ts. Kit does not save it to the project&#x27;s history without asking.");
    (drawn(KitPanelView(p)).find((e) => e.props.children === "See the change")!.props.onClick as () => void)();
    expect(p.onOpenSession).toHaveBeenCalledWith("s1");
    expect(html(props({ keys: [{ session: "s1", files: ["a.ts", "b.ts"] }] }))).toContain("Keys were typed into 2 files.");
  });
});

describe("the projects the page lists", () => {
  it("are the folders sessions run in, newest first, then the added ones, each once", () => {
    expect(codeProjects([root, "/Users/fon/storefront", `${root}/`], ["/Users/fon/blog", root])).toEqual([root, "/Users/fon/storefront", "/Users/fon/blog"]);
    expect(codeProjects([], [])).toEqual([]);
  });

  it("include the folders lanes were made from whose folders are kept, last and once", () => {
    expect(codeProjects([root], [], [`${root}/`, "/Users/fon/storefront"])).toEqual([root, "/Users/fon/storefront"]);
    // its last session closed: the project stays for its kept folder
    expect(codeProjects([], [], [root])).toEqual([root]);
  });
});

describe("the lanes", () => {
  const lane = laneRowOf({ rec: { id: "s1", agent: "claude", cwd: root, status: "running", promptTitle: "PromptPay QR at checkout", lane: { name: "kit/promptpay-qr", base: "main" } }, agent: "Claude Code", lane: emptyLane(), turn: null, asks: [] });

  it("open the panel, before how much Kit does alone, and open the lane's session", () => {
    const p = props({ lanes: [lane], now: 1, onOpenLane: vi.fn() });
    const out = html(p);
    expect(out).toContain("PromptPay QR at checkout");
    expect(out).toContain("kit/promptpay-qr");
    expect(out.indexOf("Lanes")).toBeGreaterThan(-1);
    expect(out.indexOf("Lanes")).toBeLessThan(out.indexOf("How much Kit does alone"));
    const open = drawn(KitPanelView(p)).find((e) => e.type === "button" && e.props.title === "Open this lane");
    (open!.props.onClick as () => void)();
    expect(p.onOpenLane).toHaveBeenCalledWith("s1");
  });

  it("carry New lane on to the band, drawn even when the project has no lane", () => {
    const onNewLane = vi.fn();
    for (const lanes of [[lane], []]) {
      const p = props({ lanes, onNewLane });
      expect(byId(p, "lane-new")).toHaveLength(1);
      expect(html(p).indexOf("New lane")).toBeLessThan(html(p).indexOf("How much Kit does alone"));
    }
    (byId(props({ lanes: [], onNewLane }), "lane-new")[0].props.onClick as () => void)();
    expect(onNewLane).toHaveBeenCalledTimes(1);
  });

  it("are not drawn when the project has none, and the panel is as it was", () => {
    for (const p of [props(), props({ lanes: [] })]) {
      const out = html(p);
      expect(out).not.toContain("Lanes");
      expect(byId(p, "lanes")).toHaveLength(0);
      expect(out).toContain("How much Kit does alone");
    }
  });

  it("carry what the page puts under a row and the link that opens Bring it back, on to the band", () => {
    const rewound = [{ event: "rewound", id: "m-1", text: "PromptPay QR at checkout" }].reduce((l, ev, i) => noteLane(l, ev, 1_000 + i), emptyLane());
    const reverted = laneRowOf({ rec: { id: "s1", agent: "claude", cwd: root, status: "running", promptTitle: "PromptPay QR at checkout", lane: { name: "kit/promptpay-qr", base: "main" } }, agent: "Claude Code", lane: rewound, turn: null, asks: [], canBringBack: true });
    const onBack = vi.fn();
    const p = props({ lanes: [reverted], laneBack: { backOpen: "s1", detailsOpen: ["s1"], onBack, below: (r) => createElement("p", { "data-testid": "under" }, `panel of ${r.id}`) } });
    expect(byId(p, "under").map((e) => e.props.children)).toEqual(["panel of s1"]);
    const link = byId(p, "lane-back")[0];
    expect(link.props["aria-expanded"]).toBe(true);
    (link.props.onClick as () => void)();
    expect(onBack).toHaveBeenCalledWith("s1");
    // the panel's own words come from the page: with none given, the band is as it was
    expect(byId(props({ lanes: [reverted] }), "under")).toHaveLength(0);
  });
});

describe("the main-moved note under the dial", () => {
  const lane = (dir?: string) => ({ name: "kit/x", base: "main", ...(dir ? { dir, worktree: dir } : {}) });
  it("stands down when every session of the project works in a lane's folder of its own", () => {
    expect(onlyInOwnFolders([{ cwd: root, status: "running", lane: lane("/Users/fon/.manut/lanes/northlight-portal/x") }], root)).toBe(true);
    // a session in the developer's folder: Kit works there, and the note reads it
    expect(onlyInOwnFolders([{ cwd: root, status: "running", lane: lane("/l/x") }, { cwd: root, status: "running" }], root)).toBe(false);
    expect(onlyInOwnFolders([{ cwd: root, status: "exited", lane: lane() }], root)).toBe(false);
    // no session yet, or only a draft, or only another project's: as before
    expect(onlyInOwnFolders([], root)).toBe(false);
    expect(onlyInOwnFolders([{ cwd: root, status: "draft" }, { cwd: "/elsewhere", status: "running", lane: lane("/l/y") }], root)).toBe(false);
  });
});

describe("the Code page with no project yet (item 85i)", () => {
  it("opens on the canvas's grey Lanes band with New lane, over the next step that says what a lane is (item 167g)", () => {
    setLang("en");
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    forgetKeys();
    const html = renderToString(
      <LanesEmpty onNew={() => {}}>
        <NextStepView box={<textarea data-testid="composer" />} empty onFill={() => {}} />
      </LanesEmpty>,
    );
    // The link shows no key (item 358). ⇧⌘N is the default key of the plain + menu (New chat or terminal), while New lane opens that
    // menu on Chat with Kit for the project: one key names one action, so the + button and the empty Terminals row carry it, not this link.
    expect(html).toMatch(/<div class="band" data-testid="lanes-band"><span id="lanes-empty-h">Lanes<\/span><span class="lk-w"><button[^>]*data-testid="lane-new"[^>]*>New lane<\/button><\/span><\/div>/);
    expect(html).toContain('title="Start a lane: choose an agent and a folder. It starts with your first message."');
    expect(html).toContain('data-testid="remote-machines"');
    vi.unstubAllGlobals();
    // under the band, the box that starts a lane: what Kit should build, what a lane is, the box and its suggestions
    expect(html).toMatch(/data-testid="lanes-band".*data-testid="next-step".*What should Kit build\?.*nothing goes live until you approve.*data-testid="composer".*data-testid="next-suggestions"/);
    // the empty state's drawing is the menu's Code icon, from the set: no maker's mark
    expect(html).toMatch(/<span class="ico" aria-hidden="true"><svg class="ic"[^>]*><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5"/);
    expect(html).not.toMatch(/<img|data-agent|data-brand/);
  });
});

// ---- the owner's view (item 251e) ------------------------------------------------------------------------------------------

describe("the panel in both views (item 251e)", () => {
  const lane = laneRowOf({ rec: { id: "s1", agent: "claude", cwd: root, status: "running", promptTitle: "PromptPay QR at checkout", lane: { name: "kit/promptpay-qr", base: "main" } }, agent: "Claude Code", lane: emptyLane(), turn: null, asks: [] });
  const stand = (id: string) => createElement("div", { "data-testid": id }, id);
  /** A panel with everything the page can give it: the lanes, the box, the kept folders, the project's notes and the Board's switch. */
  const full = (view: CodeView | undefined, over: Partial<KitPanelProps> = {}) =>
    props({ view, lanes: [lane], now: 1, onOpenLane: vi.fn(), onNewLane: vi.fn(), onLaneView: vi.fn(), laneView: "list", next: stand("next-stand-in"), kept: stand("kept-stand-in"), children: stand("notes-stand-in"), ...over });

  describe("the owner's", () => {
    it("is Kit's work as cards, the box that asks what Kit should build under them, then the dial and that going live always asks", () => {
      setLang("en");
      const out = renderToString(
        createElement(KitPanelView, full("owner", { next: createElement(NextStepView, { box: createElement("textarea", { "data-testid": "composer" }), empty: true, onFill: () => {} }) })),
      );
      const order = ['data-testid="owner-work"', "PromptPay QR at checkout", "What should Kit build?", "How much Kit does alone", 'data-testid="kit-dial"', "Going live always asks, at every level."].map((s) => out.indexOf(s));
      expect(order.every((i) => i > -1)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(out).toContain('data-testid="kit-panel" data-view="owner"');
    });

    it("names the project over the dial by its name alone, with no path even on hover, where the developer's keeps the path", () => {
      const own = html(full("owner"));
      expect(own).toMatch(/<span data-testid="kit-project-name">northlight-portal<\/span>/);
      expect(own).not.toContain(`title="${root}"`);
      expect(html(full("developer"))).toMatch(new RegExp(`<span class="mono" title="${root}" data-testid="kit-project-name">northlight-portal</span>`));
    });

    it("puts what a screen reader is told of a card in the cards' polite region", () => {
      expect(html(full("owner", { news: "PromptPay QR at checkout is ready for you" }))).toMatch(/aria-live="polite" data-testid="owner-news">PromptPay QR at checkout is ready for you</);
      expect(html(full("owner"))).toMatch(/aria-live="polite" data-testid="owner-news"><\/p>/);
    });

    it("draws none of the Lanes band's machinery: the band, the Board and its switch, New lane, the machines, the kept folders and the project's notes", () => {
      const out = html(full("owner", { laneView: "board" }));
      for (const gone of ['data-testid="lanes"', 'data-testid="lane-board"', 'data-testid="lane-view-list"', 'data-testid="lane-view-board"', 'data-testid="lane-new"', 'data-testid="remote-machines"', "kept-stand-in", "notes-stand-in"]) {
        expect(out, gone).not.toContain(gone);
      }
      // a row of the band has the branch, the agent and the lane's own menu; a row of the owner's has none of them
      for (const gone of ["kit/promptpay-qr", "Claude Code", 'data-testid="lane-branch"']) expect(out, gone).not.toContain(gone);
      expect(byId(full("owner"), "lane-new")).toHaveLength(0);
      expect(byId(full("owner"), "lane-view-board")).toHaveLength(0);
    });

    it("draws the box under the cards whether or not the project has lanes", () => {
      const some = html(full("owner"));
      expect(some.indexOf('data-testid="owner-work"')).toBeGreaterThan(-1);
      expect(some.indexOf('data-testid="owner-work"')).toBeLessThan(some.indexOf("next-stand-in"));
      const none = html(full("owner", { lanes: [] }));
      expect(none).toContain("next-stand-in");
      // no lane, no list of work and no heading over nothing
      expect(none).not.toContain('data-testid="owner-work"');
      expect(none).toContain("How much Kit does alone");
    });

    it("opens a lane from its card, and the card is the only way to open one", () => {
      const p = full("owner");
      const open = byId(p, "owner-lane-open");
      expect(open).toHaveLength(1);
      (open[0].props.onClick as () => void)();
      expect(p.onOpenLane).toHaveBeenCalledTimes(1);
      expect(p.onOpenLane).toHaveBeenCalledWith("s1");
      // with no way given to open a lane the card is still drawn, and a press does nothing
      expect(() => (byId(full("owner", { onOpenLane: undefined }), "owner-lane-open")[0].props.onClick as () => void)()).not.toThrow();
    });

    it("keeps the dial, as it is drawn in the developer's view, and sets the level a stop names", () => {
      const p = full("owner");
      const pressed = byId(p, "kit-dial")[0];
      expect(drawn(pressed.props.children as ReactNode).map((b) => b.props["aria-pressed"])).toEqual([false, false, true, false]);
      expect(byId(p, "kit-line")[0].props.children).toBe(t("kit.line.edits_and_safe_commands"));
      (byId(p, "kit-level-everything_in_project")[0].props.onClick as () => void)();
      expect(p.onLevel).toHaveBeenCalledWith("everything_in_project");
      // the project it is for, and the picker when the page lists several
      expect(html(p)).toContain("northlight-portal");
      expect(byId(full("owner", { projects: [root, "/Users/fon/storefront"] }), "kit-project")).toHaveLength(1);
    });
  });

  describe("the developer's", () => {
    it("is the panel as it was: the Lanes band with its New lane and machines, then the kept folders, the dial and the project's notes", () => {
      for (const view of ["developer", undefined] as const) {
        const out = html(full(view));
        const order = ['data-testid="lanes"', "PromptPay QR at checkout", "kit/promptpay-qr", "kept-stand-in", "How much Kit does alone", "notes-stand-in"].map((s) => out.indexOf(s));
        expect(order.every((i) => i > -1), String(view)).toBe(true);
        expect([...order].sort((a, b) => a - b), String(view)).toEqual(order);
        for (const there of ['data-testid="lane-new"', 'data-testid="remote-machines"']) expect(out, there).toContain(there);
        // a draw that gives no view is the developer's, which is how every draw was before the owner's view
        expect(out).toContain('data-testid="kit-panel" data-view="developer"');
        // the owner's rows are not drawn beside the band's
        expect(out).not.toContain('data-testid="owner-work"');
      }
    });

    it("draws the box only while the project has no lane, as it always did, and the Board with the kept folders inside it", () => {
      expect(html(full("developer"))).not.toContain("next-stand-in");
      expect(html(full("developer", { lanes: [] }))).toContain("next-stand-in");
      const board = html(full("developer", { laneView: "board" }));
      expect(board).toContain('data-testid="lane-board"');
      expect(board.match(/data-testid="kept-stand-in"/g)).toHaveLength(1);
    });
  });

  describe.each(["owner", "developer"] as const)("the %s's view keeps what Kit may do in sight", (view) => {
    it("lists what was stopped, with Allow this folder, and what is allowed, each of which can be taken back", () => {
      const p = full(view, { project: { ...emptyProject(), blocked: [{ what: "read", path: "~/Documents/tax-2026.xlsx", folder: "/Users/fon/Documents", at: 1 }], rules: [{ words: ["pnpm", "add"] }], folders: ["/Users/fon/Documents"] } });
      const out = html(p);
      for (const words of ["Kit tried to read a file outside northlight-portal. It was stopped.", "~/Documents/tax-2026.xlsx", "Always allowed in this project", "pnpm add …", "Folders Kit may read"]) expect(out, words).toContain(words);
      (byId(p, "kit-allow-folder")[0].props.onClick as () => void)();
      expect(p.onAllow).toHaveBeenCalledWith("/Users/fon/Documents");
      const takeBack = drawn(KitPanelView(p)).filter((e) => e.props.children === "Take back");
      expect(takeBack).toHaveLength(2);
      (takeBack[0].props.onClick as () => void)();
      (takeBack[1].props.onClick as () => void)();
      expect(p.onDropRule).toHaveBeenCalledWith({ words: ["pnpm", "add"] });
      expect(p.onDropFolder).toHaveBeenCalledWith("/Users/fon/Documents");
    });

    it("says that a key was typed into a change, and opens the session that holds it", () => {
      const p = full(view, { keys: [{ session: "s1", files: ["src/config.ts"] }] });
      expect(html(p)).toContain("A key was typed into src/config.ts.");
      (drawn(KitPanelView(p)).find((e) => e.props.children === "See the change")!.props.onClick as () => void)();
      expect(p.onOpenSession).toHaveBeenCalledWith("s1");
    });

    it("says that going live always asks, at every level", () => {
      expect(html(full(view))).toContain("Going live always asks, at every level.");
    });
  });

  it("reads the heading, the dial and the cards in all four languages", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const out = html(full("owner"));
      for (const words of [t("kit.work"), t("kit.dial"), t("kit.live"), t("kit.line.edits_and_safe_commands")]) expect(out.replace(/&#x27;/g, "'"), `${lang}: ${words}`).toContain(words);
    }
  });
});

describe("the owner's Code page with no project yet (items 251e and 328)", () => {
  afterEach(() => resetCodeView());

  it("is, connected, the room's loading cards while this Mac says which agents it has, then the box alone; the developer's has the Lanes band over the box", async () => {
    // the app's own stores hold no session here, so the page lists no project, and no one has asked for the agents yet
    setLang("en");
    setCodeView("owner");
    expect(getSessions().getState().agents).toBeNull();
    const waiting = renderToString(createElement(KitPanel));
    expect(waiting).toContain('data-testid="owner-empty"');
    expect(waiting).toMatch(/data-testid="room-loading"/);
    // the kit's skeleton, which draws nothing for its first 0.2s (packages/ui-kit's Skeleton)
    expect(waiting).toMatch(/<div class="k-skels" data-testid="room-loading"><div role="status" aria-atomic="false"><\/div><\/div>/);
    expect(waiting).not.toContain('data-testid="next-step"');
    // the agents are known: the room is the flow's empty room, the box under "Nothing is being built" with its three starters' place
    await getSessions().loadAgents();
    const owner = renderToString(createElement(KitPanel));
    expect(owner).not.toContain("room-loading");
    expect(owner).toMatch(/data-testid="owner-empty".*data-testid="next-step".*Nothing is being built/);
    for (const gone of ['data-testid="lanes-empty"', 'data-testid="lane-new"', 'data-testid="remote-machines"']) expect(owner, gone).not.toContain(gone);
    setCodeView("developer");
    const dev = renderToString(createElement(KitPanel));
    expect(dev.indexOf('data-testid="lanes-band"')).toBeGreaterThan(-1);
    expect(dev.indexOf('data-testid="lanes-band"')).toBeLessThan(dev.indexOf('data-testid="next-step"'));
    expect(dev).toContain('data-testid="lane-new"');
    expect(dev).not.toContain('data-testid="owner-empty"');
    // the developer's box keeps its own question
    expect(dev).toContain("What should Kit build?");
    expect(dev).not.toContain("Nothing is being built");
  });

  it("is the box that starts a lane under the flow's empty room and nothing around it: no Lanes band, no New lane and no machines", () => {
    setLang("en");
    const out = renderToString(
      <OwnerEmpty>
        <NextStepView box={<textarea data-testid="composer" />} empty onFill={() => {}} head={simpleHead(true)} suggestions={OWNER_STARTERS} suggestLabel="room.starters" />
      </OwnerEmpty>,
    );
    expect(out).toContain('data-testid="owner-empty" data-view="owner"');
    expect(out).toMatch(/data-testid="owner-empty".*data-testid="next-step".*Nothing is being built.*Ask Kit for an order form, a page for what you offer or a price list\..*data-testid="composer".*data-testid="next-suggestions"/);
    expect(out).toMatch(/aria-label="Starters" data-testid="next-suggestions"/);
    expect([...out.matchAll(/data-testid="next-s-(\w+)"/g)].map((m) => m[1])).toEqual(["order", "shop", "prices"]);
    for (const gone of ['data-testid="lanes-empty"', 'data-testid="lanes-band"', 'data-testid="lane-new"', 'data-testid="remote-machines"']) expect(out, gone).not.toContain(gone);
    expect(out).not.toMatch(/>Lanes</);
  });
});
