// Buddy's first-week questions on the connected runtime (item 238a; docs/connected-writes.md, 1; docs/pilot-api.md, "Shop
// templates"): what a shop's template gave Buddy to ask its owner (`q1` onwards), asked as question cards in Buddy's chat, and the
// words the owner's answer is refused in. The ops are the host's (host.ts `answerQuestion`); this is what both it and the
// reads that raise and close the cards share.
//
// Rules this module keeps:
// - A question is one of a shop the person owns, read with that shop's own owner session in each minute's read (shop.ts,
//   `ShopWork.questions`), and asked from every shop they own whichever one the switcher shows, as the asks are. A shop they only
//   help at has none: a helper's session reads none (the API answers it 403 `owner_only`), so there is none to ask.
// - A card's id names its shop and its question: the shop as `encodeURIComponent` writes it, which never writes a "/", then
//   `question:` and the question's own id. Two shops' `q1` never share an id, an answer always goes to the shop its card came from,
//   and no ask's id (approvals.ts, which ends in `@` and a revision) can be taken for one.
// - `clarify.request` carries no shop, so a person in more than one shop reads whose question it is in the question's own words
//   (`rt.question.forShop`). A person in one shop is not told what shop it is. The words follow the person's shops: when a read finds
//   the number has gone from one to several, or back, each question still waiting is told again in its new words and the store's open
//   card takes them (host.ts `tellQuestions`, reducer.ts), so a card never names a shop beside cards that do not.
// - A question has no deadline, so its card carries none, and a question is asked again whenever the chat opens until the API stops
//   listing it. It is never kept for offline use (cache.ts).
import { MAX_FACTS, MAX_TEXT } from "@manut/shop-memory";
import { t } from "../../i18n";
import type { EventOf } from "../../lib/protocol";
import type { ShopSnapshot } from "./shop";
import { TEAM } from "./view";

/** The API's route: `POST` answers one question with exactly `{ questionId, text }`. */
export const QUESTION_ANSWER_PATH = "/v1/questions/answer";

const REF = "question:";

/** The id of a question's card: the shop, then `question:` and the question's own id, `pilot%3Ashop-a/question:q1`. */
export function questionRef(shop: string, question: string): string {
  return `${encodeURIComponent(shop)}/${REF}${question}`;
}

/** The shop and the question a card's id names, or null for an id `questionRef` did not make. Whether the shop's read still lists
 *  the question is for the caller to say: this reads nothing but the id. */
export function parseQuestionRef(ref: string): { shop: string; question: string } | null {
  const slash = ref.indexOf("/");
  if (slash <= 0 || !ref.startsWith(REF, slash + 1)) return null;
  let shop: string;
  try {
    shop = decodeURIComponent(ref.slice(0, slash));
  } catch {
    return null;
  }
  const question = ref.slice(slash + 1 + REF.length);
  return question === "" ? null : { shop, question };
}

/** Every question still to be answered, as the card Buddy's chat shows: each shop's the person owns, in the order the shops are
 *  listed, and each shop's in the order the template gave them. */
export function pendingQuestions(snapshot: ShopSnapshot): EventOf<"clarify.request">[] {
  const parts = snapshot.shops ?? [];
  return parts.flatMap((part) =>
    (part.shop.role === "owner" ? (part.work?.questions ?? []) : []).map((q) => ({
      event: "clarify.request" as const,
      bot: TEAM,
      request_id: questionRef(part.shop.id, q.id),
      question: parts.length > 1 ? t("rt.question.forShop", { shop: part.shop.name, question: q.text }) : q.text,
      shop_id: part.shop.id,
    })),
  );
}

/** The question cards of `was` that `now` no longer asks, each with how its card closes: answered elsewhere (the operator's relay,
 *  another device, or this one) when the shop's read still lists its questions, and not answered when it does not (the person's place
 *  in the shop ended, or they no longer own it). A card this app answered is marked answered by the store, which `prompt.expired`
 *  leaves as it is. */
export function questionsLeft(was: ShopSnapshot, now: ShopSnapshot): { id: string; reason: "resolved" | "cancelled" }[] {
  const still = new Set(pendingQuestions(now).map((q) => q.request_id));
  return pendingQuestions(was)
    .filter((q) => !still.has(q.request_id))
    .map(({ request_id: id }) => {
      const ref = parseQuestionRef(id);
      const listed = ref ? now.shops?.some((p) => p.shop.id === ref.shop && p.shop.role === "owner" && p.work !== undefined) : false;
      return { id, reason: listed ? "resolved" : "cancelled" };
    });
}

/** What a refusal of an answer says in words, by the API's code: memory's own (the words are a fact), and the one rule of a question,
 *  that it is answered once. Any other is "did not make this change" (host.ts `changeRefused`). */
export function questionWords(code: string): string | null {
  switch (code) {
    case "invalid_text":
      return t("memory.refuse.invalid_text", { max: MAX_TEXT });
    case "looks_like_password":
    case "looks_like_card_number":
    case "looks_like_id_number":
      return t(`memory.refuse.${code}`);
    case "already_known":
      return t("rt.question.already_known");
    case "full":
      return t("rt.question.full", { max: MAX_FACTS });
    case "already_answered":
      return t("rt.question.already_answered");
    default:
      return null;
  }
}
