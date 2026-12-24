import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, ApiProvider, type ModelUsage, type OwnerCard, type PilotApi, type ReadOptions, type ReplyAction, type RoutinesView, type Shop,
  type Team } from "../src/api";
import { READ_TIMEOUT_MS } from "../src/ops/console/deadline";
import { OneShop } from "../src/ops/console/OneShop";
import { routinesWords } from "../src/ops/words";
import { reply, routine, routinesView, usage } from "./consoleFixtures";
import { deferred, renderWithApi, stubApi } from "./helpers";

const NOW = Date.parse("2026-12-04T07:00:00Z");
const SHOP: Shop = { tenant: "t1", name: "Northlight Studio", ownerName: "Fon", lineConnectionId: "line_1", consent: true };
const NOTHING_LOADED = "Offline. Workspaces will load when you are back. Actions are off.";
const PAUSED: Team = { paused: true, since: "2026-12-04T05:00:00.000Z", members: ["nam", "pim", "ton"] };
const TEAM_ON: Team = { paused: false, since: null, members: ["nam", "pim", "ton"] };

/// One shop answering as a busy one would: a routine that failed, two replies waiting and one already sent (confirmed), and a
/// month under half of its cap. Each read is a mock, so a test can see what was and was not asked for.
function reads(overrides: Partial<PilotApi> = {}) {
  return stubApi({
    getRoutines: vi.fn(async () => routinesView("t1", { routines: [routine("a", "failed", "shop_unavailable"), routine("b", "done")] })),
    getModelUsage: vi.fn(async () => usage("t1", 41250, 100000)),
    listActions: vi.fn(async () => [
      reply("proposed", "2026-12-04T05:00:00.000Z"),
      reply("proposed", "2026-12-04T06:55:00.000Z"),
      reply("confirmed", "2026-12-03T05:00:00.000Z"),
    ]),
    ...overrides,
  });
}

type Props = Partial<Parameters<typeof OneShop>[0]>;

/// The shop's team as the API keeps it: on until a pause is made, and paused after, so a read made after a pause says what the
/// pause did. `pause` is how the call itself goes (held, refused, or lost on its way back), and the team is paused only when it
/// does not throw; the answer a console that knows nothing of this would get from a mock is a read that says the pause did not land.
function teamThatPauses(pause: (input: { tenant: string }) => Promise<Team> = async () => PAUSED) {
  let paused = false;
  return {
    pauseTeam: vi.fn(async (input: { tenant: string }) => {
      const team = await pause(input);
      paused = true;
      return team;
    }),
    getRoutines: vi.fn(async () => routinesView("t1", { team: paused ? PAUSED : TEAM_ON })),
  };
}

/// Draws one shop as the Shops page does, at 14:00 Bangkok time on 4 December 2026 unless another time is given, so a run's time says
/// "08:00" and a reply's age is the same on every machine. `rerender` keeps the API in place.
function show(api: PilotApi, props: Props = {}, at: number = NOW) {
  vi.setSystemTime(at);
  const onBack = vi.fn();
  const onOpen = vi.fn();
  const onRefused = vi.fn();
  const base = { shop: SHOP, online: true, onBack, onOpen, onRefused };
  const utils = renderWithApi(<OneShop {...base} {...props} />, api);
  const rerender = (next: Props) =>
    utils.rerender(
      <ApiProvider value={{ api, mode: "live" }}>
        <OneShop {...base} {...props} {...next} />
      </ApiProvider>,
    );
  return { ...utils, onBack, onOpen, onRefused, rerender };
}

/// The words beside a fact's label: the answer after the term it belongs to.
function fact(label: string): HTMLElement {
  return screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;
}

/// The count of approvals waiting, without the rows listed under it.
function approvals(): string | null {
  return fact("Approvals waiting").firstChild?.textContent ?? null;
}

/// The rows of the approvals waiting, each as the lines it is drawn in: when it began to wait and when its link stops working, then
/// where its card stands, then its button and what a press of it said, where it has them.
function waitingRows(): string[][] {
  const list = screen.queryByRole("list", { name: "Approvals waiting, oldest first" });
  if (!list) return [];
  return within(list).getAllByRole("listitem").map((row) => [...row.children].map((line) => line.textContent ?? ""));
}

async function settled() {
  await waitFor(() => expect(fact("Approvals waiting").textContent).not.toBe("Loading"));
}

// The first link opens the shop's own page (its LINE account, payments, data and owner link). There is no page of messages.
const OPEN_LABELS = [
  "Workspace page for Northlight Studio", "Drafts for Northlight Studio", "Audit for Northlight Studio", "Memory for Northlight Studio", "People for Northlight Studio",
  "Model spend for Northlight Studio", "Connections for Northlight Studio", "Routines for Northlight Studio",
];

function buttonNames(): (string | null)[] {
  return screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);
}

/// What a button is described by, read from the element its `aria-describedby` points to.
function descriptionOf(button: HTMLElement): string | null {
  const id = button.getAttribute("aria-describedby");
  return id === null ? null : (document.getElementById(id)?.textContent ?? null);
}

function openAsk() {
  fireEvent.click(screen.getByRole("button", { name: "Pause this workspace's team…" }));
  return screen.getByRole("dialog", { name: "Pause Northlight Studio's team?" });
}

function type(ask: HTMLElement, reason: string) {
  fireEvent.change(within(ask).getByRole("textbox", { name: "Reason" }), { target: { value: reason } });
}

