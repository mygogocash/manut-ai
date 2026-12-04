// Item 237e: the owner chooses who is on the AI team. Nobody is added for them; the Team page lists the members' templates
// not on the team yet, each with Add, and a member's menu offers Remove from team, whose question names the member, says what
// stays, and holds the focus on the safe answer. Practice, whose team state has no templates, offers neither.
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { setLang, t } from "../i18n";
import { MockHost, MockRuntime } from "../runtime/mock";
import type { TeamState } from "../runtime/mission";
import { createStore } from "../state/store";
import { PAUSE_START } from "./pause";
import { TeamView, type TeamPauseProps, type TeamRosterProps, type TeamRow } from "./TeamPage";

const noop = () => {};
const words = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const team = (over: Partial<TeamState> = {}): TeamState =>
  ({ paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "routines", templates: ["pim", "ton"], ...over });
const pause = (state: TeamState): TeamPauseProps => ({ state: { kind: "ready", value: state }, ui: PAUSE_START, nowMs: 0,
  nameOf: (b) => b, onAsk: noop, onKeep: noop, onPause: noop, onResume: noop, onOpenJob: noop });
const roster = (over: Partial<TeamRosterProps> = {}): TeamRosterProps => ({
  templates: [{ name: "pim", displayName: "Pim", description: "Writes posts" }, { name: "ton", displayName: "Ton", description: "Keeps the books" }],
  busy: false, onAdd: noop, removing: null, onRemove: noop, onKeep: noop, done: null, ...over,
});
const rows: TeamRow[] = [
  { name: "buddy", displayName: "Buddy", description: "", status: "idle", open: noop },
  { name: "nam", displayName: "Nam", description: "", status: "idle", open: noop, menu: [{ action: "remove", run: noop }] },
];

describe("choosing the team on the Team page", () => {
  it("lists each template not on the team with Add, and says nobody is added for the owner", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster()} />);
    expect(html).toContain('data-testid="team-add"');
    expect(words(html)).toContain(t("team.members.addTitle"));
    expect(words(html)).toContain("Nobody is added for you.");
    expect(html).toContain('data-testid="team-add-pim"');
    expect(html).toContain('data-testid="team-add-ton"');
    expect(words(html)).toContain("Add Pim");
    expect(words(html)).toContain("Add Ton");
    expect(html).not.toContain('data-testid="team-add-nam"');
  });

  it("draws no Add section once every template is on the team, or where the runtime does not let the owner choose", () => {
    setLang("en");
    expect(renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ templates: [] })} />)).not.toContain('data-testid="team-add"');
    expect(renderToString(<TeamView members={rows} pause={pause(team({ templates: undefined }))} />)).not.toContain('data-testid="team-add"');
  });

  it("asks before a member leaves, naming them and what stays, with the safe answer focused", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ removing: { name: "nam", displayName: "Nam" } })} />);
    expect(html).toContain('data-testid="team-remove-dialog"');
    expect(words(html)).toContain("Remove Nam from the team?");
    expect(words(html)).toContain("Their routines stay and skip their runs until you add Nam again.");
    expect(html).toMatch(/<button[^>]*autofocus=""[^>]*data-testid="team-remove-keep"|<button[^>]*data-testid="team-remove-keep"[^>]*autofocus/i);
    expect(words(html)).toContain("Keep Nam");
  });

  it("says what the last change did", () => {
    setLang("en");
    const html = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ done: t("team.members.added", { name: "Pim" }) })} />);
    expect(html).toContain('data-testid="team-members-done"');
    expect(words(html)).toContain("Pim joined the team.");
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

describe("the removal question while the removal settles", () => {
  it("keeps Keep disabled so the dialog cannot look cancelled while the removal goes ahead", () => {
    setLang("en");
    const removing = { name: "nam", displayName: "Nam" };
    const idle = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ removing })} />);
    const busy = renderToString(<TeamView members={rows} pause={pause(team())} roster={roster({ removing, busy: true })} />);
    expect(idle).not.toMatch(/<button[^>]*disabled[^>]*data-testid="team-remove-keep"|<button[^>]*data-testid="team-remove-keep"[^>]*disabled/);
    expect(busy).toMatch(/<button[^>]*disabled[^>]*data-testid="team-remove-keep"|<button[^>]*data-testid="team-remove-keep"[^>]*disabled/);
  });
});
