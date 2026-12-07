import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, ApiProvider, type OwnerCard, type PilotApi, type Shop } from "../src/api";
import { heldReplies } from "../src/ops/console/redact";
import { WaitingReplies } from "../src/ops/console/WaitingReplies";
import { reply } from "./consoleFixtures";
import { deferred, stubApi } from "./helpers";

// Where keyboard focus goes after a send is answered or fails, on the approvals' rows drawn by themselves (OneShop.test.tsx has the
// rest of the rows and the send). A keyboard user who pressed a row's button is left where they are: the row moves focus to what the
// card now is, or back to what it came from, only while focus is still on that button or nowhere, and puts it where it can be read.

const NOW = Date.parse("2026-12-04T07:00:00Z");
const SHOP: Shop = { tenant: "t1", name: "Northlight Studio", ownerName: "Fon", lineConnectionId: "line_1", consent: true,
  ownerLinkedAt: "2026-12-01T03:00:00.000Z" };
const FAILED: OwnerCard = { state: "failed", attempts: 1, lastTriedAt: "2026-12-04T05:00:00.000Z", reason: "provider_429" };
const SENT_NOW: OwnerCard = { state: "sent", attempts: 2, lastTriedAt: new Date(NOW).toISOString(), sentAt: new Date(NOW).toISOString() };
const WAITING = heldReplies([{ ...reply("proposed", "2026-12-04T05:00:00.000Z"), ownerCard: FAILED }]);

type Props = Partial<Parameters<typeof WaitingReplies>[0]>;

/// The rows, with a button beside them that stands for any other control on the page (Refresh, say). `rerender` keeps the API.
function draw(retryOwnerCard: PilotApi["retryOwnerCard"], props: Props = {}) {
  const api = stubApi({ retryOwnerCard });
  const base = { replies: WAITING, shop: SHOP, online: true, now: NOW, onCardAnswered: vi.fn(), onRefused: vi.fn() };
  const tree = (next: Props) => (
    <ApiProvider value={{ api, mode: "live" }}>
      <WaitingReplies {...base} {...props} {...next} />
      <button type="button">Elsewhere</button>
    </ApiProvider>
  );
  const utils = render(tree({}));
  return { ...utils, rerender: (next: Props) => utils.rerender(tree(next)), elsewhere: screen.getByRole("button", { name: "Elsewhere" }) };
}

describe("focus after a card is sent again", () => {
  it("is moved to the card the answer left, from the button the keyboard was on", async () => {
    const answer = deferred<OwnerCard>();
    draw(vi.fn(() => answer.promise));
    const send = screen.getByRole("button", { name: "Send the card again" });
    send.focus();
    fireEvent.click(send);
    await act(async () => {
      answer.resolve(SENT_NOW);
    });
    expect(document.activeElement?.textContent).toBe("Card sent to Fon on LINE at 14:00.");
  });

  it("is left where the operator moved it after the answer was drawn, and not taken back to the row", async () => {
    // The operator moves to another control in the moment between the answer being queued for the row and the row moving focus (here
    // as the page is told of the answer, which comes after the answer is queued and before the row is drawn again).
    const answer = deferred<OwnerCard>();
    let elsewhere: HTMLElement | undefined;
    const onCardAnswered = vi.fn(() => elsewhere?.focus());
    const drawn = draw(vi.fn(() => answer.promise), { onCardAnswered });
    elsewhere = drawn.elsewhere;
    const send = screen.getByRole("button", { name: "Send the card again" });
    send.focus();
    fireEvent.click(send);
    await act(async () => {
      answer.resolve(SENT_NOW);
    });
    expect(onCardAnswered).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Card sent to Fon on LINE at 14:00.")).toBeTruthy();
    expect(document.activeElement).toBe(drawn.elsewhere);
  });

  it("is moved back to the button after a failure, while the button is on", async () => {
    const answer = deferred<OwnerCard>();
    draw(vi.fn(() => answer.promise));
    const send = screen.getByRole("button", { name: "Send the card again" });
    send.focus();
    fireEvent.click(send);
    await act(async () => {
      answer.reject(new ApiError(0, "network"));
    });
    expect((await screen.findByRole("alert")).textContent).toMatch(/^Not sure the card was sent\./);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Send the card again" }));
  });

  it("is moved to the words of a send that failed while offline, since the button is off then and cannot take focus", async () => {
    const answer = deferred<OwnerCard>();
    const { rerender } = draw(vi.fn(() => answer.promise));
    const send = screen.getByRole("button", { name: "Send the card again" });
    send.focus();
    fireEvent.click(send);
    // The connection drops while the send is on its way, so the button stays off once the send has failed.
    rerender({ online: false });
    await act(async () => {
      answer.reject(new ApiError(0, "network"));
    });
    const words = await screen.findByRole("alert");
    expect(words.textContent).toMatch(/^Not sure the card was sent\./);
    expect(screen.getByRole("button", { name: "Send the card again" }).hasAttribute("disabled")).toBe(true);
    expect(document.activeElement).toBe(words);
  });
});
