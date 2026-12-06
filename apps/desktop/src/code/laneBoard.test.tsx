import { renderToString } from "react-dom/server";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LANGS, setLang, t } from "../i18n";
import { createStore, selectAsks, type Action, type BridgeLike, type Store } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { LanesView, laneRowOf, laneRowsFrom, laneStoresNow, openLane, type LaneRow, type LanesProps } from "./Lanes";
import { emptyLane, type LaneStatus } from "./lane";
import { boardColumns, boardNeighbor } from "./laneBoard";

const fixture = vi.hoisted(() => ({ store: null as unknown as Store }));
vi.mock("../state/store", async original => ({ ...await original<typeof import("../state/store")>(), getStore: () => fixture.store }));

const row = (id: string, over: Partial<LaneRow> = {}): LaneRow => ({
  ...laneRowOf({ rec: { id, agent: "claude", cwd: "/shop", status: "running", title: id }, agent: "Claude Code", lane: emptyLane(), turn: null, asks: [] }),
  ...over,
});
const props = (over: Partial<LanesProps> = {}): LanesProps => ({ rows: [], now: 10_000, onOpen: vi.fn(), onNew: vi.fn(), view: "board", ...over });
const draw = (rows: LaneRow[] = [], over: Partial<LanesProps> = {}) => renderToString(<LanesView {...props({ rows, ...over })} />);
function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return el.type.name === "LaneMore" ? [] : drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}
afterEach(() => { setLang("en"); vi.unstubAllGlobals(); });

describe("the lane Board", () => {
  it("keeps all seven columns in what-needs-you order, with one quiet line per empty column", () => {
    const html = draw();
    expect([...html.matchAll(/data-testid="lane-column-([^"]+)"/g)].map(m => m[1])).toEqual(["needs", "unseen", "working", "checked", "review", "merged", "removed"]);
    expect(html.match(/No lanes here\./g)).toHaveLength(7);
  });

  it("draws the list's one mark, title, branch and ports on a card without a drag handle", () => {
    const html = draw([row("a", { title: "Fix totals", status: "needs_you", line: { key: "lane.line.asks", vars: { ask: "Which year?" } }, branch: { name: "kit/totals", kind: "own", base: "main" }, ports: [{ port: 3000, label: "Web", target: "a" }] })]);
    expect(html).toContain('data-testid="lane-column-needs"');
    expect(html).toContain("Fix totals");
    expect(html).toContain("kit/totals");
    expect(html).toContain('data-port="3000"');
    expect(html.match(/data-testid="lane-state"/g)).toHaveLength(1);
    expect(html).not.toContain('draggable="true"');
  });

  it("places every laneStatus, and both request states, without changing a lane's mark", () => {
    const states: LaneStatus[] = ["needs_you", "working", "failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"];
    const rows = states.map(status => row(status, { status }));
    const pull = { source: "github" as const, repo: "shop/app", number: 12, title: "Totals", state: "open" as const };
    rows.push(row("review", { pull }), row("draft", { pull: { ...pull, state: "draft" } }), row("merged", { merged: true, pull }));
    const before = structuredClone(rows);
    expect(boardColumns(rows).map(g => [g.column, g.rows.map(r => r.id)])).toEqual([
      ["needs", ["needs_you"]], ["unseen", []], ["working", ["working"]],
      ["checked", ["failed", "reverted", "checked", "tests_failed", "unconfirmed", "not_run"]],
      ["review", ["review", "draft"]], ["merged", ["merged"]], ["removed", []],
    ]);
    const html = draw(rows);
    expect(html.match(/data-testid="lane-state"/g)).toHaveLength(rows.length);
    for (const status of states) expect(html).toContain(`data-status="${status}"`);
    expect(rows).toEqual(before);
  });

  it("keeps the switcher's ask, unseen and working precedence over request state, with latest movement first and stable ties", () => {
    const rows = [row("old", { status: "checked", lastAt: 1 }), row("a", { status: "checked", lastAt: 4 }), row("b", { status: "checked", lastAt: 4 }), row("finish", { status: "checked", finishedAt: 9 }),
      row("ask", { status: "needs_you", notLooked: true, merged: true }), row("unseen", { status: "checked", notLooked: true, merged: true }), row("working", { status: "working", notLooked: true, merged: true })];
    expect(boardColumns(rows).slice(0, 4).map(g => g.rows.map(r => r.id))).toEqual([["ask"], ["unseen"], ["working"], ["finish", "a", "b", "old"]]);
  });

  it("keeps archived and snoozed lanes visible once, and splits job and helper lanes by their own state", () => {
    const rows = [row("lead", { job: "j", status: "checked" }), row("helper", { job: "j", status: "needs_you", helper: { lead: "lead", n: 1, leadTitle: "Lead" } }), row("sleepy", { status: "working" })];
    const html = draw(rows, { marks: { "session:lead": { archived: 1 }, "session:sleepy": { snoozed: 50_000 } } });
    for (const r of rows) expect(html.match(new RegExp(`data-testid="lane-${r.id}"`, "g"))).toHaveLength(1);
    expect(html).not.toContain('data-testid="lane-away"');
    expect(html).toContain('data-helper-of="lead"');
  });

  it("reads every column and empty line in all four dictionaries, and draws kept folders only in Removed", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const html = draw([], { removed: <div data-testid="kept-stand-in">kit/old</div> });
      for (const group of boardColumns([])) expect(html).toContain(t(`lane.column.${group.column}`));
      // Item 282 translated the empty line, so it is read from the language's own dictionary, not matched in English.
      expect(html.split(t("lane.board.empty")).length - 1).toBe(6);
      expect(html.indexOf('data-testid="lane-column-removed"')).toBeLessThan(html.indexOf('data-testid="kept-stand-in"'));
    }
  });

  it("switches both ways without opening anything", () => {
    const p = props();
    p.onView = vi.fn();
    const controls = drawn(LanesView(p)).filter(e => {
      const id = e.props["data-testid"];
      return typeof id === "string" && id.startsWith("lane-view-");
    });
    expect(controls.map(e => e.props["aria-pressed"])).toEqual([false, true]);
    for (const button of controls) (button.props.onClick as () => void)();
    expect(p.onView).toHaveBeenNthCalledWith(1, "list");
    expect(p.onView).toHaveBeenNthCalledWith(2, "board");
    expect(p.onOpen).not.toHaveBeenCalled();
  });

  it("draws the pair as the kit's chips, the view in use pressed and so filled (item 328)", () => {
    for (const view of ["list", "board"] as const) {
      const other = view === "list" ? "board" : "list";
      const html = draw([], { view });
      expect(html, view).toMatch(new RegExp(`<button[^>]*class="k-chip"[^>]*aria-pressed="true"[^>]*data-testid="lane-view-${view}"`));
      expect(html, other).toMatch(new RegExp(`<button[^>]*class="k-chip"[^>]*aria-pressed="false"[^>]*data-testid="lane-view-${other}"`));
    }
  });
});

