import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { LanePorts, lanePorts, selectPortSource } from "./LanePorts";
import { getStore } from "../state/store";
import { getSessions } from "../sessions/sessions";
import type { PortRow } from "./portTypes";

const row = (over: Partial<PortRow> = {}): PortRow => ({ kind: "chat", session: 1, folder: "/lanes/shop/a", ports: [3000], config: '{"ports":[{"port":3000,"label":"Web"},{"port":9000,"label":"Not running"}]}', url: null, ...over });
afterEach(() => vi.restoreAllMocks());
it("only labels observed ports in the lane's own folder", () => {
  const ports = lanePorts([row(), row({ folder: "/lanes/shop/b", ports: [4000] }), row({ ports: [3000, 3001] })], "/lanes/shop/a", r => `session-${r.session}`);
  expect(ports).toEqual([{ port: 3000, label: "Web", target: "session-1" }, { port: 3001, label: "", target: "session-1" }]);
  expect(lanePorts([row()], null, () => "x")).toEqual([]);
  expect(lanePorts([row({ config: "broken" })], "/lanes/shop/a", () => null)[0].label).toBe("");
  const html = renderToString(createElement(LanePorts, { ports }));
  expect(html).toContain("3000"); expect(html).toContain("Web"); expect(html).not.toContain("9000");
  expect(html).toContain('aria-label="Open the terminal or chat for port 3000"');
});
it("a chip selects its source only, with no start, send, ask or write", () => {
  const store = getStore();
  const sessions = getSessions() as unknown as Record<string, (...args: unknown[]) => unknown>;
  const opened = vi.spyOn(store.actions, "openSession").mockImplementation(() => {});
  const watches = Object.keys(sessions).filter(k => typeof sessions[k] === "function").map(k => vi.spyOn(sessions, k));
  const port = { port: 3000, label: "Web", target: "terminal-source" };
  const element = LanePorts({ ports: [port] })!;
  const chips = element.props.children;
  chips[0].props.onClick();
  expect(opened).toHaveBeenCalledExactlyOnceWith("terminal-source");
  expect(watches.every(w => w.mock.calls.length === 0)).toBe(true);
  selectPortSource({ ...port, target: null });
  expect(opened).toHaveBeenCalledTimes(1);
});
