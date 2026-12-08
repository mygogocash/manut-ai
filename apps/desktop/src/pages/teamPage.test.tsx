// My team's page in each state the redesign's team flow names (TeamPage.tsx, "See the team"): loading with tile-shaped skeletons, the
// error with Try again, offline with the last known tiles, empty, a person who only helps, many members, two members who share a
// name, a member's menu with what cannot be done said beside it, and the one live region that tells a screen reader a status changed.
// Drawn with react-dom/server from what the view is given, as menuPages.test.tsx draws the other pages; what needs a real DOM
// (arrow keys, Shift+F10, the focus) is e2e/team-page.spec.ts's.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { TeamState } from "../runtime/mission";
import { LOADING, type Load } from "./load";
import { PAUSE_START } from "./pause";
import { TeamView, type TeamAddProps, type TeamPauseProps, type TeamRow } from "./TeamPage";
import { memberMenu, MANY_MEMBERS, offlineLine } from "./teamTiles";
import { withoutTags } from "../withoutTags";

const noop = () => {};
const words = (html: string) => withoutTags(html).replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The words from just after the opening tag that holds `marker`: a slice of markup must not begin inside a tag. */
const after = (html: string, marker: string) => words(html.slice(html.indexOf(marker)).replace(/^[^>]*>/, ""));
/** The opening tag of the element with this test id, as the string render wrote it. */
const tag = (html: string, id: string) => html.match(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? "";
const count = (html: string, needle: string) => html.split(needle).length - 1;
const draw = (el: ReactElement) => renderToString(el);

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...drawn(el.props.children as ReactNode)];
}

/** Presses the page's Try again: it is in the error banner's `action`, which `drawn` does not open, so the banner is taken by its test id
 *  and the button read from its action. It fails when there is no banner or no button, so a page without one cannot pass. */
function pressRetry(page: ReactNode): void {
  const [banner] = drawn(page).filter((e) => e.props.testId === "team-load-error");
  expect(banner, "the error banner").toBeDefined();
  const retry = banner!.props.action as ReactElement<{ onClick: () => void; testId: string }> | undefined;
  expect(retry?.props.testId, "Try again in the banner's action").toBe("team-retry");
  retry!.props.onClick();
}

const member = (over: Partial<TeamRow> = {}): TeamRow => ({ name: "nam", displayName: "Nam", description: "Sales chat", status: "idle", open: noop, ...over });
const lead = member({ name: "buddy", displayName: "Manut", description: "Your assistant", lead: true });
const team = (over: Partial<TeamState> = {}): TeamState => ({ paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "routines", templates: ["pim", "ton"], ...over });
const pause = (state: Load<TeamState>, over: Partial<TeamPauseProps> = {}): TeamPauseProps => ({
  state,
  ui: PAUSE_START,
  nowMs: 0,
  nameOf: (b) => b,
  onAsk: noop,
  onKeep: noop,
  onPause: noop,
  onResume: noop,
  onOpenJob: noop,
  ...over,
});
const ready = (over: Partial<TeamState> = {}): TeamPauseProps => pause({ kind: "ready", value: team(over) });
const add: TeamAddProps = { why: null, suggestions: [], onOpen: noop };

afterEach(() => setLang("en"));

describe("loading", () => {
  it("draws the skeleton's frame and no tile or button yet: the kit shows its blocks only once 0.2 seconds have passed (e2e draws them)", () => {
    setLang("en");
    const html = draw(<TeamView members={[]} load="loading" skeleton={5} pause={pause(LOADING)} add={add} />);
    expect(html).toContain('data-testid="team-skeleton"');
    expect(html).not.toContain('data-testid="team-add-tile"');
    expect(html).not.toContain('data-testid="team-empty"');
    // Pause everyone is only offered once there are members, and the quiet button never shows a team that is not there
    expect(html).not.toContain('data-testid="pause-open"');
  });

  it("does not hide the page's title or top bar while it waits", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead]} load="loading" pause={pause(LOADING)} add={add} />);
    expect(html).toContain('data-testid="page-team"');
    expect(words(html)).toContain("My team");
  });
});

