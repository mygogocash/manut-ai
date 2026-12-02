import { expect, test, vi } from "vitest";
import { renderToString } from "react-dom/server";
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
