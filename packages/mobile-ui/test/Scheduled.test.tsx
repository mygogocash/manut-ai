// Scheduled (src/controls/ScheduledPage.tsx, item 344a): the routines list, pause and resume, the night reply allowance and Remove,
// each only from a press, and nothing sent by opening, reading or leaving the page. The host's API is a stand-in that records
// every call, so a control that reached for one it should not have would show.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Done, RoutineAsk, RoutineItem, ScheduledApi } from "../src/controls/model";
import { ScheduledPage, whenOf } from "../src/controls/ScheduledPage";
import { controlsWords as w } from "./words";

const brief: RoutineItem = { id: "r1", name: "Morning summary", when: "Every day at 08:00", paused: false, next: "2026-12-06T01:00:00.000Z", night: null, window: null };
const night: RoutineItem = { id: "r2", name: "Night order replies", when: "Every night 21:00 to 08:00", paused: false, next: "2026-12-05T14:00:00.000Z", night: null, window: { from: "21:00", to: "08:00" } };
const books: RoutineItem = { id: "r3", name: "Monthly books", when: "Every Monday at 09:00", paused: true, next: null, night: null, window: null };

const ok = <T,>(value: T): Done<T> => ({ ok: true, value });

function host(routines: RoutineItem[] = [brief, night, books]) {
  const api = {
    list: vi.fn(async () => ok(routines)),
    pause: vi.fn(async (id: string): Promise<Done<RoutineItem>> => ok({ ...routines.find((r) => r.id === id)!, paused: true, next: null })),
    resume: vi.fn(async (id: string): Promise<Done<RoutineItem>> => ok({ ...routines.find((r) => r.id === id)!, paused: false, next: "2026-12-06T01:00:00.000Z" })),
    allow: vi.fn(async (id: string): Promise<Done<RoutineItem>> => ok({ ...routines.find((r) => r.id === id)!, night: { from: "21:00", to: "08:00" } })),
    stop: vi.fn(async (id: string): Promise<Done<RoutineItem>> => ok({ ...routines.find((r) => r.id === id)!, night: null })),
    openRemoval: vi.fn(async (_r: RoutineItem): Promise<Done<RoutineAsk>> => ok({ id: "ask-1", revision: 1 })),
    decideRemoval: vi.fn(async (_a: RoutineAsk, _approve: boolean): Promise<Done<null>> => ok(null)),
    remove: vi.fn(async (id: string, _a: RoutineAsk) => ok(id)),
  } satisfies ScheduledApi;
  return api;
}

async function draw(api: ScheduledApi) {
  const view = render(<ScheduledPage words={w} api={api} />);
  await waitFor(() => expect(screen.queryByText(w.loading)).toBeNull(), { timeout: 3000 });
  return view;
}
const row = (id: string) => document.querySelector<HTMLElement>(`[data-routine="${id}"]`)!;

describe("what it shows", () => {
  it("lists the routines with when they run, and Paused where one is", async () => {
    await draw(host());
    expect(screen.getAllByTestId("routine")).toHaveLength(3);
    expect(within(row("r1")).getByTestId("routine-state").textContent).toMatch(/^Next: /);
    expect(within(row("r3")).getByTestId("routine-state").textContent).toBe("Paused");
    expect(within(row("r3")).getByTestId("routine-pause").textContent).toContain("Resume");
    expect(within(row("r1")).getByTestId("routine-pause").textContent).toContain("Pause");
  });

  it("says nothing is scheduled when the list is empty, and loads nothing but the list", async () => {
    const api = host([]);
    await draw(api);
    expect(screen.getByTestId("scheduled-empty").textContent).toBe(w.scheduledEmpty);
    expect(api.list).toHaveBeenCalledTimes(1);
    for (const m of [api.pause, api.resume, api.allow, api.stop, api.openRemoval, api.decideRemoval, api.remove]) expect(m).not.toHaveBeenCalled();
  });

  it("says it did not load, with a way to try again, when the read is refused", async () => {
    const api = host();
    api.list.mockResolvedValueOnce({ ok: false, code: "network" });
    render(<ScheduledPage words={w} api={api} />);
    expect((await screen.findByRole("alert")).textContent).toBe(w.loadFailed);
    fireEvent.click(screen.getByTestId("scheduled-retry"));
    await waitFor(() => expect(screen.getAllByTestId("routine")).toHaveLength(3));
  });

  it("writes a run's time in the shop's own day", () => {
    expect(whenOf("2026-12-06T01:00:00.000Z")).toBe("6 Dec, 08:00");
    expect(whenOf("not a time")).toBe("not a time");
  });
});

