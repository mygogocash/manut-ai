import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type DeletionView } from "../src/api";
import { DeletePage } from "../src/delete/DeletePage";
import { deferred, renderWithApi, sampleDeletionView, stubApi } from "./helpers";

const TOKEN = "del_abc";
const DECIDED_AT = "2026-11-23T07:05:00Z";

function deleteButton() {
  return screen.getByRole("button", { name: "Delete forever" });
}

function keepButton() {
  return screen.getByRole("button", { name: "Keep it" });
}

/// Types the shop's name in the field the page starts in, which is what turns Delete forever on.
function typeName(name = "Northlight Studio") {
  fireEvent.change(screen.getByLabelText("Type the workspace's name to confirm"), { target: { value: name } });
}

/// Waits for the ask, types the shop's name, and presses Delete forever.
async function deleteForever() {
  await screen.findByLabelText("Type the workspace's name to confirm");
  typeName();
  fireEvent.click(deleteButton());
}

describe("the owner's deletion page", () => {
  it("says what goes and that it can't be undone, and ends in the danger step beside Keep it", async () => {
    const getDeletion = vi.fn(() => Promise.resolve(sampleDeletionView()));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion }));

    const card = await screen.findByRole("article", { name: "Delete everything Manut AI stores for Northlight Studio?" });
    expect(getDeletion).toHaveBeenCalledWith(TOKEN);
    expect(within(card).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Your workspace's details",
      "7 customer messages",
      "6 replies",
      "2 payment records",
      "The connection to your LINE account, so new messages stop arriving at Manut AI",
    ]);
    expect(within(card).getByText("You asked to delete your workspace's data. Nothing is deleted unless you say yes here."))
      .toBeTruthy();
    expect(within(card).getByText("It can't be undone. Your chats in LINE itself are not touched.")).toBeTruthy();
    expect(deleteButton().className).toBe("btn danger solid");
    expect(keepButton().className).toBe("btn ghost");
    expect(within(card).getByText(/^If you do not answer by \d\d:\d\d (today|tomorrow), nothing is deleted\.$/))
      .toBeTruthy();
    // The title is set in a passive effect, which can run just after the content is in the page.
    await waitFor(() => expect(document.title).toBe("Delete your workspace's data"));
  });

  it("names only what the workspace has, one at a time", async () => {
    const view = sampleDeletionView({ goes: { messages: 1, replies: 0, payments: 1, lineConnected: false } });
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion: () => Promise.resolve(view) }));
    const card = await screen.findByRole("article");
    expect(within(card).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Your workspace's details",
      "1 customer message",
      "1 payment record",
    ]);
  });

  it("deletes on yes and says it is done", async () => {
    const decideDeletion = vi.fn(() => Promise.resolve(sampleDeletionView({ state: "deleted", decidedAt: DECIDED_AT })));
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()), decideDeletion }));

    await deleteForever();

    expect(await screen.findByText("Done. Northlight Studio's data is deleted.")).toBeTruthy();
    expect(decideDeletion).toHaveBeenCalledWith(TOKEN, true);
    expect(screen.getByText("Deleted")).toBeTruthy();
    expect(screen.getByText("Answered at 14:05.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("keeps the data on Keep it, which needs no typing", async () => {
    const decideDeletion = vi.fn(() => Promise.resolve(sampleDeletionView({ state: "declined", decidedAt: DECIDED_AT })));
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()), decideDeletion }));

    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));

    expect(await screen.findByText("You kept your data. Nothing was deleted.")).toBeTruthy();
    expect(decideDeletion).toHaveBeenCalledWith(TOKEN, false);
    expect(screen.getByText("Your workspace is still there. You can close this page.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows operator-requested wording when the Manut AI team opened the deletion request", async () => {
    const decideDeletion = vi.fn(() =>
      Promise.resolve(sampleDeletionView({ state: "declined", decidedAt: DECIDED_AT, requestedBy: "operator" })));
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView({ requestedBy: "operator" })), decideDeletion }));

    const card = await screen.findByRole("article");
    expect(within(card).getByText("The Manut AI team asked to delete your workspace's data. Nothing is deleted unless you say yes here."))
      .toBeTruthy();
    fireEvent.click(keepButton());
    expect(await screen.findByText("You kept your data. Nothing was deleted.")).toBeTruthy();
    expect(screen.getByText("The Manut AI team can see your answer.")).toBeTruthy();
  });

  it("lets the first press win: both buttons are off while the answer is on its way", async () => {
    const pending = deferred<DeletionView>();
    const decideDeletion = vi.fn(() => pending.promise);
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()), decideDeletion }));

    await screen.findByLabelText("Type the workspace's name to confirm");
    typeName();
    const remove = deleteButton();
    const keep = keepButton();
    fireEvent.click(remove);
    fireEvent.click(remove);
    fireEvent.click(keep);

    expect(decideDeletion).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole("button", { name: "Deleting" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(true);
    expect(keep.hasAttribute("disabled")).toBe(true);
    // The field stays where the focus is but takes no more typing.
    expect((screen.getByLabelText("Type the workspace's name to confirm") as HTMLInputElement).readOnly).toBe(true);

    await act(async () => pending.resolve(sampleDeletionView({ state: "deleted", decidedAt: DECIDED_AT })));
    expect(screen.getByText("Done. Northlight Studio's data is deleted.")).toBeTruthy();
  });

  it("reads the request again every 2 seconds while it is being deleted, and stops once it is", async () => {
    vi.useFakeTimers();
    const reads = [sampleDeletionView(), sampleDeletionView({ state: "deleting", decidedAt: DECIDED_AT }),
      sampleDeletionView({ state: "deleted", decidedAt: DECIDED_AT })];
    let read = 0;
    const getDeletion = vi.fn(() => Promise.resolve(reads[Math.min(read++, 2)]!));
    const decideDeletion = vi.fn(() => Promise.resolve(sampleDeletionView({ state: "deleting", decidedAt: DECIDED_AT })));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await flush(0);
    typeName();
    fireEvent.click(deleteButton());
    await flush(0);
    expect(screen.getByRole("heading", { name: "Deleting Northlight Studio's data…" })).toBeTruthy();
    expect(screen.getByText("You said yes. Manut AI finishes it even if you close this page.")).toBeTruthy();
    expect(getDeletion).toHaveBeenCalledTimes(1);

    await flush(1999);
    expect(getDeletion).toHaveBeenCalledTimes(1);
    await flush(1);
    expect(getDeletion).toHaveBeenCalledTimes(2);
    await flush(2000);
    expect(getDeletion).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Done. Northlight Studio's data is deleted.")).toBeTruthy();

    await flush(10000);
    expect(getDeletion).toHaveBeenCalledTimes(3);
  });

  it("stops reading a deletion that does not finish, which Manut AI then finishes", async () => {
    vi.useFakeTimers();
    const getDeletion = vi.fn(() => Promise.resolve(sampleDeletionView({ state: "deleting", decidedAt: DECIDED_AT })));
    renderWithApi(<DeletePage token={TOKEN} pollMs={2000} maxPolls={3} />, stubApi({ getDeletion }));
    const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await flush(0);
    expect(screen.getByRole("heading", { name: "Deleting Northlight Studio's data…" })).toBeTruthy();
    // One interval at a time, so each read's answer renders before the next is due.
    for (let step = 0; step < 10; step++) await flush(2000);
    expect(getDeletion).toHaveBeenCalledTimes(4);
    expect(screen.getByText("You said yes. Manut AI finishes it even if you close this page.")).toBeTruthy();
  });

  it("shows what happened when someone answered first", async () => {
    const decided = sampleDeletionView({ state: "declined", decidedAt: "2026-11-23T12:42:00Z" });
    const decideDeletion = vi.fn(() =>
      Promise.reject(new ApiError(409, "already_decided", undefined, { deletionView: decided })));
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()), decideDeletion }));

    await deleteForever();

    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("This request was already answered at 19:42, so your answer was not used.");
    expect(screen.getByRole("heading", { name: "You kept your data. Nothing was deleted." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Delete forever" })).toBeNull();
  });

  it.each([
    ["deleted", "Done. Northlight Studio's data is deleted."],
    ["declined", "You kept your data. Nothing was deleted."],
    ["expired", "Nobody answered in 1 hour, so nothing was deleted."],
    ["deleting", "Deleting Northlight Studio's data…"],
  ] as const)("opens straight to the outcome of a request that is %s", async (state, text) => {
    vi.useFakeTimers();
    const view = sampleDeletionView({ state, ...(state === "expired" ? {} : { decidedAt: DECIDED_AT }) });
    renderWithApi(<DeletePage token={TOKEN} maxPolls={0} />, stubApi({ getDeletion: () => Promise.resolve(view) }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("heading", { name: text })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("Type the workspace's name to confirm")).toBeNull();
    if (state === "expired") {
      expect(screen.getByText("To delete your data, request a new link in Settings or ask the Manut AI team.")).toBeTruthy();
    }
  });

  it("shows neutral unattributed wording when requestedBy and lifetimeHours are omitted on an active or expired view", async () => {
    const { requestedBy: _r, lifetimeHours: _l, ...unattributed } = sampleDeletionView();
    const { unmount } = renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(unattributed) }));
    const card = await screen.findByRole("article");
    expect(within(card).getByText("A deletion of your workspace's data was requested. Nothing is deleted unless you say yes here."))
      .toBeTruthy();
    expect(card.textContent).not.toContain("You asked");
    expect(card.textContent).not.toContain("The Manut AI team asked");
    unmount();

    renderWithApi(<DeletePage token={TOKEN} maxPolls={0} />,
      stubApi({ getDeletion: () => Promise.resolve({ ...unattributed, state: "expired" }) }));
    expect(await screen.findByRole("heading", { name: "Nobody answered in time, so nothing was deleted." })).toBeTruthy();
    expect(screen.getByText("To delete your data, request a new link in Settings or ask the Manut AI team.")).toBeTruthy();
  });

  it("says 24 hours and names the Manut AI team for an expired operator-requested deletion", async () => {
    renderWithApi(<DeletePage token={TOKEN} maxPolls={0} />,
      stubApi({
        getDeletion: () => Promise.resolve(sampleDeletionView({ state: "expired", requestedBy: "operator", lifetimeHours: 24 })),
      }));
    expect(await screen.findByRole("heading", { name: "Nobody answered in 24 hours, so nothing was deleted." })).toBeTruthy();
    expect(screen.getByText("To delete your data, ask the Manut AI team for a new link.")).toBeTruthy();
  });

  it("says 24 hours and keeps the Manut AI team fallback for an expired 24-hour owner-requested deletion", async () => {
    renderWithApi(<DeletePage token={TOKEN} maxPolls={0} />,
      stubApi({
        getDeletion: () => Promise.resolve(sampleDeletionView({ state: "expired", requestedBy: "owner", lifetimeHours: 24 })),
      }));
    expect(await screen.findByRole("heading", { name: "Nobody answered in 24 hours, so nothing was deleted." })).toBeTruthy();
    expect(screen.getByText("To delete your data, request a new link in Settings or ask the Manut AI team.")).toBeTruthy();
  });

  it("explains an expired owner-requested 1-hour link (1 hour, Settings or Manut AI team)", async () => {
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({
        getDeletion: () => Promise.reject(new ApiError(410, "link_expired", undefined,
          { deletionRequestedBy: "owner", deletionLifetimeHours: 1 })),
      }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText(/Links for deletes last 1 hour, and this one has run out\. If you answered before then/))
      .toBeTruthy();
    expect(screen.getByText(/request a new link in Settings or ask the Manut AI team\./)).toBeTruthy();
  });

  it("explains an expired owner-requested 24-hour link (24 hours, Settings or Manut AI team)", async () => {
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({
        getDeletion: () => Promise.reject(new ApiError(410, "link_expired", undefined,
          { deletionRequestedBy: "owner", deletionLifetimeHours: 24 })),
      }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText(/This deletion link lasted 24 hours, and it has run out\./)).toBeTruthy();
    expect(screen.getByText(/request a new link in Settings or ask the Manut AI team\./)).toBeTruthy();
    expect(screen.queryByText(/1 hour/)).toBeNull();
  });

  it("keeps the Manut AI team fallback without inventing a duration for an owner-requested 410 with unknown lifetime", async () => {
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({
        getDeletion: () => Promise.reject(new ApiError(410, "link_expired", undefined, { deletionRequestedBy: "owner" })),
      }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    const body = screen.getByText(/This link has run out\. If you answered before then/);
    expect(body.textContent).toContain("request a new link in Settings or ask the Manut AI team.");
    expect(body.textContent).not.toMatch(/1 hour|24 hours/);
  });

  it("explains an expired operator-requested link (24 hours, ask the Manut AI team)", async () => {
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({
        getDeletion: () => Promise.reject(new ApiError(410, "link_expired", undefined,
          { deletionRequestedBy: "operator", deletionLifetimeHours: 24 })),
      }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText(/Links from the Manut AI team work for 24 hours, and this one has run out\./)).toBeTruthy();
    expect(screen.getByText(/ask the Manut AI team for a new link\./)).toBeTruthy();
  });

  it("falls back to neutral expired-link copy when a 410 omits who requested it", async () => {
    const { unmount } = renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.reject(new ApiError(410, "link_expired")) }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    const body = screen.getByText(/This link has run out\. If you answered before then/);
    expect(body.textContent).not.toMatch(/1 hour|24 hours/);
    unmount();

    // A superseded legacy 24-hour confirmation carries lifetimeHours: 24 with no requester.
    const { unmount: unmount24 } = renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({
        getDeletion: () => Promise.reject(new ApiError(410, "link_expired", undefined, { deletionLifetimeHours: 24 })),
      }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText(/This deletion link lasted 24 hours, and it has run out\./)).toBeTruthy();
    expect(screen.getByText(/request a new link in Settings or ask the Manut AI team\./)).toBeTruthy();
    unmount24();

    // A 1-hour lifetime without requester still reports 1 hour and keeps both replacement routes.
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({
        getDeletion: () => Promise.reject(new ApiError(410, "link_expired", undefined, { deletionLifetimeHours: 1 })),
      }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText(/Links for deletes last 1 hour, and this one has run out\./)).toBeTruthy();
    expect(screen.getByText(/request a new link in Settings or ask the Manut AI team\./)).toBeTruthy();
  });

  it("keeps the loaded requester and lifetime wording when a decision fails with 410 link_expired", async () => {
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({
      getDeletion: () => Promise.resolve(sampleDeletionView({ requestedBy: "owner", lifetimeHours: 24 })),
      decideDeletion: () => Promise.reject(new ApiError(410, "link_expired")),
    }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    expect(screen.getByText(/This deletion link lasted 24 hours/)).toBeTruthy();
    expect(screen.getByText(/request a new link in Settings or ask the Manut AI team\./)).toBeTruthy();
  });

  it("explains a link that does not work without assuming it came from LINE", async () => {
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.reject(new ApiError(404, "link_invalid")) }));
    expect(await screen.findByRole("heading", { name: "This link does not work" })).toBeTruthy();
    expect(screen.getByText(/Open it again from the email or message it came in\. Nothing was deleted from it\./)).toBeTruthy();
    expect(screen.queryByText(/LINE/)).toBeNull();
  });

  it("offers Try again when the request cannot be loaded", async () => {
    const getDeletion = vi
      .fn<() => Promise<DeletionView>>()
      .mockRejectedValueOnce(new ApiError(0, "network"))
      .mockResolvedValue(sampleDeletionView());
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion }));
    expect(await screen.findByRole("heading", { name: "Could not load this request" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Delete forever" })).toBeTruthy();
  });

  it("checks where things stand when an answer is lost, then lets the owner try again", async () => {
    const getDeletion = vi.fn(() => Promise.resolve(sampleDeletionView()));
    const decideDeletion = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    await deleteForever();

    const alert = await screen.findByRole("alert");
    // The request still waits, but the answer may be on its way, the line stays on screen after the deletion runs, and a
    // deletion cannot be undone: the page says only that the answer could not be confirmed, never that the data was not
    // deleted, not even "not yet".
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(alert.textContent).not.toMatch(/nothing|yet|deleted|removed/i);
    expect(getDeletion).toHaveBeenCalledTimes(2);
    // The name is still typed, so Delete forever is on again for the next press.
    expect(deleteButton().hasAttribute("disabled")).toBe(false);
  });

  it("tells a Keep it that was lost the same, that the answer could not be confirmed, and nothing about what was removed", async () => {
    const getDeletion = vi.fn(() => Promise.resolve(sampleDeletionView()));
    const decideDeletion = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    await screen.findByLabelText("Type the workspace's name to confirm");
    fireEvent.click(keepButton());

    const alert = await screen.findByRole("alert");
    // The same line as a lost Delete forever, because a lost Keep it cannot promise that nothing was removed either: an
    // earlier Delete forever that was lost may still run, and the first valid decision wins.
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(alert.textContent).not.toMatch(/nothing|yet|deleted|removed/i);
    expect(decideDeletion).toHaveBeenCalledWith(TOKEN, false);
    expect(keepButton().hasAttribute("disabled")).toBe(false);
  });

  it("never says nothing was removed after a Keep it that follows a lost Delete forever", async () => {
    const getDeletion = vi.fn(() => Promise.resolve(sampleDeletionView()));
    const decideDeletion = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    await deleteForever();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Couldn't confirm your answer. Try again."));

    // The owner gives up on Delete forever and presses Keep it. The deletion may still reach Manut AI after this Keep it
    // fails too, and it cannot be undone, so the page has no right to say that nothing was removed.
    fireEvent.click(keepButton());
    await waitFor(() => expect(decideDeletion).toHaveBeenCalledTimes(2));
    expect(decideDeletion).toHaveBeenNthCalledWith(1, TOKEN, true);
    expect(decideDeletion).toHaveBeenNthCalledWith(2, TOKEN, false);
    await waitFor(() => expect(getDeletion).toHaveBeenCalledTimes(3));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(screen.queryByText(/nothing was (removed|deleted)/i)).toBeNull();
  });

  it("shows the outcome when a lost answer did land", async () => {
    const getDeletion = vi
      .fn<() => Promise<DeletionView>>()
      .mockResolvedValueOnce(sampleDeletionView())
      .mockResolvedValue(sampleDeletionView({ state: "deleted", decidedAt: DECIDED_AT }));
    const decideDeletion = vi.fn(() => Promise.reject(new ApiError(503, "unavailable")));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    await deleteForever();
    expect(await screen.findByText("Done. Northlight Studio's data is deleted.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when Manut AI cannot be reached to check an answer", async () => {
    const getDeletion = vi
      .fn<() => Promise<DeletionView>>()
      .mockResolvedValueOnce(sampleDeletionView())
      .mockRejectedValue(new ApiError(0, "network"));
    const decideDeletion = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    await deleteForever();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "We could not reach Manut AI to check your answer. Try again.");
  });

  it("moves to the expired or broken link notice when the answer says so", async () => {
    for (const [error, heading] of [
      [new ApiError(410, "link_expired"), "This link has expired"],
      [new ApiError(404, "link_invalid"), "This link does not work"],
    ] as const) {
      const { unmount } = renderWithApi(<DeletePage token={TOKEN} />, stubApi({
        getDeletion: () => Promise.resolve(sampleDeletionView()),
        decideDeletion: () => Promise.reject(error),
      }));
      fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
      expect(await screen.findByRole("heading", { name: heading })).toBeTruthy();
      unmount();
    }
  });

  it("says when it is practice", async () => {
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()) }),
      "fake");
    expect(await screen.findByText("Practice mode. This page uses sample data and deletes nothing real.")).toBeTruthy();
  });
});

