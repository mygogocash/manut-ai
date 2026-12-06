// Items 237e and 327: the owner chooses who is on the AI team. Nobody is added for them; the Team page has Add in its top bar, an
// "Add a member" tile and, on a team of the lead alone, three roles to start with, each opening the Add dialog (AddMember.tsx,
// tested in addMember.test.tsx); and a member's menu offers Remove…, whose question names the member, says what stays, and holds
// the focus on the safe answer. Practice, whose team state has no templates, offers neither.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import type { TeamState } from "../runtime/mission";
import { createStore } from "../state/store";
import { PAUSE_START } from "./pause";
import { RemovalIntent, RemovalSlot } from "../runtime/removalIntent";
import { TeamView, type TeamAddProps, type TeamPauseProps, type TeamRosterProps, type TeamRow } from "./TeamPage";
import { withoutTags } from "../withoutTags";

const noop = () => {};
const words = (html: string) => withoutTags(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ");

/** Every element the view itself draws, without running the components it nests (those may hold hooks). */
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  return [el, ...drawn(el.props.children as ReactNode)];
}
const byId = (view: ReactNode, id: string) => drawn(view).filter((e) => e.props["data-testid"] === id);

const team = (over: Partial<TeamState> = {}): TeamState => ({ paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "routines", templates: ["pim", "ton"], ...over });
const pause = (state: TeamState): TeamPauseProps => ({
  state: { kind: "ready", value: state },
  ui: PAUSE_START,
  nowMs: 0,
  nameOf: (b) => b,
  onAsk: noop,
  onKeep: noop,
  onPause: noop,
  onResume: noop,
  onOpenJob: noop,
});
const roster = (over: Partial<TeamRosterProps> = {}): TeamRosterProps => ({ busy: false, removing: null, onRemove: noop, onKeep: noop, ...over });
const add = (over: Partial<TeamAddProps> = {}): TeamAddProps => ({
  why: null,
  suggestions: [
    { name: "pim", displayName: "Pim", description: "Writes posts" },
    { name: "ton", displayName: "Ton", description: "Keeps the books" },
  ],
  onOpen: noop,
  ...over,
});
const lead: TeamRow = { name: "buddy", displayName: "Buddy", description: "", status: "idle", open: noop, lead: true };
const nam: TeamRow = { name: "nam", displayName: "Nam", description: "", status: "idle", open: noop, menu: [{ action: "remove", run: noop }] };
const rows: TeamRow[] = [lead, nam];

