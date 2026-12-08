// The words for each of a member's powers, as @manut/member-grants names them (item 327's Add dialog, and item 237m's member page and
// the line a member says when a power is set to Never). Kept here, apart from any page, so the Practice runtime can say them too.
import type { Key } from "../i18n";

const POWER_WORDS: Readonly<Record<string, Key>> = {
  read_orders: "addm.cap.read_orders",
  order_status: "addm.cap.order_status",
  reply_customers: "addm.cap.reply_customers",
  place_orders: "addm.cap.place_orders",
  change_orders: "addm.cap.change_orders",
  draft_posts: "addm.cap.draft_posts",
  publish_posts: "addm.cap.publish_posts",
  read_payments: "addm.cap.read_payments",
  check_slips: "addm.cap.check_slips",
  draft_books: "addm.cap.draft_books",
  confirm_payment: "addm.cap.confirm_payment",
  send_books: "addm.cap.send_books",
  ask_refund: "addm.cap.ask_refund",
  append_books: "addm.cap.append_books",
  // the lead's and Kit's powers, so a member's own page (item 237l) does not say "nothing is listed" for them
  route_work: "addm.cap.route_work",
  run_command: "addm.cap.run_command",
};

/** A power's words, or undefined for one the dictionary has none for, which a screen leaves out rather than show its id. */
export const powerWords = (id: string): Key | undefined => (Object.hasOwn(POWER_WORDS, id) ? POWER_WORDS[id] : undefined);
