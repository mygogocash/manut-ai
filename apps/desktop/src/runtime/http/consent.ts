// Settings › Permission on the connected runtime (item 232; docs/pilot-api.md, "What an owner session reaches"): the shop's
// consent to cloud work, read with `GET /v1/consent/cloud` and given or withdrawn with `PUT` and exactly `{ enabled }`, each with
// the owner's session of that shop.
//
// Rules this module keeps:
// - The consent is of the shop the switcher shows, read with that shop's own session (shops.ts). A change goes to the shop its
//   consent was read for (`p.shop`), never to the one the switcher shows now, and with that shop's session. A person in no shops
//   has none to give, so nothing is sent for them (`no_shop`): the sign-in's own tenant is no shop.
// - Only the owner reads or changes it. A shop the person helps at is refused here (`owner_only`) with nothing sent, as the API
//   refuses a helper's session for both (apps/api/src/shops.ts, `shopDataRoute`).
// - What the API answers is read field by field: `cloudWork` must be true or false, and a time it gives must be one. An answer
//   that is not this route's reads as unreadable, so nothing is shown on a guess, and a change whose answer does not say what
//   was asked is not shown as done.
// - While only a kept read of the shop is shown (the API cannot be reached), nothing here is sent: a change made blind could
//   act on a consent that moved on.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import type { CloudConsent, ConsentOps } from "../consent";
import { OpError } from "../mock/host";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

export const CONSENT_PATH = "/v1/consent/cloud";

/** An ISO time from the API in seconds, as the protocol counts; undefined for anything that is not one. */
function seconds(v: unknown): number | undefined {
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isNaN(ms) ? undefined : ms / 1000;
}

/** The consent of an answer of the route, `{ cloudWork, updatedAt }`, or `{ cloudWork: false }` before the owner ever answered
 *  (apps/api/src/tenant-object.ts, `readConsent`); null for anything else. A consent given always has its time, so one without a
 *  time that says it was given is not this route's answer. */
export function decodeConsent(json: unknown): Omit<CloudConsent, "shop"> | null {
  if (!isObj(json) || typeof json.cloudWork !== "boolean") return null;
  if (json.updatedAt === undefined) return json.cloudWork ? null : { cloudWork: false, at: null };
  const at = seconds(json.updatedAt);
  return at === undefined ? null : { cloudWork: json.cloudWork, at };
}

/** What the page says when the API refused, by code. Any other refusal of a read says the consent could not be read, and of a
 *  change that the API did not make it. */
const REFUSED: Record<string, () => string> = {
  owner_only: () => t("consent.err.ownerOnly"),
  no_shop: () => t("consent.err.noShop"),
  not_found: () => t("rt.notFound"),
};

const refusal = (code: string, changing = false): OpError =>
  new OpError(code, (REFUSED[code] ?? (() => (changing ? t("rt.change.refused") : t("consent.err.unavailable"))))());

type Handlers = { [K in keyof ConsentOps]: (p: ConsentOps[K]["params"]) => Promise<ConsentOps[K]["result"]> };

/** The two consent ops over `link`. */
export function consentHandlers(link: OwnerLink): Handlers {
  /** The JSON of an answer that did what it said, or the refusal to throw. `changing`: the request made a change, so an API that
   *  does not answer leaves it unknown whether it was made, which the words say. */
  const ok = (answer: ShopAnswer, shop: string, changing: boolean): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw refusal(answer.code, changing);
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    // A 5xx: the API answers 503 `consent_unavailable` when the shop's record could not be read or written.
    throw new OpError("unavailable", changing ? t("rt.change.noReply") : t("consent.err.unavailable"));
  };
  /** The shop a change names, checked here with nothing sent: one of the person's shops, which they own. */
  const target = (shop: unknown): string => {
    const role = typeof shop === "string" ? link.roleAt(shop) : undefined;
    if (!role) throw refusal("not_found");
    if (role !== "owner") throw refusal("owner_only");
    return shop as string;
  };

  return {
    "consent.read": async () => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw refusal("no_shop");
      if (viewed.role !== "owner") throw refusal("owner_only");
      const read = decodeConsent(ok(await link.read(viewed.shop, CONSENT_PATH), viewed.shop, false));
      if (!read) throw new OpError("unavailable", t("consent.err.unreadable"));
      return { shop: viewed.shop, ...read };
    },

    "consent.set": async (p) => {
      link.live();
      const shop = target(p.shop);
      // The one choice there is, said exactly: nothing but true gives it, and nothing but false withdraws it.
      if (typeof p.cloudWork !== "boolean") throw refusal("invalid_request", true);
      // Exactly the field the route reads, `enabled`, and nothing else.
      const set = decodeConsent(ok(await link.put(shop, CONSENT_PATH, { enabled: p.cloudWork }), shop, true));
      if (!set || set.cloudWork !== p.cloudWork) throw new OpError("unavailable", t("rt.change.unreadable"));
      return { shop, ...set };
    },
  };
}
