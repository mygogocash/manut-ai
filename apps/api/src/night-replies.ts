/// What the routine runner claims about a night reply (item 237j), before approval-core's allowance reads the claim.
///
/// approval-core's `allowanceCovers` takes a reply as an order status only when the request's detail says so: the topic
/// `order_status`, an `orderId`, and `orderFound: true`. Those words are the runner's, and this file is the only place
/// they come from. They are read from the customer's own message and the shop's own records, never from what the model
/// wrote: a model's reading of a message can be wrong, and the owner's "yes" (4 Dec 2026) was for order-status replies
/// only. So the claim is made only when the message names exactly one order the shop has recorded, asks where it is in
/// words this list knows, and says nothing about money; anything else makes no claim, and the reply waits for the owner
/// as every reply did before. The list can only ever narrow what goes without asking: a word missing here costs one more
/// ask, never a reply sent that should not have been.

import { touchesMoney } from "@manut/approval-core";
import type { ReplyClaim } from "./task-object";

/// Words a customer asks where an order is with, in Thai and English, read in lower case.
const ASKS_WHERE = [
  "where",
  "status",
  "track",
  "shipped",
  // "delivered" and not "deliver": "please deliver ORD-1 tomorrow" asks for an action, not for where the order is.
  "delivered",
  "arrive",
  "parcel",
  "package",
  "ถึงไหน",
  "ส่งยัง",
  "ส่งหรือยัง",
  "ส่งแล้ว",
  "จัดส่ง",
  "พัสดุ",
  "สถานะ",
  "ติดตาม",
  "เลขแทร็ก",
  "ได้รับ",
  "เมื่อไหร่",
];

/// The shortest order reference matched in a message. A shorter one ("12") would be found inside any number.
const MIN_REF_LENGTH = 3;

/// The claim for a night reply to `text`, or null when the message is not plainly a question about where one recorded
/// order is. `orderRefs` are the order references of the payments the shop has recorded (pilot-store.ts, `Payment`).
export function orderStatusClaim(text: string, orderRefs: readonly string[], routineId: string): ReplyClaim | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  if (touchesMoney(text)) return null;
  const lower = text.toLowerCase();
  if (!ASKS_WHERE.some((word) => lower.includes(word))) return null;
  const named = new Set(orderRefs.filter((ref) => typeof ref === "string" && ref.trim().length >= MIN_REF_LENGTH &&
    namesRef(lower, ref.trim().toLowerCase())).map((ref) => ref.trim()));
  // Two orders in one message, or none the shop knows, is a question for a person.
  if (named.size !== 1) return null;
  const [orderId] = [...named];
  return orderId === undefined ? null : { routineId, topic: "order_status", orderId, orderFound: true };
}

/// Whether `ref` stands in `lower` as a whole token: not inside a longer run of Latin letters or digits, so "a123" does
/// not match "a1234". Thai is written without spaces, so a Thai letter beside the reference still ends it.
function namesRef(lower: string, ref: string): boolean {
  let from = 0;
  for (;;) {
    const at = lower.indexOf(ref, from);
    if (at < 0) return false;
    const before = at === 0 ? "" : lower[at - 1] ?? "";
    const after = lower[at + ref.length] ?? "";
    if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return true;
    from = at + 1;
  }
}