describe("Board arrows", () => {
  const groups = () => boardColumns([row("a", { status: "needs_you" }), row("b", { status: "needs_you" }), row("c", { status: "working" }), row("d", { status: "checked" }), row("e", { status: "checked" })]);
  it("moves vertically within a column and horizontally over empty columns to the nearest card", () => {
    for (const [id, key, next] of [["a", "ArrowDown", "b"], ["b", "ArrowUp", "a"], ["a", "ArrowUp", "a"], ["b", "ArrowDown", "b"], ["b", "ArrowRight", "c"], ["c", "ArrowLeft", "a"], ["c", "ArrowRight", "d"], ["e", "ArrowLeft", "c"], ["e", "ArrowRight", "e"], ["a", "ArrowLeft", "a"]]) expect(boardNeighbor(groups(), id, key)).toBe(next);
    expect(boardNeighbor(groups(), "missing", "ArrowDown")).toBeNull();
    expect(boardNeighbor(groups(), "a", "Tab")).toBeNull();
  });

  it("the drawn arrow handler moves focus and changes no selection, and ignores keys on nested controls or with modifiers", () => {
    const onOpen = vi.fn();
    const board = drawn(LanesView(props({ rows: groups().flatMap(g => g.rows), onOpen }))).find(e => e.props["data-testid"] === "lane-board")!;
    const focus = vi.fn();
    const preventDefault = vi.fn();
    const key = { key: "ArrowRight", target: { dataset: { laneOpen: "a" } }, currentTarget: { querySelectorAll: () => [{ dataset: { laneOpen: "c" }, focus }] }, nativeEvent: {}, preventDefault, stopPropagation: vi.fn() };
    const press = board.props.onKeyDown as (e: unknown) => void;
    press(key);
    expect(focus).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();
    press({ ...key, target: { dataset: {} } });
    press({ ...key, altKey: true });
    press({ ...key, nativeEvent: { isComposing: true } });
    press({ ...key, key: "Tab" });
    expect(focus).toHaveBeenCalledOnce();
  });
});

describe("a Board card only opens its lane", () => {
  it.each(["click", "Enter"])("%s changes only selection, never answers either card, sends, starts or reaches the bridge", source => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    const request = vi.fn(async () => ({}));
    const actions: Action[] = [];
    fixture.store = createStore({ request } as unknown as BridgeLike, { onAction: a => actions.push(a) });
    fixture.store.actions.firstRunEnd();
    getSessions().restore([{ id: "asking", agent: "claude", cwd: "/shop", title: "Asking", view: "chat", running: false, messages: [] }] as never);
    fixture.store.dispatch({ type: "event", ev: { event: "approval.request", bot: "agent:asking", request_id: "a", title: "Run?", command: "pnpm add qrcode", choices: ["once", "deny"] }, now: 1 });
    fixture.store.dispatch({ type: "event", ev: { event: "clarify.request", bot: "agent:asking", request_id: "q", question: "Which colour?", choices: ["Red", "Blue"] }, now: 1 });
    fixture.store.dispatch({ type: "event", ev: { event: "message", bot: "agent:asking", id: "m", text: "Waiting for you" }, now: 1 });
    fixture.store.actions.openPage("code");
    const before = fixture.store.getState();
    const sessionsBefore = getSessions().getState();
    const asks = selectAsks(before);
    expect(asks).toHaveLength(2);
    request.mockClear();
    actions.length = 0;
    const elements = drawn(LanesView(props({ rows: laneRowsFrom(laneStoresNow(), () => true), onOpen: openLane })));
    if (source === "click") (elements.find(e => e.props["data-lane-open"] === "asking")!.props.onClick as () => void)();
    else {
      const press = elements.find(e => e.props["data-testid"] === "lane-board")!.props.onKeyDown as (e: unknown) => void;
      const key = { key: "Enter", target: { dataset: { laneOpen: "asking" } }, nativeEvent: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      press({ ...key, repeat: true });
      expect(fixture.store.getState()).toBe(before);
      press(key);
    }
    const after = fixture.store.getState();
    expect(after).toEqual({ ...before, ui: { ...before.ui, view: "session", session: "asking" } });
    expect(after.chats).toBe(before.chats);
    expect(selectAsks(after)).toEqual(asks);
    expect(getSessions().getState()).toBe(sessionsBefore);
    expect(actions).toEqual([{ type: "ui.session", id: "asking" }]);
    expect(request).not.toHaveBeenCalled();
  });
});