/// Item 331: Delete forever turns on only once the shop's name is typed, as the flow draws it. The gate sits in front of the
/// one call the page already made; it never sends the name anywhere.
describe("the deletion page's typed name", () => {
  async function ask(overrides: Partial<DeletionView> = {}) {
    const decideDeletion = vi.fn(() => Promise.resolve(sampleDeletionView({ state: "deleted", decidedAt: DECIDED_AT })));
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView(overrides)), decideDeletion }));
    const field = (await screen.findByLabelText("Type the workspace's name to confirm")) as HTMLInputElement;
    return { field, decideDeletion };
  }

  it("starts the focus in the name field, with Delete forever off and saying why", async () => {
    const { field } = await ask();
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("autocapitalize")).toBe("none");
    expect(field.getAttribute("autocomplete")).toBe("off");
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(true);
    const why = screen.getByText("Type the workspace's name to enable");
    // The field and the disabled button both point at the same words.
    expect(field.getAttribute("aria-describedby")).toBe(why.id);
    expect(deleteButton().getAttribute("aria-describedby")).toBe(why.id);
    // Keep it is never held back.
    expect((keepButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("turns Delete forever on at an exact match, and off again when the match is lost", async () => {
    const { field } = await ask();
    typeName("Northlight Studi");
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(true);
    typeName("Northlight Studio");
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("The name matches. Delete forever is on.")).toBeTruthy();
    expect(screen.queryByText("Type the workspace's name to enable")).toBeNull();
    typeName("Northlight Studios");
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Type the workspace's name to enable")).toBeTruthy();
    expect(field.value).toBe("Northlight Studios");
  });

  it("ignores spaces at the ends of what was typed, and nothing else", async () => {
    await ask();
    for (const [typed, on] of [
      ["  Northlight Studio  ", true],
      ["\tNorthlight Studio\n", true],
      ["northlight studio", false],
      ["NORTHLIGHT STUDIO", false],
      ["Northlight  Studio", false],
      ["northlight", false],
      ["Northlight Studio.", false],
      ["", false],
    ] as const) {
      typeName(typed);
      expect((deleteButton() as HTMLButtonElement).disabled, JSON.stringify(typed)).toBe(!on);
    }
  });

  it("takes a Thai name typed with the marks in either composition", async () => {
    // The same name two ways: precomposed or decomposed, which a keyboard and a database may each write.
    const name = "ร้านกาแฟ café";
    await ask({ shopName: name.normalize("NFC") });
    typeName(name.normalize("NFD"));
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(false);
    typeName("ร้านกาแฟ cafe");
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends the same one answer as before, and never the typed name", async () => {
    const { decideDeletion } = await ask();
    typeName();
    fireEvent.click(deleteButton());
    await screen.findByText("Done. Northlight Studio's data is deleted.");
    expect(decideDeletion).toHaveBeenCalledTimes(1);
    expect(decideDeletion).toHaveBeenCalledWith(TOKEN, true);
  });

  it("does nothing on a press of the off button, and nothing on Enter in the field", async () => {
    const { field, decideDeletion } = await ask();
    fireEvent.click(deleteButton());
    expect(decideDeletion).not.toHaveBeenCalled();
    typeName();
    fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
    fireEvent.keyUp(field, { key: "Enter", code: "Enter" });
    expect(decideDeletion).not.toHaveBeenCalled();
    // The field is not a form, so Enter submits nothing: the press on the button is the only answer.
    expect(field.closest("form")).toBeNull();
  });

  it("lets Keep it answer with nothing typed", async () => {
    const { decideDeletion } = await ask();
    fireEvent.click(keepButton());
    await waitFor(() => expect(decideDeletion).toHaveBeenCalledWith(TOKEN, false));
  });

  it("opens the gate for a shop with no name to type", async () => {
    await ask({ shopName: "   " });
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the deletion page, offline", () => {
  afterEach(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });

  function setOnline(online: boolean) {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
    act(() => void window.dispatchEvent(new Event(online ? "online" : "offline")));
  }

  it("switches both answers off while the phone is offline, says why, and switches them on again", async () => {
    const decideDeletion = vi.fn(() => Promise.resolve(sampleDeletionView({ state: "deleted", decidedAt: DECIDED_AT })));
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()), decideDeletion }));
    await screen.findByLabelText("Type the workspace's name to confirm");
    typeName();
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(false);

    setOnline(false);
    const note = screen.getByText("You're offline. Connect to answer.");
    expect(note.closest("[role=status]")).not.toBeNull();
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(true);
    expect((keepButton() as HTMLButtonElement).disabled).toBe(true);
    // Even with the name typed, the reason a disabled Delete forever gives is the connection.
    expect(deleteButton().getAttribute("aria-describedby")).toBe(note.closest("[role=status]")!.id);
    fireEvent.click(deleteButton());
    expect(decideDeletion).not.toHaveBeenCalled();

    setOnline(true);
    expect(screen.queryByText("You're offline. Connect to answer.")).toBeNull();
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(false);
    expect((keepButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens offline with the answers already off", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()) }));
    await screen.findByLabelText("Type the workspace's name to confirm");
    expect(screen.getByText("You're offline. Connect to answer.")).toBeTruthy();
    expect((keepButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("never says that nothing was deleted when it cannot tell whether an answer landed", async () => {
    // Delete forever went out and no answer came back, and the page cannot read the request either: the shop's data may be
    // going. The offline note then says only that the phone is offline, as it does for a page that never sent anything, and
    // the alert says that the page could not check. Nowhere on the card is there a line that says nothing was removed.
    const getDeletion = vi
      .fn<() => Promise<DeletionView>>()
      .mockResolvedValueOnce(sampleDeletionView())
      .mockRejectedValue(new ApiError(0, "network"));
    const decideDeletion = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion, decideDeletion }));
    await deleteForever();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("We could not reach Manut AI to check your answer. Try again.");

    setOnline(false);
    const note = screen.getByText("You're offline. Connect to answer.");
    for (const claim of [alert, note]) expect(claim.textContent).not.toMatch(/nothing/i);
    expect((deleteButton() as HTMLButtonElement).disabled).toBe(true);
    expect((keepButton() as HTMLButtonElement).disabled).toBe(true);
    expect(decideDeletion).toHaveBeenCalledTimes(1);
  });
});

