import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OwnerCard, ReplyAction, Shop } from "../src/api";
import { OneShop } from "../src/ops/console/OneShop";
import { reply, routinesView, usage } from "./consoleFixtures";
import { renderWithApi, stubApi } from "./helpers";

// The console holds no customer's name and no words of a message "in the DOM or in props" (the owner's choice of 5 Dec 2026 to give
// the console the owner's card to send again, with nothing of the customer). OneShop.test.tsx holds what is drawn; this holds what One
// shop hands the rows of its approvals waiting, which is what they could ever draw. `WaitingReplies` is stood in for by a wrapper that
// records its props and draws the real one, so the page is the page.

const seen = vi.hoisted(() => ({ props: [] as unknown[] }));

vi.mock("../src/ops/console/WaitingReplies", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/ops/console/WaitingReplies")>();
  const { createElement } = await import("react");
  return {
    WaitingReplies: (props: Parameters<typeof real.WaitingReplies>[0]) => {
      seen.props.push(props);
      return createElement(real.WaitingReplies, props);
    },
  };
});

const SHOP: Shop = { tenant: "t1", name: "Northlight Studio", ownerName: "Fon", consent: true, ownerLinkedAt: "2026-12-01T03:00:00.000Z" };
const CARD: OwnerCard = { state: "failed", attempts: 1, lastTriedAt: "2026-12-04T05:00:00.000Z", reason: "provider_429" };

/// Every word below is one a leak would carry, the customer's name, what they wrote, the reply's own words (`reply`'s default) and the
/// approval link, or one the rows have no use for: the id of the message the reply answers.
const WORDS = ["Ploy", "ยังไม่ได้รับไฟล์งานเลยค่ะ", "ขออภัยที่ส่งงานล่าช้านะคะ", "https://web.test/approve/x", "msg-of-khun-ploy"];

/// The reply as an API could send it, with the customer's name and words beside its own, which no route answers today.
function leaky(action: ReplyAction): ReplyAction {
  return Object.assign({ ...action, messageId: "msg-of-khun-ploy" }, { displayName: "Khun Ploy", customerName: "Khun Ploy",
    customerMessage: "ยังไม่ได้รับของเลยค่ะ", text: "ยังไม่ได้รับของเลยค่ะ" });
}

describe("what One shop hands the rows of its approvals waiting", () => {
  it("is each reply's id, state, time and card, and nothing else the API sent beside them", async () => {
    const api = stubApi({
      getRoutines: vi.fn(async () => routinesView("t1")),
      getModelUsage: vi.fn(async () => usage("t1", 0, 100000)),
      listActions: vi.fn(async () => [
        leaky({ ...reply("proposed", "2026-12-04T05:00:00.000Z"), ownerCard: Object.assign({ ...CARD }, { note: "Khun Ploy" }) }),
        leaky(reply("proposed", "2026-12-04T06:00:00.000Z")),
        leaky(reply("confirmed", "2026-12-04T04:00:00.000Z")),
      ]),
    });
    renderWithApi(<OneShop shop={SHOP} online onBack={() => {}} onOpen={() => {}} onRefused={() => {}} />, api);
    await screen.findByRole("list", { name: "Approvals waiting, oldest first" });

    expect(seen.props.length).toBeGreaterThan(0);
    const { replies } = seen.props.at(-1) as { replies: Record<string, unknown>[] };
    expect(replies).toEqual([
      { actionId: "a-2026-12-04T05:00:00.000Z", state: "proposed", proposedAt: "2026-12-04T05:00:00.000Z", ownerCard: CARD },
      { actionId: "a-2026-12-04T06:00:00.000Z", state: "proposed", proposedAt: "2026-12-04T06:00:00.000Z" },
    ]);
    expect(replies.map((held) => Object.keys(held))).toEqual([["actionId", "state", "proposedAt", "ownerCard"],
      ["actionId", "state", "proposedAt"]]);
    // Every drawing's props, not only the last: none ever held a word of it.
    const handed = JSON.stringify(seen.props);
    for (const word of WORDS) expect(handed, word).not.toContain(word);
  });
});
