import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ApiError, ApiProvider, type ModelUsage, type PilotApi, type PilotGate, type RoutinesView, type Shop } from "../src/api";
import { SEARCH_DEBOUNCE_MS } from "../src/ops/console/useDebounced";
import { SKELETON_AFTER_MS, STILL_LOADING_AFTER_MS } from "../src/ops/console/useDelayed";
import { ShopsView } from "../src/ops/ShopsView";
import { routine, routinesView, usage } from "./consoleFixtures";
import { deferred, renderWithApi, stubApi } from "./helpers";

// Exceeds useShopReadings's internal 80 ms FLUSH_MS batch window so partial-read updates commit deterministically under fake timers.
const BATCH_FLUSH_MS = 100;

beforeEach(() => {
  // Fake timers eliminate real 80 ms batch flushes, 150 ms search debounces, and 250 ms negative settles across all 48 tests.
  vi.useFakeTimers();
});

const LOADED_AT = Date.parse("2026-12-04T07:02:00Z");

const SHOPS: Shop[] = [
  { tenant: "t1", name: "Northlight Studio", ownerName: "Fon", lineConnectionId: "line_1", consent: true },
  { tenant: "t2", name: "Willow Tutoring", ownerName: "Dao", consent: false },
];

const GATE: PilotGate = {
  asOf: "2026-12-04T07:00:00.000Z",
  rules: { trialDays: 14, priceSatang: 49900, activeWindowDays: 7 },
  shops: [
    { tenant: "t1", name: "Northlight Studio", trialStartedAt: "2026-11-30T03:00:00.000Z", day: 5, trialEnded: false, paid: false, paidSatang: 0,
      activeOnDay14: "not_yet" },
    { tenant: "t2", name: "Willow Tutoring", trialStartedAt: "2026-11-01T03:00:00.000Z", day: 34, trialEnded: true, paid: true,
      paidAt: "2026-11-20T03:00:00.000Z", paidSatang: 49900, activeOnDay14: "yes" },
  ],
  cohort: { counted: 1, paid: { count: 1, percent: 100, thresholdPercent: 25, met: true },
    active: { count: 1, percent: 100, thresholdPercent: 50, met: true }, status: "on_track" },
};

/// The reads of the table answering as the sample shops would, each a mock so a test can read the calls: Northlight Studio has a failed
/// routine, Willow Tutoring is past half its cap.
function reads(overrides: Parameters<typeof stubApi>[0] = {}) {
  return stubApi({
    getGate: vi.fn(async () => GATE),
    getModelUsage: vi.fn(async (tenant: string) => (tenant === "t1" ? usage(tenant, 41250, 100000) : usage(tenant, 120400, 200000))),
    getRoutines: vi.fn(async (tenant: string) =>
      tenant === "t1" ? routinesView(tenant, { routines: [routine("a", "failed")] }) : routinesView(tenant)),
    listActions: vi.fn(async () => []),
    ...overrides,
  });
}

const noop = () => {};

function list(overrides: Partial<{ error: unknown; loadedAt: number | null; reload: () => void }> = {}) {
  return { error: null, loadedAt: LOADED_AT, reload: vi.fn(), ...overrides };
}

type Props = Partial<Parameters<typeof ShopsView>[0]>;

/// Draws the Shops page as the console does. `rerender` keeps the API in place, so a test can change what the console passes
/// down (the browser going offline, a list read that failed) and see the page react.
function show(api: PilotApi, props: Props = {}) {
  const onOpen = vi.fn();
  const onRefused = vi.fn();
  const base = { shops: SHOPS, list: list(), online: true, onOpen, onRefused };
  const utils = renderWithApi(<ShopsView {...base} {...props} />, api);
  const rerender = (next: Props) =>
    utils.rerender(
      <ApiProvider value={{ api, mode: "live" }}>
        <ShopsView {...base} {...props} {...next} />
      </ApiProvider>,
    );
  return { ...utils, onOpen, onRefused, rerender };
}

/// Each shop's row as an operator reads it: the shop first, then the cells in order.
function table(): string[][] {
  const rows = within(screen.getByRole("table", { name: "Every workspace" })).getAllByRole("row").slice(1);
  return rows.map((row) => [...within(row).getAllByRole("rowheader"), ...within(row).getAllByRole("cell")].map((cell) => cell.textContent ?? ""));
}

/// Drains settled read microtasks so `useShopReadings` schedules its batch timer, then advances past its 80 ms flush window.
async function flushBatch() {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    await vi.advanceTimersByTimeAsync(BATCH_FLUSH_MS);
  });
}

/// Waits until both sample shops have been read in full, so a test starts from the settled table and never from a half-drawn one.
async function loaded() {
  await flushBatch();
  expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
  for (const row of table()) {
    expect(row[2]).toMatch(/฿/);
    expect(row[3]).not.toBe("Checking…");
  }
}

/// Lets fake time pass, for a test that asserts something did not happen.
async function settle(ms = 250) {
  await advance(ms);
}

/// Moves fake timers on by `ms` and lets the page draw what that brought, for a test that checks a threshold to the millisecond.
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function stubNarrow(narrow: boolean) {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: narrow, addEventListener: noop, removeEventListener: noop })));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
}