describe("one shop's facts", () => {
  it("says the team's state, what failed last and why, the approvals waiting by how long, and this month's spend", async () => {
    show(reads());
    expect(screen.getByRole("heading", { name: "Northlight Studio" })).toBeTruthy();
    await waitFor(() => expect(approvals()).toBe("2 · oldest 2 h"));
    const team = fact("Team");
    expect(team.querySelector(".tag")?.textContent).toBe("On");
    expect(within(team).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam On", "Pim On", "Ton On"]);
    expect(fact("Routine a").textContent).toBe("Failed 08:00 · The workspace's record could not be read.");
    // Only a failed run is listed: a routine that did well is not a fact about this shop's trouble.
    expect(screen.queryByText("Routine b")).toBeNull();
    expect(fact("Spend this month").textContent).toBe("฿412.50 of ฿1,000.00 Under half of the cap");
    // The state beside the name is the one the table gives.
    expect(screen.getByText("1 failed")).toBeTruthy();
  });

  it("keeps the stamps of a frozen page on the clock it froze at, so midnight passing adds no date to them, and brings the date back with the browser", async () => {
    const failed = routine("a", "failed", "shop_unavailable");
    // A run that failed, and a team that was paused, at 23:50 Bangkok time, on a page drawn at 23:55 the same day.
    const late = { ...failed, lastRun: { ...failed.lastRun!, at: "2026-12-04T16:50:00.000Z" } };
    const paused: Team = { ...PAUSED, since: "2026-12-04T16:50:00.000Z" };
    const getRoutines = vi.fn(async () => routinesView("t1", { routines: [late], team: paused }));
    const { rerender } = show(reads({ getRoutines }), {}, Date.parse("2026-12-04T16:55:00Z"));
    await waitFor(() => expect(fact("Routine a").textContent).toBe("Failed 23:50 · The workspace's record could not be read."));
    expect(fact("Team").textContent).toContain("23:50");
    expect(fact("Team").textContent).not.toContain("December");
    rerender({ online: false });
    // Midnight passes while it is frozen, and the page is drawn again (the ask opened and cancelled, say): the stamps are as they were.
    vi.setSystemTime(Date.parse("2026-12-04T17:05:00Z"));
    rerender({ online: false });
    expect(fact("Routine a").textContent).toBe("Failed 23:50 · The workspace's record could not be read.");
    expect(fact("Team").textContent).toContain("23:50");
    expect(fact("Team").textContent).not.toContain("December");
    rerender({ online: true });
    expect(fact("Routine a").textContent).toBe("Failed 4 December 23:50 · The workspace's record could not be read.");
    expect(fact("Team").textContent).toContain("4 December 23:50");
  });

  it("draws the age of the oldest waiting approval again as time passes, with no new read, and lets it stand while offline", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // One approval, proposed half a minute before the clock the page is drawn at.
    const listActions = vi.fn(async () => [reply("proposed", new Date(NOW - 30_000).toISOString())]);
    const { rerender } = show(reads({ listActions }));
    await waitFor(() => expect(approvals()).toBe("1 · oldest under 1 min"));
    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(approvals()).toBe("1 · oldest 10 min");
    expect(listActions).toHaveBeenCalledTimes(1);
    // Offline the page says it is frozen, so the age stands where it was.
    rerender({ online: false });
    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    expect(approvals()).toBe("1 · oldest 10 min");
  });

  it("reads this month's spend again when the Bangkok month turns while the page is open, and does not call the last month's figure this month's while it is read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const january = deferred<ModelUsage>();
    let calls = 0;
    const getModelUsage = vi.fn((_tenant: string, _month?: string, _options?: ReadOptions) =>
      ++calls === 1 ? Promise.resolve(usage("t1", 41250, 100000)) : january.promise);
    // Half a minute before midnight on 31 December in Bangkok (UTC+7).
    show(reads({ getModelUsage }), {}, Date.parse("2026-12-31T16:59:30Z"));
    await waitFor(() => expect(fact("Spend this month").textContent).toBe("฿412.50 of ฿1,000.00 Under half of the cap"));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    // Still December: a clock that has not changed month asks for nothing.
    expect(getModelUsage).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(35_000);
    });
    // The page's own clock is drawn every 15 s. Midnight has passed, so December's total is not shown as this month's, and January is read.
    expect(getModelUsage).toHaveBeenCalledTimes(2);
    expect(fact("Spend this month").textContent).toBe("Loading");
    await act(async () => {
      january.resolve(usage("t1", 500, 100000));
    });
    expect(fact("Spend this month").textContent).toBe("฿5.00 of ฿1,000.00 Under half of the cap");
  });

  it("leaves this month's spend as it was while the browser is offline, even when the month turns in the meantime", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const getModelUsage = vi.fn(async (_tenant: string, _month?: string, _options?: ReadOptions) => usage("t1", 41250, 100000));
    const { rerender } = show(reads({ getModelUsage }), {}, Date.parse("2026-12-31T16:59:30Z"));
    await waitFor(() => expect(fact("Spend this month").textContent).toBe("฿412.50 of ฿1,000.00 Under half of the cap"));
    rerender({ online: false });
    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000);
    });
    // The clock is well into January and the page says it is frozen: it shows what it read, and reads nothing.
    expect(getModelUsage).toHaveBeenCalledTimes(1);
    expect(fact("Spend this month").textContent).toBe("฿412.50 of ฿1,000.00 Under half of the cap");
  });

  it("says no failed runs and no approvals waiting when there are none, and the shop is OK", async () => {
    show(reads({
      getRoutines: vi.fn(async () => routinesView("t1", { routines: [routine("b", "done")] })),
      listActions: vi.fn(async () => [reply("confirmed", "2026-12-03T05:00:00.000Z")]),
    }));
    await waitFor(() => expect(fact("Approvals waiting").textContent).toBe("None waiting."));
    expect(fact("Last failed runs").textContent).toBe("No failed runs.");
    expect(screen.getByText("OK")).toBeTruthy();
  });

  it("lists every failed run, each with its routine's name, not only the first", async () => {
    show(reads({
      getRoutines: vi.fn(async () => routinesView("t1", { routines: [routine("a", "failed", "shop_unavailable"), routine("c", "failed")] })),
    }));
    await waitFor(() => expect(screen.getByText("2 failed")).toBeTruthy());
    expect(fact("Routine a").textContent).toContain("Failed 08:00");
    expect(fact("Routine c").textContent).toContain("Failed 08:00");
  });

  it("says Paused with when, and each member as paused, for a team that is", async () => {
    show(reads({ getRoutines: vi.fn(async () => routinesView("t1", { team: PAUSED })) }));
    await waitFor(() => expect(fact("Team").textContent).toContain("since 12:00"));
    const team = fact("Team");
    expect(team.querySelector(".tag")?.textContent).toBe("Paused");
    expect(within(team).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam Paused", "Pim Paused", "Ton Paused"]);
  });

  it("says a member the shop turned off is off, even when the team is on", async () => {
    show(reads({ getRoutines: vi.fn(async () => routinesView("t1", { team: { paused: false, since: null, members: ["nam", "ton"] } })) }));
    await settled();
    expect(within(fact("Team")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam On", "Pim Off", "Ton On"]);
  });

  it("reads no message, no audit and no memory, and draws no reply's words and no owner's name", async () => {
    const listMessages = vi.fn();
    const listAudit = vi.fn();
    const getMemory = vi.fn();
    const { container } = show(reads({ listMessages, listAudit, getMemory }));
    await settled();
    expect(listMessages).not.toHaveBeenCalled();
    expect(listAudit).not.toHaveBeenCalled();
    expect(getMemory).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("ขออภัย");
    expect(container.textContent).not.toContain("Fon");
  });
});

describe("one shop's states", () => {
  it("shows a bar and the word Loading for a fact still being read, and Could not be read for one that failed, without hiding the rest", async () => {
    const slow = deferred<ReplyAction[]>();
    show(reads({
      listActions: vi.fn(() => slow.promise),
      getModelUsage: vi.fn(async () => {
        throw new ApiError(503, "meter_unavailable");
      }),
    }));
    await waitFor(() => expect(fact("Team").querySelector(".tag")?.textContent).toBe("On"));
    expect(fact("Approvals waiting").textContent).toBe("Loading");
    await waitFor(() => expect(fact("Spend this month").textContent).toBe("Could not be read"));
    // A shop read in part is a warning, said politely as a status; only a page that could not be drawn is an alert.
    expect((await screen.findByRole("status")).textContent).toContain("Couldn't read all of this workspace. Nothing was changed.");
    expect(screen.queryByRole("alert")).toBeNull();
    slow.resolve([]);
    await waitFor(() => expect(fact("Approvals waiting").textContent).toBe("None waiting."));
  });

  it("gives up on a read whose request never comes back after the deadline, says it could not be read, takes the request back, and leaves the rest alone", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked: AbortSignal[] = [];
    const getModelUsage = vi.fn((_tenant: string, _month?: string, options?: ReadOptions) => {
      asked.push(options!.signal!);
      return new Promise<ModelUsage>(() => {});
    });
    const listActions = vi.fn(() => new Promise<ReplyAction[]>(() => {}));
    show(reads({ getModelUsage, listActions }));
    await waitFor(() => expect(fact("Team").textContent).not.toBe("Loading"));
    expect(fact("Spend this month").textContent).toBe("Loading");
    expect(fact("Approvals waiting").textContent).toBe("Loading");
    // The spend read was given its one signal, and it is live until the deadline: an empty list would pass an `every` below.
    expect(asked).toHaveLength(1);
    const spendSignal = asked[0]!;
    expect(spendSignal.aborted).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    });
    // A bar that is never taken down is a lie about what is going on: the facts are said to be unread, with the way to read again.
    expect(fact("Spend this month").textContent).toBe("Could not be read");
    expect(fact("Approvals waiting").textContent).toBe("Could not be read");
    // The request itself is taken back, apart from what the page says: the same signal is aborted.
    expect(spendSignal.aborted).toBe(true);
    expect(screen.getByText("Couldn't read all of this workspace. Nothing was changed.")).toBeTruthy();
    // What was read in time is as it was.
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("On");
  });

  it("does not take a read back that answered in time, and leaves no deadline running behind it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked: AbortSignal[] = [];
    const getRoutines = vi.fn(async (_tenant: string, options?: ReadOptions) => {
      asked.push(options!.signal!);
      return routinesView("t1");
    });
    show(reads({ getRoutines }));
    await settled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 2);
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.aborted).toBe(false);
    expect(screen.queryByText(/Couldn't read all of this workspace/)).toBeNull();
  });

  it("says Checking… beside the name, and never OK, when the routines could not be read", async () => {
    show(reads({
      getRoutines: vi.fn(async () => {
        throw new ApiError(503, "routines_unavailable");
      }),
    }));
    await waitFor(() => expect(fact("Team").textContent).toBe("Could not be read"));
    expect(fact("Last failed runs").textContent).toBe("Could not be read");
    expect(screen.getByText("Checking…")).toBeTruthy();
    expect(screen.queryByText("OK")).toBeNull();
  });

  it("reads all of it again on Try again, and the banner goes when it comes through", async () => {
    let down = true;
    const api = reads({
      getModelUsage: vi.fn(async () => {
        if (down) throw new ApiError(503, "meter_unavailable");
        return usage("t1", 41250, 100000);
      }),
    });
    show(api);
    const banner = await screen.findByRole("status");
    down = false;
    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fact("Spend this month").textContent).toContain("฿412.50"));
    expect(screen.queryByRole("status")).toBeNull();
    expect(api.getRoutines).toHaveBeenCalledTimes(2);
    expect(api.listActions).toHaveBeenCalledTimes(2);
  });

  it("tells the console when the API refuses the key, and draws no banner of its own", async () => {
    const { onRefused } = show(reads({
      getRoutines: vi.fn(async () => {
        throw new ApiError(403, "forbidden");
      }),
    }));
    await waitFor(() => expect(onRefused).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("is frozen while offline: the note says so, nothing is read, and Refresh is off", async () => {
    const api = reads();
    show(api, { online: false });
    // Nothing was read, so the note does not give a time.
    expect(screen.getByText(NOTHING_LOADED).closest("[role='status']")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(api.getRoutines).not.toHaveBeenCalled();
    expect(api.getModelUsage).not.toHaveBeenCalled();
    expect(api.listActions).not.toHaveBeenCalled();
    // Nothing was asked, so there is no failure to put in a banner.
    expect(screen.queryByText(/Couldn't read all of this workspace/)).toBeNull();
  });

  it("says the time of this page's own newest read in the offline note, whichever of its reads that was", async () => {
    // Everything is read at 14:00 (the clock is held there). At 14:07 it is read again, and the spend comes in last, at 14:09: the
    // note says 14:09, the newest of the page's own reads, and not the routines' 14:07, nor the table's time.
    const slow = deferred<ModelUsage>();
    const answers: Promise<ModelUsage>[] = [Promise.resolve(usage("t1", 41250, 100000))];
    const getModelUsage = vi.fn(() => answers.shift() ?? Promise.resolve(usage("t1", 90000, 100000)));
    const { rerender } = show(reads({ getModelUsage }));
    await settled();
    expect(fact("Spend this month").textContent).toContain("฿412.50");
    vi.setSystemTime(NOW + 7 * 60_000);
    answers.push(slow.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(getModelUsage).toHaveBeenCalledTimes(2));
    vi.setSystemTime(NOW + 9 * 60_000);
    await act(async () => {
      slow.resolve(usage("t1", 90000, 100000));
    });
    await waitFor(() => expect(fact("Spend this month").textContent).toContain("฿900.00"));
    rerender({ online: false });
    expect(screen.getByRole("status").textContent).toBe("Offline. Showing workspaces as of 14:09. Actions are off.");
  });

  it("leaves a read that failed out of the offline note, since what it gave is no longer on screen", async () => {
    // Everything is read at 14:00. At 14:07 the spend is read again and the other two are still on their way (their figures from 14:00
    // stay), and at 14:09 it is read once more and fails: the spend's 14:07 is not on screen, so the note says 14:00, not 14:07.
    const stuck = new Promise<never>(() => {});
    const asks = { routines: 0, actions: 0, usage: 0 };
    const getRoutines = vi.fn(() => (++asks.routines === 1 ? Promise.resolve(routinesView("t1")) : stuck));
    const listActions = vi.fn(() => (++asks.actions === 1 ? Promise.resolve([]) : stuck));
    const getModelUsage = vi.fn(async () => {
      if (++asks.usage === 3) throw new ApiError(503, "meter_unavailable");
      return usage("t1", 41250, 100000);
    });
    const { rerender } = show(reads({ getRoutines, listActions, getModelUsage }));
    await settled();
    vi.setSystemTime(NOW + 7 * 60_000);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(getModelUsage).toHaveBeenCalledTimes(2));
    vi.setSystemTime(NOW + 9 * 60_000);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fact("Spend this month").textContent).toBe("Could not be read"));
    rerender({ online: false });
    // The banner for the read that failed is there too, so the offline note is found by its words.
    expect(screen.getByText("Offline. Showing workspaces as of 14:00. Actions are off.")).toBeTruthy();
  });

  it("says nothing was loaded when the browser goes offline before any of the page's reads has come back", () => {
    const never = new Promise<never>(() => {});
    const { rerender } = show(reads({ getRoutines: vi.fn(() => never), getModelUsage: vi.fn(() => never), listActions: vi.fn(() => never) }));
    rerender({ online: false });
    expect(screen.getByText(NOTHING_LOADED).closest("[role='status']")).toBeTruthy();
  });

  it("turns Try again off when the browser goes offline with a read already failed", async () => {
    const { rerender } = show(reads({
      getModelUsage: vi.fn(async () => {
        throw new ApiError(503, "meter_unavailable");
      }),
    }));
    const banner = await screen.findByRole("status");
    expect(within(banner).getByRole("button", { name: "Try again" }).hasAttribute("disabled")).toBe(false);
    rerender({ online: false });
    expect(within(banner).getByRole("button", { name: "Try again" }).hasAttribute("disabled")).toBe(true);
  });

  it("keeps what it shows when an answer comes in after the browser went offline, and reads again when it is back", async () => {
    const slow = deferred<ModelUsage>();
    const answers: Promise<ModelUsage>[] = [Promise.resolve(usage("t1", 41250, 100000))];
    const getModelUsage = vi.fn(() => answers.shift() ?? Promise.resolve(usage("t1", 90000, 100000)));
    const { rerender } = show(reads({ getModelUsage }));
    await settled();
    expect(fact("Spend this month").textContent).toContain("฿412.50");

    answers.push(slow.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(getModelUsage).toHaveBeenCalledTimes(2));
    rerender({ online: false });
    await act(async () => {
      slow.resolve(usage("t1", 90000, 100000));
    });
    // The page said it was frozen, so the late answer does not move it.
    expect(fact("Spend this month").textContent).toContain("฿412.50");

    rerender({ online: true });
    await waitFor(() => expect(fact("Spend this month").textContent).toContain("฿900.00"));
    expect(getModelUsage).toHaveBeenCalledTimes(3);
  });

  it("draws no banner for a read that fails after the browser went offline", async () => {
    const slow = deferred<ModelUsage>();
    const answers: Promise<ModelUsage>[] = [Promise.resolve(usage("t1", 41250, 100000))];
    const getModelUsage = vi.fn(() => answers.shift() ?? Promise.resolve(usage("t1", 41250, 100000)));
    const { rerender } = show(reads({ getModelUsage }));
    await settled();

    answers.push(slow.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(getModelUsage).toHaveBeenCalledTimes(2));
    rerender({ online: false });
    await act(async () => {
      slow.reject(new ApiError(0, "network"));
    });
    expect(screen.queryByText(/Couldn't read all of this workspace/)).toBeNull();
    expect(fact("Spend this month").textContent).toContain("฿412.50");
  });
});

describe("the approvals waiting, one row each", () => {
  // The owner linked on LINE, so a card goes to them for each reply (docs/pilot-api.md, "Owner messages on LINE").
  const LINKED: Shop = { ...SHOP, ownerLinkedAt: "2026-12-01T03:00:00.000Z" };
  const OLDER = "2026-12-04T05:00:00.000Z"; // 12:00 in Bangkok, two hours before the page's clock
  const NEWER = "2026-12-04T06:55:00.000Z"; // 13:55
  const FAILED: OwnerCard = { state: "failed", attempts: 1, lastTriedAt: OLDER, reason: "provider_429" };
  const SENT: OwnerCard = { state: "sent", attempts: 1, lastTriedAt: NEWER, sentAt: NEWER };
  /// What a send answers when LINE took the card, at the page's clock (14:00 in Bangkok).
  const SENT_NOW: OwnerCard = { state: "sent", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), sentAt: new Date(NOW).toISOString() };

  /// A reply that waits for the owner, with its card where one was tried.
  function waiting(proposedAt: string, ownerCard?: OwnerCard): ReplyAction {
    return { ...reply("proposed", proposedAt), ...(ownerCard ? { ownerCard } : {}) };
  }

  /// The reply as an API could send it, with a customer's name and words beside its own, which no route answers today.
  function leaky(action: ReplyAction): ReplyAction {
    return Object.assign({ ...action }, { displayName: "Khun Ploy", customerName: "Khun Ploy",
      customerMessage: "ยังไม่ได้รับของเลยค่ะ", text: "ยังไม่ได้รับของเลยค่ะ" });
  }

  /// Everything the page has drawn: its words, its markup, and each attribute's own value (see ConsoleNoCustomerWords.test.tsx).
  function drawnIn(container: HTMLElement): string {
    const values = [...container.querySelectorAll("*")].flatMap((element) => [...element.attributes].map((attribute) => attribute.value));
    return [container.textContent ?? "", container.innerHTML, ...values].join("\n");
  }

  /// Each line a button is described by, from the elements its `aria-describedby` names.
  function descriptionsOf(button: HTMLElement): string[] {
    return (button.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean)
      .map((id) => document.getElementById(id)?.textContent ?? `(no element ${id})`);
  }

  it("lists each reply still waiting, oldest first, with when it began to wait, when its link stops working and where its card stands", async () => {
    show(reads({
      listActions: vi.fn(async () => [
        waiting(NEWER, SENT),
        reply("confirmed", "2026-12-04T05:30:00.000Z"),
        waiting("2026-12-03T09:00:00.000Z", FAILED),
      ]),
    }), { shop: LINKED });
    await settled();
    expect(approvals()).toBe("2 · oldest 22 h");
    expect(waitingRows()).toEqual([
      ["Waiting since 3 December 16:00 · link works until 16:00", "The card to Fon did not go out: LINE refused it (provider_429).",
        "Send the card again"],
      ["Waiting since 13:55 · link works until 5 December 13:55", "Card sent to Fon on LINE at 13:55."],
    ]);
  });

  it("prefers expiresAt from the API when present and handles actions without replyText or approvalUrl", async () => {
    // Wire-level privacy (item 332b): GET /v1/admin/pilot/actions omits replyText and approvalUrl and sends expiresAt directly.
    const wireAction: ReplyAction = {
      taskId: "k",
      actionId: "a-wire",
      messageId: "m",
      state: "proposed",
      proposedAt: OLDER,
      expiresAt: "2026-12-05T08:30:00.000Z",
      ownerCard: SENT,
    };
    show(reads({ listActions: vi.fn(async () => [wireAction]) }), { shop: LINKED });
    await settled();
    expect(waitingRows()).toEqual([
      ["Waiting since 12:00 · link works until 5 December 15:30", "Card sent to Fon on LINE at 13:55."],
    ]);
  });

  it("falls back to proposedAt + 24 hours without crashing when expiresAt is empty or malformed", async () => {
    const emptyExpiry: ReplyAction = {
      taskId: "k",
      actionId: "a-empty-exp",
      messageId: "m1",
      state: "proposed",
      proposedAt: OLDER,
      expiresAt: "",
    };
    const invalidExpiry: ReplyAction = {
      taskId: "k",
      actionId: "a-bad-exp",
      messageId: "m2",
      state: "proposed",
      proposedAt: NEWER,
      expiresAt: "not-a-date",
    };
    show(reads({ listActions: vi.fn(async () => [emptyExpiry, invalidExpiry]) }), { shop: LINKED });
    await settled();
    expect(waitingRows()).toEqual([
      ["Waiting since 12:00 · link works until 5 December 12:00", "No card was sent to Fon on LINE.", "Send the card"],
      ["Waiting since 13:55 · link works until 5 December 13:55", "No card was sent to Fon on LINE.", "Send the card"],
    ]);
  });

  it("draws no customer's name, no words of a reply and no approval link, even when the API sends them beside each reply", async () => {
    const { container } = show(reads({
      listActions: vi.fn(async () => [leaky(waiting(OLDER, FAILED)), leaky(waiting(NEWER)), leaky(reply("confirmed", OLDER))]),
    }), { shop: LINKED });
    await settled();
    // The rows were drawn, so a page with nothing on it does not pass.
    expect(waitingRows()).toHaveLength(2);
    const drawn = drawnIn(container);
    for (const word of ["Ploy", "ยังไม่ได้รับไฟล์งานเลยค่ะ", "ขออภัยที่ส่งงานล่าช้านะคะ", "https://web.test/approve/x"]) {
      expect(drawn, word).not.toContain(word);
    }
  });

  it("sends the owner's card again once on a press, naming the shop and the reply alone, and says where the card stands after", async () => {
    const answer = deferred<OwnerCard>();
    const retryOwnerCard = vi.fn((_tenant: string, _actionId: string, _options?: ReadOptions) => answer.promise);
    // Two replies wait with a failed card each, so a Send wired to the wrong row is noticed: the press is made on the second row.
    const FAILED_NEWER: OwnerCard = { state: "failed", attempts: 1, lastTriedAt: NEWER, reason: "provider_429" };
    const api = reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED), waiting(NEWER, FAILED_NEWER)]), retryOwnerCard });
    show(api, { shop: LINKED });
    const sends = await screen.findAllByRole("button", { name: "Send the card again" });
    expect(sends).toHaveLength(2);
    const send = sends[1]!;
    // Pressed from the keyboard, as a screen reader's user would: the button has focus.
    send.focus();
    fireEvent.click(send);
    // A second press while the first is on its way sends nothing more.
    fireEvent.click(send);
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
    // The shop and the reply, and nothing else but the means to take the request back (the deadline of a send, below).
    const [tenant, actionId, options] = retryOwnerCard.mock.calls[0]!;
    expect([tenant, actionId]).toEqual(["t1", `a-${NEWER}`]);
    expect(Object.keys(options ?? {})).toEqual(["signal"]);
    const busy = screen.getByRole("button", { name: "Sending" });
    expect(busy.hasAttribute("disabled")).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");

    await act(async () => {
      answer.resolve(SENT_NOW);
    });
    // The second row took the answer, and the first is as it was, with its own send still on offer.
    expect(waitingRows()).toEqual([
      ["Waiting since 12:00 · link works until 5 December 12:00", "The card to Fon did not go out: LINE refused it (provider_429).", "Send the card again"],
      ["Waiting since 13:55 · link works until 5 December 13:55", "Card sent to Fon on LINE at 14:00."],
    ]);
    // The button went with the card's trouble, and focus is not dropped with it: it is on what the card now is.
    expect(screen.getAllByRole("button", { name: /^Send the card/ })).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe("Card sent to Fon on LINE at 14:00.");
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
    // The answer says where the card stands, so the list is not read again for it.
    expect(api.listActions).toHaveBeenCalledTimes(1);
  });

  it("says the card was not sent when the API refuses it, says why, and offers it again", async () => {
    const retryOwnerCard = vi.fn(async (_tenant: string, _actionId: string): Promise<OwnerCard> => {
      throw new ApiError(409, "owner_not_linked");
    });
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Not sent. Fon is not linked on LINE, so there is nowhere to send it.");
    // The row still says where the card stood, and the send can be tried again.
    expect(waitingRows()[0]!.slice(0, 3)).toEqual([
      "Waiting since 12:00 · link works until 5 December 12:00", "The card to Fon did not go out: LINE refused it (provider_429).",
      "Send the card again",
    ]);
    expect(screen.getByRole("button", { name: "Send the card again" }).hasAttribute("disabled")).toBe(false);
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
  });

  it("does not say the card was not sent when the API answers card_sending, since a push may already have reached LINE", async () => {
    // The API answers 409 card_sending both while another push holds the claim and when this push lost its claim to a newer one after
    // LINE had been asked (`settle` in apps/api/src/owner-line.ts), so unlike the other refusals it does not say that nothing went.
    const retryOwnerCard = vi.fn(async (_tenant: string, _actionId: string): Promise<OwnerCard> => {
      throw new ApiError(409, "card_sending");
    });
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    const words = (await screen.findByRole("alert")).textContent;
    expect(words).toBe(
      "Not sure the card was sent. The card is being sent right now. Refresh in a minute to see how it went. " +
        "LINE never shows it twice, so sending it again is safe.");
    expect(words).not.toMatch(/^Not sent/);
    // Nothing is known about the card from it, so the row says what it did before and the send stays on offer.
    expect(waitingRows()[0]!.slice(0, 3)).toEqual([
      "Waiting since 12:00 · link works until 5 December 12:00", "The card to Fon did not go out: LINE refused it (provider_429).",
      "Send the card again",
    ]);
    expect(screen.getByRole("button", { name: "Send the card again" }).hasAttribute("disabled")).toBe(false);
  });

  it("says it is not sure the card was sent when the API could not be reached, and that sending it again is safe", async () => {
    const retryOwnerCard = vi.fn(async (_tenant: string, _actionId: string): Promise<OwnerCard> => {
      throw new ApiError(0, "network");
    });
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not sure the card was sent. Could not reach the API. Check the connection and try again. " +
        "LINE never shows it twice, so sending it again is safe.");
  });

  it("offers a send only where the card may not have arrived, and says Send the card where none was sent to the owner", async () => {
    show(reads({
      listActions: vi.fn(async () => [
        waiting("2026-12-04T01:00:00.000Z"),
        waiting("2026-12-04T02:00:00.000Z", { state: "unknown", attempts: 1, lastTriedAt: "2026-12-04T02:00:00.000Z",
          reason: "provider_unreachable" }),
        // Pushed half a minute ago: its claim holds for two minutes, and the API would answer card_sending.
        waiting("2026-12-04T03:00:00.000Z", { state: "sending", attempts: 1, lastTriedAt: new Date(NOW - 30_000).toISOString() }),
        waiting("2026-12-04T04:00:00.000Z", { state: "sent", attempts: 1, lastTriedAt: "2026-12-04T04:00:00.000Z",
          sentAt: "2026-12-04T04:00:00.000Z" }),
      ]),
    }), { shop: LINKED });
    await settled();
    expect(waitingRows()).toEqual([
      ["Waiting since 08:00 · link works until 5 December 08:00", "No card was sent to Fon on LINE.", "Send the card"],
      ["Waiting since 09:00 · link works until 5 December 09:00",
        "Not sure the card reached Fon: LINE did not answer. Sending it again is safe, since LINE never shows it twice.",
        "Send the card again"],
      ["Waiting since 10:00 · link works until 5 December 10:00", "Sending the card to Fon on LINE."],
      ["Waiting since 11:00 · link works until 5 December 11:00", "Card sent to Fon on LINE at 11:00."],
    ]);
  });

  it("says nothing of a card and offers none when the owner is not linked on LINE and none was tried", async () => {
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER)]) }));
    await settled();
    expect(waitingRows()).toEqual([["Waiting since 12:00 · link works until 5 December 12:00"]]);
    expect(screen.queryByRole("button", { name: /^Send the card/ })).toBeNull();
  });

  it("names each send by its row for a screen reader, and turns it off while offline with the reason", async () => {
    const retryOwnerCard = vi.fn();
    // Two rows, so a description shared across rows (the first row's text read for every button) is noticed.
    const failedNewer: OwnerCard = { state: "failed", attempts: 1, lastTriedAt: NEWER, reason: "provider_429" };
    const { rerender } = show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED), waiting(NEWER, failedNewer)]), retryOwnerCard }),
      { shop: LINKED });
    const [first, send] = await screen.findAllByRole("button", { name: "Send the card again" });
    expect(descriptionsOf(first!)).toEqual(["Waiting since 12:00 · link works until 5 December 12:00"]);
    expect(descriptionsOf(send!)).toEqual(["Waiting since 13:55 · link works until 5 December 13:55"]);
    rerender({ online: false });
    expect(send!.hasAttribute("disabled")).toBe(true);
    expect(descriptionsOf(send!)).toEqual(["Waiting since 13:55 · link works until 5 December 13:55", "Actions are off while you are offline."]);
    fireEvent.click(send!);
    expect(retryOwnerCard).not.toHaveBeenCalled();
  });

  it("tells the console when the API refuses the key during a send, and shows no error of its own", async () => {
    const retryOwnerCard = vi.fn(async (_tenant: string, _actionId: string): Promise<OwnerCard> => {
      throw new ApiError(403, "forbidden");
    });
    const { onRefused } = show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    await waitFor(() => expect(onRefused).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not tell the console about a refusal that arrives after the page was left, which may hold another key by then", async () => {
    const slow = deferred<OwnerCard>();
    const retryOwnerCard = vi.fn((_tenant: string, _actionId: string) => slow.promise);
    const { onRefused, unmount } = show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }),
      { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      slow.reject(new ApiError(403, "forbidden"));
    });
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("lets a newer read speak for the card, in place of what a send answered or said", async () => {
    let card: OwnerCard = FAILED;
    const listActions = vi.fn(async () => [waiting(OLDER, card)]);
    const retryOwnerCard = vi.fn()
      .mockResolvedValueOnce(SENT_NOW)
      // The route's own code when it could not record the outcome after asking LINE to push the card (apps/api/src/owner-line.ts).
    .mockRejectedValueOnce(new ApiError(503, "card_unavailable"));
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    await screen.findByText("Card sent to Fon on LINE at 14:00.");

    // The owner was linked again since, and the card for them went unanswered: a Refresh reads the list again. The API's count of a
    // reply's pushes goes on across owner links, so that card is the third attempt, after the two this reply has had.
    card = { state: "unknown", attempts: 3, lastTriedAt: OLDER, reason: "provider_unreachable" };
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/^Not sure the card reached Fon/);
    expect(screen.queryByText("Card sent to Fon on LINE at 14:00.")).toBeNull();

    // A send that fails says so, and a read after it takes its words away with the trouble it was about.
    fireEvent.click(screen.getByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Not sure the card was sent\./);
    card = { ...SENT_NOW, attempts: 4 };
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("Card sent to Fon on LINE at 14:00.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(listActions).toHaveBeenCalledTimes(3);
  });

  it("keeps the card a send answered with when a read asked before the answer comes back after it", async () => {
    // Refresh was pressed, and then the card was sent again. The read of the list is slow, so it answers after the send does, and it
    // carries the card as it stood before the send (the first attempt, which failed); the send answered the second.
    const slow = deferred<ReplyAction[]>();
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockReturnValueOnce(slow.promise);
    const retryOwnerCard = vi.fn().mockResolvedValueOnce(SENT_NOW);
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    const send = await screen.findByRole("button", { name: "Send the card again" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(listActions).toHaveBeenCalledTimes(2));
    fireEvent.click(send);
    await screen.findByText("Card sent to Fon on LINE at 14:00.");

    await act(async () => {
      // A second reply that only this read holds, so a Refresh that was ignored altogether is noticed.
      slow.resolve([waiting(OLDER, FAILED), waiting(NEWER)]);
    });
    // The read is a newer object than the one the answer was kept against, but it is older than the card: the row does not say the
    // card failed again, and does not offer the send for a card that went. The reply the read added is drawn.
    expect(waitingRows()).toEqual([
      ["Waiting since 12:00 · link works until 5 December 12:00", "Card sent to Fon on LINE at 14:00."],
      ["Waiting since 13:55 · link works until 5 December 13:55", "No card was sent to Fon on LINE.", "Send the card"],
    ]);
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
  });

  it("keeps the card a send answered with through a press that fails, when a read asked before the answer came in after it", async () => {
    // As above, but the first press was answered with a card that failed again, so the send is still on offer for a second press.
    const refusedAgain: OwnerCard = { state: "failed", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), reason: "provider_403" };
    const slow = deferred<ReplyAction[]>();
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockReturnValueOnce(slow.promise);
    const retryOwnerCard = vi.fn().mockResolvedValueOnce(refusedAgain).mockRejectedValueOnce(new ApiError(0, "network"));
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    const send = await screen.findByRole("button", { name: "Send the card again" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(listActions).toHaveBeenCalledTimes(2));
    fireEvent.click(send);
    await screen.findByText("The card to Fon did not go out: LINE refused it (provider_403).");
    await act(async () => {
      slow.resolve([waiting(OLDER, FAILED)]);
    });
    expect(screen.queryByText("The card to Fon did not go out: LINE refused it (provider_429).")).toBeNull();

    // The second press could not reach the API: it changed nothing known about the card, which is still the one the first press
    // answered with, and not the older one the late read carried.
    fireEvent.click(screen.getByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Not sure the card was sent\./);
    expect(waitingRows()[0]!.slice(0, 3)).toEqual([
      "Waiting since 12:00 · link works until 5 December 12:00", "The card to Fon did not go out: LINE refused it (provider_403).",
      "Send the card again",
    ]);
  });

  it("does not keep a card that went to an owner who is gone: a read that shows no card speaks for the row after an answer", async () => {
    // The list shows no card both before a first push and for an owner link that has moved on, so a read with none cannot be told from
    // a late one. The row takes it as the newer, since it must never say a card was sent to someone who is no longer the owner.
    let card: OwnerCard | undefined = FAILED;
    const listActions = vi.fn(async () => [waiting(OLDER, card)]);
    show(reads({ listActions, retryOwnerCard: vi.fn().mockResolvedValueOnce(SENT_NOW) }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    await screen.findByText("Card sent to Fon on LINE at 14:00.");

    card = undefined;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("No card was sent to Fon on LINE.");
    expect(screen.queryByText("Card sent to Fon on LINE at 14:00.")).toBeNull();
    expect(screen.getByRole("button", { name: "Send the card" })).toBeTruthy();
  });

  it("does not hide the send for an answer that came in after a read showing no card, as when the owner linked again while the card was on its way", async () => {
    // The press claimed the second attempt for the owner linked then. The owner linked again while LINE was being asked, which the API
    // does not stop: it records that push as sent (`settleCard` does not look at the owner link), and the list shows a card only for the
    // owner linked now, so a Refresh made meanwhile shows none. The answer comes in against that read. It is for an owner who is gone,
    // and the owner linked now has no card: the row says so and offers to send it, and does not say the card was sent.
    const held = deferred<OwnerCard>();
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockResolvedValueOnce([waiting(OLDER)]);
    const retryOwnerCard = vi.fn(() => held.promise);
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("No card was sent to Fon on LINE.");

    await act(async () => {
      held.resolve(SENT_NOW);
    });
    expect(waitingRows()).toEqual([
      ["Waiting since 12:00 · link works until 5 December 12:00", "No card was sent to Fon on LINE.", "Send the card"],
    ]);
    expect(screen.queryByText("Card sent to Fon on LINE at 14:00.")).toBeNull();
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
  });

  it("says where the card stands after a first send, for a reply that had no card, since the press was made on that very read", async () => {
    // The list shows no card both before a first push and for an owner link that has moved on, so the answer can only be told from the
    // second by the read its press was made on: here there was no other read, and the owner is the one the card went to.
    const retryOwnerCard = vi.fn().mockResolvedValueOnce({ ...SENT_NOW, attempts: 1 });
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card" }));
    await screen.findByText("Card sent to Fon on LINE at 14:00.");
    expect(waitingRows()).toEqual([["Waiting since 12:00 · link works until 5 December 12:00", "Card sent to Fon on LINE at 14:00."]]);
    expect(screen.queryByRole("button", { name: /^Send the card/ })).toBeNull();
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
  });

  it("says so when the shop record could not be read again, and offers to read it again", async () => {
    // Refresh reads the record with the rest. If that read failed, the page still holds the old record, and what it says about LINE
    // may be out of date, so the page says that, and its button asks for the record again.
    const onReloadShop = vi.fn();
    const { rerender } = show(reads(), { onReloadShop });
    await screen.findAllByText(/Waiting since/);
    expect(screen.queryByText(/record again/)).toBeNull();
    rerender({ recordStale: true, onReloadShop });
    expect(screen.getByText("Couldn't read this workspace's record again, so what it says about LINE may be out of date.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onReloadShop).toHaveBeenCalledTimes(1);
  });

  it("offers the first send of a card once Refresh shows the owner linked, which the shop record said not a moment before", async () => {
    // The owner links LINE while this page is open. The reply has no card yet, and the page was given a shop with no owner link, so it
    // offers nothing; Refresh asks the Shops page to read the record again, and the send appears when the record says linked.
    const onReloadShop = vi.fn();
    const { rerender } = show(reads({ listActions: vi.fn(async () => [waiting(OLDER)]) }), { onReloadShop });
    await screen.findByText(/Waiting since/);
    expect(screen.queryByRole("button", { name: /^Send the card/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onReloadShop).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /^Send the card/ })).toBeNull();
    rerender({ shop: LINKED, onReloadShop });
    expect(await screen.findByRole("button", { name: "Send the card" })).toBeTruthy();
  });

  it("lets a read of the card mid-push, asked after the press, land after the answer without taking the card back", async () => {
    // The press claims the second attempt, and a read asked while it is being pushed shows that attempt still sending. If that read
    // answers after the send does, it is the same attempt before its outcome, so the outcome stands.
    const slow = deferred<ReplyAction[]>();
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockReturnValueOnce(slow.promise);
    const heldSend = deferred<OwnerCard>();
    const retryOwnerCard = vi.fn(() => heldSend.promise);
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    await waitFor(() => expect(retryOwnerCard).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(listActions).toHaveBeenCalledTimes(2));
    await act(async () => {
      heldSend.resolve(SENT_NOW);
    });
    await screen.findByText("Card sent to Fon on LINE at 14:00.");

    await act(async () => {
      // The second reply is only in this read: its row appearing shows the read was applied, not ignored.
      slow.resolve([waiting(OLDER, { state: "sending", attempts: 2, lastTriedAt: new Date(NOW).toISOString() }), waiting(NEWER)]);
    });
    expect(waitingRows()).toHaveLength(2);
    expect(screen.getByText("Waiting since 13:55 · link works until 5 December 13:55")).toBeTruthy();
    expect(screen.getByText("Card sent to Fon on LINE at 14:00.")).toBeTruthy();
    expect(screen.queryByText("Sending the card to Fon on LINE.")).toBeNull();
  });

  it("keeps the card of a read that shows a later attempt when the answer of a send held up on its way comes in after it", async () => {
    // The press claimed the second attempt. Before its answer came back the card was pushed again from somewhere else (another tab, or
    // another operator) and went: the third attempt. Refresh read that, and the read came in before the first press's answer did. The
    // answer is the older card, and the row must not take the later attempt back for it: that would say the card failed and offer the
    // send again for a card that went.
    const held = deferred<OwnerCard>();
    const sentAgain: OwnerCard = { ...SENT, attempts: 3 };
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockResolvedValueOnce([waiting(OLDER, sentAgain)]);
    const retryOwnerCard = vi.fn(() => held.promise);
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("Card sent to Fon on LINE at 13:55.");

    await act(async () => {
      held.resolve({ state: "failed", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), reason: "provider_403" });
    });
    expect(waitingRows()).toEqual([["Waiting since 12:00 · link works until 5 December 12:00", "Card sent to Fon on LINE at 13:55."]]);
    expect(screen.queryByRole("button", { name: /^Send the card/ })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
  });

  it("keeps what a read shows of a later attempt through a late failed answer, and through a press that then fails", async () => {
    // As above, but the later attempt is one that went unanswered, so the send stays on offer and a second press can be made. Neither
    // the late answer nor the press that cannot reach the API may bring the older failure back over what the read says: the second
    // press changed nothing that is known about the card, and so it carries nothing forward.
    const held = deferred<OwnerCard>();
    const third: OwnerCard = { state: "unknown", attempts: 3, lastTriedAt: NEWER, reason: "provider_unreachable" };
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockResolvedValueOnce([waiting(OLDER, third)]);
    const retryOwnerCard = vi.fn().mockReturnValueOnce(held.promise).mockRejectedValueOnce(new ApiError(0, "network"));
    show(reads({ listActions, retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText(/^Not sure the card reached Fon/);
    await act(async () => {
      held.resolve({ state: "failed", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), reason: "provider_403" });
    });
    expect(screen.queryByText(/provider_403/)).toBeNull();
    expect(waitingRows()[0]!.slice(1, 3)).toEqual([
      "Not sure the card reached Fon: LINE did not answer. Sending it again is safe, since LINE never shows it twice.",
      "Send the card again",
    ]);

    // A second press that cannot reach the API changes nothing known either: the row goes on saying what the read says.
    fireEvent.click(screen.getByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Not sure the card was sent\./);
    expect(screen.queryByText(/provider_403/)).toBeNull();
    expect(waitingRows()[0]![1]).toBe(
      "Not sure the card reached Fon: LINE did not answer. Sending it again is safe, since LINE never shows it twice.");
  });

  it("gives up on a send the API never answers, says it is not sure the card was sent, takes the request back, and lets it be tried again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const never = deferred<OwnerCard>();
    const retryOwnerCard = vi.fn().mockReturnValueOnce(never.promise).mockResolvedValueOnce(SENT_NOW);
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    expect(retryOwnerCard).toHaveBeenCalledTimes(1);
    const first = retryOwnerCard.mock.calls[0]![2].signal as AbortSignal;
    expect(first.aborted).toBe(false);

    // Not before the deadline: a send is given as long as a read is, and the row says it is being sent until then.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1_000);
    });
    expect(screen.getByRole("button", { name: "Sending" }).hasAttribute("disabled")).toBe(true);
    expect(first.aborted).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    // The API may have pushed the card before it went quiet, so the row says it is not sure, never that nothing was sent. The request
    // is taken back, the button is on again, and the card is as the list last said.
    expect(first.aborted).toBe(true);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not sure the card was sent. The API did not answer in time. LINE never shows it twice, so sending it again is safe.");
    expect(waitingRows()[0]!.slice(0, 3)).toEqual([
      "Waiting since 12:00 · link works until 5 December 12:00", "The card to Fon did not go out: LINE refused it (provider_429).",
      "Send the card again",
    ]);
    expect(screen.getByRole("button", { name: "Send the card again" }).hasAttribute("disabled")).toBe(false);

    // An answer that comes after the row gave up is not heard of: the next press or read says where the card stands.
    await act(async () => {
      never.resolve({ state: "sent", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), sentAt: new Date(NOW).toISOString() });
    });
    expect(screen.queryByText("Card sent to Fon on LINE at 14:00.")).toBeNull();

    // A second press has a deadline of its own, and is answered as any press is.
    fireEvent.click(screen.getByRole("button", { name: "Send the card again" }));
    await screen.findByText("Card sent to Fon on LINE at 14:00.");
    expect(retryOwnerCard).toHaveBeenCalledTimes(2);
    const second = retryOwnerCard.mock.calls[1]![2].signal as AbortSignal;
    expect(second).not.toBe(first);
    expect(second.aborted).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves no deadline running behind a send that was answered in time", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const retryOwnerCard = vi.fn().mockResolvedValueOnce(SENT_NOW);
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    await screen.findByText("Card sent to Fon on LINE at 14:00.");
    const signal = retryOwnerCard.mock.calls[0]![2].signal as AbortSignal;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 2);
    });
    expect(signal.aborted).toBe(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Card sent to Fon on LINE at 14:00.")).toBeTruthy();
  });

  it("leaves a reply whose link ran out while the page was open to the API, which refuses its card, and the row says so", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // Proposed 23 h 59 min 50 s before the page's clock: its link runs out ten seconds after the page is drawn. The page does not hide
    // it on its own clock, which may be wrong; the API, which tells it by its own, refuses the send.
    const lastSeconds = new Date(NOW - 24 * 60 * 60_000 + 10_000).toISOString();
    const retryOwnerCard = vi.fn(async (_tenant: string, _actionId: string): Promise<OwnerCard> => {
      throw new ApiError(409, "reply_not_waiting");
    });
    show(reads({ listActions: vi.fn(async () => [waiting(lastSeconds, FAILED)]), retryOwnerCard }), { shop: LINKED });
    await waitFor(() => expect(approvals()).toBe("1 · oldest 23 h"));
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    expect(approvals()).toBe("1 · oldest 24 h");
    fireEvent.click(screen.getByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Not sent. This reply no longer waits for Fon, so it needs no card.");
  });

  it("counts a send's answer in the offline note's time while its row shows it, and not once the list could not be read again", async () => {
    // Everything is read at 14:00. The send is pressed, the browser goes offline, and the answer comes back at 14:03: the row shows
    // what the send answered, so the note says 14:03, as it does for a pause's answer.
    let reachable = true;
    function unlessUnreachable<T>(value: T) {
      return vi.fn(async () => {
        if (!reachable) throw new ApiError(0, "network");
        return value;
      });
    }
    const answer = deferred<OwnerCard>();
    const { rerender } = show(reads({
      getRoutines: unlessUnreachable(routinesView("t1")),
      getModelUsage: unlessUnreachable(usage("t1", 41250, 100000)),
      listActions: unlessUnreachable([waiting(OLDER, FAILED)]),
      retryOwnerCard: vi.fn(() => answer.promise),
    }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    rerender({ online: false });
    expect(screen.getByText("Offline. Showing workspaces as of 14:00. Actions are off.")).toBeTruthy();
    vi.setSystemTime(NOW + 3 * 60_000);
    await act(async () => {
      answer.resolve(SENT_NOW);
    });
    expect(screen.getByText("Card sent to Fon on LINE at 14:00.")).toBeTruthy();
    expect(screen.getByText("Offline. Showing workspaces as of 14:03. Actions are off.")).toBeTruthy();

    // Back online at 14:05, nothing can be read: every fact is "Could not be read", and the rows go with the list, the send's answer
    // among them. Offline again, the note gives no time, since nothing it could name is on screen.
    reachable = false;
    vi.setSystemTime(NOW + 5 * 60_000);
    rerender({ online: true });
    await waitFor(() => expect(fact("Approvals waiting").textContent).toBe("Could not be read"));
    expect(waitingRows()).toEqual([]);
    rerender({ online: false });
    expect(screen.getByText(NOTHING_LOADED)).toBeTruthy();
  });

  it("does not count the arrival of an answer that is not on screen in the offline note's time", async () => {
    // The first press's answer is held up, and a Refresh shows the third attempt sent in the meantime: the answer is the older card, it
    // does not stand, and the row shows the read's card. Its arrival, three minutes later, is not the time of anything shown, so the
    // note says when the shown card was read.
    const held = deferred<OwnerCard>();
    const listActions = vi.fn().mockResolvedValueOnce([waiting(OLDER, FAILED)]).mockResolvedValueOnce([waiting(OLDER, { ...SENT, attempts: 3 })]);
    const { rerender } = show(reads({ listActions, retryOwnerCard: vi.fn(() => held.promise) }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByText("Card sent to Fon on LINE at 13:55.");

    vi.setSystemTime(NOW + 3 * 60_000);
    await act(async () => {
      held.resolve({ state: "failed", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), reason: "provider_403" });
    });
    expect(screen.getByText("Card sent to Fon on LINE at 13:55.")).toBeTruthy();
    rerender({ online: false });
    expect(screen.getByText("Offline. Showing workspaces as of 14:00. Actions are off.")).toBeTruthy();
  });

  it("keeps the card a send answered with when a later press of it fails, rather than the older one the list was read with", async () => {
    // LINE refused the card again on the first press, with another reason, and the second press could not reach the API.
    const refusedAgain: OwnerCard = { state: "failed", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), reason: "provider_403" };
    const retryOwnerCard = vi.fn()
      .mockResolvedValueOnce(refusedAgain)
      .mockRejectedValueOnce(new ApiError(0, "network"));
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard }), { shop: LINKED });
    fireEvent.click(await screen.findByRole("button", { name: "Send the card again" }));
    await screen.findByText("The card to Fon did not go out: LINE refused it (provider_403).");
    fireEvent.click(screen.getByRole("button", { name: "Send the card again" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Not sure the card was sent\./);
    expect(waitingRows()[0]!.slice(0, 3)).toEqual([
      "Waiting since 12:00 · link works until 5 December 12:00", "The card to Fon did not go out: LINE refused it (provider_403).",
      "Send the card again",
    ]);
    expect(retryOwnerCard).toHaveBeenCalledTimes(2);
  });

  it("leaves focus where the operator moved it while a send was on its way", async () => {
    const answer = deferred<OwnerCard>();
    show(reads({ listActions: vi.fn(async () => [waiting(OLDER, FAILED)]), retryOwnerCard: vi.fn(() => answer.promise) }),
      { shop: LINKED });
    const send = await screen.findByRole("button", { name: "Send the card again" });
    send.focus();
    fireEvent.click(send);
    const refresh = screen.getByRole("button", { name: "Refresh" });
    refresh.focus();
    await act(async () => {
      answer.resolve(SENT_NOW);
    });
    expect(screen.getByText("Card sent to Fon on LINE at 14:00.")).toBeTruthy();
    expect(document.activeElement).toBe(refresh);
  });
});