describe("adding a member on the Team page", () => {
  it("offers Add in the top bar and as the last tile of the grid, never twice in a way that differs", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} add={add()} />);
    expect(html).toContain('data-testid="team-add-open"');
    expect(html).toContain('data-testid="team-add-tile"');
    expect(words(html)).toContain("Add a member");
    // the tile is the grid's last, after every member's own
    expect(html.indexOf('data-testid="team-add-tile"')).toBeGreaterThan(html.indexOf('data-testid="team-row-nam"'));
    // it is in the grid's arrow-key order, as a tile is
    expect(html).toMatch(/<button[^>]*class="tt-main tt-add"[^>]*data-tile=""[^>]*data-testid="team-add-tile"/);
  });

  it("opens the dialog from the tile, on its first step", () => {
    const onOpen = vi.fn();
    const [tile] = byId(TeamView({ members: rows, pause: pause(team()), add: add({ onOpen }) }), "team-add-tile");
    (tile.props.onClick as () => void)();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith();
  });

  it("suggests the ready roles on a team of the lead alone, each opening the dialog on that role", () => {
    setLang("en");
    const onOpen = vi.fn();
    const alone = TeamView({ members: [lead], pause: pause(team({ members: [] })), add: add({ onOpen }) });
    const html = renderToString(<TeamView members={[lead]} pause={pause(team({ members: [] }))} add={add()} />);
    expect(html).toContain('data-testid="team-suggest"');
    expect(words(html)).toContain("Most teams start with:");
    expect(words(html)).toContain("Writes posts");
    (byId(alone, "team-suggest-ton")[0].props.onClick as () => void)();
    expect(onOpen).toHaveBeenCalledWith("ton");
  });

  // The lead's ruling on #425 (item 237k, docs/decisions/237k-helper-hours-security.md): Keep stays live while a removal is on its
  // way, as item 327 drew it, and the approval still settles once. A Keep pressed before the yes is sent drops it, so no removal
  // goes out; a Keep pressed after the yes was sent answers nothing a second time.
  it("keeps Keep live while the removal is on its way, and the approval settles once whichever moment Keep is pressed", async () => {
    setLang("en");
    const busy = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ busy: true, removing: { name: "nam", displayName: "Nam" } })} />);
    expect(busy).not.toMatch(/<button[^>]*disabled[^>]*data-testid="team-remove-keep"/i);

    // Keep while the yes is still being decided: the removal is never sent, and the request is decided once, yes, never then no.
    const approval = { id: "member-removal-1", revision: 1 };
    let decided!: () => void;
    const decide = vi.fn((_: unknown, approve: boolean) => (approve ? new Promise<void>((done) => { decided = done; }) : Promise.resolve()));
    const slot = new RemovalSlot();
    const early = new RemovalIntent({ open: async () => approval, decide });
    slot.hold(early);
    const removeEarly = vi.fn(async () => undefined);
    const pressed = early.perform(() => slot.isCurrent(early), removeEarly);
    await vi.waitFor(() => expect(decide).toHaveBeenCalledOnce());
    slot.drop();
    decided();
    expect(await pressed).toBe(false);
    expect(removeEarly).not.toHaveBeenCalled();
    expect(decide.mock.calls).toEqual([[approval, true]]);

    // Keep once the yes was sent and the removal is on its way: that removal is the only one, and Keep sends no answer of its own.
    const decideLate = vi.fn(async () => undefined);
    const late = new RemovalIntent({ open: async () => approval, decide: decideLate });
    slot.hold(late);
    let sent!: () => void;
    const removeLate = vi.fn(() => new Promise<void>((done) => { sent = done; }));
    const going = late.perform(() => slot.isCurrent(late), removeLate);
    await vi.waitFor(() => expect(removeLate).toHaveBeenCalledOnce());
    slot.drop();
    sent();
    await going;
    await Promise.resolve();
    expect(decideLate.mock.calls).toEqual([[approval, true]]);
    expect(removeLate).toHaveBeenCalledOnce();
    // A press on an intent Keep already cancelled is simply not carried out (it no longer throws since #395's cancel handling).
    expect(await late.perform(() => true, removeLate)).toBe(false);
    expect(removeLate).toHaveBeenCalledOnce();
  });

  it("gives the caption a class of its own: the kit's .hint is a tooltip's where one is used, and it took the words off the page", () => {
    setLang("en");
    const html = renderToString(<TeamView members={[lead]} pause={pause(team({ members: [] }))} add={add()} />);
    expect(html).toMatch(/<h2 id="team-suggest-title" class="tsug-title">Most teams start with:<\/h2>/);
  });

  it("suggests nothing once the team has another member, and keeps the tile", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} add={add()} />);
    expect(html).not.toContain('data-testid="team-suggest"');
    expect(html).toContain('data-testid="team-add-tile"');
  });

  it("says why Add cannot be pressed, on the tile and the button, and the tile then opens nothing", () => {
    setLang("en");
    const onOpen = vi.fn();
    const why = "You're offline";
    const view = { members: rows, pause: pause(team()), add: add({ why, onOpen }) };
    const html = renderToString(<TeamView {...view} />);
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="team-add-tile"/);
    expect(words(html.slice(html.indexOf('id="team-add-why"')).replace(/^[^>]*>/, "")).trim()).toMatch(/^You're offline/);
    expect(html).toMatch(/aria-describedby="team-add-why"/);
    // the top bar's button is the kit's: held for a reason, and it says so to a screen reader from beside it
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-testid="team-add-open"/);
    // no suggestions while Add cannot be pressed: they would each be a way in that does not open
    expect(renderToString(<TeamView members={[lead]} pause={pause(team({ members: [] }))} add={add({ why })} />)).not.toContain('data-testid="team-suggest"');
    (byId(TeamView(view), "team-add-tile")[0].props.onClick as () => void)();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("offers no Add to a person who only helps at the shop, and no tile of it", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} helped={{ name: "Baan", owner: "Fronk" }} />);
    expect(html).not.toContain('data-testid="team-add-tile"');
    expect(html).not.toContain('data-testid="team-add-open"');
    expect(html).not.toContain('data-testid="team-suggest"');
  });

  it("is not offered in Practice, whose sample team is fixed", async () => {
    setLang("en");
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    await store.actions.init();
    const state = await store.actions.teamState();
    expect(state.templates).toBeUndefined();
    await expect(store.actions.teamAdd("nam")).rejects.toMatchObject({ code: "not_yet" });
  });
});

describe("removing a member on the Team page", () => {
  it("asks before a member leaves, naming them and what stays, with the safe answer focused", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ removing: { name: "nam", displayName: "Nam" } })} />);
    expect(html).toContain('data-testid="team-remove-dialog"');
    expect(words(html)).toContain("Remove Nam from the team?");
    expect(words(html)).toContain("Their routines stay and skip their runs until you add Nam again.");
    expect(html).toMatch(/<button[^>]*autofocus=""[^>]*data-testid="team-remove-keep"|<button[^>]*data-testid="team-remove-keep"[^>]*autofocus/i);
    expect(words(html)).toContain("Keep Nam");
  });

  it("asks nothing until Remove… was chosen", () => {
    setLang("en");
    expect(renderToString(<TeamView members={rows} pause={pause(team())} roster={roster()} />)).not.toContain('data-testid="team-remove-dialog"');
  });

  it("holds the answers and says Removing… while the removal settles", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ busy: true, removing: { name: "nam", displayName: "Nam" } })} />);
    expect(html).toMatch(/<button[^>]*class="btn danger solid"[^>]*disabled=""[^>]*data-testid="team-remove-confirm"[^>]*>Removing…<\/button>/);
  });
});
