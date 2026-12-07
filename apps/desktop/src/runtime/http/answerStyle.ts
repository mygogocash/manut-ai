// Settings › How Manut answers on the connected runtime (item 237x): reads `GET /v1/answers/style` with the viewed
// workspace's session (for both owner and helper) and saves `PUT /v1/answers/style` with the owner's session alone.
//
// Rules this module keeps:
// - Reads and writes target the workspace session (never the sign-in's own tenant), and `answers.set` targets `p.shop`
//   (the workspace read from), never whatever the switcher moved to meanwhile.
// - Helpers may read (`editable: false`), while `answers.set` refuses helpers client-side (`owner_only`) with nothing
//   sent, matching the API's 403 `owner_only`.
// - Invalid tones/lengths, instructions over 500 code points (`too_long`) and approval-weakening instructions
//   (`weakens_approvals`) are refused client-side before sending and mapped cleanly if returned by the API.
// - While showing a cached offline read (`link.live()`), both read and write fail closed with `offline`.
import { maskSecrets } from "@manut/mask-secrets";
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import {
  checkAnswerInstructions,
  isAnswerLength,
  isAnswerTone,
  MAX_ANSWER_INSTRUCTIONS_CHARS,
  validateAnswerStylePatch,
  type AnswerStyleOps,
  type WorkspaceAnswerStyle,
} from "../answerStyle";
import { OpError } from "../mock/host";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

export const ANSWER_STYLE_PATH = "/v1/answers/style";

function seconds(value: unknown): number | undefined {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? undefined : ms / 1000;
}

/** Strictly decodes `{ tone, length, instructions, updatedAt }` from `GET` / `PUT /v1/answers/style`; null if malformed. */
export function decodeAnswerStyle(json: unknown): Omit<WorkspaceAnswerStyle, "shop" | "editable"> | null {
  if (!isObj(json) || !isAnswerTone(json.tone) || !isAnswerLength(json.length) || typeof json.instructions !== "string") {
    return null;
  }
  if (json.updatedAt === null) return { tone: json.tone, length: json.length, instructions: json.instructions, at: null };
  const at = seconds(json.updatedAt);
  return at === undefined ? null : { tone: json.tone, length: json.length, instructions: json.instructions, at };
}

const REFUSED: Record<string, () => string> = {
  owner_only: () => t("ans.err.ownerOnly"),
  no_shop: () => t("ans.err.noShop"),
  not_found: () => t("rt.notFound"),
  too_long: () => t("ans.err.tooLong", { max: MAX_ANSWER_INSTRUCTIONS_CHARS }),
  weakens_approvals: () => t("ans.err.weakensApprovals"),
};

const refusal = (code: string, changing = false): OpError =>
  new OpError(code, (REFUSED[code] ?? (() => (changing ? t("rt.change.refused") : t("ans.err.unavailable"))))());

type Handlers = { [K in keyof AnswerStyleOps]: (p: AnswerStyleOps[K]["params"]) => Promise<AnswerStyleOps[K]["result"]> };

/** The two `answers.*` ops over `link`. */
export function answerStyleHandlers(link: OwnerLink): Handlers {
  const ok = (answer: ShopAnswer, shop: string, changing: boolean): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw refusal(answer.code, changing);
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    throw new OpError("unavailable", changing ? t("rt.change.noReply") : t("ans.err.unavailable"));
  };

  const targetOwner = (shop: unknown): string => {
    const role = typeof shop === "string" ? link.roleAt(shop) : undefined;
    if (!role) throw refusal("not_found", true);
    if (role !== "owner") throw refusal("owner_only", true);
    return shop as string;
  };

  return {
    "answers.read": async () => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw refusal("no_shop");
      const decoded = decodeAnswerStyle(ok(await link.read(viewed.shop, ANSWER_STYLE_PATH), viewed.shop, false));
      if (!decoded) throw new OpError("unavailable", t("ans.err.unreadable"));
      return { shop: viewed.shop, ...decoded, editable: viewed.role === "owner" };
    },

    "answers.set": async (p) => {
      link.live();
      const shop = targetOwner(p.shop);
      const checked = validateAnswerStylePatch(Object.fromEntries(Object.entries(p).filter(([name]) => name !== "shop")));
      if (!checked.ok) throw refusal(checked.reason, true);
      const payload = { ...checked.patch };
      // Mask any pasted secrets client-side before PUT so credentials never leave the device and match stored text.
      if (payload.instructions !== undefined) {
        const masked = checkAnswerInstructions(maskSecrets(payload.instructions));
        if (!masked.ok) throw refusal(masked.reason === "invalid_type" ? "invalid_request" : masked.reason, true);
        payload.instructions = masked.instructions;
      }
      // Only the changed fields go, and the API merges them into its stored record, so a save never writes back an
      // older copy of a field this client did not change.
      const decoded = decodeAnswerStyle(ok(await link.put(shop, ANSWER_STYLE_PATH, payload), shop, true));
      if (
        !decoded ||
        (payload.tone !== undefined && decoded.tone !== payload.tone) ||
        (payload.length !== undefined && decoded.length !== payload.length) ||
        (payload.instructions !== undefined && decoded.instructions !== payload.instructions)
      ) {
        throw new OpError("unavailable", t("rt.change.unreadable"));
      }
      return { shop, ...decoded, editable: true };
    },
  };
}
