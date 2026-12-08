// Chat links on the connected runtime (docs/pilot-api.md, "Chat links"; docs/decisions/gap-share-chat.md): a conversation with Buddy
// shared as a read-only link for seven days, the shop's open links, and stopping one.
//
// Rules this module keeps:
// - While Settings › Artifacts › Allow sharing chats by link is off, nothing here is sent, a read included: every op is refused
//   `switched_off` first.
// - A link is made only from an ask the person settled with a yes (src/runtime/artifactAsks.ts, `askToShareChat`), taken once. That
//   one yes then goes through the API's own ask (item 331f, docs/decisions/331f-share-ask.md), the only way the API makes a link:
//   `POST /v1/chat-links/ask` with exactly `{ thread, includeDetails }`, the API's id of the conversation the ask named, then
//   `POST /v1/chat-links/ask/decision` with the person's answer, with the session of the shop it is of. The API's ask must name
//   what the person said yes to here (that conversation, that details choice); one that names anything else is answered no, so
//   a yes here never settles a different ask there. The API makes the copy from what it keeps, so no text of the desktop's is
//   ever sent.
// - Only the owner shares Buddy's conversations: a helper made none of them (the API refuses a helper any chat), so a shop the person
//   helps at is refused `not_yours` with nothing sent. The list and a stop go with the session of the shop they name.
// - A conversation the API does not keep (any chat but Buddy's conversations, one this run no longer knows, one whose first message
//   has not been sent) is refused `not_shareable` with nothing sent.
// - What the API answers is read field by field, and a link that cannot be read whole makes the list unreadable rather than leave it
//   out. Nothing is kept here: the link is handed to the page that made it, which copies it, and is never written anywhere.
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";
import { artifactSettings } from "../../lib/artifactLinks";
import { takeSettled } from "../artifactAsks";
import type { ChatLink, ChatLinkOps, ChatPublishing } from "../chatLinks";
import { OpError } from "../opError";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";

const LINKS_PATH = "/v1/chat-links";
const STOP_PATH = "/v1/chat-links/stop";
const ASK_PATH = "/v1/chat-links/ask";
const DECISION_PATH = "/v1/chat-links/ask/decision";
const PUBLISHING: readonly ChatPublishing[] = ["on", "feature_disabled", "web_origin_not_configured"];
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** One link of the API's answer, its times in seconds, or null when this build cannot read it whole. */
export function decodeChatLink(v: unknown): ChatLink | null {
  if (!isObj(v) || typeof v.id !== "string" || v.id === "" || typeof v.thread !== "string" || typeof v.title !== "string") return null;
  if (typeof v.includeDetails !== "boolean") return null;
  const [createdAt, expiresAt, opens, messages] = [num(v.createdAt), num(v.expiresAt), num(v.opens), num(v.messages)];
  if (createdAt === null || expiresAt === null || opens === null || messages === null) return null;
  return { id: v.id, thread: v.thread, title: v.title, includeDetails: v.includeDetails, createdAt: createdAt / 1000,
    expiresAt: expiresAt / 1000, opens, messages };
}

/** `GET /v1/chat-links`, or null when the answer is not one or any link in it cannot be read. */
export function decodeChatLinks(json: unknown): { publishing: ChatPublishing; links: ChatLink[] } | null {
  if (!isObj(json) || !PUBLISHING.includes(json.publishing as ChatPublishing) || !Array.isArray(json.links)) return null;
  const links = json.links.map(decodeChatLink);
  if (!links.every((l): l is ChatLink => l !== null)) return null;
  return { publishing: json.publishing as ChatPublishing, links };
}

const REFUSED: Record<string, () => string> = {
  switched_off: () => t("shr.err.switchedOff"),
  not_yours: () => t("shr.err.notYours"),
  owner_only: () => t("shr.err.notYours"),
  no_shop: () => t("shr.err.noShop"),
  not_found: () => t("shr.err.notFound"),
  thread_not_found: () => t("shr.err.notShareable"),
  not_shareable: () => t("shr.err.notShareable"),
  not_settled: () => t("shr.err.notSettled"),
  feature_disabled: () => t("shr.err.featureOff"),
  web_origin_not_configured: () => t("shr.err.featureOff"),
  too_many: () => t("shr.err.tooMany"),
};

/** The yes was sent but its answer did not come back whole: the link may exist, and the list of open links is where to see it. */
export const unconfirmed = (): OpError => new OpError("unconfirmed", t("shr.err.unconfirmed"));

export const chatLinkRefusal = (code: string): OpError => new OpError(code, (REFUSED[code] ?? (() => t("shr.err.create")))());

type Handlers = { [K in keyof ChatLinkOps]: (p: ChatLinkOps[K]["params"]) => Promise<ChatLinkOps[K]["result"]> };
type Target = (bot: string, thread: string) => { shop: string; api: string; title: string; messages: number } | null;

