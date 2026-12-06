// What keeps running inside an open session (item 270), drawn from props with react-dom/server; the buttons are read from the
// elements the view returns, as RunningPanel.test.tsx does.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { rowKey, type RunningRow } from "./model";
import { SessionRunningView, sessionItems } from "./SessionRunning";

const NOW = 10_000_000;
const row = (o: Partial<RunningRow> = {}): RunningRow => ({ kind: "chat", session: 7, folder: "/home/you/code/app", pid: 100, started: NOW - 42 * 60_000, argv: ["node", "/opt/homebrew/lib/node_modules/pnpm/bin/pnpm.cjs", "dev"], ports: [3000], ...o });
const state = (rows: RunningRow[], o: Partial<{ stopping: Record<string, number>; failed: Record<string, true> }> = {}) => ({ rows, seen: {}, stopping: {}, failed: {}, ...o });

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}

afterEach(() => setLang("en"));

describe("a session's own commands", () => {
  it("are the rows of that chat alone: not another chat's, a terminal's with the same number, nor a preview", () => {
    const mine = row({ pid: 1 });
    const rows = [mine, row({ pid: 2, session: 8 }), row({ pid: 3, kind: "pty" }), row({ pid: 4, kind: "preview" })];
    expect(sessionItems(state(rows), "chat", 7, NOW).map((i) => i.row.pid)).toEqual([1]);
  });

  it("are none for a session the shell has no id for", () => {
    expect(sessionItems(state([row()]), "chat", null, NOW)).toEqual([]);
  });

  it("leave out a command that has run under five seconds, as the Code page does", () => {
    expect(sessionItems(state([row({ started: NOW - 1_000 })]), "chat", 7, NOW)).toEqual([]);
  });
});

describe("the view", () => {
  it("draws nothing while the session has no command", () => {
    expect(renderToString(createElement(SessionRunningView, { items: [], onStop: vi.fn() }))).toBe("");
  });

  it("says what runs, for how long and on which port, in each language, with a Stop that names the command", () => {
    const items = sessionItems(state([row()]), "chat", 7, NOW);
    const out = renderToString(createElement(SessionRunningView, { items, onStop: vi.fn() }));
    for (const text of ["Running in this session", "pnpm dev", "42m", "port 3000", "Stop pnpm dev"]) expect(out).toContain(text);
    setLang("ja");
    expect(renderToString(createElement(SessionRunningView, { items, onStop: vi.fn() }))).toContain("このセッションで実行中");
  });

  it("stops the one command that was pressed, once, and says when it would not stop", () => {
    const r = row();
    const onStop = vi.fn();
    const press = (items: ReturnType<typeof sessionItems>) => {
      const stop = drawn(SessionRunningView({ items, onStop })).find((e) => e.props["data-testid"] === "session-running-stop");
      if (!stop) throw new Error("no Stop drawn");
      // the kit's button calls preventDefault while it is busy, so a press carries an event, as a real one does
      (stop.props.onClick as (e: { preventDefault: () => void }) => void)({ preventDefault: () => undefined });
    };
    press(sessionItems(state([r]), "chat", 7, NOW));
    expect(onStop).toHaveBeenCalledExactlyOnceWith(r);
    // while it is stopping, a second press asks nothing more
    press(sessionItems(state([r], { stopping: { [rowKey(r)]: NOW } }), "chat", 7, NOW));
    expect(onStop).toHaveBeenCalledTimes(1);
    const failed = renderToString(createElement(SessionRunningView, { items: sessionItems(state([r], { failed: { [rowKey(r)]: true } }), "chat", 7, NOW), onStop }));
    expect(failed).toContain("Could not stop it. Try again.");
  });
});
