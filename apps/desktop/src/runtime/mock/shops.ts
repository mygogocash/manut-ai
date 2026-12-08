// Practice's two sample shops (docs/several-shops.md), so the switcher in the account row and the one Needs you across
// the shops can be seen and tried without an API: the person's own shop, which is the demo team's, and Noi Photography, a
// sample shop they help at, owned by Noi. Their requests arrive when the person types /shops in a chat, as the other demo
// asks do (/approve), so a fresh start in Practice waits on nothing.
//
// What each request offers follows the person's role at its shop, as approval-core's `mayDecide` says on the connected
// runtime: at their own shop they decide everything; at Noi Photography they decide messages and replies, and pass money on to
// Noi with a note. Viewing Noi Photography shows what a helper's shop shows on the connected runtime: Buddy alone, with the
// requests and nothing else. Nothing here is real, and nothing leaves the app.
import { mayDecide, type ApprovalKind } from "@manut/approval-core";
import type { ApprovalChoice, AskShop, EventOf, PassedOnNote, ShopRow } from "../../lib/protocol";

export const OWN_SHOP = "practice:own-shop";
export const HELPED_SHOP = "practice:ran-pa-noi";
export { MADE_SHOP } from "../setting";

/** The person's own shop, listed with no name: the app names an owned shop that comes unnamed as the first-run setup
 *  named the person's shop on this computer (store.ts `shopName`), and the setup may name it at any moment. */
function ownShop(): ShopRow {
  return { id: OWN_SHOP, name: "", owner: "", role: "owner" };
}

const HELPED: ShopRow = { id: HELPED_SHOP, name: "Noi Photography", owner: "Noi", role: "helper" };

/** The two sample shops, the person's own first, as `shops.list` lists them. */
export function sampleShops(): ShopRow[] {
  return [ownShop(), { ...HELPED }];
}

/** The link code Practice hands out (`shops.ownerCode`): the same pretend one every time, in the shape of a real one (`PRAC-71CE`
 *  reads as "PRACTICE" with a 7 for the T and a 1 for the I, as Crockford's base 32 reads them). Practice has no API and no
 *  operator, so no code is ever made, sent or linked, and the page says so beside it. */
export const PRACTICE_OWNER_CODE = "PRAC-71CE";

/** What Buddy says when the person views Noi Photography, in place of the demo team's chat. */
export const HELPED_INTRO =
  "This is Noi Photography, a sample workspace you help at in Practice. Noi owns it. You can approve its messages and replies; money waits for Noi, and you can pass it on with a note. Nothing here is real, and its team is not here.";

/** What a write says while the person views Noi Photography. */
export const HELPED_REFUSAL = "Noi Photography is a sample workspace in Practice, and its team is not here. Switch back to your own workspace to try the team.";

/** What Buddy says after /shops. */
export const SHOPS_SAID = "Requests from both of your workspaces are waiting in Needs you. Each one says which workspace it is for.";

interface SampleAsk {
  id: string;
  shop: "own" | "helped";
  kind: ApprovalKind;
  command: string;
  /** seconds before /shops that it was asked */
  ago: number;
  passedOn?: Omit<PassedOnNote, "at"> & { ago: number };
}

const SAMPLE_ASKS: readonly SampleAsk[] = [
  {
    id: "shop-ask-refund-350",
    shop: "own",
    kind: "money",
    command: "Refund a ฿3,500 deposit for project NL-2291 to Ploy Studio",
    ago: 40 * 60,
    passedOn: { name: "Mint", note: "The client sent the signed cancellation. It looks right to me.", ago: 25 * 60 },
  },
  { id: "shop-ask-reply-ploy", shop: "helped", kind: "reply", command: "Send by email: “Your photos are ready to collect tomorrow, Ploy.”", ago: 15 * 60 },
  { id: "shop-ask-refund-120", shop: "helped", kind: "money", command: "Refund ฿1,200 for booking NP-118", ago: 5 * 60 },
];

/** One sample request while it waits: its ask as the protocol sends it, and the note passed on with it, if any. */
export interface WaitingAsk {
  ev: EventOf<"approval.request">;
  kind: ApprovalKind;
  shop: ShopRow;
}

/** The ask a sample request is, for the person's role at its shop. */
function askEvent(bot: string, shop: ShopRow, kind: ApprovalKind, id: string, command: string, asked: number, passed: PassedOnNote | null): EventOf<"approval.request"> {
  const decides = mayDecide(shop.role, kind);
  const named: AskShop = { id: shop.id, name: shop.name, owner: shop.owner, role: shop.role };
  return {
    event: "approval.request",
    bot,
    request_id: id,
    title: "",
    command,
    choices: decides ? (["once", "deny"] as ApprovalChoice[]) : [],
    kind,
    shop: named,
    asked_at: asked,
    ...(!decides && shop.role === "helper" && !passed ? { pass_on: true } : {}),
    ...(passed ? { passed_on: passed } : {}),
  };
}

/** A request a job of the person's own workspace raises in Practice (item 237o: a step tried again, or a job started again,
 *  that sends), asked as every own-workspace request is: the owner decides it. */
export function ownAsk(bot: string, kind: ApprovalKind, id: string, command: string, asked: number): WaitingAsk {
  const shop = ownShop();
  return { ev: askEvent(bot, shop, kind, id, command, asked, null), kind, shop };
}

/** The sample requests as /shops asks them at `now` (seconds), in Buddy's chat `bot`. */
export function sampleAsks(bot: string, now: number): WaitingAsk[] {
  const shops = { own: ownShop(), helped: { ...HELPED } };
  return SAMPLE_ASKS.map((a) => {
    const shop = shops[a.shop];
    const passed = a.passedOn ? { name: a.passedOn.name, note: a.passedOn.note, at: now - a.passedOn.ago } : null;
    return { ev: askEvent(bot, shop, a.kind, a.id, a.command, now - a.ago, passed), kind: a.kind, shop };
  });
}