describe("pause and resume", () => {
  it("pauses and resumes the one routine pressed, and shows its new state", async () => {
    const api = host();
    await draw(api);
    fireEvent.click(within(row("r1")).getByTestId("routine-pause"));
    await waitFor(() => expect(within(row("r1")).getByTestId("routine-state").textContent).toBe("Paused"));
    expect(api.pause).toHaveBeenCalledWith("r1");
    fireEvent.click(within(row("r3")).getByTestId("routine-pause"));
    await waitFor(() => expect(within(row("r3")).getByTestId("routine-state").textContent).toMatch(/^Next: /));
    expect(api.resume).toHaveBeenCalledWith("r3");
    expect(api.pause).toHaveBeenCalledTimes(1);
  });

  it("says in words why a change was refused, and leaves the row as it was", async () => {
    const api = host();
    api.pause.mockResolvedValueOnce({ ok: false, code: "owner_only" });
    await draw(api);
    fireEvent.click(within(row("r1")).getByTestId("routine-pause"));
    expect((await within(row("r1")).findByTestId("routine-error")).textContent).toBe(w.ownerOnly);
    expect(within(row("r1")).getByTestId("routine-pause").textContent).toContain("Pause");
  });

  it("says the general words for a refusal it does not know", async () => {
    const api = host();
    api.pause.mockResolvedValueOnce({ ok: false, code: "something_new" });
    await draw(api);
    fireEvent.click(within(row("r1")).getByTestId("routine-pause"));
    expect((await within(row("r1")).findByTestId("routine-error")).textContent).toBe(w.changeFailed);
  });
});

