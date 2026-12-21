import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ApprovalView, type PilotApi } from "../src/api";
import { ApprovePage } from "../src/approve/ApprovePage";
import { deferred, renderWithApi, sampleView, stubApi } from "./helpers";

const TOKEN = "tok_abc";

function approveButton() {
  return screen.getByRole("button", { name: "Approve" });
}

function noButton() {
  return screen.getByRole("button", { name: "Not now" });
}

describe("the owner's page", () => {
  it("shows who is asking, the customer's message, the exact reply, Approve and No", async () => {
    const view = sampleView();
    const getApproval = vi.fn(() => Promise.resolve(view));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval }));

    expect(await screen.findByText("Nam, customer messages")).toBeTruthy();
    expect(getApproval).toHaveBeenCalledWith(TOKEN);
    expect(screen.getByText("Sends a reply to Ploy on LINE. It can't be unsent.")).toBeTruthy();
    expect(screen.getByText("Ploy wrote")).toBeTruthy();
    expect(screen.getByText(view.customerMessage).getAttribute("lang")).toBe("th");
    expect(screen.getByTestId("reply-text").textContent).toBe(view.replyText);
    expect(approveButton().hasAttribute("disabled")).toBe(false);
    expect(noButton().hasAttribute("disabled")).toBe(false);
    expect(screen.getByText(/^If nobody answers by \d\d:\d\d (today|tomorrow), nothing is sent\.$/)).toBeTruthy();
  });

  it("asks for consent once before approving, then records it and sends", async () => {
    const decide = vi.fn(() => Promise.resolve(sampleView({ state: "dispatching", decidedAt: new Date().toISOString() })));
    const giveConsent = vi.fn(() => Promise.resolve(sampleView({ needsConsent: false })));
    const getApproval = vi.fn(() => Promise.resolve(sampleView({ needsConsent: true })));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, giveConsent, decide }));

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(screen.getByRole("heading", { name: "Allow Manut AI to send messages for Northlight Studio on LINE" })).toBeTruthy();
    expect(screen.getByText(/needs your permission to send messages from your LINE account/)).toBeTruthy();
    expect(giveConsent).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Allow and send this reply" }));
    expect(await screen.findByText("Approved. Sending the reply to Ploy.")).toBeTruthy();
    expect(giveConsent).toHaveBeenCalledWith(TOKEN);
    expect(decide).toHaveBeenCalledWith(TOKEN, true);
    expect(giveConsent.mock.invocationCallOrder[0]!).toBeLessThan(decide.mock.invocationCallOrder[0]!);
  });

  it("goes back to the request, with nothing sent, when the owner picks Not now", async () => {
    const giveConsent = vi.fn();
    const decide = vi.fn();
    renderWithApi(
      <ApprovePage token={TOKEN} />,
      stubApi({ getApproval: () => Promise.resolve(sampleView({ needsConsent: true })), giveConsent, decide }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(approveButton()).toBeTruthy();
    expect(giveConsent).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });

  it("lets the first press win: both buttons are off while the answer is on its way", async () => {
    const pending = deferred<ApprovalView>();
    const decide = vi.fn(() => pending.promise);
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));

    const approve = await screen.findByRole("button", { name: "Approve" });
    const no = noButton();
    fireEvent.click(approve);
    fireEvent.click(approve);
    fireEvent.click(no);

    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledWith(TOKEN, true);
    const busy = screen.getByRole("button", { name: "Approving" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect(busy.hasAttribute("disabled")).toBe(true);
    expect(no.hasAttribute("disabled")).toBe(true);

    await act(async () => pending.resolve(sampleView({ state: "dispatching" })));
    expect(screen.getByText("Approved. Sending the reply to Ploy.")).toBeTruthy();
    expect(decide).toHaveBeenCalledTimes(1);
  });

  it("polls every 2 seconds while sending and stops once the reply is sent", async () => {
    vi.useFakeTimers();
    const decidedAt = "2026-11-23T07:05:00Z";
    const reads = [
      sampleView(),
      sampleView({ state: "dispatching", decidedAt }),
      sampleView({ state: "confirmed", decidedAt }),
    ];
    let read = 0;
    const getApproval = vi.fn(() => Promise.resolve(reads[Math.min(read++, 2)]!));
    const decide = vi.fn(() => Promise.resolve(sampleView({ state: "dispatching", decidedAt })));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, decide }));
    const flush = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await flush(0);
    fireEvent.click(approveButton());
    await flush(0);
    expect(screen.getByText("Approved. Sending the reply to Ploy.")).toBeTruthy();
    expect(getApproval).toHaveBeenCalledTimes(1);

    await flush(1999);
    expect(getApproval).toHaveBeenCalledTimes(1);
    await flush(1);
    expect(getApproval).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Sending")).toBeTruthy();

    await flush(2000);
    expect(getApproval).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Approved. Nam sent the reply to Ploy.")).toBeTruthy();
    expect(screen.getByText("Answered at 14:05.")).toBeTruthy();

    await flush(10000);
    expect(getApproval).toHaveBeenCalledTimes(3);
  });

  it("says plainly when the send failed", async () => {
    let reads = 0;
    const getApproval = vi.fn(() => Promise.resolve(sampleView({ state: reads++ === 0 ? "proposed" : "failed" })));
    renderWithApi(
      <ApprovePage token={TOKEN} pollMs={1} />,
      stubApi({ getApproval, decide: () => Promise.resolve(sampleView({ state: "dispatching" })) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    // The failure is the card's one heading, with the red status word beside the brand.
    expect(await screen.findByRole("heading", {
      name: "You approved, but LINE did not accept the reply. Nothing was sent to Ploy.",
    })).toBeTruthy();
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("Nam can see that it failed.")).toBeTruthy();
  });

  it("warns not to send again when nobody can tell whether it was sent", async () => {
    let reads = 0;
    const getApproval = vi.fn(() => Promise.resolve(sampleView({ state: reads++ === 0 ? "proposed" : "unknown" })));
    renderWithApi(
      <ApprovePage token={TOKEN} pollMs={1} />,
      stubApi({ getApproval, decide: () => Promise.resolve(sampleView({ state: "dispatching" })) }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("heading", { name: "We are not sure it was sent. Do not send it again; we will check." }))
      .toBeTruthy();
    expect(screen.getByText("Not sure")).toBeTruthy();
    // The reply is kept on the card, so the owner can see exactly what may have gone.
    expect(screen.getByTestId("reply-text").textContent).toBe(sampleView().replyText);
  });

  it("shows a declined request with nothing sent", async () => {
    const decide = vi.fn(() => Promise.resolve(sampleView({ state: "rejected", decidedAt: "2026-11-23T07:05:00Z" })));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView({ needsConsent: true })), decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(await screen.findByText("You said no. Nothing was sent to Ploy.")).toBeTruthy();
    expect(decide).toHaveBeenCalledWith(TOKEN, false);
    expect(screen.getByText("Declined")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows what happened when someone else answered first", async () => {
    const decided = sampleView({ state: "confirmed", decidedAt: "2026-11-23T12:42:00Z" });
    const decide = vi.fn(() => Promise.reject(new ApiError(409, "already_decided", decided)));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(
      "This request was already answered at 19:42, so your answer was not used. Nothing was sent twice.",
    );
    expect(screen.getByText("Approved. Nam sent the reply to Ploy.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("opens on a request its member's removal ended, says nothing was sent, and offers nothing to press (item 373)", async () => {
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView({ state: "withdrawn" })) }));
    expect(await screen.findByText("Nam was removed from the team, so this request ended. Nothing was sent to Ploy.")).toBeTruthy();
    expect(screen.getByText("Ended")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
    // Nothing was pressed, so the focus stays where the page left it.
    expect(document.activeElement).toBe(document.body);
  });

  it("reads the ended request's status line first when a press finds its member was removed, never an answer someone gave", async () => {
    const decide = vi.fn(() => Promise.reject(new ApiError(409, "withdrawn", sampleView({ state: "withdrawn" }))));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    const heading = await screen.findByRole("heading",
      { name: "Nam was removed from the team, so this request ended. Nothing was sent to Ploy." });
    expect(decide).toHaveBeenCalledTimes(1);
    // The pressed button is gone, and the focus is on the ended card's heading, so a screen reader reads why it ended first.
    expect(document.activeElement).toBe(heading);
    // The one polite line says only that the press changed nothing: nobody answered it.
    expect(screen.getByRole("status").textContent).toBe("This request had already ended, so your answer was not used.");
    expect(screen.queryByText(/already answered/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("moves the focus to the ended card's heading when a press that failed finds its member was removed", async () => {
    let reads = 0;
    const getApproval = vi.fn(() => Promise.resolve(sampleView(reads++ === 0 ? {} : { state: "withdrawn" })));
    const decide = vi.fn(() => Promise.reject(new ApiError(503, "decision_unavailable")));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    const heading = await screen.findByRole("heading",
      { name: "Nam was removed from the team, so this request ended. Nothing was sent to Ploy." });
    expect(getApproval).toHaveBeenCalledTimes(2);
    // The pressed button is gone, and the focus is on the heading that says why the request ended, never on the page.
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole("status").textContent).toBe("This request had already ended, so your answer was not used.");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("names the helper who answered first, instead of a second Approve button", async () => {
    const decided = sampleView({ state: "confirmed", decidedAt: "2026-11-23T12:42:00Z", decidedByHelper: "Mint" });
    const decide = vi.fn(() => Promise.reject(new ApiError(409, "already_decided", decided)));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("Mint approved this at 19:42, so your answer was not used. Nothing was sent twice.");
    expect(screen.getByText("Approved by Mint at 19:42.")).toBeTruthy();
    expect(screen.queryByText("Answered at 19:42.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("says which helper approved, while the reply is sending and once it is sent", async () => {
    let reads = 0;
    const getApproval = vi.fn(() =>
      Promise.resolve(
        sampleView({ state: reads++ === 0 ? "dispatching" : "confirmed", decidedAt: "2026-11-23T12:42:00Z", decidedByHelper: "Mint" }),
      ),
    );
    renderWithApi(<ApprovePage token={TOKEN} pollMs={1} />, stubApi({ getApproval }));
    expect(await screen.findByText("Approved. Sending the reply to Ploy.")).toBeTruthy();
    expect(screen.getByText("Approved by Mint at 19:42.")).toBeTruthy();
    expect(await screen.findByText("Approved. Nam sent the reply to Ploy.")).toBeTruthy();
    expect(screen.getByText("Approved by Mint at 19:42.")).toBeTruthy();
  });

  it("says which helper said no, without telling the owner it was their answer", async () => {
    renderWithApi(
      <ApprovePage token={TOKEN} />,
      stubApi({
        getApproval: () =>
          Promise.resolve(sampleView({ state: "rejected", decidedAt: "2026-11-23T12:42:00Z", decidedByHelper: "Beam" })),
      }),
    );
    expect(await screen.findByText("Beam said no. Nothing was sent to Ploy.")).toBeTruthy();
    expect(screen.getByText("Declined by Beam at 19:42.")).toBeTruthy();
    expect(screen.queryByText("You said no. Nothing was sent to Ploy.")).toBeNull();
    expect(screen.queryByText("Nam can see your answer.")).toBeNull();
  });

  it("says which helper approved a reply LINE did not accept", async () => {
    renderWithApi(
      <ApprovePage token={TOKEN} />,
      stubApi({ getApproval: () => Promise.resolve(sampleView({ state: "failed", decidedByHelper: "Mint" })) }),
    );
    expect(await screen.findByRole("heading", {
      name: "Mint approved, but LINE did not accept the reply. Nothing was sent to Ploy.",
    })).toBeTruthy();
  });

  it("reads an empty helper name as the owner's own answer", async () => {
    renderWithApi(
      <ApprovePage token={TOKEN} />,
      stubApi({
        getApproval: () => Promise.resolve(sampleView({ state: "rejected", decidedAt: "2026-11-23T12:42:00Z", decidedByHelper: " " })),
      }),
    );
    expect(await screen.findByText("You said no. Nothing was sent to Ploy.")).toBeTruthy();
    expect(screen.getByText("Answered at 19:42.")).toBeTruthy();
  });

  it("opens straight to the outcome when the request was answered before", async () => {
    renderWithApi(
      <ApprovePage token={TOKEN} />,
      stubApi({ getApproval: () => Promise.resolve(sampleView({ state: "confirmed", decidedAt: "2026-11-23T07:05:00Z" })) }),
    );
    expect(await screen.findByText("Approved. Nam sent the reply to Ploy.")).toBeTruthy();
    expect(screen.getByText("What was sent")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("explains a request nobody answered in time", async () => {
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView({ state: "expired" })) }));
    expect(
      await screen.findByText("Nam asked to send a reply to Ploy. Nobody answered in 24 hours, so nothing was sent."),
    ).toBeTruthy();
  });

  it("explains an expired link, and claims nothing about what was sent through it", async () => {
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.reject(new ApiError(410, "link_expired")) }));
    expect(await screen.findByRole("heading", { name: "This link has expired" })).toBeTruthy();
    // The API checks a link's expiry before it reads the request, so a request answered through this very link lands here a
    // day later: the page can say that the answer stands, never that nothing was sent.
    expect(screen.getByText(
      "Links work for 24 hours, and this one has run out. If you answered before then, your answer stands. To answer now, ask the Manut AI team for a new link.",
    )).toBeTruthy();
    expect(screen.queryByText(/nothing/i)).toBeNull();
  });

  it("explains a link that does not work, and claims nothing about what was sent through it", async () => {
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.reject(new ApiError(404, "link_invalid")) }));
    expect(await screen.findByRole("heading", { name: "This link does not work" })).toBeTruthy();
    // A link taken back with the owner's LINE link answers like one that never existed, after it may have sent a reply.
    expect(screen.getByText("It may be cut short or changed. Open it again from the LINE message.")).toBeTruthy();
    expect(screen.queryByText(/nothing/i)).toBeNull();
  });

  it("offers Try again when the request cannot be loaded", async () => {
    const getApproval = vi
      .fn<() => Promise<ApprovalView>>()
      .mockRejectedValueOnce(new ApiError(0, "network"))
      .mockResolvedValue(sampleView());
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("checks where things stand when an answer is lost, then lets the owner try again", async () => {
    const getApproval = vi.fn(() => Promise.resolve(sampleView()));
    const decide = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));

    const alert = await screen.findByRole("alert");
    // The request still waits, but the answer may be on its way, the line stays on screen after the reply goes out, and a
    // reply cannot be taken back: the page says only that the answer could not be confirmed, never that the reply was not
    // sent, not even "not yet".
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(alert.textContent).not.toMatch(/nothing|yet|sent/i);
    expect(getApproval).toHaveBeenCalledTimes(2);
    // The ask stays open, with Approve ready for the next press.
    expect(approveButton().hasAttribute("disabled")).toBe(false);
  });

  it("tells a No that was lost the same, that the answer could not be confirmed, and nothing about what was sent", async () => {
    const getApproval = vi.fn(() => Promise.resolve(sampleView()));
    const decide = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, decide }));
    await screen.findByRole("button", { name: "Approve" });
    fireEvent.click(noButton());

    const alert = await screen.findByRole("alert");
    // The same line as a lost Approve, because a lost No cannot promise that nothing was sent either: an earlier Approve
    // that was lost may still settle, and the first valid decision wins.
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(alert.textContent).not.toMatch(/nothing|yet|sent/i);
    expect(decide).toHaveBeenCalledWith(TOKEN, false);
    expect(noButton().hasAttribute("disabled")).toBe(false);
  });

  it("never says nothing was sent after a No that follows a lost Approve", async () => {
    const getApproval = vi.fn(() => Promise.resolve(sampleView()));
    const decide = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Couldn't confirm your answer. Try again."));

    // The owner gives up on Approve and presses No. The Approve may still reach Manut AI after this No fails too, so the
    // page has no right to say that nothing was sent.
    fireEvent.click(noButton());
    await waitFor(() => expect(decide).toHaveBeenCalledTimes(2));
    expect(decide).toHaveBeenNthCalledWith(1, TOKEN, true);
    expect(decide).toHaveBeenNthCalledWith(2, TOKEN, false);
    await waitFor(() => expect(getApproval).toHaveBeenCalledTimes(3));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(screen.queryByText(/nothing was sent/i)).toBeNull();
  });

  it("finds the request answered when a lost Approve lands after the read-back, having claimed nothing about what was sent", async () => {
    // The first press is lost and the read-back still says proposed, so all the page can say is that it could not confirm.
    // Then the Approve reaches Manut AI and the reply goes out; the page only learns it when the owner presses Approve again,
    // which is safe because a decision settles once: the API answers that the request is already decided, and the page shows
    // how it ended. Any claim that the reply had not been sent would have been false from the moment the Approve landed
    // (CodeRabbit on the pull request, 4 Dec 2026).
    const decided = sampleView({ state: "confirmed", decidedAt: "2026-11-23T12:42:00Z" });
    const decide = vi.fn<PilotApi["decide"]>()
      .mockRejectedValueOnce(new ApiError(0, "network"))
      .mockRejectedValueOnce(new ApiError(409, "already_decided", decided));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));

    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Couldn't confirm your answer. Try again.");
    expect(document.body.textContent).not.toMatch(/nothing was sent|nothing went out|not been sent|hasn't been sent|not yet/i);

    fireEvent.click(approveButton());
    const status = await screen.findByRole("status");
    expect(status.textContent).toBe(
      "This request was already answered at 19:42, so your answer was not used. Nothing was sent twice.",
    );
    expect(screen.getByText("Approved. Nam sent the reply to Ploy.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    // Both presses went through the one decision call, and the second sent nothing of its own.
    expect(decide).toHaveBeenCalledTimes(2);
    expect(decide).toHaveBeenNthCalledWith(1, TOKEN, true);
    expect(decide).toHaveBeenNthCalledWith(2, TOKEN, true);
  });

  it("asks for consent when the backend says it is missing", async () => {
    const decide = vi.fn(() => Promise.reject(new ApiError(403, "consent_required")));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const step = await screen.findByRole("article", { name: "Allow Manut AI to send messages for Northlight Studio on LINE" });
    expect(within(step).getByRole("alert").textContent).toBe(
      "Manut AI needs your permission before it can send this reply.",
    );
  });
});