describe("the error", () => {
  it("says the team did not load and that only the reading failed, with Try again that runs the retry", () => {
    setLang("en");
    const onRetry = vi.fn();
    const html = draw(<TeamView members={[]} load="error" onRetry={onRetry} pause={pause(LOADING)} />);
    expect(html).toMatch(/class="k-banner" data-tone="bad"[^>]*data-testid="team-load-error"|data-tone="bad" data-testid="team-load-error"/);
    const said = after(html, 'data-testid="team-load-error"');
    expect(said).toContain("Couldn't load the team");
    expect(said).toContain("Only this page failed to read the team. Nothing about your team was changed.");
    expect(html).toContain('data-testid="team-retry"');
    // the button sits in the banner's action, which a walk of the children does not open: take the banner, require the button in its
    // action, press it, and the handler given runs once (CodeRabbit, 5 Dec 2026)
    pressRetry(TeamView({ members: [], load: "error", onRetry, pause: pause(LOADING) }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("draws no tiles and no pause details with it, and no Try again when nothing can retry", () => {
    const html = draw(<TeamView members={[member()]} load="error" pause={ready({ paused: true, since: 1, members: ["nam"] })} />);
    expect(html).not.toContain('data-testid="team-row-nam"');
    expect(html).not.toContain('data-testid="pause-side"');
    expect(html).not.toContain('data-testid="team-retry"');
  });
});

describe("the team's own read, refused on an open connection (CodeRabbit, 5 Dec 2026)", () => {
  const refused: Load<TeamState> = { kind: "unavailable", code: "unavailable", message: "Try again in a moment." };

  it("keeps the tiles and says the team did not load, with Try again that runs the retry", () => {
    setLang("en");
    const onRetry = vi.fn();
    const html = draw(<TeamView members={[lead, member()]} load="unread" onRetry={onRetry} pause={pause(refused)} add={add} />);
    // the members are the store's, so their tiles are there, under the one banner that says only the reading of the team failed
    expect(html).toContain('data-testid="team-row-nam"');
    expect(count(html, 'data-testid="team-load-error"')).toBe(1);
    expect(after(html, 'data-testid="team-load-error"')).toContain("Couldn't load the team");
    expect(after(html, 'data-testid="team-load-error"')).toContain("Only this page failed to read the team. Nothing about your team was changed.");
    expect(html.indexOf('data-testid="team-load-error"')).toBeLessThan(html.indexOf('data-testid="team-row-nam"'));
    pressRetry(TeamView({ members: [lead, member()], load: "unread", onRetry, pause: pause(refused), add }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("says the failed read to a screen reader, politely, since the page still works (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    for (const page of [TeamView({ members: [lead, member()], load: "unread", onRetry: noop, pause: pause(refused), add }), TeamView({ members: [], load: "error", onRetry: noop, pause: pause(LOADING) })]) {
      const [banner] = drawn(page).filter((e) => e.props.testId === "team-load-error");
      expect(banner?.props.say).toBe("Couldn't load the team.");
      expect(banner?.props.urgent).toBeFalsy();
    }
  });

  it("offers no Try again that nothing runs, and draws no such banner for a team that was read", () => {
    const html = draw(<TeamView members={[lead, member()]} load="unread" pause={pause(refused)} add={add} />);
    expect(html).toContain('data-testid="team-load-error"');
    expect(html).not.toContain('data-testid="team-retry"');
    expect(draw(<TeamView members={[lead, member()]} load="ready" pause={ready()} add={add} />)).not.toContain('data-testid="team-load-error"');
  });
});

describe("offline", () => {
  it("keeps the last known tiles and says so with when it was last read, in one banner", () => {
    setLang("en");
    const asOf = new Date(2026, 11, 5, 14, 2).getTime();
    const html = draw(<TeamView members={[lead, member()]} load="offline" asOf={asOf} pause={ready()} add={add} />);
    expect(html).toContain('data-testid="team-row-nam"');
    expect(count(html, 'data-testid="team-offline"')).toBe(1);
    expect(after(html, 'data-testid="team-offline"')).toContain(offlineLine(asOf));
    expect(offlineLine(asOf)).toMatch(/^Offline\. Showing the team as of \d{1,2}:\d{2}/);
    // the banner has its own polite live region, which the kit fills once the page is up (packages/ui-kit/test/Banner.test.tsx)
    expect(html).toMatch(/data-tone="warn" data-testid="team-offline"[^]*?role="status" class="k-vh"/);
  });

  it("says only that this is the last known when it never saw the connection open", () => {
    setLang("en");
    expect(after(draw(<TeamView members={[lead]} load="offline" asOf={null} pause={ready()} />), 'data-testid="team-offline"')).toContain("Offline. Showing the team as it was last known.");
  });

  it("waits to pause, resume and add rather than queue them, and says why for Add", () => {
    setLang("en");
    const why = "You're offline";
    const open = draw(<TeamView members={[lead, member()]} load="offline" pause={ready()} add={{ ...add, why }} />);
    expect(tag(open, "pause-open")).toMatch(/disabled/);
    expect(tag(open, "team-add-open")).toMatch(/aria-disabled="true"/);
    const held = draw(<TeamView members={[lead, member()]} load="offline" pause={ready({ paused: true, since: 5 })} add={{ ...add, why }} />);
    expect(tag(held, "pause-resume")).toMatch(/disabled/);
  });

  it("draws no banner while the connection is open", () => {
    expect(draw(<TeamView members={[lead]} pause={ready()} />)).not.toContain('data-testid="team-offline"');
  });
});

describe("empty and helping", () => {
  it("says no team is there yet, in a frame of its own, when there are no members at all", () => {
    setLang("en");
    const html = draw(<TeamView members={[]} />);
    expect(html).toContain('data-testid="team-empty"');
    expect(after(html, 'data-testid="team-empty"')).toContain("No team yet");
  });

  it("lists a helper's shop under its owner's name, with no Add, no Pause and no tile for adding", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead]} helped={{ name: "Northlight Studio", owner: "Fon" }} pause={ready()} add={add} />);
    expect(html).not.toContain('data-testid="team-add-open"');
    expect(html).not.toContain('data-testid="team-add-tile"');
    expect(html).not.toContain('data-testid="pause-open"');
    expect(html).toContain('data-testid="owners-team"');
  });
});

describe("the grid", () => {
  it("is a list named for what it holds, with one tile for each member and its status in the list item", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead, member({ status: "working" })]} pause={ready()} />);
    expect(html).toMatch(/<ul class="tgrid" aria-label="Your team"/);
    expect(count(html, 'class="tt"')).toBe(2);
    expect(html).toMatch(/data-status="working"[^>]*data-testid="team-row-nam"/);
  });

  it("reads each tile as one sentence for a screen reader: name, role, status and what is going on", () => {
    setLang("en");
    const html = draw(<TeamView members={[member({ status: "working" })]} pause={ready()} />);
    expect(tag(html, "team-nam")).toContain('aria-label="Nam, Sales chat, Working"');
  });

  it("says Just joined, in green, for the member just added while it is free, and its sentence says so; any other status keeps its own word", () => {
    setLang("en");
    const fresh = draw(<TeamView members={[lead, member()]} joined="nam" pause={ready()} />);
    expect(after(fresh, 'data-testid="team-status-nam"')).toMatch(/^Just joined/);
    expect(fresh).toMatch(/data-tone="ok"><i aria-hidden="true"><\/i>Just joined</);
    expect(tag(fresh, "team-nam")).toContain('aria-label="Nam, Sales chat, Just joined"');
    // once it has work it is Working, and a member that was not the one added is Free
    expect(draw(<TeamView members={[lead, member({ status: "working" })]} joined="nam" pause={ready()} />)).not.toContain("Just joined");
    expect(draw(<TeamView members={[lead, member()]} joined="nobody" pause={ready()} />)).not.toContain("Just joined");
  });

  it("keeps the order it is given up to eight members, and draws nothing as many", () => {
    const rows = Array.from({ length: MANY_MEMBERS }, (_, i) => member({ name: `m${i}`, displayName: `M${i}`, status: i === 7 ? "needs" : "idle" }));
    const html = draw(<TeamView members={rows} pause={ready({ members: rows.map((r) => r.name) })} />);
    expect(html).not.toContain("data-many");
    // the ids as drawn, so a tile left out fails too: positions sorted would pass with a missing one's -1 first (CodeRabbit, 5 Dec 2026)
    const order = [...html.matchAll(/data-testid="team-row-([a-z0-9]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(rows.map((r) => r.name));
  });

  it("over eight puts the lead first, then who waits on the person, then who works, and marks the grid as a scrolling one", () => {
    const rows = [
      lead,
      ...Array.from({ length: 9 }, (_, i) => member({ name: `m${i}`, displayName: `M${i}`, status: i === 8 ? "needs" : i === 7 ? "working" : "idle" })),
    ];
    const html = draw(<TeamView members={rows} pause={ready({ members: rows.map((r) => r.name) })} />);
    expect(html).toMatch(/data-many=""/);
    const order = [...html.matchAll(/data-testid="team-row-([a-z0-9]+)"/g)].map((m) => m[1]);
    expect(order.slice(0, 3)).toEqual(["buddy", "m8", "m7"]);
    expect(order).toHaveLength(10);
  });

  it("puts a member's role after its name when two members go by the same name, and does not say the role twice", () => {
    setLang("en");
    const html = draw(<TeamView members={[member({ name: "a", displayName: "Nok", description: "Sales chat" }), member({ name: "b", displayName: "Nok", description: "Books" }), member({ name: "c", displayName: "Pim", description: "Posts" })]} pause={ready()} />);
    expect(after(html, 'data-testid="team-a"')).toContain("Nok · Sales chat");
    expect(after(html, 'data-testid="team-b"')).toContain("Nok · Books");
    expect(tag(html, "team-a")).toContain('aria-label="Nok · Sales chat, Free"');
    expect(tag(html, "team-c")).toContain('aria-label="Pim, Posts, Free"');
  });

  it("names whose More button, menu and Remove… each is by the tile's own name, so two members called Nok are told apart (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    const menu = memberMenu({ own: [{ action: "new", run: noop }], look: noop, pause: { paused: false, run: noop }, remove: noop, offline: false });
    const members = [member({ name: "a", displayName: "Nok", description: "Sales chat", menu }), member({ name: "b", displayName: "Nok", description: "Books", menu })];
    const html = draw(<TeamView members={members} menu="b" onMenu={noop} pause={ready({ members: ["a", "b"] })} />);
    expect(tag(html, "team-more-a")).toContain('aria-label="More for Nok · Sales chat"');
    expect(tag(html, "team-more-b")).toContain('aria-label="More for Nok · Books"');
    expect(tag(html, "team-menu-b")).toContain('aria-label="Nok · Books actions"');
    expect(tag(html, "team-menu-remove-b")).toContain('aria-label="Remove Nok · Books, opens a confirmation"');
  });

  it("says nothing about the name's twin for a member whose name is its own", () => {
    expect(after(draw(<TeamView members={[member()]} pause={ready()} />), 'data-testid="team-nam"')).not.toContain("·");
  });

  it("puts Add a member as the last tile, in the arrow-key order, and nowhere when a person only helps", () => {
    const html = draw(<TeamView members={[lead, member()]} pause={ready()} add={add} />);
    expect(html.indexOf('data-testid="team-add-tile"')).toBeGreaterThan(html.indexOf('data-testid="team-row-nam"'));
    expect(tag(html, "team-add-tile")).toContain('data-tile=""');
  });
});

