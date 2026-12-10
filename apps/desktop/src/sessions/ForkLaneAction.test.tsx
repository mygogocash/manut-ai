import { expect, test, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { Icon } from "../ui/icons";
import { ForkLaneAction } from "./ForkLaneAction";
const state = vi.hoisted(() => ({ offered: true }));
vi.mock("./sessions", () => ({ useSessions: () => ({}), getSessions: () => ({ canForkLane: () => state.offered }) }));
test("the header and row menu name the same action, and both hide it when it cannot fork", () => {
  state.offered = true;
  for (const menu of [false, true]) {
    const html = renderToString(<ForkLaneAction id="s1" menu={menu} />);
    expect(html).toContain('aria-label="Try another way from here"');
    expect(html).toContain(menu ? 'role="menuitem"' : 'data-testid="session-fork"');
  }
  state.offered = false;
  expect(renderToString(<ForkLaneAction id="s1" />)).toBe("");
  expect(renderToString(<ForkLaneAction id="s1" menu />)).toBe("");
});

// Item 358: the action drew `copy`, two overlapping squares, which is the chat's Copy button's own icon and read as one in the lane's header.
test("the header's button and the row menu's entry draw a fork, and never the Copy icon", () => {
  state.offered = true;
  const fork = renderToString(<Icon name="git-fork" />);
  const copy = renderToString(<Icon name="copy" />);
  // the two drawings differ, so the checks below tell them apart
  expect(fork).not.toBe(copy);
  for (const menu of [false, true]) {
    const html = renderToString(<ForkLaneAction id="s1" menu={menu} />);
    expect(html, menu ? "menu" : "header").toContain(fork);
    expect(html, menu ? "menu" : "header").not.toContain(copy);
  }
});