describe("the night reply allowance", () => {
  it("draws the switch only on a routine the owner may allow, or one that already holds one", async () => {
    const held: RoutineItem = { ...night, id: "r4", window: null, night: { from: "21:00", to: "08:00" } };
    await draw(host([brief, night, books, held]));
    expect(within(row("r1")).queryByTestId("routine-night")).toBeNull();
    expect(within(row("r3")).queryByTestId("routine-night")).toBeNull();
    expect(within(row("r2")).getByTestId("routine-night").getAttribute("aria-checked")).toBe("false");
    expect(within(row("r4")).getByTestId("routine-night").getAttribute("aria-checked")).toBe("true");
  });

  it("shows the exact sentence first, and sends nothing until Turn on is pressed", async () => {
    const api = host();
    await draw(api);
    fireEvent.click(within(row("r2")).getByTestId("routine-night"));
    const ask = within(row("r2")).getByTestId("night-ask");
    expect(ask.textContent).toContain("From 21:00 to 08:00");
    expect(api.allow).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByTestId("night-cancel"));
    expect(within(row("r2")).queryByTestId("night-ask")).toBeNull();
    expect(api.allow).not.toHaveBeenCalled();
    fireEvent.click(within(row("r2")).getByTestId("routine-night"));
    fireEvent.click(within(row("r2")).getByTestId("night-yes"));
    await waitFor(() => expect(within(row("r2")).getByTestId("routine-night").getAttribute("aria-checked")).toBe("true"));
    expect(api.allow).toHaveBeenCalledTimes(1);
    expect(api.allow).toHaveBeenCalledWith("r2");
    expect(within(row("r2")).queryByTestId("night-ask")).toBeNull();
  });

  it("closes the old confirmation and reads the routines again when the night window changed", async () => {
    const api = host();
    api.allow.mockResolvedValueOnce({ ok: false, code: "window_changed" });
    await draw(api);
    fireEvent.click(within(row("r2")).getByTestId("routine-night"));
    fireEvent.click(within(row("r2")).getByTestId("night-yes"));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    // The stale confirmation is gone, so pressing Turn on again is not possible without a fresh yes.
    expect(within(row("r2")).queryByTestId("night-ask")).toBeNull();
    expect(api.allow).toHaveBeenCalledTimes(1);
  });

  it("takes the allowance back at once when the switch is turned off", async () => {
    const api = host([{ ...night, night: { from: "21:00", to: "08:00" } }]);
    // As the API answers a revoke: the routine is still one the owner may allow, so its switch stays, off.
    api.stop.mockResolvedValueOnce(ok<RoutineItem>(night));
    await draw(api);
    fireEvent.click(within(row("r2")).getByTestId("routine-night"));
    await waitFor(() => expect(api.stop).toHaveBeenCalledWith("r2"));
    await waitFor(() => expect(within(row("r2")).getByTestId("routine-night").getAttribute("aria-checked")).toBe("false"));
    expect(api.allow).not.toHaveBeenCalled();
  });

  it("puts the API's refusal in words, here a routine that does not reply", async () => {
    const api = host();
    api.allow.mockResolvedValueOnce({ ok: false, code: "not_a_reply_routine" });
    await draw(api);
    fireEvent.click(within(row("r2")).getByTestId("routine-night"));
    fireEvent.click(within(row("r2")).getByTestId("night-yes"));
    expect((await within(row("r2")).findByTestId("routine-error")).textContent).toBe(w.nightNotReply);
    expect(within(row("r2")).getByTestId("routine-night").getAttribute("aria-checked")).toBe("false");
  });
});