describe("pause everyone, in the top bar", () => {
  it("offers Pause everyone and then Add, with Add the one primary button", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead, member()]} pause={ready()} add={add} />);
    expect(html.indexOf('data-testid="pause-open"')).toBeLessThan(html.indexOf('data-testid="team-add-open"'));
    expect(tag(html, "team-add-open")).toContain("k-primary");
    expect(tag(html, "pause-open")).not.toContain("k-primary");
  });

  it("draws Pause everyone as the kit's quiet button and Resume as its primary, each of a width in whole pixels, as the flow draws them", () => {
    setLang("en");
    const idle = draw(<TeamView members={[lead, member()]} pause={ready()} add={add} />);
    expect(tag(idle, "pause-open")).toContain("k-quiet");
    expect(tag(idle, "pause-open")).toContain("tt-act-wide");
    expect(tag(idle, "team-add-open")).toContain("tt-act");
    const held = draw(<TeamView members={[lead, member({ status: "paused" })]} pause={ready({ paused: true, since: 100 })} add={add} />);
    expect(tag(held, "pause-resume")).toContain("k-primary");
    expect(tag(held, "pause-resume")).toContain("tt-act-wide");
  });

  it("offers Resume in its place while everyone is paused, with Add after it, and the details of the pause under the tiles", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead, member({ status: "paused" })]} pause={ready({ paused: true, since: 100 })} add={add} />);
    expect(html).not.toContain('data-testid="pause-open"');
    expect(html.indexOf('data-testid="pause-resume"')).toBeLessThan(html.indexOf('data-testid="team-add-open"'));
    expect(html.indexOf('data-testid="pause-side"')).toBeGreaterThan(html.indexOf('data-testid="team-row-nam"'));
    expect(html).toMatch(/data-tone="idle"><i aria-hidden="true"><\/i>Paused</);
  });

  it("holds Pause everyone while the team is read, dimmed, with no ring turning in the top bar as the tiles arrive", () => {
    const html = draw(<TeamView members={[lead]} pause={pause(LOADING)} add={add} />);
    expect(tag(html, "pause-open")).toContain('disabled=""');
    const button = html.match(/<button[^>]*data-testid="pause-open"[^>]*>.*?<\/button>/)?.[0] ?? "";
    expect(button).toContain("Pause everyone");
    expect(button).not.toContain("ui-spin");
  });

  it("offers no Pause everyone for a team of Manut alone, which has nobody to stop, and still offers Add in the top bar (CodeRabbit, 5 Dec 2026)", () => {
    const html = draw(<TeamView members={[lead]} pause={ready({ members: [] })} add={add} />);
    expect(html).not.toContain('data-testid="pause-open"');
    expect(html).not.toContain('data-testid="pause-resume"');
    // where Add is wanted most: the first-time page has the tile and the suggested roles, and the top bar's button too
    expect(tag(html, "team-add-open")).toContain("k-primary");
    expect(html).toContain('data-testid="team-add-tile"');
  });

  it("leaves the top bar empty where there is nobody to pause and nothing to add: a person who only helps", () => {
    const html = draw(<TeamView members={[lead]} pause={ready({ members: [] })} helped={{ name: "Northlight Studio", owner: "Fon" }} />);
    expect(html).not.toContain('data-testid="team-add-open"');
    expect(html).not.toContain('data-testid="pause-open"');
  });

  it("does not offer Add in the top bar before there is a team to show, as the tiles are still being drawn", () => {
    const html = draw(<TeamView members={[]} pause={pause(LOADING)} add={add} />);
    expect(html).not.toContain('data-testid="team-add-open"');
  });

  it("holds the buttons while a request is on its way", () => {
    const html = draw(<TeamView members={[lead, member()]} pause={{ ...ready(), ui: { ...PAUSE_START, busy: true } }} add={add} />);
    expect(tag(html, "pause-open")).toMatch(/disabled/);
  });

  // The question opens before the connection can go, and a press of its confirm then could only fail (CodeRabbit, 5 Dec 2026).
  it("holds the question's confirm while offline, with the reason beside it, and leaves Keep working pressable", () => {
    setLang("en");
    const asking = { ...ready(), ui: { ...PAUSE_START, ask: true } };
    const off = draw(<TeamView members={[lead, member()]} load="offline" pause={asking} add={add} />);
    expect(tag(off, "pause-confirm")).toMatch(/disabled/);
    expect(after(off, 'data-testid="pause-confirm-offline"')).toContain("You're offline");
    expect(tag(off, "pause-keep")).not.toMatch(/disabled/);
    // connected, the confirm is pressable and no reason is drawn
    const on = draw(<TeamView members={[lead, member()]} pause={asking} add={add} />);
    expect(tag(on, "pause-confirm")).not.toMatch(/disabled/);
    expect(on).not.toContain('data-testid="pause-confirm-offline"');
  });
});