/** The chat link ops over `link`. `target` finds a conversation the API keeps (BuddyChat's `shareTarget`, for Buddy's own); `allowed`
 *  is the Settings switch (tests give their own). */
export function chatLinkHandlers(link: OwnerLink, target: Target, allowed: () => boolean = () => artifactSettings().chats): Handlers {
  /** `changing` is a write; `deciding` is the one write whose yes may have made a link, so a lost answer to it is unknown, not a failure. */
  const ok = (answer: ShopAnswer, shop: string, changing: boolean, deciding = false): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw chatLinkRefusal(answer.code);
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    // The API answers this 503 before it reads the ask or makes anything (chat-links.ts), so it is a known refusal even to the
    // decision's yes, and is read before the unknown below (CodeRabbit on #847).
    if (answer.kind === "unavailable" && answer.code === "web_origin_not_configured") throw chatLinkRefusal(answer.code);
    // The decision's yes may have reached the API and made the link before its answer was lost, so it is said as unknown (rule 7).
    if (deciding) throw unconfirmed();
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    throw new OpError("unavailable", changing ? t("shr.err.create") : t("shr.err.unavailable"));
  };
  const open = () => {
    if (!allowed()) throw chatLinkRefusal("switched_off");
    link.live();
  };
  /** The conversation, checked with nothing sent: one the API keeps, of a shop the person owns. */
  const conversation = (bot: string, thread: string) => {
    const found = target(bot, thread);
    if (!found) throw chatLinkRefusal("not_shareable");
    const role = link.roleAt(found.shop);
    if (!role) throw chatLinkRefusal("not_found");
    if (role !== "owner") throw chatLinkRefusal("not_yours");
    return found;
  };

  return {
    "chatLinks.target": async (p) => {
      open();
      const found = conversation(p.bot, p.thread);
      return { shop: found.shop, title: found.title, messages: found.messages };
    },

    "chatLinks.list": async () => {
      open();
      const viewed = await link.viewed();
      if (!viewed) throw chatLinkRefusal("no_shop");
      // A helper's own links are listed too: the API answers only the ones they made.
      const read = decodeChatLinks(ok(await link.read(viewed.shop, LINKS_PATH), viewed.shop, false));
      if (!read) throw new OpError("unavailable", t("shr.err.unavailable"));
      return { shop: viewed.shop, ...read };
    },

    "chatLinks.create": async (p) => {
      open();
      const plan = await takeSettled(p.ask, "chat");
      if (!plan) throw chatLinkRefusal("not_settled");
      const found = conversation(plan.bot, plan.thread);
      // The ask named this conversation of this shop; a conversation that moved shops since is not the one the person said yes to.
      if (found.shop !== plan.shop) throw chatLinkRefusal("not_settled");
      const opened = ok(await link.write(found.shop, ASK_PATH, { thread: found.api, includeDetails: plan.includeDetails }), found.shop, true);
      const request = isObj(opened) && isObj(opened.request) ? opened.request : null;
      const detail = request && isObj(request.detail) ? request.detail : null;
      if (!request || typeof request.id !== "string" || !Number.isSafeInteger(request.revision) || !detail) {
        throw new OpError("unavailable", t("shr.err.create"));
      }
      const same = detail.action === "chat.link.create" && detail.threadId === found.api && detail.includeDetails === plan.includeDetails;
      // The owner may have switched sharing off while the ask was on its way: that no is the owner's, so the ask is declined.
      // The API holds no copy of the switch, so a change after this line and before it settles cannot be caught here.
      const stillOn = allowed();
      const approve = same && stillOn;
      // Only a yes can have made a link; a no that was lost changed nothing worth warning about, so it keeps the plain failure.
      const json = ok(await link.write(found.shop, DECISION_PATH, { approval: request.id, seenRevision: request.revision, approve }),
        found.shop, true, approve);
      if (!stillOn) throw chatLinkRefusal("switched_off");
      if (!same) throw chatLinkRefusal("not_settled");
      const made = isObj(json) && isObj(json.link) ? decodeChatLink(json.link) : null;
      const url = isObj(json) && isObj(json.link) && typeof json.link.url === "string" && /^https?:\/\//.test(json.link.url) ? json.link.url : null;
      // A yes that answered 200 without a link we can read may still have made one.
      if (!made || !url) throw unconfirmed();
      return { link: made, url };
    },

    "chatLinks.stop": async (p) => {
      // Stopping only takes a link down, so it is open with the switch off too: a link made before can always be stopped.
      link.live();
      if (!link.roleAt(p.shop)) throw chatLinkRefusal("not_found");
      const json = ok(await link.write(p.shop, STOP_PATH, { id: p.id }), p.shop, true);
      if (!isObj(json) || json.id !== p.id) throw new OpError("unavailable", t("shr.err.stop"));
      return { id: p.id };
    },
  };
}