describe("the owner's page, offline", () => {
  afterEach(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    window.dispatchEvent(new Event("online"));
  });

  function setOnline(online: boolean) {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
    act(() => void window.dispatchEvent(new Event(online ? "online" : "offline")));
  }

  it("switches both answers off while the phone is offline, says why, and switches them on again", async () => {
    const decide = vi.fn();
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()), decide }));
    await screen.findByRole("button", { name: "Approve" });

    setOnline(false);
    const note = screen.getByText("You're offline. Connect to answer.");
    expect(note.closest("[role=status]")).not.toBeNull();
    expect((approveButton() as HTMLButtonElement).disabled).toBe(true);
    expect((noButton() as HTMLButtonElement).disabled).toBe(true);
    // Each off button points at the words that say why.
    expect(approveButton().getAttribute("aria-describedby")).toBe(note.closest("[role=status]")!.id);
    expect(noButton().getAttribute("aria-describedby")).toBe(note.closest("[role=status]")!.id);
    fireEvent.click(approveButton());
    expect(decide).not.toHaveBeenCalled();

    setOnline(true);
    expect(screen.queryByText("You're offline. Connect to answer.")).toBeNull();
    expect((approveButton() as HTMLButtonElement).disabled).toBe(false);
    expect((noButton() as HTMLButtonElement).disabled).toBe(false);
    expect(approveButton().getAttribute("aria-describedby")).toBeNull();
  });

  it("switches the one-time permission off too, and Not now still goes back", async () => {
    renderWithApi(<ApprovePage token={TOKEN} />,
      stubApi({ getApproval: () => Promise.resolve(sampleView({ needsConsent: true })) }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByRole("button", { name: "Allow and send this reply" });
    setOnline(false);
    expect((screen.getByRole("button", { name: "Allow and send this reply" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("You're offline. Connect to answer.")).toBeTruthy();
    // Going back sends nothing, so it needs no connection.
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });

  it("opens offline with the answers already off", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()) }));
    await screen.findByText("Sends a reply to Ploy on LINE. It can't be unsent.");
    expect(screen.getByText("You're offline. Connect to answer.")).toBeTruthy();
    expect((approveButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("never says that nothing was sent when it cannot tell whether an answer landed", async () => {
    // The press went out and no answer came back, and the page cannot read the request either: the reply may be sending.
    // The offline note then says only that the phone is offline, as it does for a page that never sent anything, and the
    // alert says that the page could not check. Nowhere on the card is there a line that says nothing went out.
    const getApproval = vi
      .fn<() => Promise<ApprovalView>>()
      .mockResolvedValueOnce(sampleView())
      .mockRejectedValue(new ApiError(0, "network"));
    const decide = vi.fn(() => Promise.reject(new ApiError(0, "network")));
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval, decide }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("We could not reach Manut AI to check your answer. Try again.");

    setOnline(false);
    const note = screen.getByText("You're offline. Connect to answer.");
    for (const claim of [alert, note]) expect(claim.textContent).not.toMatch(/nothing/i);
    expect((approveButton() as HTMLButtonElement).disabled).toBe(true);
    expect((noButton() as HTMLButtonElement).disabled).toBe(true);
    expect(decide).toHaveBeenCalledTimes(1);
  });
});

/// Item 331, docs/design/redesign/flows/weblinks.md: one card with one heading for every state, a tab title for each ending
/// (naming no customer), and a way into the app from each of them.
describe("the owner's page as single cards", () => {
  async function expectOneCard(heading: string, tabTitle: string) {
    expect(document.querySelectorAll("article")).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 1 }).map((element) => element.textContent)).toEqual([heading]);
    const card = screen.getByRole("article", { name: heading });
    expect(card.querySelector("svg")).not.toBeNull();
    expect(card.textContent).toContain("Manut AI");
    await waitFor(() => expect(document.title).toBe(tabTitle));
    // A tab's title is kept in the browser's history, so it names no customer, and no shop.
    expect(document.title).not.toMatch(/Ploy|Northlight Studio|Nam/);
  }

  const DECIDED = "2026-11-23T07:05:00Z";
  const states: [Partial<ApprovalView>, string, string][] = [
    [{}, "Sends a reply to Ploy on LINE. It can't be unsent.", "Approve a reply"],
    [{ state: "dispatching", decidedAt: DECIDED }, "Approved. Sending the reply to Ploy.", "Sending the reply"],
    [{ state: "confirmed", decidedAt: DECIDED }, "Approved. Nam sent the reply to Ploy.", "Reply sent"],
    [{ state: "rejected", decidedAt: DECIDED }, "You said no. Nothing was sent to Ploy.", "Reply declined"],
    [{ state: "expired" }, "Nam asked to send a reply to Ploy. Nobody answered in 24 hours, so nothing was sent.", "Request expired"],
    [{ state: "failed", decidedAt: DECIDED }, "You approved, but LINE did not accept the reply. Nothing was sent to Ploy.", "Reply not sent"],
    [{ state: "unknown", decidedAt: DECIDED }, "We are not sure it was sent. Do not send it again; we will check.", "Not sure it was sent"],
    [{ state: "withdrawn" }, "Nam was removed from the team, so this request ended. Nothing was sent to Ploy.", "Request ended"],
  ];
  for (const [overrides, heading, tab] of states) {
    it(`gives a request that is ${overrides.state ?? "proposed"} one card, and the tab "${tab}"`, async () => {
      // A request that is sending is read again after `pollMs`; a minute keeps the read out of this test.
      renderWithApi(<ApprovePage token={TOKEN} pollMs={60_000} />,
        stubApi({ getApproval: () => Promise.resolve(sampleView(overrides)) }));
      await screen.findByRole("heading", { name: heading });
      await expectOneCard(heading, tab);
    });
  }

  it("says whose a card is: the shop's name first in the brand's row, with the brand under it", async () => {
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()) }));
    await screen.findByRole("article");
    const brand = document.querySelector(".lc-brand") as HTMLElement;
    expect(brand.textContent).toBe("Northlight StudioManut AI");
  });

  it("gives the consent step, the loading skeleton and each broken link a card and a tab of their own", async () => {
    const pending = deferred<ApprovalView>();
    const { unmount } = renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => pending.promise }));
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Loading the request")).toBeTruthy();
    expect(document.title).toBe("Approve a reply");
    unmount();

    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView({ needsConsent: true })) }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await screen.findByRole("heading", { name: "Allow Manut AI to send messages for Northlight Studio on LINE" });
    await expectOneCard("Allow Manut AI to send messages for Northlight Studio on LINE", "Allow Manut AI to send");
  });

  for (const [error, heading] of [
    [new ApiError(410, "link_expired"), "This link has expired"],
    [new ApiError(404, "link_invalid"), "This link does not work"],
    [new ApiError(0, "network"), "Could not load this request"],
  ] as const) {
    it(`gives "${heading}" one card and a tab of its own`, async () => {
      renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.reject(error) }));
      await screen.findByRole("heading", { name: heading });
      await expectOneCard(heading, heading);
    });
  }

  it("focuses Try again when the request cannot be loaded, and nothing on the ask, where a key could send", async () => {
    const { unmount } = renderWithApi(<ApprovePage token={TOKEN} />,
      stubApi({ getApproval: () => Promise.reject(new ApiError(0, "network")) }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(document.activeElement).toBe(retry);
    unmount();

    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()) }));
    await screen.findByRole("button", { name: "Approve" });
    // A send cannot be unsent, so a key pressed by accident must not be able to make one.
    expect(document.activeElement).toBe(document.body);
    expect(approveButton().compareDocumentPosition(noButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers the owner's app from every ending, and from no step that is still open", async () => {
    for (const [overrides, open] of [
      [{}, false],
      [{ state: "dispatching" }, false],
      [{ state: "confirmed" }, true],
      [{ state: "rejected" }, true],
      [{ state: "expired" }, true],
      [{ state: "failed" }, true],
      [{ state: "unknown" }, true],
      [{ state: "withdrawn" }, true],
    ] as const) {
      vi.useFakeTimers();
      const { unmount } = renderWithApi(<ApprovePage token={TOKEN} pollMs={60_000} />,
        stubApi({ getApproval: () => Promise.resolve(sampleView(overrides)) }));
      await act(() => vi.advanceTimersByTimeAsync(0));
      const links = screen.queryAllByRole("link", { name: "Open the app" });
      expect(links.length, JSON.stringify(overrides)).toBe(open ? 1 : 0);
      if (open) {
        expect(links[0]!.getAttribute("href")).toBe("/app/");
        expect(links[0]!.className).toBe("btn ghost");
        // A link, never a button: an ending leaves nothing to press.
        expect(screen.queryAllByRole("button")).toEqual([]);
      }
      unmount();
      vi.useRealTimers();
    }
  });

  it("is the page's language, and reads the practice banner as a note", async () => {
    document.documentElement.lang = "en";
    renderWithApi(<ApprovePage token={TOKEN} />, stubApi({ getApproval: () => Promise.resolve(sampleView()) }), "fake");
    await screen.findByRole("article");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("note").textContent).toBe("Practice mode. This page uses sample data and sends nothing.");
  });
});