describe("a member's menu", () => {
  const items = (offline: boolean, remove = true, pause: { paused: boolean; run: (() => void) | null } = { paused: false, run: noop }) =>
    memberMenu({ own: [{ action: "new", run: noop }, { action: "pin", run: noop }, { action: "restart", run: noop }], look: noop, pause, remove: remove ? noop : null, offline });

  it("lists Message, Edit look, Pause, then Pin and Restart, and Remove… last after a line", () => {
    setLang("en");
    const html = draw(<TeamView members={[member({ menu: items(false) })]} menu="nam" onMenu={noop} pause={ready()} />);
    const order = [...html.matchAll(/data-testid="team-menu-([a-z]+)-nam"/g)].map((m) => m[1]);
    expect(order).toEqual(["new", "look", "pause", "pin", "restart", "remove"]);
    expect(words(after(html, 'data-testid="team-menu-nam"'))).toMatch(/^Message Edit look Pause /);
    // only the last, Remove…, has the line above it, and is the red one
    expect(count(html, "tmenu-sep")).toBe(1);
    expect(html.indexOf("tmenu-sep")).toBeGreaterThan(html.indexOf('data-testid="team-menu-restart-nam"'));
    expect(tag(html, "team-menu-remove-nam")).toContain("danger");
  });

  it("says beside Pause why it cannot be chosen where the runtime cannot pause one member, and holds it for a screen reader without taking it out of the menu", () => {
    setLang("en");
    const html = draw(<TeamView members={[member({ menu: items(false, true, { paused: false, run: null }) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(tag(html, "team-menu-pause-nam")).toMatch(/role="menuitem"[^>]*aria-disabled="true"/);
    expect(after(html, 'data-testid="team-menu-why-pause-nam"')).toContain("Pausing one member is not offered here. Pause everyone stops the whole team.");
    // the entries that work carry no reason
    expect(html).not.toContain('data-testid="team-menu-why-new-nam"');
  });

  it("offers Pause for a member at work and Resume for one the owner paused alone, both live, and holds both offline", () => {
    setLang("en");
    const at = draw(<TeamView members={[member({ menu: items(false) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(tag(at, "team-menu-pause-nam")).not.toContain("aria-disabled");
    expect(at).not.toContain('data-testid="team-menu-why-pause-nam"');
    const paused = draw(<TeamView members={[member({ status: "paused", menu: items(false, true, { paused: true, run: noop }) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(paused).not.toContain('data-testid="team-menu-pause-nam"');
    expect(words(after(paused, 'data-testid="team-menu-resume-nam"'))).toMatch(/^Resume/);
    const off = draw(<TeamView members={[member({ menu: items(true) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(tag(off, "team-menu-pause-nam")).toMatch(/aria-disabled="true"/);
    expect(after(off, 'data-testid="team-menu-why-pause-nam"')).toContain("You're offline");
  });

  it("names the member in Remove…'s own label and says it opens a confirmation", () => {
    setLang("en");
    const html = draw(<TeamView members={[member({ menu: items(false) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(tag(html, "team-menu-remove-nam")).toContain('aria-label="Remove Nam, opens a confirmation"');
    expect(tag(html, "team-menu-remove-nam")).toContain('aria-haspopup="dialog"');
  });

  it("holds Remove… too while offline, with the one reason, and leaves it out where the runtime does not let the owner choose the team", () => {
    setLang("en");
    const off = draw(<TeamView members={[member({ menu: items(true) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(tag(off, "team-menu-remove-nam")).toMatch(/aria-disabled="true"/);
    expect(after(off, 'data-testid="team-menu-why-remove-nam"')).toContain("You're offline");
    const none = draw(<TeamView members={[member({ menu: items(false, false) })]} menu="nam" onMenu={noop} pause={ready()} />);
    expect(none).not.toContain('data-testid="team-menu-remove-nam"');
    expect(none).not.toContain("tmenu-sep");
  });

  it("does nothing for an entry that has a reason, and runs one that has none", () => {
    const run = vi.fn();
    const onMenu = vi.fn();
    const menu = [
      { action: "new" as const, run },
      { action: "pause" as const, run, why: "Not built yet" },
    ];
    const view = TeamView({ members: [member({ menu })], menu: "nam", onMenu, pause: ready() });
    const [held] = drawn(view).filter((e) => e.props["data-testid"] === "team-menu-pause-nam");
    (held!.props.onClick as () => void)();
    expect(run).not.toHaveBeenCalled();
    expect(onMenu).not.toHaveBeenCalled();
    const [message] = drawn(view).filter((e) => e.props["data-testid"] === "team-menu-new-nam");
    (message!.props.onClick as () => void)();
    expect(onMenu).toHaveBeenCalledWith(null);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("has no More button for a member without a menu, and only the open member's menu is drawn", () => {
    const html = draw(<TeamView members={[member({ name: "a", displayName: "A", menu: items(false) }), member({ name: "b", displayName: "B", menu: items(false) }), member({ name: "c", displayName: "C" })]} menu="b" onMenu={noop} pause={ready()} />);
    expect(html).toContain('data-testid="team-more-a"');
    expect(html).not.toContain('data-testid="team-more-c"');
    expect(html).toContain('data-testid="team-menu-b"');
    expect(html).not.toContain('data-testid="team-menu-a"');
    expect(tag(html, "team-more-b")).toContain('aria-expanded="true"');
    expect(tag(html, "team-more-a")).toContain('aria-expanded="false"');
  });
});

describe("telling a screen reader", () => {
  it("has one polite live region on the page, empty as the page opens: nothing is said for the first read", () => {
    const html = draw(<TeamView members={[lead, member({ status: "working" })]} pause={ready()} />);
    expect(count(html, 'data-testid="team-say"')).toBe(1);
    expect(html).toMatch(/role="status" aria-live="polite" class="vh" data-testid="team-say"><\/div>/);
  });

  it("is there for a person who only helps too, since a tile of Manut's can change there", () => {
    expect(draw(<TeamView members={[lead]} helped={{ name: "Northlight Studio", owner: "Fon" }} />)).toContain('data-testid="team-say"');
  });
});

describe("the notices", () => {
  it("says why the last action was not taken, as an alert, in the runtime's own words", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead, member()]} error="Not yet" pause={ready()} />);
    expect(html).toMatch(/role="alert"[^>]*data-testid="team-action-error"/);
    expect(html.match(/data-testid="team-action-error">([^<]*)</)?.[1]).toBe("Not yet");
  });

  it("says Saved as a status after a look was saved, and an error takes its place", () => {
    setLang("en");
    expect(draw(<TeamView members={[lead]} saved pause={ready()} />)).toMatch(/role="status"[^>]*data-testid="team-look-saved"/);
    const both = draw(<TeamView members={[lead]} saved error="Not yet" pause={ready()} />);
    expect(both).toContain('data-testid="team-action-error"');
    expect(both).not.toContain('data-testid="team-look-saved"');
  });

  it("holds the removal's confirm while offline, with the reason beside it, and leaves Keep pressable (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    const removing = { name: "nam", displayName: "Nam" };
    const off = draw(<TeamView members={[lead, member()]} roster={{ busy: false, offline: true, removing, onRemove: noop, onKeep: noop }} pause={ready()} />);
    expect(tag(off, "team-remove-confirm")).toMatch(/disabled/);
    expect(after(off, 'data-testid="team-remove-offline"')).toContain("You're offline");
    expect(tag(off, "team-remove-keep")).not.toMatch(/disabled/);
    const on = draw(<TeamView members={[lead, member()]} roster={{ busy: false, removing, onRemove: noop, onKeep: noop }} pause={ready()} />);
    expect(tag(on, "team-remove-confirm")).not.toMatch(/disabled/);
    expect(on).not.toContain('data-testid="team-remove-offline"');
  });

  it("asks before removing, over the tiles", () => {
    setLang("en");
    const html = draw(<TeamView members={[lead, member()]} roster={{ busy: false, removing: { name: "nam", displayName: "Nam" }, onRemove: noop, onKeep: noop }} pause={ready()} />);
    expect(html.indexOf('data-testid="team-remove-dialog"')).toBeLessThan(html.indexOf('data-testid="team-row-nam"'));
  });

  it("holds Remove while the removal is under way, says so on it, and leaves Keep pressable (CodeRabbit, 5 Dec 2026)", () => {
    setLang("en");
    const removing = { name: "nam", displayName: "Nam" };
    const busy = draw(<TeamView members={[lead, member()]} roster={{ busy: true, removing, onRemove: noop, onKeep: noop }} pause={ready()} />);
    expect(tag(busy, "team-remove-confirm")).toMatch(/disabled/);
    expect(after(busy, 'data-testid="team-remove-confirm"')).toMatch(/^[^<]*Removing/);
    expect(tag(busy, "team-remove-keep")).not.toMatch(/disabled/);
    const idle = draw(<TeamView members={[lead, member()]} roster={{ busy: false, removing, onRemove: noop, onKeep: noop }} pause={ready()} />);
    expect(tag(idle, "team-remove-confirm")).not.toMatch(/disabled/);
  });
});

describe("in every language", () => {
  it("draws the page in ja, ko and zh without a key showing", () => {
    for (const lang of ["ja", "ko", "zh"] as const) {
      setLang(lang);
      const html = draw(<TeamView members={[lead, member({ status: "working", menu: memberMenu({ own: [{ action: "new", run: noop }], look: noop, pause: { paused: false, run: noop }, remove: noop, offline: false }) })]} menu="nam" onMenu={noop} pause={ready()} add={add} />);
      expect(words(html), lang).not.toMatch(/\bteam\.[a-z]+|\bpause\.[a-z]+|\brow\.[a-z]+|\bface\.[a-z]+/);
      expect(tag(html, "team-nam"), lang).toContain("aria-label=");
    }
  });
});

describe("Item 327b tile additions (Needs LINE, per-member offline time, phone top menu)", () => {
  it("renders persistent Needs LINE / Needs a sign-in outside .tt-main with a Connect button and includes it in the tile label", () => {
    setLang("en");
    const html = draw(
      <TeamView
        members={[
          lead,
          member({ name: "nam", displayName: "Nam", needsSignIn: "line", onConnect: noop }),
          member({ name: "pim", displayName: "Pim", needsSignIn: "other", onConnect: noop }),
        ]}
        pause={ready()}
      />,
    );
    expect(html).toContain('data-testid="team-needs-signin-nam"');
    expect(words(html)).toContain("Needs LINE");
    expect(html).toContain('data-testid="team-connect-nam"');
    expect(html).toContain('data-testid="team-needs-signin-pim"');
    expect(words(html)).toContain("Needs a sign-in");
    expect(tag(html, "team-nam")).toContain("Needs LINE");
    // Connect button must sit OUTSIDE .tt-main (never nested inside the tile button).
    const namRow = html.slice(html.indexOf('data-testid="team-row-nam"'), html.indexOf('data-testid="team-row-pim"'));
    expect(namRow.indexOf("</button>")).toBeLessThan(namRow.indexOf('data-testid="team-connect-nam"'));
  });

  it("renders per-member offline As of HH:MM on tiles only while offline, and renders the phone overflow trigger", () => {
    setLang("en");
    const t1 = new Date(2026, 11, 5, 14, 2).getTime();
    const t2 = new Date(2026, 11, 5, 13, 45).getTime();
    const offHtml = draw(
      <TeamView
        members={[
          { ...lead, asOf: t1 },
          member({ name: "nam", displayName: "Nam", asOf: t2 }),
        ]}
        load="offline"
        asOf={t1}
        pause={ready()}
        add={add}
      />,
    );
    expect(after(offHtml, 'data-testid="team-asof-buddy"')).toMatch(/^As of 14:02/);
    expect(after(offHtml, 'data-testid="team-asof-nam"')).toMatch(/^As of 13:45/);
    expect(tag(offHtml, "team-nam")).toContain("As of 13:45");
    expect(offHtml).toContain('data-testid="team-top-menu-open"');
    const onlineHtml = draw(
      <TeamView members={[{ ...lead, asOf: t1 }, member({ name: "nam", displayName: "Nam", asOf: t2 })]} load="ready" pause={ready()} add={add} />,
    );
    expect(onlineHtml).not.toContain('data-testid="team-asof-nam"');
  });
});
