// @vitest-environment jsdom
// The team in the side menu stands above the chats, and below the lanes while the code mode is open (item 381a). It is one list in two
// places, so what the person unfolded in it, and the keyboard, go with it (CodeRabbit on #1308).
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { emptyLane } from "../code/lane";
import { laneOrder, laneRowOf } from "../code/Lanes";
import { setLang } from "../i18n";
import { SideMenu } from "./Sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLang("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** A stand-in for the team, which keeps to itself whether it was unfolded. */
function Team() {
  const [all, setAll] = useState(false);
  return (
    <button type="button" onClick={() => setAll(true)} data-testid="team">
      {all ? "All of them" : "Eight of them"}
    </button>
  );
}
const lane = laneRowOf({
  agent: "Claude Code",
  live: { branch: "kit/s1" },
  lane: emptyLane(),
  turn: null,
  asks: [],
  rec: { id: "s1", agent: "claude", cwd: "/w/shop", status: "running", promptTitle: "PromptPay QR at checkout", lane: { name: "kit/s1", base: "main" } },
});
const lanes = { groups: [{ project: "/w/shop", name: "shop", lanes: laneOrder([lane], {}, 1_000) }], open: null, onOpen: () => {}, marks: {} };
const noop = () => {};
const draw = (current: "new" | "code") =>
  act(() => root.render(<SideMenu needs={0} recent={[]} settings={false} onRow={noop} onSearch={noop} onAccount={noop} current={current} lanes={lanes} team={<Team />} />));
const team = () => host.querySelector<HTMLElement>('[data-testid="team"]')!;
const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

it("keeps what was unfolded in the team, and the keyboard, as Code puts the lanes before it and as the chats come back", () => {
  draw("new");
  act(() => team().click());
  act(() => team().focus());
  draw("code");
  const row = host.querySelector('[data-testid="menu-lanes"], [data-testid^="menu-lane"]')!;
  expect(follows(row, team())).toBe(true);
  expect(team().textContent).toBe("All of them");
  expect(document.activeElement).toBe(team());
  draw("new");
  expect(team().textContent).toBe("All of them");
  expect(document.activeElement).toBe(team());
});