describe("Remove", () => {
  const ask = { id: "ask-1", revision: 1 };

  it("opens the ask naming the routine, answers it only from Remove it, and removes with that yes", async () => {
    const api = host();
    await draw(api);
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    // Pressing Remove opens the ask (step 1) and nothing more: nothing is decided or removed yet.
    expect(await within(row("r3")).findByTestId("remove-ask")).toBeTruthy();
    expect(within(row("r3")).getByTestId("remove-ask").textContent).toContain("Monthly books");
    expect(api.openRemoval).toHaveBeenCalledWith(books);
    expect(api.decideRemoval).not.toHaveBeenCalled();
    expect(api.remove).not.toHaveBeenCalled();
    // Keep sends the owner's no and removes nothing.
    fireEvent.click(within(row("r3")).getByTestId("remove-keep"));
    await waitFor(() => expect(api.decideRemoval).toHaveBeenCalledWith(ask, false));
    expect(api.remove).not.toHaveBeenCalled();
    expect(row("r3")).toBeTruthy();
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    fireEvent.click(await within(row("r3")).findByTestId("remove-yes"));
    await waitFor(() => expect(row("r3")).toBeNull());
    expect(api.decideRemoval).toHaveBeenLastCalledWith(ask, true);
    expect(api.remove).toHaveBeenCalledTimes(1);
    expect(api.remove).toHaveBeenCalledWith("r3", ask);
    expect(screen.getAllByTestId("routine")).toHaveLength(2);
  });

  it("removes nothing when the owner's yes is not settled", async () => {
    const api = host();
    api.decideRemoval.mockResolvedValueOnce({ ok: false, code: "approval_expired" });
    await draw(api);
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    fireEvent.click(await within(row("r3")).findByTestId("remove-yes"));
    expect((await within(row("r3")).findByTestId("routine-error")).textContent).toBe(w.changeFailed);
    expect(api.remove).not.toHaveBeenCalled();
    expect(row("r3")).toBeTruthy();
  });

  it("shows no ask, and removes nothing, when the ask cannot be opened", async () => {
    const api = host();
    api.openRemoval.mockResolvedValueOnce({ ok: false, code: "bad_response" });
    await draw(api);
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    await within(row("r3")).findByTestId("routine-error");
    expect(within(row("r3")).queryByTestId("remove-ask")).toBeNull();
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("drops a routine from the list when opening its removal finds it already gone (crfh, CodeRabbit on #616)", async () => {
    const api = host();
    api.openRemoval.mockResolvedValueOnce({ ok: false, code: "not_found" });
    await draw(api);
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    await waitFor(() => expect(row("r3")).toBeNull());
    expect(row("r2")).toBeTruthy();
    expect(api.remove).not.toHaveBeenCalled();
    // The row's own note goes with the row, so the outcome is said once in the polite status line outside the list.
    expect(screen.getByTestId("scheduled-status").textContent).toBe(w.notFound);
  });

  it("moves focus to the next routine before the focused row goes, and to the page when none is left (crfh)", async () => {
    const api = host();
    api.openRemoval.mockResolvedValueOnce({ ok: false, code: "not_found" });
    await draw(api);
    const remove = within(row("r2")).getByTestId("routine-remove");
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => expect(row("r2")).toBeNull());
    expect(document.activeElement).toBe(within(row("r3")).getByTestId("routine-pause"));
  });

  it("keeps the pressed Remove button focusable while its request runs, and disables only the other rows' (crfh, CodeRabbit on #723)", async () => {
    const api = host();
    let settle!: (d: Done<RoutineAsk>) => void;
    api.openRemoval.mockImplementationOnce(() => new Promise<Done<RoutineAsk>>((res) => (settle = res)));
    await draw(api);
    const remove = within(row("r2")).getByTestId("routine-remove");
    remove.focus();
    fireEvent.click(remove);
    // A browser moves focus off a disabled button, so the pressed one must not be disabled while it waits.
    await waitFor(() => expect(remove.getAttribute("aria-busy")).toBe("true"));
    expect((remove as HTMLButtonElement).disabled).toBe(false);
    expect((within(row("r1")).getByTestId("routine-remove") as HTMLButtonElement).disabled).toBe(true);
    settle({ ok: false, code: "not_found" });
    await waitFor(() => expect(row("r2")).toBeNull());
    expect(document.activeElement).toBe(within(row("r3")).getByTestId("routine-pause"));
  });

  it("puts focus on the page when the last routine goes (crfh)", async () => {
    const api = host([books]);
    api.openRemoval.mockResolvedValueOnce({ ok: false, code: "not_found" });
    await draw(api);
    const remove = within(row("r3")).getByTestId("routine-remove");
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => expect(row("r3")).toBeNull());
    expect(document.activeElement).toBe(screen.getByTestId("scheduled"));
  });

  it("drops a routine the shop no longer has, instead of leaving it on the list", async () => {
    const api = host();
    api.remove.mockResolvedValueOnce({ ok: false, code: "not_found" });
    await draw(api);
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    fireEvent.click(await within(row("r3")).findByTestId("remove-yes"));
    await waitFor(() => expect(row("r3")).toBeNull());
  });
});

describe("leaving", () => {
  it("sends nothing when the page is closed with a question open", async () => {
    const api = host();
    const view = await draw(api);
    fireEvent.click(within(row("r2")).getByTestId("routine-night"));
    fireEvent.click(within(row("r3")).getByTestId("routine-remove"));
    await within(row("r3")).findByTestId("remove-ask");
    view.unmount();
    // Opening a removal's ask (step 1) deletes nothing; leaving answers it neither yes nor no and removes nothing.
    expect(api.openRemoval).toHaveBeenCalledTimes(1);
    for (const m of [api.pause, api.resume, api.allow, api.stop, api.decideRemoval, api.remove]) expect(m).not.toHaveBeenCalled();
  });
});