describe("moving around from one shop", () => {
  it("starts with focus on the shop's name, so a screen reader is told where it is", () => {
    show(reads());
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Northlight Studio" }));
  });

  it("goes back to the table on All shops", () => {
    const { onBack } = show(reads());
    fireEvent.click(screen.getByRole("button", { name: "All workspaces" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("reads all of it again on Refresh", async () => {
    const api = reads();
    show(api);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.getRoutines).toHaveBeenCalledTimes(2));
    expect(api.getModelUsage).toHaveBeenCalledTimes(2);
    expect(api.listActions).toHaveBeenCalledTimes(2);
  });

  it("opens each of the console's other pages for this shop, in order, each named with the shop", async () => {
    const { onOpen } = show(reads());
    await settled();
    const links = within(screen.getByRole("group", { name: "Open" })).getAllByRole("button");
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual(OPEN_LABELS);
    fireEvent.click(screen.getByRole("button", { name: "Audit for Northlight Studio" }));
    fireEvent.click(screen.getByRole("button", { name: "Routines for Northlight Studio" }));
    expect(onOpen.mock.calls).toEqual([["audit"], ["routines"]]);
  });
});

describe("pausing a shop's team", () => {
  it("is the only thing an operator may do here for a shop with no card to send: no button to approve, send, post or spend", async () => {
    show(reads());
    await settled();
    expect(buttonNames()).toEqual(["All workspaces", "Refresh", ...OPEN_LABELS, "Pause this workspace's team…"]);
  });

  it("has beside it only the owner's own card to send again, for a reply whose card did not arrive: nothing to approve, copy or propose", async () => {
    // The owner decided on 5 Dec 2026 to give the console this one send back: it goes to the owner, from Manut AI's own LINE account,
    // and approves nothing and sends nothing to a customer.
    const linked: Shop = { ...SHOP, ownerLinkedAt: "2026-12-01T03:00:00.000Z" };
    const failed = { ...reply("proposed", "2026-12-04T05:00:00.000Z"),
      ownerCard: { state: "failed" as const, attempts: 1, lastTriedAt: "2026-12-04T05:00:00.000Z", reason: "provider_429" } };
    const sent = { ...reply("proposed", "2026-12-04T06:55:00.000Z"),
      ownerCard: { state: "sent" as const, attempts: 1, lastTriedAt: "2026-12-04T06:55:00.000Z", sentAt: "2026-12-04T06:55:00.000Z" } };
    show(reads({ listActions: vi.fn(async () => [sent, failed]) }), { shop: linked });
    await settled();
    expect(buttonNames()).toEqual(["All workspaces", "Refresh", "Send the card again", ...OPEN_LABELS, "Pause this workspace's team…"]);
  });

  it("asks first: it names the shop, needs a reason in words, starts on Cancel, and says why Pause is off", async () => {
    show(reads({ pauseTeam: vi.fn() }));
    await settled();
    const ask = openAsk();
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: "Cancel" }));
    const pause = within(ask).getByRole("button", { name: "Pause" });
    expect(pause.hasAttribute("disabled")).toBe(true);
    expect(descriptionOf(pause)).toBe("Write a reason first.");
    // Spaces are not a reason.
    type(ask, "   ");
    expect(pause.hasAttribute("disabled")).toBe(true);
    type(ask, "Owner asked us to stop");
    expect(pause.hasAttribute("disabled")).toBe(false);
    expect(pause.getAttribute("aria-describedby")).toBeNull();
    // The help under the field says honestly where the reason goes.
    expect(within(ask).getByText(/the API does not send it to the owner, so tell them yourself/)).toBeTruthy();
  });

  it("closes on Cancel and on Escape without pausing, and gives focus back to the button that opened it", async () => {
    const pauseTeam = vi.fn();
    show(reads({ pauseTeam }));
    await settled();
    let ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const opener = screen.getByRole("button", { name: "Pause this workspace's team…" });
    expect(document.activeElement).toBe(opener);

    ask = openAsk();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pause this workspace's team…" }));
    expect(pauseTeam).not.toHaveBeenCalled();
  });

  it("pauses once with the shop alone, shows the reason back, and says the owner has not been told", async () => {
    let paused = false;
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => {
      paused = true;
      return PAUSED;
    });
    const api = reads({
      pauseTeam,
      getRoutines: vi.fn(async () => routinesView("t1", { team: paused ? PAUSED : TEAM_ON })),
    });
    show(api);
    await settled();
    const ask = openAsk();
    type(ask, "  Owner asked us to stop  ");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));

    const done = await screen.findByRole("status");
    expect(pauseTeam).toHaveBeenCalledTimes(1);
    // What goes to the API is the shop and nothing else: the reason stays on this page, and the words say so.
    expect(pauseTeam.mock.calls[0]![0]).toEqual({ tenant: "t1" });
    expect(Object.keys(pauseTeam.mock.calls[0]![0])).toEqual(["tenant"]);
    expect(within(done).getAllByText(/./).map((line) => line.textContent)).toEqual([
      "Paused Northlight Studio's team. Nothing new starts until it is resumed.",
      "Your reason: “Owner asked us to stop”",
      "The owner has not been told. Tell them yourself.",
      "To resume, use Resume on the Routines page.",
    ]);
    expect(document.activeElement).toBe(done);
    // The ask and the button that opened it are gone, and the shop is read again: it now says Paused.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pause this workspace's team…" })).toBeNull();
    await waitFor(() => expect(screen.getByText("Paused", { selector: ".top .tag" })).toBeTruthy());
    expect(api.getRoutines).toHaveBeenCalledTimes(2);
  });

  it("holds still while it pauses: Pausing…, nothing to click twice, Escape and Cancel off", async () => {
    const slow = deferred<Team>();
    const { pauseTeam, getRoutines } = teamThatPauses(() => slow.promise);
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    const busy = within(ask).getByRole("button", { name: "Pausing…" });
    expect(busy.hasAttribute("disabled")).toBe(true);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(within(ask).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true);
    expect(within(ask).getByRole("textbox", { name: "Reason" }).hasAttribute("disabled")).toBe(true);
    // Enter in the field and Escape do nothing while it is on its way.
    fireEvent.submit(ask.querySelector("form")!);
    fireEvent.keyDown(ask, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(pauseTeam).toHaveBeenCalledTimes(1);
    await act(async () => {
      slow.resolve(PAUSED);
    });
    expect(await screen.findByRole("status")).toBeTruthy();
  });

  it("says what went wrong in the routines page's words, keeps the reason typed, and can be tried again", async () => {
    const attempt = vi
      .fn<(input: { tenant: string }) => Promise<Team>>()
      .mockRejectedValueOnce(new ApiError(503, "routines_unavailable"))
      .mockResolvedValueOnce(PAUSED);
    const { pauseTeam, getRoutines } = teamThatPauses(attempt);
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    expect((await within(ask).findByRole("alert")).textContent).toBe(routinesWords.changeUnavailable);
    expect((within(ask).getByRole("textbox", { name: "Reason" }) as HTMLInputElement).value).toBe("Owner asked us to stop");
    // Pause is offered again once the read that checks the team has answered.
    const again = await within(ask).findByRole("button", { name: "Pause" });
    expect(again.hasAttribute("disabled")).toBe(false);
    fireEvent.click(again);
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(pauseTeam).toHaveBeenCalledTimes(2);
  });

  it("tells the console when the API refuses the key during a pause, and shows no error of its own", async () => {
    const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
      throw new ApiError(403, "forbidden");
    });
    const { onRefused } = show(reads({ pauseTeam }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(onRefused).toHaveBeenCalled());
    expect(within(ask).queryByRole("alert")).toBeNull();
  });

  it("does not tell the console about a refusal that arrives after the page was left, which may hold another key by then", async () => {
    const slow = deferred<Team>();
    const pauseTeam = vi.fn(() => slow.promise);
    const { onRefused, unmount } = show(reads({ pauseTeam }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    expect(pauseTeam).toHaveBeenCalledTimes(1);
    // The page goes (the key was forgotten, or the person went back) before the answer comes, and the answer is a refusal.
    unmount();
    await act(async () => {
      slow.reject(new ApiError(403, "forbidden"));
    });
    expect(onRefused).not.toHaveBeenCalled();
  });

  it("reads the team again when a pause fails, so a pause that was made but not heard of shows as paused instead of asking again", async () => {
    let paused = false;
    const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
      // The write lands, and the answer is lost on its way back.
      paused = true;
      throw new ApiError(503, "routines_unavailable");
    });
    const getRoutines = vi.fn(async () =>
      routinesView("t1", { team: paused ? PAUSED : TEAM_ON }));
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(screen.getByText("This workspace's team is already paused.")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(getRoutines).toHaveBeenCalledTimes(2);
    expect(pauseTeam).toHaveBeenCalledTimes(1);

    // The owner resumes the team and Refresh is pressed: the ask that was open for the failed pause is gone for good, and its error
    // with it, so the pause button is what is offered.
    paused = false;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("button", { name: "Pause this workspace's team…" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(routinesWords.changeUnavailable)).toBeNull();
  });

  it("keeps Pause off while the team is read again after a failed pause, keeps the reason, and offers Pause when the read says the team is on", async () => {
    const reread = deferred<RoutinesView>();
    let calls = 0;
    const getRoutines = vi.fn(() => (++calls === 1 ? Promise.resolve(routinesView("t1", { team: TEAM_ON })) : reread.promise));
    const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
      throw new ApiError(503, "routines_unavailable");
    });
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    expect((await within(ask).findByRole("alert")).textContent).toBe(routinesWords.changeUnavailable);
    // The read is slow: Pause says it is checking and is off, Enter in the field asks for nothing, and Cancel still closes the ask.
    const checking = within(ask).getByRole("button", { name: "Checking…" });
    expect(checking.hasAttribute("disabled")).toBe(true);
    expect(checking.getAttribute("aria-busy")).toBe("true");
    fireEvent.submit(ask.querySelector("form")!);
    expect(pauseTeam).toHaveBeenCalledTimes(1);
    expect(within(ask).getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(false);
    // The team is on after all: Pause is back, with the reason kept.
    await act(async () => {
      reread.resolve(routinesView("t1", { team: TEAM_ON }));
    });
    expect(within(ask).getByRole("button", { name: "Pause" }).hasAttribute("disabled")).toBe(false);
    expect((within(ask).getByRole("textbox", { name: "Reason" }) as HTMLInputElement).value).toBe("Owner asked us to stop");
  });

  it("offers Pause again when the read that checks a failed pause fails too, and the page offers to read again", async () => {
    let calls = 0;
    const getRoutines = vi.fn(async () => {
      if (++calls > 1) throw new ApiError(503, "routines_unavailable");
      return routinesView("t1", { team: TEAM_ON });
    });
    const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
      throw new ApiError(503, "routines_unavailable");
    });
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    const again = await within(ask).findByRole("button", { name: "Pause" });
    expect(again.hasAttribute("disabled")).toBe(false);
    // What is not known is said, with the way to read again, not hidden behind a button that stays off. The pause may have gone through,
    // so the banner does not say that nothing was changed.
    const banner = screen.getByText("Couldn't read all of this workspace.").closest("[role=status]") as HTMLElement;
    expect(within(banner).getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText(/Nothing was changed/)).toBeNull();
  });

  it("gives up on the read that checks a failed pause when it never comes back, and offers Pause again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked: AbortSignal[] = [];
    let calls = 0;
    const getRoutines = vi.fn((_tenant: string, options?: ReadOptions) => {
      asked.push(options!.signal!);
      return ++calls === 1 ? Promise.resolve(routinesView("t1", { team: TEAM_ON })) : new Promise<RoutinesView>(() => {});
    });
    const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
      throw new ApiError(503, "routines_unavailable");
    });
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    // The network that lost the pause's answer is the one that does not answer the read either: Pause waits for it, but not for ever.
    expect(within(await within(ask).findByRole("button", { name: "Checking…" })).getByText("Checking…")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    });
    expect(within(ask).getByRole("button", { name: "Pause" }).hasAttribute("disabled")).toBe(false);
    expect(asked[1]!.aborted).toBe(true);
    // What is not known is said, and the pause is not asked for on the strength of a page that says On: the banner does not say that
    // nothing was changed, and the reason typed is still there.
    expect(screen.getByText("Couldn't read all of this workspace.")).toBeTruthy();
    expect((within(ask).getByRole("textbox", { name: "Reason" }) as HTMLInputElement).value).toBe("Owner asked us to stop");
  });

  it("says what became of a failed pause is not known only until the team has been read well, and then the banner's usual words come back", async () => {
    const reread = deferred<RoutinesView>();
    let calls = 0;
    const getRoutines = vi.fn(() => (++calls === 1 ? Promise.resolve(routinesView("t1", { team: TEAM_ON })) : reread.promise));
    const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
      throw new ApiError(503, "routines_unavailable");
    });
    // The spend cannot be read, so the banner is there from the start, with its usual words.
    const getModelUsage = vi.fn(async (): Promise<ModelUsage> => {
      throw new ApiError(503, "meter_unavailable");
    });
    show(reads({ pauseTeam, getRoutines, getModelUsage }));
    expect(await screen.findByText("Couldn't read all of this workspace. Nothing was changed.")).toBeTruthy();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await within(ask).findByRole("alert");
    // The pause failed and the team has not been read since: whether it was made is not known.
    expect(screen.getByText("Couldn't read all of this workspace.")).toBeTruthy();
    expect(screen.queryByText(/Nothing was changed/)).toBeNull();
    await act(async () => {
      reread.resolve(routinesView("t1", { team: TEAM_ON }));
    });
    // The team reads well and is on: the pause was not made, and the usual words come back for the spend that still cannot be read.
    expect(await screen.findByText("Couldn't read all of this workspace. Nothing was changed.")).toBeTruthy();
  });

  it("puts focus on the shop's name when the ask is cancelled while the browser is offline and the button that opened it is off", async () => {
    const { rerender } = show(reads());
    await settled();
    const ask = openAsk();
    rerender({ online: false });
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Pause this workspace's team…" }).hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Northlight Studio" }));
  });

  it("shows the team as the pause left it while the read that follows is still on its way, and what that read says after", async () => {
    const reread = deferred<RoutinesView>();
    let calls = 0;
    const getRoutines = vi.fn(() => (++calls === 1 ? Promise.resolve(routinesView("t1", { team: TEAM_ON })) : reread.promise));
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => PAUSED);
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    // The read after the pause has not come back, and the page does not say On beside a confirmation that says Paused. The read is
    // started by an effect that follows the confirmation, so it is waited for, not assumed.
    await waitFor(() => expect(getRoutines).toHaveBeenCalledTimes(2));
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("Paused");
    expect(within(fact("Team")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam Paused", "Pim Paused", "Ton Paused"]);
    expect(screen.getByText("Paused", { selector: ".top .tag" })).toBeTruthy();
    // When it does, the page shows what it read: here the owner had resumed the team already, so the confirmation goes.
    await act(async () => {
      reread.resolve(routinesView("t1", { team: TEAM_ON }));
    });
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("On");
    expect(screen.queryByText(/Paused Northlight Studio's team/)).toBeNull();
    expect(screen.getByRole("button", { name: "Pause this workspace's team…" })).toBeTruthy();
  });

  it("takes focus to the confirmation when it appears, and not again when a read made after the pause comes back and the page is drawn from it", async () => {
    const reread = deferred<RoutinesView>();
    let calls = 0;
    const getRoutines = vi.fn(() => (++calls === 1 ? Promise.resolve(routinesView("t1", { team: TEAM_ON })) : reread.promise));
    show(reads({ pauseTeam: vi.fn(async (_input: { tenant: string }) => PAUSED), getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    const done = await screen.findByRole("status");
    expect(document.activeElement).toBe(done);
    await waitFor(() => expect(getRoutines).toHaveBeenCalledTimes(2));
    // The operator moves on while the read after the pause is on its way.
    const refresh = screen.getByRole("button", { name: "Refresh" });
    refresh.focus();
    expect(document.activeElement).toBe(refresh);
    await act(async () => {
      reread.resolve(routinesView("t1", { team: PAUSED }));
    });
    // The read says Paused, as the confirmation does, and the page is drawn from it: focus is where the operator put it.
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("Paused");
    expect(screen.getByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.")).toBeTruthy();
    expect(document.activeElement).toBe(refresh);
  });

  it("shows the team as paused from the pause's own answer when the routines have not been read yet, and does not make up what it has not read", async () => {
    // The routines are still on their way when the pause is made, and they are not answered after it either.
    const getRoutines = vi.fn(() => new Promise<RoutinesView>(() => {}));
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => PAUSED);
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    expect(fact("Team").textContent).toBe("Loading");
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("Paused");
    expect(within(fact("Team")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam Paused", "Pim Paused", "Ton Paused"]);
    expect(screen.getByText("Paused", { selector: ".top .tag" })).toBeTruthy();
    // The failed runs are the routines' own fact, and the routines have not been read: no "No failed runs" from nowhere.
    expect(fact("Last failed runs").textContent).toBe("Loading");
  });

  it("shows the team as paused from the pause's own answer when the routines could not be read, and the failed runs as not read", async () => {
    const getRoutines = vi.fn(async (): Promise<RoutinesView> => {
      throw new ApiError(503, "routines_unavailable");
    });
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => PAUSED);
    show(reads({ pauseTeam, getRoutines }));
    await waitFor(() => expect(fact("Team").textContent).toBe("Could not be read"));
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    await waitFor(() => expect(getRoutines).toHaveBeenCalledTimes(2));
    await settled();
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("Paused");
    expect(screen.getByText("Paused", { selector: ".top .tag" })).toBeTruthy();
    expect(fact("Last failed runs").textContent).toBe("Could not be read");
  });

  it("does not bring the pause's own team back when a read made after the pause has been shown and the next one fails", async () => {
    // The pause answers with all three members on. The read after it says Pim is off, which the pause's answer did not know, and a
    // Refresh that fails after that leaves the team unread: it is not the pause's list again, which the read has already corrected.
    const pimOff: Team = { ...PAUSED, members: ["nam", "ton"] };
    let calls = 0;
    const getRoutines = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return routinesView("t1", { team: TEAM_ON });
      if (calls === 2) return routinesView("t1", { team: pimOff });
      throw new ApiError(503, "routines_unavailable");
    });
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => PAUSED);
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    await waitFor(() =>
      expect(within(fact("Team")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam Paused", "Pim Off", "Ton Paused"]),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fact("Team").textContent).toBe("Could not be read"));
    expect(getRoutines).toHaveBeenCalledTimes(3);
    // The pause was made, and the confirmation says so; what the team looks like now is not known.
    expect(screen.getByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.")).toBeTruthy();
    expect(screen.getByText("Checking…", { selector: ".top .con-checking" })).toBeTruthy();
  });

  it("keeps standing in for the team while the first read after the pause fails, and until one comes back well", async () => {
    let calls = 0;
    const getRoutines = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return routinesView("t1", { team: TEAM_ON });
      if (calls === 2) throw new ApiError(503, "routines_unavailable");
      return routinesView("t1", { team: { ...PAUSED, members: ["nam", "ton"] } });
    });
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => PAUSED);
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    // The read that follows the pause failed: the pause's own answer is what there is.
    await waitFor(() => expect(getRoutines).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText("Couldn't read all of this workspace.")).toBeTruthy());
    expect(within(fact("Team")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam Paused", "Pim Paused", "Ton Paused"]);
    // The next read comes back well and takes over.
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(within(fact("Team")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Nam Paused", "Pim Off", "Ton Paused"]),
    );
  });

  it("says when the pause answered in the offline note while its answer is the team on screen", async () => {
    // The routines are not answered, the pause is made, and the browser goes offline before the pause's answer comes back. The
    // spend and the approvals were read at 14:00 and the pause answers at 14:03: the team on screen is the pause's, so the note says 14:03.
    const getRoutines = vi.fn(() => new Promise<RoutinesView>(() => {}));
    const answer = deferred<Team>();
    const pauseTeam = vi.fn((_input: { tenant: string }) => answer.promise);
    const { rerender } = show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(pauseTeam).toHaveBeenCalledTimes(1));
    rerender({ online: false });
    expect(screen.getByText("Offline. Showing workspaces as of 14:00. Actions are off.")).toBeTruthy();
    vi.setSystemTime(NOW + 3 * 60_000);
    await act(async () => {
      answer.resolve(PAUSED);
    });
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    expect(fact("Team").querySelector(".tag")?.textContent).toBe("Paused");
    expect(screen.getByText("Offline. Showing workspaces as of 14:03. Actions are off.")).toBeTruthy();
  });

  it("gives the time of the pause's answer in the offline note when nothing else was read, and not \"nothing loaded\"", async () => {
    // Nothing at all was read: the pause's answer is the one fact on the page, and the note gives its time and not "nothing loaded".
    const never = new Promise<never>(() => {});
    const answer = deferred<Team>();
    const pauseTeam = vi.fn((_input: { tenant: string }) => answer.promise);
    const { rerender } = show(reads({ pauseTeam, getRoutines: vi.fn(() => never), getModelUsage: vi.fn(() => never), listActions: vi.fn(() => never) }));
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(pauseTeam).toHaveBeenCalledTimes(1));
    rerender({ online: false });
    expect(screen.getByText(NOTHING_LOADED)).toBeTruthy();
    await act(async () => {
      answer.resolve(PAUSED);
    });
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    expect(screen.queryByText(NOTHING_LOADED)).toBeNull();
    expect(screen.getByText("Offline. Showing workspaces as of 14:00. Actions are off.")).toBeTruthy();
  });

  it("does not say that nothing was changed beside a pause that was confirmed, or a team that is found paused", async () => {
    const getModelUsage = vi.fn(async (): Promise<ModelUsage> => {
      throw new ApiError(503, "meter_unavailable");
    });
    show(reads({ ...teamThatPauses(), getModelUsage }));
    expect(await screen.findByText("Couldn't read all of this workspace. Nothing was changed.")).toBeTruthy();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    expect(screen.getByText("Couldn't read all of this workspace.")).toBeTruthy();
    expect(screen.queryByText(/Nothing was changed/)).toBeNull();
    // The way to read again is still there.
    expect(within(screen.getByText("Couldn't read all of this workspace.").closest("[role=status]") as HTMLElement).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("does not say that nothing was changed beside a team that another operator paused", async () => {
    const getModelUsage = vi.fn(async (): Promise<ModelUsage> => {
      throw new ApiError(503, "meter_unavailable");
    });
    show(reads({ getRoutines: vi.fn(async () => routinesView("t1", { team: PAUSED })), getModelUsage }));
    expect(await screen.findByText("This workspace's team is already paused.")).toBeTruthy();
    expect(screen.getByText("Couldn't read all of this workspace.")).toBeTruthy();
    expect(screen.queryByText(/Nothing was changed/)).toBeNull();
  });

  describe("when the team is found paused while the ask is open after a pause whose answer was lost", () => {
    /// The write lands and the answer does not come back; the read that checks is held until the test lets it answer.
    async function lostAnswer() {
      const reread = deferred<RoutinesView>();
      let calls = 0;
      const pauseTeam = vi.fn(async (_input: { tenant: string }): Promise<Team> => {
        throw new ApiError(503, "routines_unavailable");
      });
      const getRoutines = vi.fn(() => (++calls === 1 ? Promise.resolve(routinesView("t1", { team: TEAM_ON })) : reread.promise));
      show(reads({ pauseTeam, getRoutines }));
      await settled();
      const ask = openAsk();
      type(ask, "Owner asked us to stop");
      fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
      await within(ask).findByRole("alert");
      return { ask, found: () => act(async () => reread.resolve(routinesView("t1", { team: PAUSED }))) };
    }

    it("puts focus on the shop's name when the keyboard was in the ask", async () => {
      const { ask, found } = await lostAnswer();
      within(ask).getByRole("button", { name: "Cancel" }).focus();
      expect(ask.contains(document.activeElement)).toBe(true);
      await found();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText("This workspace's team is already paused.")).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Northlight Studio" }));
    });

    it("leaves focus where the operator had moved it, outside the ask", async () => {
      const { found } = await lostAnswer();
      const refresh = screen.getByRole("button", { name: "Refresh" });
      refresh.focus();
      await found();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(refresh);
    });
  });

  it("brings the pause button back when a read after the pause shows the team on again, and not before", async () => {
    let team: Team = TEAM_ON;
    const pauseTeam = vi.fn(async (_input: { tenant: string }) => {
      team = PAUSED;
      return PAUSED;
    });
    const getRoutines = vi.fn(async () => routinesView("t1", { team }));
    show(reads({ pauseTeam, getRoutines }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    fireEvent.click(within(ask).getByRole("button", { name: "Pause" }));
    await screen.findByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.");
    // The read that was on screen said the team was on, and it is older than the pause: it does not take the confirmation away.
    await waitFor(() => expect(getRoutines).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText("Paused", { selector: ".top .tag" })).toBeTruthy());
    expect(screen.getByText("Paused Northlight Studio's team. Nothing new starts until it is resumed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause this workspace's team…" })).toBeNull();

    // The owner resumes the team, and the operator presses Refresh: the confirmation is out of date, and the button is back.
    team = TEAM_ON;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("button", { name: "Pause this workspace's team…" })).toBeTruthy();
    expect(screen.queryByText(/Paused Northlight Studio's team/)).toBeNull();
  });

  it("says a team that is already paused is, offers no pause, and says where to resume it", async () => {
    show(reads({ getRoutines: vi.fn(async () => routinesView("t1", { team: PAUSED })) }));
    await waitFor(() => expect(screen.getByText("This workspace's team is already paused.")).toBeTruthy());
    expect(screen.getByText("To resume, use Resume on the Routines page.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause this workspace's team…" })).toBeNull();
    expect(screen.getByText("Paused", { selector: ".top .tag" })).toBeTruthy();
  });

  it("is switched off while offline, with the reason said to a screen reader", () => {
    show(reads(), { online: false });
    const button = screen.getByRole("button", { name: "Pause this workspace's team…" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(descriptionOf(button)).toBe("Actions are off while you are offline.");
  });

  it("goes off if the browser goes offline with the ask open, however much was typed", async () => {
    const pauseTeam = vi.fn();
    const { rerender } = show(reads({ pauseTeam }));
    await settled();
    const ask = openAsk();
    type(ask, "Owner asked us to stop");
    rerender({ online: false });
    const pause = within(ask).getByRole("button", { name: "Pause" });
    expect(pause.hasAttribute("disabled")).toBe(true);
    expect(descriptionOf(pause)).toBe("Actions are off while you are offline.");
    fireEvent.submit(ask.querySelector("form")!);
    expect(pauseTeam).not.toHaveBeenCalled();
  });
});