describe("the Shops table", () => {
  it("shows each shop's four facts: its name, its plan, this month's spend with two decimals, and its state in words", async () => {
    show(reads());
    await loaded();
    expect(screen.getByRole("heading", { name: "Workspaces" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Workspace", "Plan", "This month", "State"]);
    const [northlight, sabaiTea] = table();
    expect(northlight).toEqual(["Northlight Studio", "Free trialDay 5 of 14", "฿412.50", "1 failed"]);
    // Past half the cap, the cap and the level are said in words under the figure.
    expect(sabaiTea).toEqual(["Willow Tutoring", "PaidPaid 20 November", "฿1,204.00of ฿2,000.00Over half of the cap", "OK"]);
  });

  it("shows no owner's name and nothing from a customer's message, and nothing that sends", async () => {
    const listActions = vi.fn(async () => []);
    const { container } = show(reads({ listActions }));
    await loaded();
    expect(container.textContent).not.toContain("Fon");
    expect(container.textContent).not.toContain("Dao");
    expect(listActions).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /send|post|publish|approve|propose|reply|pay/i })).toBeNull();
    // The controls are Refresh, one button for each shop, and the sort buttons.
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(
      ["Refresh", "Workspace", "Plan", "This month", "State", "Northlight Studio", "Willow Tutoring"]);
  });

  it("says a shop's state with a word beside its dot: OK, how many failed, Paused", async () => {
    show(reads({
      getRoutines: vi.fn(async (tenant: string) =>
        tenant === "t1"
          ? routinesView(tenant, { team: { paused: true, since: "2026-12-04T05:00:00.000Z", members: ["nam"] } })
          : routinesView(tenant)),
    }));
    await loaded();
    expect(table().map((row) => row[3])).toEqual(["Paused", "OK"]);
    expect(document.querySelectorAll(".dotst[aria-hidden='true']")).toHaveLength(2);
  });

  it("marks a workspace its owner made in the app, so an operator sees where it came from, and no other", async () => {
    const own: Shop = { tenant: "t3", name: "Khao Hom", ownerName: "Dao", template: "food", selfServe: true, consent: false };
    show(reads(), { shops: [...SHOPS, own] });
    await advance(0);
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
    const tag = within(screen.getByRole("rowheader", { name: /Khao Hom/ })).getByText("Made by its owner");
    expect(tag.getAttribute("title")).toBe(
      "Its owner made it in the app, signed in, with no operator. The pilot gate leaves it out unless an operator adds it.");
    expect(screen.getAllByText("Made by its owner")).toHaveLength(1);
  });

  it("reads the gate once and each shop's spend and routines, one request each, and again on Refresh", async () => {
    const api = reads();
    const { container } = show(api);
    await loaded();
    expect(api.getGate).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.getModelUsage).mock.calls.map(([tenant]) => tenant)).toEqual(["t1", "t2"]);
    expect(vi.mocked(api.getRoutines).mock.calls.map(([tenant]) => tenant)).toEqual(["t1", "t2"]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await flushBatch();
    expect(api.getModelUsage).toHaveBeenCalledTimes(4);
    expect(api.getRoutines).toHaveBeenCalledTimes(4);
    expect(api.getGate).toHaveBeenCalledTimes(2);
    expect(container.querySelector("table")).toBeTruthy();
  });

  it("is a real table with a header cell for every column and a row header for every shop", async () => {
    show(reads());
    await loaded();
    const grid = screen.getByRole("table", { name: "Every workspace" });
    expect(within(grid).getAllByRole("columnheader")).toHaveLength(4);
    expect(within(grid).getAllByRole("rowheader").map((header) => header.textContent)).toEqual(["Northlight Studio", "Willow Tutoring"]);
    expect(grid.querySelectorAll("th[scope='col']")).toHaveLength(4);
    expect(grid.querySelectorAll("tbody th[scope='row']")).toHaveLength(2);
  });
});

describe("sorting the table by a column", () => {
  it("announces each sortable header as sortable, and the sorted one as ascending, then descending, then not sorted", async () => {
    show(reads());
    await loaded();
    const header = (name: string) => screen.getByRole("columnheader", { name });
    expect(header("Workspace").getAttribute("aria-sort")).toBe("none");
    expect(header("This month").getAttribute("aria-sort")).toBe("none");

    fireEvent.click(within(header("This month")).getByRole("button"));
    expect(header("This month").getAttribute("aria-sort")).toBe("ascending");
    expect(header("Workspace").getAttribute("aria-sort")).toBe("none");
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio", "Willow Tutoring"]);

    fireEvent.click(within(header("This month")).getByRole("button"));
    expect(header("This month").getAttribute("aria-sort")).toBe("descending");
    expect(table().map((row) => row[0])).toEqual(["Willow Tutoring", "Northlight Studio"]);

    fireEvent.click(within(header("This month")).getByRole("button"));
    expect(header("This month").getAttribute("aria-sort")).toBe("none");
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio", "Willow Tutoring"]);
  });

  it("sorts by state with what needs a person first, and by shop name", async () => {
    show(reads());
    await loaded();
    fireEvent.click(within(screen.getByRole("columnheader", { name: "State" })).getByRole("button"));
    expect(table().map((row) => row[3])).toEqual(["1 failed", "OK"]);
    fireEvent.click(within(screen.getByRole("columnheader", { name: "State" })).getByRole("button"));
    expect(table().map((row) => row[3])).toEqual(["OK", "1 failed"]);
    fireEvent.click(within(screen.getByRole("columnheader", { name: "Workspace" })).getByRole("button"));
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio", "Willow Tutoring"]);
    fireEvent.click(within(screen.getByRole("columnheader", { name: "Workspace" })).getByRole("button"));
    expect(table().map((row) => row[0])).toEqual(["Willow Tutoring", "Northlight Studio"]);
  });
});

