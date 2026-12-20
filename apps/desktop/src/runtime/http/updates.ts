// Manut's update feed on the connected runtime (item 333a; docs/pilot-api.md, "Manut's updates"): `GET /v1/feed` read with the shop's
// own session, as every other read of that shop goes, for the shop the switcher shows. The API decides which posts the session's role
// may see, so a helper is shown only what the owner lets them see, and this module reads what it answers field by field: a post this
// build cannot read is left out rather than guessed at, and an answer that is not this route's is said to be unreadable.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import { OpError } from "../opError";
import { CLOUD_KINDS, CLOUD_MEMBERS, SUMMARY_LANGUAGES, UPDATES_PAGE, type CloudKind, type SummaryLanguage, type SummarySwitch,
  type UpdateOpens, type UpdateOps, type UpdatePost } from "../updates";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

export const FEED_PATH = "/v1/feed";

/** The owner's daily summary switch (item 333b; docs/pilot-api.md, "Manut's daily summary"). */
export const SUMMARY_PATH = "/v1/feed/summary";

const ID = /^[A-Za-z0-9._:-]{1,128}$/;
/** The longest summary the API keeps (`MAX_SUMMARY_CHARS`), in UTF-16 units here: a longer answer is cut rather than drawn whole. */
const SUMMARY_MAX_CHARS = 1_200;

/** The switch as `/v1/feed/summary` answers it, or null when the answer is not one. */
export function decodeSummary(v: unknown): SummarySwitch | null {
  if (!isObj(v) || typeof v.on !== "boolean" || !Number.isInteger(v.hour) || !Number.isInteger(v.minute) || typeof v.timeZone !== "string") {
    return null;
  }
  const hour = v.hour as number;
  const minute = v.minute as number;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const language = (SUMMARY_LANGUAGES as readonly unknown[]).includes(v.language) ? (v.language as SummaryLanguage) : "en";
  const cost = typeof v.maxDailySatang === "number" && Number.isSafeInteger(v.maxDailySatang) && v.maxDailySatang >= 0 ? v.maxDailySatang : null;
  const updatedAt = typeof v.updatedAt === "string" && Number.isFinite(Date.parse(v.updatedAt)) ? v.updatedAt : null;
  return { on: v.on, hour, minute, timeZone: v.timeZone, updatedAt, language, maxDailySatang: cost };
}

function decodeOpens(v: unknown): UpdateOpens | null {
  if (!isObj(v)) return null;
  if (typeof v.task === "string" && ID.test(v.task)) return { task: v.task };
  if (typeof v.routine === "string" && ID.test(v.routine)) return { routine: v.routine };
  if (v.page === "people" || v.page === "team" || v.page === "budget") return { page: v.page };
  return null;
}

/** One post of the API's answer, or null when this build cannot read it. Its params keep only numbers and ids, whatever else came. */
export function decodePost(v: unknown): UpdatePost | null {
  if (!isObj(v) || typeof v.id !== "string" || !ID.test(v.id)) return null;
  if (!(CLOUD_KINDS as readonly unknown[]).includes(v.kind) || !(CLOUD_MEMBERS as readonly unknown[]).includes(v.member)) return null;
  const at = typeof v.at === "string" ? Date.parse(v.at) : Number.NaN;
  const opens = decodeOpens(v.opens);
  if (Number.isNaN(at) || !opens) return null;
  const params: Record<string, string | number> = {};
  if (isObj(v.params)) {
    for (const [name, value] of Object.entries(v.params)) {
      if ((typeof value === "number" && Number.isSafeInteger(value)) || (typeof value === "string" && ID.test(value))) params[name] = value;
    }
  }
  // A summary's words come only with a summary, and a summary with none is not one this build can say.
  const text = v.kind === "summary" && typeof v.text === "string" && v.text.trim() !== "" ? v.text.slice(0, SUMMARY_MAX_CHARS) : undefined;
  if (v.kind === "summary" && text === undefined) return null;
  return { id: v.id, kind: v.kind as CloudKind, member: v.member as string, at, opens, params, ...(text !== undefined ? { text } : {}) };
}

/** `GET /v1/feed`'s answer, or null when it is not one. */
export function decodeFeed(json: unknown): { posts: UpdatePost[]; next: string | null } | null {
  if (!isObj(json) || !Array.isArray(json.posts)) return null;
  const next = typeof json.next === "string" && ID.test(json.next) ? json.next : null;
  return { posts: json.posts.map(decodePost).filter((p): p is UpdatePost => p !== null), next };
}

type Handlers = { [K in keyof UpdateOps]: (p: UpdateOps[K]["params"]) => Promise<UpdateOps[K]["result"]> };

/** The update op over `link`. */
export function updateHandlers(link: OwnerLink): Handlers {
  const ok = (answer: ShopAnswer, shop: string): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw new OpError(answer.code, t("mfeed.err.unavailable"));
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    throw new OpError("unavailable", t("mfeed.err.unavailable"));
  };
  return {
    "updates.list": async (p) => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw new OpError("no_shop", t("mfeed.err.noShop"));
      const query = new URLSearchParams({ limit: String(UPDATES_PAGE) });
      if (p.before !== undefined) {
        if (!ID.test(p.before)) throw new OpError("invalid_request", t("mfeed.err.unavailable"));
        query.set("before", p.before);
      }
      const read = decodeFeed(ok(await link.read(viewed.shop, `${FEED_PATH}?${query.toString()}`), viewed.shop));
      if (!read) throw new OpError("unavailable", t("mfeed.err.unavailable"));
      return { shop: viewed.shop, ...read };
    },
    "updates.summary": async () => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw new OpError("no_shop", t("mfeed.err.noShop"));
      // The switch is the owner's alone: a helper's page shows nothing of it, and the API is not asked.
      if (viewed.role !== "owner") return { shop: viewed.shop, summary: null };
      const summary = decodeSummary(ok(await link.read(viewed.shop, SUMMARY_PATH), viewed.shop));
      if (!summary) throw new OpError("unavailable", t("mfeed.err.unavailable"));
      return { shop: viewed.shop, summary };
    },
    "updates.setSummary": async (p) => {
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw new OpError("no_shop", t("mfeed.err.noShop"));
      // The write is for the shop the owner acted on: if the switcher moved on after the click, nothing is written to the new one.
      if (viewed.shop !== p.shop) throw new OpError("no_shop", t("mfeed.err.noShop"));
      if (viewed.role !== "owner") throw new OpError("owner_only", t("mfeed.summary.ownerOnly"));
      // An edit of the hour alone leaves `on` out, so the API keeps the switch as it holds it now and a stale read here can
      // never turn the summary back on.
      const body: Record<string, unknown> = {};
      if (p.on !== undefined) body.on = p.on;
      if (p.hour !== undefined) body.hour = p.hour;
      if (p.minute !== undefined) body.minute = p.minute;
      if (p.language !== undefined) body.language = p.language;
      const summary = decodeSummary(ok(await link.write(viewed.shop, SUMMARY_PATH, body), viewed.shop));
      if (!summary) throw new OpError("unavailable", t("mfeed.err.unavailable"));
      return { shop: viewed.shop, summary };
    },
  };
}
