// Connected runtime handlers for `team.powers` and `team.setPower` (items 386a and 386b).
// Reads `GET /v1/team/powers?member=` and writes `POST /v1/team/powers` through the owner's shop session,
// failing closed on helper roles (`not_owner`), shop mismatches (`shop_moved`), any write choice outside
// `"ask" | "never"` (`not_offered`), and malformed or oversized wire replies.
import { MAX_NEVER_POWERS, parseWriteChoice } from "@manut/member-grants";
import { t } from "../../i18n";
import type { OpMap } from "../../lib/protocol";
import type { MemberPowers } from "../mission";
import { OpError } from "../opError";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

const TEAM_POWERS_PATH = "/v1/team/powers";

function isObj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function decodePowers(json: unknown, member: string): MemberPowers | null {
  if (!isObj(json)) return null;
  const keys = Object.keys(json);
  if (keys.length !== 2 || !Object.hasOwn(json, "member") || !Object.hasOwn(json, "never")) return null;
  if (json.member !== member || !Array.isArray(json.never) || json.never.length > MAX_NEVER_POWERS) {
    return null;
  }
  if (!json.never.every((item): item is string => typeof item === "string" && item.length > 0 && item.length <= 64)) {
    return null;
  }
  return { member, never: [...json.never] };
}

type TeamPowerOps = Pick<OpMap, "team.powers" | "team.setPower">;
type Handlers = { [K in keyof TeamPowerOps]: (p: TeamPowerOps[K]["params"]) => Promise<TeamPowerOps[K]["result"]> };

export function teamPowerHandlers(link: OwnerLink): Handlers {
  const resolveOwnerShop = async (namedShop: unknown): Promise<string> => {
    const viewed = await link.viewed();
    if (!viewed) throw new OpError("not_found", t("rt.notFound"));
    if (typeof namedShop === "string" && namedShop !== viewed.shop) {
      throw new OpError("shop_moved", t("team.shopMoved"));
    }
    if (viewed.role !== "owner") throw new OpError("not_owner", t("powers.notOwner"));
    return viewed.shop;
  };

  const unwrap = (answer: ShopAnswer, shop: string, changing: boolean): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") {
      if (answer.code === "owner_only") throw new OpError("not_owner", t("powers.notOwner"));
      if (answer.code === "shop_mismatch") throw new OpError("shop_moved", t("team.shopMoved"));
      if (answer.code === "not_offered") throw new OpError("not_offered", t("powers.notOffered"));
      if (answer.code === "not_found" || answer.code === "unknown_member" || answer.code === "unknown_capability") {
        throw new OpError("not_found", t("rt.notFound"));
      }
      throw new OpError(answer.code || "unavailable", changing ? t("powers.notChanged") : t("rt.unavailable"));
    }
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    throw new OpError("unavailable", changing ? t("rt.change.noReply") : t("rt.unavailable"));
  };

  return {
    "team.powers": async (p) => {
      link.live();
      const shop = await resolveOwnerShop(p.shop);
      if (typeof p.member !== "string" || p.member.trim() === "") {
        throw new OpError("not_found", t("rt.notFound"));
      }
      const json = unwrap(
        await link.read(shop, `${TEAM_POWERS_PATH}?member=${encodeURIComponent(p.member)}`),
        shop,
        false,
      );
      const parsed = decodePowers(json, p.member);
      if (!parsed) throw new OpError("unavailable", t("rt.change.unreadable"));
      return parsed;
    },

    "team.setPower": async (p) => {
      link.live();
      const shop = await resolveOwnerShop(p.shop);
      if (typeof p.member !== "string" || p.member.trim() === "" || typeof p.power !== "string" || p.power.trim() === "") {
        throw new OpError("not_found", t("rt.notFound"));
      }
      const choice = parseWriteChoice(p.answer);
      if (choice === null) throw new OpError("not_offered", t("powers.notOffered"));
      const json = unwrap(
        await link.write(shop, TEAM_POWERS_PATH, {
          member: p.member,
          power: p.power,
          answer: choice,
          expectedShop: shop,
        }),
        shop,
        true,
      );
      const parsed = decodePowers(json, p.member);
      if (!parsed) throw new OpError("unavailable", t("rt.change.unreadable"));
      return parsed;
    },
  };
}
