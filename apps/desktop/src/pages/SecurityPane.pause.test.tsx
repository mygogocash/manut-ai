// @vitest-environment jsdom
// The Pause everyone row on Settings > Security as the store feeds it (item 359, SecurityPane.tsx `PauseSwitch`): it is drawn from the
// team the app last read for the workspace shown and for no other, it follows that team as the banner or My team learns it, it is held
// while a switch of workspaces is on its way or the connection is down, and pressing it asks My team for its own question and pauses nothing
// itself, so there is still one way to pause. The row's drawing alone is in SecurityPane.test.tsx.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import type { TeamState } from "../runtime/mission";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => {
  const st: {
    conn: "open" | "offline";
    shops: { current: string | null; switching: string | null };
    openPauseAsk: ReturnType<typeof vi.fn>;
    teamPause: ReturnType<typeof vi.fn>;
    teamResume: ReturnType<typeof vi.fn>;
    teamPauseMember: ReturnType<typeof vi.fn>;
    teamResumeMember: ReturnType<typeof vi.fn>;
  } = {
    conn: "open",
    shops: { current: "pilot:a", switching: null },
    openPauseAsk: vi.fn(),
    // Every way the store has to pause or resume the team: none may be reached from this page.
    teamPause: vi.fn(),
    teamResume: vi.fn(),
    teamPauseMember: vi.fn(),
    teamResumeMember: vi.fn(),
  };
  return { st };
});

vi.mock("../state/store", async (original) => ({ ...(await original<typeof import("../state/store")>()), useStore: () => fixture.st }));

const { PauseSwitch } = await import("./SecurityPane");
const { sharedPause } = await import("./pauseShared");

const SINCE = new Date(2026, 11, 4, 9, 30).getTime() / 1000;
const teamOf = (over: Partial<TeamState> = {}): TeamState => ({ paused: false, since: null, members: ["nam", "pim"], routines: 2, running: [], holds: "team", ...over });
const pausedTeam = () => teamOf({ paused: true, since: SINCE });
const pausers = () => [fixture.st.teamPause, fixture.st.teamResume, fixture.st.teamPauseMember, fixture.st.teamResumeMember];

describe("Pause everyone on Security, as the store feeds it (item 359)", () => {
  let host: HTMLDivElement;
  let root: Root;
  const draw = (settled = true) => act(() => root.render(<PauseSwitch settled={settled} />));
  const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const button = () => at("security-pause-open") as HTMLButtonElement | null;
  const shown = (shop: string | null) => void (fixture.st.shops = { current: shop, switching: null });

  beforeEach(() => {
    // The row words "since" against today, so the clock is the test's: the same day the pause began, whatever the host's day or zone.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0));
    setLang("en");
    sharedPause.clear();
    fixture.st.conn = "open";
    shown("pilot:a");
    fixture.st.openPauseAsk.mockReset();
    for (const fn of pausers()) fn.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    sharedPause.clear();
    vi.useRealTimers();
  });

  it("asks My team once when it is pressed, and pauses nothing itself", () => {
    sharedPause.set(teamOf(), "pilot:a");
    draw();
    act(() => button()!.click());
    expect(fixture.st.openPauseAsk).toHaveBeenCalledTimes(1);
    // The question is My team's, and Pause is pressed there: nothing on this page reaches the runtime's pause.
    for (const fn of pausers()) expect(fn).not.toHaveBeenCalled();
  });

  it("draws the team of the workspace shown and never another's, in each of two workspaces and one nobody has read", () => {
    sharedPause.set(pausedTeam(), "pilot:a");
    sharedPause.set(teamOf(), "pilot:b");
    draw();
    expect(button()).toBeNull();
    expect(at("security-pause-words")?.textContent).toBe("Everyone is paused since 09:30. Nothing is drafted, sent, posted or paid.");
    // The switcher shows the second workspace, whose team is not paused: its row offers the button, with nothing of the first's.
    shown("pilot:b");
    draw();
    expect(button()).not.toBeNull();
    expect(at("security-pause-words")?.textContent).toBe("One button stops the whole team at the next safe point. Use it when something looks wrong and you want to look first.");
    // A workspace whose team nobody read is not taken for another's paused team, and the button is still offered.
    shown("pilot:c");
    draw();
    expect(button()).not.toBeNull();
    expect(at("security-pause-words")?.textContent).toContain("One button stops the whole team");
    // And back to the first: its pause is drawn again, as the shared place kept it.
    shown("pilot:a");
    draw();
    expect(button()).toBeNull();
  });

  it("follows the team as the banner or My team learns it for the workspace shown, and not for another", () => {
    sharedPause.set(teamOf(), "pilot:a");
    draw();
    expect(button()).not.toBeNull();
    // another workspace's team changes: nothing here moves
    act(() => sharedPause.set(pausedTeam(), "pilot:b"));
    expect(button()).not.toBeNull();
    // this workspace's team is paused, from My team or from anywhere: the row says so and offers nothing
    act(() => sharedPause.set(pausedTeam(), "pilot:a"));
    expect(button()).toBeNull();
    expect(at("security-pause-words")?.textContent).toContain("Everyone is paused since 09:30.");
    // and resumed: the button is back
    act(() => sharedPause.set(teamOf(), "pilot:a"));
    expect(button()).not.toBeNull();
  });

  it("draws no row once the workspace's team is read as Manut alone", () => {
    draw();
    expect(at("security-pause")).not.toBeNull();
    act(() => sharedPause.set(teamOf({ members: [] }), "pilot:a"));
    expect(at("security-pause")).toBeNull();
  });

  it("holds the button while a switch of workspaces is on its way, and nothing is asked", () => {
    sharedPause.set(teamOf(), "pilot:a");
    draw(false);
    expect(button()!.disabled).toBe(true);
    act(() => button()!.click());
    expect(fixture.st.openPauseAsk).not.toHaveBeenCalled();
    // the switch ended: the button is pressable again
    draw(true);
    expect(button()!.disabled).toBe(false);
  });

  it("holds the button offline, says why, and asks nothing; and is pressable again once the connection is back", () => {
    sharedPause.set(teamOf(), "pilot:a");
    fixture.st.conn = "offline";
    draw();
    expect(button()!.disabled).toBe(true);
    expect(at("security-pause-offline")?.textContent).toBe("You're offline");
    act(() => button()!.click());
    expect(fixture.st.openPauseAsk).not.toHaveBeenCalled();
    fixture.st.conn = "open";
    draw();
    expect(button()!.disabled).toBe(false);
    expect(at("security-pause-offline")).toBeNull();
  });
});