/// Item 331, docs/design/redesign/flows/weblinks.md: one card with one heading for every state, and a tab title for each.
describe("the deletion page as single cards", () => {
  async function expectOneCard(heading: string, tabTitle = heading) {
    expect(document.querySelectorAll("article")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 }).map((element) => element.textContent)).toEqual([heading]);
    const card = screen.getByRole("article", { name: heading });
    expect(card.querySelector("svg")).not.toBeNull();
    expect(card.textContent).toContain("Manut AI");
    await waitFor(() => expect(document.title).toBe(tabTitle));
  }

  it("shows the loading card in the card's shape, and the ask in one card with its tab", async () => {
    const pending = deferred<DeletionView>();
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion: () => pending.promise }));
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading the request")).toBeTruthy();
    await act(async () => pending.resolve(sampleDeletionView()));
    await expectOneCard("Delete everything Manut AI stores for Northlight Studio?", "Delete your workspace's data");
  });

  const endings: [Partial<DeletionView>, string][] = [
    [{ state: "deleted", decidedAt: DECIDED_AT }, "Done. Northlight Studio's data is deleted."],
    [{ state: "declined", decidedAt: DECIDED_AT }, "You kept your data. Nothing was deleted."],
    [{ state: "expired" }, "Nobody answered in 1 hour, so nothing was deleted."],
    [{ state: "deleting", decidedAt: DECIDED_AT }, "Deleting Northlight Studio's data…"],
  ];
  for (const [overrides, heading] of endings) {
    it(`gives a request that is ${overrides.state} one card and a tab title of its own`, async () => {
      renderWithApi(<DeletePage token={TOKEN} maxPolls={0} />,
        stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView(overrides)) }));
      await screen.findByRole("heading", { name: heading });
      await expectOneCard(heading);
    });
  }

  it("turns a ring while the deletion is under way, and not once it is done", async () => {
    renderWithApi(<DeletePage token={TOKEN} maxPolls={0} />,
      stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView({ state: "deleting", decidedAt: DECIDED_AT })) }));
    await screen.findByRole("heading", { name: "Deleting Northlight Studio's data…" });
    expect(document.querySelector(".lc-ring")).not.toBeNull();
  });

  for (const [error, heading] of [
    [new ApiError(410, "link_expired"), "This link has expired"],
    [new ApiError(404, "link_invalid"), "This link does not work"],
    [new ApiError(0, "network"), "Could not load this request"],
  ] as const) {
    it(`gives "${heading}" one card and a tab title of its own`, async () => {
      renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion: () => Promise.reject(error) }));
      await screen.findByRole("heading", { name: heading });
      await expectOneCard(heading);
    });
  }

  it("focuses Try again when the request cannot be loaded, the one thing to do", async () => {
    renderWithApi(<DeletePage token={TOKEN} />,
      stubApi({ getDeletion: () => Promise.reject(new ApiError(0, "network")) }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(retry);
  });

  it("is the page's language, and reads the practice banner as a note", async () => {
    document.documentElement.lang = "en";
    renderWithApi(<DeletePage token={TOKEN} />, stubApi({ getDeletion: () => Promise.resolve(sampleDeletionView()) }), "fake");
    await screen.findByRole("article");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("note").textContent).toBe("Practice mode. This page uses sample data and deletes nothing real.");
  });
});