describe("searching the table", () => {
  it("filters by shop name after a pause in typing, and says how many of the shops are shown", async () => {
    show(reads());
    await loaded();
    expect(screen.getByText("2 workspaces")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workspaces" }), { target: { value: "willow" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("1 of 2 workspaces")).toBeTruthy();
    expect(table().map((row) => row[0])).toEqual(["Willow Tutoring"]);
  });

  it("says what was searched when no shop matches, and Clear brings every shop back at once", async () => {
    show(reads());
    await loaded();
    const box = screen.getByRole("searchbox", { name: "Search workspaces" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "xyz" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("No workspaces match “xyz”.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    // No wait for a pause: the shops are back in the same moment.
    expect(box.value).toBe("");
    expect(table()).toHaveLength(2);
    expect(screen.queryByText(/No workspaces match/)).toBeNull();
  });

  it("does not bring a cleared search back when the next one is typed before its pause is over", async () => {
    show(reads());
    await loaded();
    const box = screen.getByRole("searchbox", { name: "Search workspaces" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "willow" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("1 of 2 workspaces")).toBeTruthy();
    expect(table().map((row) => row[0])).toEqual(["Willow Tutoring"]);
    // The box is emptied: every shop is back in the same moment.
    fireEvent.change(box, { target: { value: "" } });
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio", "Willow Tutoring"]);
    // A new term is typed before the pause is over: the table stays whole until it takes effect, and is not filtered by "willow" meanwhile.
    fireEvent.change(box, { target: { value: "Northlight" } });
    expect(box.value).toBe("Northlight");
    expect(screen.getByText("2 workspaces")).toBeTruthy();
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio", "Willow Tutoring"]);
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("1 of 2 workspaces")).toBeTruthy();
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio"]);
  });

  it("searches only the shop's name: an owner's name finds nothing", async () => {
    show(reads());
    await loaded();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workspaces" }), { target: { value: "Fon" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("No workspaces match “Fon”.")).toBeTruthy();
  });
});

describe("the states of the table", () => {
  it("says there are no shops yet, reading nothing, with where they come from, and no search box", async () => {
    // Every route fails loudly if it is reached, but the page answers a failed read with a banner and not with a failed test, so the
    // three reads the table makes are spied on: reading for no shops would be seen here.
    const api = stubApi({ getGate: vi.fn(), getModelUsage: vi.fn(), getRoutines: vi.fn() });
    show(api, { shops: [] });
    expect(screen.getByText("No workspaces yet.")).toBeTruthy();
    await settle();
    expect(api.getGate).not.toHaveBeenCalled();
    expect(api.getModelUsage).not.toHaveBeenCalled();
    expect(api.getRoutines).not.toHaveBeenCalled();
    expect(screen.getByText(/Workspaces appear here when an owner signs up/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    // No count either: "0 workspaces" would say less than "No workspaces yet."
    expect(screen.queryByText(/^\d+ shops?$/)).toBeNull();
  });

  it("shows skeleton rows in the table's shape only after 0.2 s, and says it is still loading after 10 s", async () => {
    // Timers move only when the test moves them (beforeEach enables fake timers), since each threshold is checked to the millisecond.
    show(stubApi({}), { shops: null, list: list({ loadedAt: null }) });
    // A fast answer never flashes a skeleton: nothing yet, and nothing a millisecond before the threshold.
    expect(screen.queryByRole("status")).toBeNull();
    await advance(SKELETON_AFTER_MS - 1);
    expect(screen.queryByRole("status")).toBeNull();
    await advance(1);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Loading workspaces");
    expect(within(status).getByRole("table", { hidden: true }).querySelectorAll("tbody tr")).toHaveLength(4);
    expect(within(status).getByRole("table", { hidden: true }).getAttribute("aria-hidden")).toBe("true");
    // The shop count is not drawn while loading, so a zero is never shown.
    expect(screen.queryByText(/^\d+ shops?$/)).toBeNull();
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.queryByText("Still loading. You can leave this page.")).toBeNull();
    // The slow note counts from the start of the read, not from the skeleton: it is not there a millisecond before 10 s, and is at 10 s.
    await advance(STILL_LOADING_AFTER_MS - SKELETON_AFTER_MS - 1);
    expect(screen.queryByText("Still loading. You can leave this page.")).toBeNull();
    await advance(1);
    expect(screen.getByText("Still loading. You can leave this page.")).toBeTruthy();
  });

  it("shows a bar and the word Loading in the spend cell, never a zero, until the shop's spend has been read", async () => {
    const spend = deferred<ModelUsage>();
    show(reads({ getModelUsage: vi.fn(() => spend.promise) }));
    await flushBatch();
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
    expect(table()[0]![3]).toBe("1 failed");
    expect(table()[0]![2]).toBe("Loading");
    expect(table()[0]![2]).not.toMatch(/฿/);
    spend.resolve(usage("t1", 0, 100000));
    await flushBatch();
    expect(table()[0]![2]).toBe("฿0.00");
  });

  it("shows Checking… for a shop whose state is not read yet, never OK, and says so only in its own cell", async () => {
    const health = deferred<RoutinesView>();
    show(reads({ getRoutines: vi.fn(() => health.promise) }));
    await flushBatch();
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
    expect(table()[0]![2]).toBe("฿412.50");
    expect(table().map((row) => row[3])).toEqual(["Checking…", "Checking…"]);
    expect(screen.queryByText("OK")).toBeNull();
    // It is plain words: no pill and no dot beside it.
    expect(screen.getAllByText("Checking…")[0]!.className).toBe("con-checking");
    health.resolve(routinesView("t1"));
    await flushBatch();
    expect(table()[0]![3]).toBe("OK");
  });

  it("keeps a shop whose health could not be read at Checking…, never OK, names it in a banner, and asks again on Try again", async () => {
    let failing = true;
    const api = reads({
      getRoutines: vi.fn(async (tenant: string) => {
        if (tenant === "t2" && failing) throw new ApiError(503, "routines_unavailable");
        return routinesView(tenant);
      }),
    });
    show(api);
    await flushBatch();
    // A shop read in part is a warning, said politely as a status: it is not an alert that cuts across what is being read.
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("Some workspaces could not be read in full: Willow Tutoring (health). Try again.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(table()[1]![3]).toBe("Checking…");
    expect(table()[1]![3]).not.toBe("OK");
    // The rest of the shop's row is still there.
    expect(table()[1]![2]).toContain("฿1,204.00");
    failing = false;
    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    await flushBatch();
    expect(table()[1]![3]).toBe("OK");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("names a shop whose spend could not be read, in its own cell, and still shows the rest", async () => {
    show(reads({
      getModelUsage: vi.fn(async (tenant: string) => {
        if (tenant === "t2") throw new ApiError(503, "meter_unavailable");
        return usage(tenant, 41250, 100000);
      }),
    }));
    await flushBatch();
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("Some workspaces could not be read in full: Willow Tutoring (model spend). Try again.");
    expect(table()[1]![2]).toBe("Could not be read");
    expect(table()[0]![2]).toBe("฿412.50");
  });

  it("says when the gate could not be read, so no plan is shown, and still shows each shop's spend and state", async () => {
    const getGate = vi.fn(async () => {
      throw new ApiError(503, "gate_unavailable");
    });
    show(reads({ getGate }));
    await flushBatch();
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain("The pilot gate could not be read, so plans are not shown. Try again.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(table()[0]![3]).toBe("1 failed");
    expect(table().map((row) => row[1])).toEqual(["Could not be read", "Could not be read"]);
    expect(table()[0]![2]).toBe("฿412.50");
    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    await advance(0);
    expect(getGate).toHaveBeenCalledTimes(2);
  });

  it("says the shop list could not be loaded, with what is safe and Try again, and the last good time when there was one", async () => {
    const reload = vi.fn();
    const first = show(stubApi({}), { shops: null, list: list({ error: new ApiError(503, "http_503"), loadedAt: null, reload }) });
    expect(screen.getByRole("alert").textContent).toBe("Couldn't load workspaces. Nothing was changed.Try again");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reload).toHaveBeenCalledTimes(1);
    first.unmount();
    // A refresh that failed after a good load keeps the table, and says when that was: 14:02 in the shop's zone.
    show(reads(), { list: list({ error: new ApiError(503, "http_503"), loadedAt: Date.parse("2026-12-04T07:02:00Z") }) });
    expect(screen.getByRole("alert").textContent).toContain("Couldn't load workspaces. Nothing was changed. Last loaded 14:02.");
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
  });

  it("says the time of the gate's read too when the plans on screen came from it, so the banner is not older than the table", async () => {
    // The list loaded at 14:02, the shops' own reads came in at 14:05, and the gate's at 14:08.
    vi.setSystemTime(Date.parse("2026-12-04T07:05:00Z"));
    const gate = deferred<PilotGate>();
    const api = reads({ getGate: vi.fn(() => gate.promise) });
    const { rerender } = show(api);
    await loaded();
    vi.setSystemTime(Date.parse("2026-12-04T07:08:00Z"));
    await act(async () => {
      gate.resolve(GATE);
    });
    expect(table()[0]![1]).toContain("Free trial");
    rerender({ online: false });
    expect(screen.getByRole("status").textContent).toBe("Offline. Showing workspaces as of 14:08. Actions are off.");
  });

  it("says the time of the rows on screen in the offline note, not of a shop a search has filtered out", async () => {
    // Everything is read at 14:05. At 14:09 Refresh reads again: Willow Tutoring's answers come in, and Northlight Studio's (the shop left on screen by the
    // search) do not, nor does the gate's. The table shows Northlight Studio as of 14:05, so the note must not say 14:09.
    vi.setSystemTime(Date.parse("2026-12-04T07:05:00Z"));
    const stuck = new Promise<never>(() => {});
    const asks = { usage: 0, routines: 0, gate: 0 };
    const getModelUsage = vi.fn((tenant: string) =>
      tenant === "t1" && ++asks.usage > 1 ? stuck : Promise.resolve(usage(tenant, 41250, 100000)));
    const getRoutines = vi.fn((tenant: string) =>
      tenant === "t1" && ++asks.routines > 1 ? stuck : Promise.resolve(routinesView(tenant)));
    const getGate = vi.fn(() => (++asks.gate > 1 ? stuck : Promise.resolve(GATE)));
    const { rerender } = show(reads({ getModelUsage, getRoutines, getGate }));
    await loaded();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workspaces" }), { target: { value: "Northlight" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(table().map((row) => row[0])).toEqual(["Northlight Studio"]);
    vi.setSystemTime(Date.parse("2026-12-04T07:09:00Z"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    // Willow Tutoring (a shop that is not on screen) was read again at 14:09.
    await flushBatch();
    expect(getModelUsage.mock.calls.filter(([tenant]) => tenant === "t2")).toHaveLength(2);
    await settle(50);
    rerender({ online: false });
    expect(screen.getByRole("status").textContent).toBe("Offline. Showing workspaces as of 14:05. Actions are off.");
  });

  it("is frozen while offline: nothing is read, the table keeps what it had with its time, and Refresh and Try again are off", async () => {
    const api = reads();
    const { rerender } = show(api);
    await loaded();
    const calls = vi.mocked(api.getModelUsage).mock.calls.length;
    const reload = vi.fn();
    rerender({ list: list({ reload, error: new ApiError(0, "network") }), online: false });
    const banner = screen.getByRole("status");
    expect(banner.textContent).toMatch(/^Offline\. Showing workspaces as of \d\d:\d\d\. Actions are off\.$/);
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(true);
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }).hasAttribute("disabled")).toBe(true);
    // The figures on screen are the ones it had.
    expect(table()[0]![2]).toBe("฿412.50");
    await settle();
    expect(vi.mocked(api.getModelUsage).mock.calls.length).toBe(calls);
    expect(reload).not.toHaveBeenCalled();
  });

  it("says a fact that was never read could not be read while offline, and not that it is loading, and keeps what was read", async () => {
    const never = new Promise<never>(() => {});
    const api = reads({
      getGate: vi.fn(() => never),
      getModelUsage: vi.fn((tenant: string) => (tenant === "t1" ? Promise.resolve(usage(tenant, 41250, 100000)) : never)),
    });
    const { rerender } = show(api);
    await flushBatch();
    expect(table()[0]![2]).toBe("฿412.50");
    // On its way, a fact is a bar and the word Loading.
    expect(table()[1]![1]).toBe("Loading");
    expect(table()[1]![2]).toBe("Loading");
    // Offline nothing is on its way: what was read is as it was, and what was not says it could not be read.
    rerender({ online: false });
    expect(table()[0]![2]).toBe("฿412.50");
    expect(table()[1]![1]).toBe("Could not be read");
    expect(table()[1]![2]).toBe("Could not be read");
    expect(screen.queryByText("Loading")).toBeNull();
    // Back online they are asked for again, and are bars again.
    rerender({ online: true });
    await advance(0);
    expect(table()[1]![2]).toBe("Loading");
  });

  it("reads everything again when the browser is back online", async () => {
    const api = reads();
    const { rerender } = show(api);
    await loaded();
    rerender({ online: false });
    await settle();
    const calls = vi.mocked(api.getRoutines).mock.calls.length;
    rerender({ online: true });
    await flushBatch();
    expect(vi.mocked(api.getRoutines).mock.calls.length).toBe(calls + 2);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("does not read the pilot gate while offline, draws no gate banner, and reads it when the browser is back", async () => {
    const api = reads();
    const { rerender } = show(api, { online: false });
    await settle();
    expect(api.getGate).not.toHaveBeenCalled();
    expect(screen.queryByText(/pilot gate could not be read/)).toBeNull();
    rerender({ online: true });
    await loaded();
    expect(api.getGate).toHaveBeenCalledTimes(1);
    expect(table()[0]![1]).toBe("Free trialDay 5 of 14");
  });

  it("keeps the plans of the shops that stay when a shop leaves the list while offline, and reads the gate again when the browser is back", async () => {
    const api = reads();
    const { rerender } = show(api);
    await loaded();
    expect(table().map((row) => row[1])).toEqual(["Free trialDay 5 of 14", "PaidPaid 20 November"]);
    // The connection drops, and Northlight Studio is deleted just then: the table loses its row, and Willow Tutoring keeps its plan.
    rerender({ online: false });
    rerender({ online: false, shops: [SHOPS[1]!] });
    expect(table().map((row) => row[0])).toEqual(["Willow Tutoring"]);
    expect(table()[0]![1]).toBe("PaidPaid 20 November");
    expect(api.getGate).toHaveBeenCalledTimes(1);
    // Back online, the gate is read again for the list as it is now (the key changes and the hold ends together, so it may be asked twice).
    rerender({ online: true, shops: [SHOPS[1]!] });
    await loaded();
    expect(vi.mocked(api.getGate).mock.calls.length).toBeGreaterThan(1);
    expect(table()[0]![1]).toBe("PaidPaid 20 November");
  });

  it("keeps the Plan cells as they were when the gate answers after the connection dropped, and takes the answer on return", async () => {
    const slow = deferred<PilotGate>();
    const api = reads({ getGate: vi.fn(() => slow.promise) });
    const { rerender } = show(api);
    await advance(0);
    expect(api.getGate).toHaveBeenCalledTimes(1);
    rerender({ online: false });
    await act(async () => {
      slow.resolve(GATE);
    });
    await settle();
    // The answer came after the page said it was frozen: no plan is drawn from it.
    expect(table()[0]![1]).not.toContain("Free trial");
    rerender({ online: true });
    await advance(0);
    expect(api.getGate).toHaveBeenCalledTimes(2);
    expect(table()[0]![1]).toBe("Free trialDay 5 of 14");
  });

  it("cannot open a shop while offline, by its name or a click in its row, and can again when the browser is back", async () => {
    const api = reads();
    const { rerender } = show(api);
    await loaded();
    rerender({ online: false });
    const name = screen.getByRole("button", { name: "Northlight Studio" });
    expect(name.hasAttribute("disabled")).toBe(true);
    fireEvent.click(name);
    fireEvent.click(within(screen.getByRole("table", { name: "Every workspace" })).getAllByRole("row")[1]!);
    await settle(50);
    // Nothing opened, so none of the three reads a shop's page makes was made.
    expect(screen.queryByRole("heading", { name: "Northlight Studio" })).toBeNull();
    expect(api.listActions).not.toHaveBeenCalled();

    rerender({ online: true });
    expect(screen.getByRole("button", { name: "Northlight Studio" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Northlight Studio" }));
    await advance(0);
    expect(screen.getByRole("heading", { name: "Northlight Studio" })).toBeTruthy();
  });

  it("draws no skeleton and does not say it is still loading while offline with nothing loaded, and does for a slow read once the browser is back", async () => {
    const { rerender } = show(stubApi({}), { shops: null, list: list({ loadedAt: null }), online: false });
    await advance(STILL_LOADING_AFTER_MS + 1_000);
    // Nothing is on its way, so nothing is slow: the banner says when it will load, and that is all.
    expect(screen.queryByText("Still loading. You can leave this page.")).toBeNull();
    expect(screen.queryByText(/Loading workspaces/)).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Offline. Workspaces will load when you are back. Actions are off.");
    rerender({ online: true });
    // The count starts when the read does, which is when the browser is back, with the same two thresholds.
    await advance(SKELETON_AFTER_MS - 1);
    expect(screen.queryByText(/Loading workspaces/)).toBeNull();
    await advance(1);
    expect(screen.getByText(/Loading workspaces/)).toBeTruthy();
    expect(screen.queryByText("Still loading. You can leave this page.")).toBeNull();
    await advance(STILL_LOADING_AFTER_MS - SKELETON_AFTER_MS - 1);
    expect(screen.queryByText("Still loading. You can leave this page.")).toBeNull();
    await advance(1);
    expect(screen.getByText("Still loading. You can leave this page.")).toBeTruthy();
  });

  it("says so when nothing was ever loaded while offline", async () => {
    show(stubApi({}), { shops: null, list: list({ loadedAt: null }), online: false });
    expect(screen.getByRole("status").textContent).toBe("Offline. Workspaces will load when you are back. Actions are off.");
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(true);
  });

  it("tells the console when the API refuses the key, so it draws nothing but the not-staff page, and draws no banner of its own", async () => {
    const { onRefused } = show(reads({ getModelUsage: vi.fn(async () => { throw new ApiError(403, "forbidden"); }) }));
    await advance(0);
    expect(onRefused).toHaveBeenCalled();
    const refusedByList = show(stubApi({}), { shops: null, list: list({ error: new ApiError(403, "forbidden"), loadedAt: null }) });
    await advance(0);
    expect(refusedByList.onRefused).toHaveBeenCalled();
    expect(screen.queryAllByRole("alert")).toHaveLength(0);
  });
});

describe("a long table", () => {
  const MANY: Shop[] = Array.from({ length: 612 }, (_, i) => ({
    tenant: `m${i + 1}`, name: `Shop ${String(i + 1).padStart(3, "0")}`, ownerName: "Owner", consent: true,
  }));

  /// Every shop is on the gate and none has started its trial, so the Plan column is settled and no banner is in the way.
  const MANY_GATE: PilotGate = {
    ...GATE,
    shops: MANY.map((shop) => ({
      tenant: shop.tenant, name: shop.name, trialStartedAt: null, day: null, trialEnded: false, paid: false, paidSatang: 0,
      activeOnDay14: "not_yet" as const,
    })),
  };

  function manyReads() {
    return reads({
      getGate: vi.fn(async () => MANY_GATE),
      getModelUsage: vi.fn(async (tenant: string) => usage(tenant, 100, 100000)),
      getRoutines: vi.fn(async (tenant: string) => routinesView(tenant)),
    });
  }

  it("shows fifty shops at a time with the count, and reads only the page on screen", async () => {
    const api = manyReads();
    show(api, { shops: MANY });
    await flushBatch();
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    const page1 = table();
    expect(page1).toHaveLength(50);
    expect(page1[0]![0]).toBe("Shop 001");
    expect(page1[49]![0]).toBe("Shop 050");
    expect(api.getRoutines).toHaveBeenCalledTimes(50);
    expect(api.getModelUsage).toHaveBeenCalledTimes(50);
    expect(screen.getByText("Page 1 of 13")).toBeTruthy();

    const pager = screen.getByRole("navigation", { name: "Pages of workspaces" });
    expect(within(pager).getByRole("button", { name: "Previous page" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    await flushBatch();
    expect(screen.getByText("Showing 51 to 100 of 612 workspaces")).toBeTruthy();
    expect(table()[0]![0]).toBe("Shop 051");
    expect(api.getRoutines).toHaveBeenCalledTimes(100);
    fireEvent.click(within(pager).getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    // A page that was read is not read again.
    await settle();
    expect(api.getRoutines).toHaveBeenCalledTimes(100);
  });

  it("keeps the page that a list shrinking past it was cut back to, so when the list grows again the table has not moved", async () => {
    const api = manyReads();
    const { rerender } = show(api, { shops: MANY });
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    const pager = screen.getByRole("navigation", { name: "Pages of workspaces" });
    for (let press = 0; press < 12; press += 1) fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Showing 601 to 612 of 612 workspaces")).toBeTruthy();
    // Twelve pages are left, so the table shows the last of them.
    rerender({ shops: MANY.slice(0, 600) });
    expect(screen.getByText("Showing 551 to 600 of 600 workspaces")).toBeTruthy();
    expect(screen.getByText("Page 12 of 12")).toBeTruthy();
    // A shop comes back and there are thirteen pages again. Nobody pressed Next, so the table stays on the twelfth: it does not jump to a
    // thirteenth of one row and take the fifty rows on screen away.
    rerender({ shops: MANY.slice(0, 601) });
    expect(screen.getByText("Showing 551 to 600 of 601 workspaces")).toBeTruthy();
    expect(screen.getByText("Page 12 of 13")).toBeTruthy();
    expect(table()).toHaveLength(50);
  });

  it("says the shops of a page that was never read could not be read while offline, keeps the page that was read, and reads the other when the browser is back", async () => {
    const api = manyReads();
    const { rerender } = show(api, { shops: MANY });
    await flushBatch();
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    expect(table().every((row) => /฿/.test(row[2]!))).toBe(true);
    rerender({ online: false });
    const pager = screen.getByRole("navigation", { name: "Pages of workspaces" });
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Showing 51 to 100 of 612 workspaces")).toBeTruthy();
    // None of this page was read, and with the browser offline none of it is on its way: it does not say that it is loading.
    expect(table().every((row) => row[2] === "Could not be read")).toBe(true);
    expect(screen.queryByText("Loading")).toBeNull();
    expect(api.getModelUsage).toHaveBeenCalledTimes(50);
    // The page that was read is there to go back to, as it was.
    fireEvent.click(within(pager).getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    expect(table().every((row) => /฿/.test(row[2]!))).toBe(true);
    fireEvent.click(within(pager).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Showing 51 to 100 of 612 workspaces")).toBeTruthy();
    rerender({ online: true });
    await flushBatch();
    expect(table().every((row) => /฿/.test(row[2]!))).toBe(true);
  });

  it("keeps the spend and state columns from sorting, since only one page is read, and sorts by name across every page", async () => {
    show(manyReads(), { shops: MANY });
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    expect(within(screen.getByRole("columnheader", { name: "This month" })).queryByRole("button")).toBeNull();
    expect(within(screen.getByRole("columnheader", { name: "State" })).queryByRole("button")).toBeNull();
    fireEvent.click(within(screen.getByRole("columnheader", { name: "Workspace" })).getByRole("button"));
    fireEvent.click(within(screen.getByRole("columnheader", { name: "Workspace" })).getByRole("button"));
    expect(table()[0]![0]).toBe("Shop 612");
  });

  it("opens the matches of a search on their first page, when Next was pressed before the typing took effect", async () => {
    show(manyReads(), { shops: MANY });
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    // The search is typed and Next is pressed at once, before the 0.15 s that the search waits: it moves the old results to their second page.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workspaces" }), { target: { value: "Shop 0" } });
    fireEvent.click(within(screen.getByRole("navigation", { name: "Pages of workspaces" })).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Showing 51 to 100 of 612 workspaces")).toBeTruthy();
    // When the search takes effect its matches (ninety-nine) start at their own first page, and none of them is skipped.
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("Showing 1 to 50 of 99 workspaces")).toBeTruthy();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    expect(table()[0]![0]).toBe("Shop 001");
    // And the next page of them is still there to be asked for.
    fireEvent.click(within(screen.getByRole("navigation", { name: "Pages of workspaces" })).getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Showing 51 to 99 of 99 workspaces")).toBeTruthy();
  });

  it("searches every shop and pages the matches, with the count of them", async () => {
    show(manyReads(), { shops: MANY });
    expect(screen.getByText("Showing 1 to 50 of 612 workspaces")).toBeTruthy();
    // "Shop 0" is Shop 001 to Shop 099: ninety-nine matches, so two pages of them.
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workspaces" }), { target: { value: "Shop 0" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("Showing 1 to 50 of 99 workspaces")).toBeTruthy();
    expect(screen.getByText("Page 1 of 2")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search workspaces" }), { target: { value: "Shop 012" } });
    await advance(SEARCH_DEBOUNCE_MS);
    expect(screen.getByText("Showing 1 to 1 of 1 workspace")).toBeTruthy();
    expect(table().map((row) => row[0])).toEqual(["Shop 012"]);
    expect(screen.queryByRole("navigation", { name: "Pages of workspaces" })).toBeNull();
  });
});

describe("the table at phone width", () => {
  it("is a real list of cards, each with the same four facts, and no table", async () => {
    stubNarrow(true);
    show(reads());
    await flushBatch();
    const cards = screen.getByRole("list", { name: "Every workspace" });
    expect(screen.queryByRole("table")).toBeNull();
    const items = within(cards).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain("1 failed");
    expect(items[0]!.textContent).toBe("Northlight StudioPlanFree trialDay 5 of 14This month฿412.50State1 failed");
    expect(within(items[1]!).getAllByRole("term").map((term) => term.textContent)).toEqual(["Plan", "This month", "State"]);
    expect(items[1]!.textContent).toContain("฿1,204.00");
    expect(items[1]!.textContent).toContain("OK");
  });

  it("holds the place of the cards with cards of bars while the shops load, not a table that runs off the phone", async () => {
    stubNarrow(true);
    show(stubApi({}), { shops: null, list: list({ loadedAt: null }) });
    await advance(250);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Loading workspaces");
    expect(within(status).queryByRole("table", { hidden: true })).toBeNull();
    // The bars are hidden from a screen reader, which hears "Loading workspaces" once.
    const cards = within(status).getByRole("list", { hidden: true });
    expect(cards.getAttribute("aria-hidden")).toBe("true");
    const items = within(cards).getAllByRole("listitem", { hidden: true });
    expect(items).toHaveLength(3);
    // Each is the loaded card's shape: its three labelled facts, with a bar where the figure will be.
    expect(within(items[0]!).getAllByRole("term", { hidden: true }).map((term) => term.textContent)).toEqual([
      "Plan",
      "This month",
      "State",
    ]);
    expect(items[0]!.querySelectorAll(".skel")).toHaveLength(4);
    // Nothing is named and no figure is drawn, so a zero is never shown while loading.
    expect(status.textContent).not.toMatch(/\d/);
  });

  it("cannot open a shop from its card while offline", async () => {
    stubNarrow(true);
    const api = reads();
    const { rerender } = show(api);
    const cards = screen.getByRole("list", { name: "Every workspace" });
    rerender({ online: false });
    const name = within(cards).getByRole("button", { name: "Willow Tutoring" });
    expect(name.hasAttribute("disabled")).toBe(true);
    fireEvent.click(name);
    await settle(50);
    expect(screen.queryByRole("heading", { name: "Willow Tutoring" })).toBeNull();
    expect(api.listActions).not.toHaveBeenCalled();
  });

  it("opens a shop from the one button on its card", async () => {
    stubNarrow(true);
    show(reads());
    const cards = screen.getByRole("list", { name: "Every workspace" });
    fireEvent.click(within(cards).getByRole("button", { name: "Willow Tutoring" }));
    await advance(0);
    expect(screen.getByRole("heading", { name: "Willow Tutoring" })).toBeTruthy();
  });
});

describe("opening one shop from the table", () => {
  it("opens a shop on a click anywhere in its row, and says so with focus", async () => {
    show(reads());
    await loaded();
    fireEvent.click(within(screen.getByRole("table", { name: "Every workspace" })).getAllByRole("row")[2]!);
    await advance(0);
    const heading = screen.getByRole("heading", { name: "Willow Tutoring" });
    expect(document.activeElement).toBe(heading);
    expect(screen.queryByRole("table", { name: "Every workspace" })).toBeNull();
  });

  it("gives a keyboard its own way in: the shop's name is a real button that takes focus, and what Enter or Space does to it opens the shop", async () => {
    show(reads());
    await loaded();
    const name = screen.getByRole("button", { name: "Willow Tutoring" }) as HTMLButtonElement;
    // A browser turns Enter and Space on a button into a click, which is what opens the shop; jsdom does not, so only what a keyboard
    // needs is checked here (a button, on, in the tab order, able to hold focus) and the click is made by hand. The real keys are in
    // the browser spec, e2e/console.spec.ts.
    expect(name.tagName).toBe("BUTTON");
    expect(name.type).toBe("button");
    expect(name.disabled).toBe(false);
    expect(name.tabIndex).toBe(0);
    name.focus();
    expect(document.activeElement).toBe(name);
    fireEvent.click(name);
    await advance(0);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Willow Tutoring" }));
  });

  it("goes back to the table with focus on the shop that was open, and reads what is on screen again", async () => {
    const api = reads();
    show(api);
    await loaded();
    const button = screen.getByRole("button", { name: "Northlight Studio" });
    fireEvent.click(button);
    await advance(0);
    expect(screen.getByRole("heading", { name: "Northlight Studio" })).toBeTruthy();
    const calls = vi.mocked(api.getRoutines).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "All workspaces" }));
    await flushBatch();
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Northlight Studio" }));
    // The states are the table's own: both shops are read again on return, which is when a pause made in the shop shows.
    expect(vi.mocked(api.getRoutines).mock.calls.length).toBeGreaterThanOrEqual(calls + 2);
  });

  it("puts focus on the search when the shop that was open cannot be opened any more, because the browser went offline", async () => {
    const { rerender } = show(reads());
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Northlight Studio" }));
    await advance(0);
    expect(screen.getByRole("heading", { name: "Northlight Studio" })).toBeTruthy();
    rerender({ online: false });
    fireEvent.click(screen.getByRole("button", { name: "All workspaces" }));
    await advance(0);
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
    // The shop's name is off, and focus is not left on nothing.
    expect(screen.getByRole("button", { name: "Northlight Studio" }).hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search workspaces" }));
  });

  it("does not open a shop when a drag across its row ended in a click that left text selected", async () => {
    show(reads());
    await loaded();
    vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "Baan" } as Selection);
    fireEvent.click(within(screen.getByRole("table", { name: "Every workspace" })).getAllByRole("row")[1]!, { detail: 1 });
    expect(screen.queryByRole("heading", { name: "Northlight Studio" })).toBeNull();
    expect(screen.getByRole("table", { name: "Every workspace" })).toBeTruthy();
  });

  it("hands another page of a shop to the console, with the shop's tenant", async () => {
    const { onOpen } = show(reads());
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Northlight Studio" }));
    await advance(0);
    expect(screen.getByRole("heading", { name: "Northlight Studio" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Audit for Northlight Studio" }));
    expect(onOpen).toHaveBeenCalledWith("t1", "audit");
  });
});
