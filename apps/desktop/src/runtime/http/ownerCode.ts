// The owner's link code on the connected runtime (docs/several-shops.md, "What links an owner's account to a pilot shop"; the
// route is docs/pilot-api.md, `POST /v1/shops/owner-code`): the person asks for a one-use code and sends it to their operator,
// who links their account to the shop as its owner.
//
// Rules this module keeps:
// - The code is asked for with the person's own sign-in, never a shop's session: the route answers a shop session 401, and the
//   code names the account that asked. Nothing goes in the body (the route refuses one that names anything), so a code is always
//   for whoever is signed in and a request can never name an account.
// - What the API answers is read field by field. An answer that is not a code of the right shape with a time that can be read is
//   unavailable, so a page never draws a guess.
// - The code is a credential until it ends. It is returned to the page that asked and kept nowhere else: not in this module, the
//   host, the saved read of the shop, a log, an address or the words of an error. Every refusal below is worded without it.
// - While only a kept read of the shop is shown (the API cannot be reached), nothing is sent.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import { OpError } from "../mock/host";
import { OWNER_CODE_SHAPE, type OwnerCodeOps, type OwnerCodeRefusal } from "../ownerCode";
import type { OwnerLink } from "./connections";

export const OWNER_CODE_PATH = "/v1/shops/owner-code";

/** The code of a `POST /v1/shops/owner-code` answer (`{ code, expiresAt }`): its eight letters as `XXXX-XXXX` and when it ends, in
 *  seconds since the epoch. Null for anything else; fields beside these are left behind. */
export function decodeOwnerCode(json: unknown): OwnerCodeOps["shops.ownerCode"]["result"] | null {
  if (!isObj(json) || typeof json.code !== "string" || !OWNER_CODE_SHAPE.test(json.code)) return null;
  const ms = typeof json.expiresAt === "string" ? Date.parse(json.expiresAt) : NaN;
  return Number.isNaN(ms) ? null : { code: json.code, expiresAt: ms / 1000 };
}

/** What each refusal says. None of them can hold the code: it is never an input to these words. */
const WORDS: Record<OwnerCodeRefusal, () => string> = {
  signed_out: () => t("rt.signedOut"),
  offline: () => t("rt.offline"),
  unavailable: () => t("linkcode.fail.unavailable"),
};

const refusal = (code: OwnerCodeRefusal): OpError => new OpError(code, WORDS[code]());

type Handlers = { [K in keyof OwnerCodeOps]: (p: OwnerCodeOps[K]["params"]) => Promise<OwnerCodeOps[K]["result"]> };

/** The link code op over `link`. */
export function ownerCodeHandlers(link: OwnerLink): Handlers {
  return {
    "shops.ownerCode": async () => {
      link.live();
      // `shop` null is the sign-in itself, as the route needs. The body is empty: the API takes none or `{}`.
      const answer = await link.write(null, OWNER_CODE_PATH, {});
      if (answer.kind === "ok") {
        const made = decodeOwnerCode(answer.json);
        if (made) return made;
        throw refusal("unavailable");
      }
      if (answer.kind === "signed_out" || answer.kind === "offline") throw refusal(answer.kind);
      // A 4xx the route does not make (it takes no input), a 5xx or an answer that was not JSON: no code that this build can use
      // was made, and asking again is safe, since a new code replaces the last.
      throw refusal("unavailable");
    },
  };
}
