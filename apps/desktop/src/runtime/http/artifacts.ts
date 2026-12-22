// Artifact links on the connected runtime (docs/pilot-api.md, "Artifact links"): the shop's links, read with its owner's session, a
// page published as a link and a link removed, each only after its ask settled with a yes (src/runtime/artifactAsks.ts).
//
// Rules this module keeps:
// - While Settings › Artifacts › Allow publishing public artifact links is off, nothing here is sent, a read included: every op is
//   refused `switched_off` first.
// - Publishing consumes its local core ask once. Removing opens and settles the server's exact command instead; a local
//   publishing or removal ask grants no server permission. Its consume sends that same request id and exact link id.
// - The list is of the shop the switcher shows, read with its own session; a change goes to the shop its ask names, with that
//   shop's session. Only the owner reads or changes links: a shop the person helps at is refused `owner_only` with nothing sent,
//   and a person in no shop `no_shop`.
// - What the API would refuse is refused here first by the same rules (src/runtime/artifacts.ts), and a publish is sent as exactly
//   `{ title, kind, text }`, with `source: { made, at }` (`at` in milliseconds) when its ask named the made item the page came
//   from (item 1132a), that ask's own source and no other. A removal opens `{ id, title }`, settles the owner's answer, then
//   consumes `{ id, approval }`.
// - What the API answers is read field by field. A link this build cannot read whole makes the list unreadable, rather than leave
//   it out; a link with no `source` (any made before item 1132a) is whole without one. Nothing the person published is kept here:
//   the page holds the list, and no text, title or link reaches the saved read of the shop, an event or a log.
// - A bundle of skills (item 84) also needs Settings › Artifacts › Allow sharing skills by link (`skills_off` otherwise, nothing
//   sent). It is held to the bundle rules again before it is sent, a key in any file included (src/runtime/skillBundle.ts), and
//   sent as exactly `{ title, kind: "skills", skills }`. Publishing one is on the Artifacts page, so it needs both switches; the
//   list alone is also read with only the skills switch on, since installing skills from a link needs the artifact origin it names.
import { t } from "../../i18n";
import { artifactSettings } from "../../lib/artifactLinks";
import { takeSettled } from "../artifactAsks";
import {
  ARTIFACT_KINDS,
  MAX_ARTIFACT_BYTES,
  MAX_ARTIFACTS,
  shareBody,
  shareRefusal,
  sourceOk,
  type ArtifactLink,
  type ArtifactOps,
  type ArtifactSource,
  type Publishing,
} from "../artifacts";
import { OpError } from "../opError";
import { MAX_SKILL_FILES, MAX_SKILLS, skillsBody, skillsPlanRefusal, type BundleRefusal } from "../skillBundle";
import type { OwnerLink } from "./connections";
import type { ShopAnswer } from "./shops";
import { RemovalRequests } from "./removal";
import { isObj } from "../../lib/guards";

const publishUnknown = () => new OpError("publish_outcome_unknown", t("art.err.publishUnknown"));

const ARTIFACTS_PATH = "/v1/artifacts";
const ARTIFACTS_REMOVE_PATH = "/v1/artifacts/remove";

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const PUBLISHING: readonly Publishing[] = ["on", "feature_disabled", "artifact_origin_not_configured"];

/** A link's source as the API answers it, its time from milliseconds to seconds (item 1132a), or null when it is not one: an id by
 *  the rule a publish keeps (`sourceOk`) and a time of whole milliseconds from 0. Any other field of it is not read. */
function decodeSource(v: unknown): ArtifactSource | null {
  if (!isObj(v) || typeof v.at !== "number" || !Number.isSafeInteger(v.at) || v.at < 0) return null;
  const source = { made: v.made, at: v.at / 1000 };
  return sourceOk(source) ? source : null;
}

/** One link of the API's answer, its times in seconds, or null when this build cannot read it whole. A link must be the API's own
 *  https address. A link with no `source`, as every one made before item 1132a, is whole without one; one whose source cannot be
 *  read is not whole. */
export function decodeLink(v: unknown): ArtifactLink | null {
  if (!isObj(v) || typeof v.id !== "string" || v.id === "" || typeof v.title !== "string" || v.title === "") return null;
  if (!(ARTIFACT_KINDS as readonly unknown[]).includes(v.kind)) return null;
  const bytes = num(v.bytes);
  const createdAt = num(v.createdAt);
  if (bytes === null || createdAt === null) return null;
  let url: string | null = null;
  if (v.url !== null) {
    if (typeof v.url !== "string" || !v.url.startsWith("https://")) return null;
    url = v.url;
  }
  const source = v.source === undefined ? undefined : decodeSource(v.source);
  if (source === null) return null;
  return { id: v.id, title: v.title, kind: v.kind as ArtifactLink["kind"], bytes, createdAt: createdAt / 1000, url,
    ...(source ? { source } : {}) };
}

/** `GET /v1/artifacts`, or null when the answer is not one or any link in it cannot be read. An API from before skill links says
 *  neither `skillPublishing` nor `origin`: skills are then off, and no link can be installed from. An origin is kept only when it is
 *  an https origin and nothing more. */
export function decodeList(json: unknown):
  { publishing: Publishing; skillPublishing: Publishing; origin: string | null; links: ArtifactLink[] } | null {
  if (!isObj(json) || !PUBLISHING.includes(json.publishing as Publishing) || !Array.isArray(json.artifacts)) return null;
  const links = json.artifacts.map(decodeLink);
  if (!links.every((l): l is ArtifactLink => l !== null)) return null;
  const skillPublishing = PUBLISHING.includes(json.skillPublishing as Publishing) ? (json.skillPublishing as Publishing) : "feature_disabled";
  const origin = typeof json.origin === "string" && /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(json.origin) ? json.origin : null;
  return { publishing: json.publishing as Publishing, skillPublishing, origin, links };
}

/** A file named in a refusal: `skill/path`, or the skill alone. */
const fileOf = (r: BundleRefusal): string => (r.path ? `${r.skill ?? ""}/${r.path}` : (r.skill ?? ""));

/** What the page says when a bundle cannot be published or installed, naming the file or the skill and never what is in it. */
export function bundleWords(r: BundleRefusal): string {
  const file = fileOf(r);
  switch (r.reason) {
    case "secret":
      return t("skl.err.secret", { file });
    case "acts_alone":
      if (r.why === "field") return t("skl.err.actsField", { file, field: r.field ?? "" });
      if (r.why === "command") return t("skl.err.actsCommand", { file });
      return t("skl.err.actsUnreadable", { file });
    case "bad_path":
      return t("skl.err.badPath", { file });
    case "dot_file":
      return t("skl.err.dotFile", { file });
    case "binary_file":
    case "binary":
      return t("skl.err.binary", { file });
    case "link":
      return t("skl.err.link", { file });
    case "special":
    case "unreadable":
    case "too_deep":
      return t("skl.err.unreadable", { file });
    case "too_large":
      return r.path ? t("skl.err.fileTooLarge", { file }) : t("skl.err.tooLarge", { max: MAX_ARTIFACT_BYTES / 1024 });
    case "too_many":
    case "too_many_files":
      return t("skl.err.tooManyFiles", { max: MAX_SKILL_FILES });
    case "too_many_skills":
      return t("skl.err.tooManySkills", { max: MAX_SKILLS });
    case "no_skills":
      return t("skl.err.none");
    case "no_skill_md":
      return t("skl.err.noSkillMd", { skill: r.skill ?? "" });
    case "bad_name":
      return t("skl.err.badName");
    case "duplicate_name":
      return t("skl.err.duplicateName", { skill: r.skill ?? "" });
    case "duplicate_path":
      return t("skl.err.duplicatePath", { file });
    default:
      return t("skl.err.invalid");
  }
}

/** What the page says when a link op was refused, by its code. Any other refusal is "did not make this change". */
const REFUSED: Record<string, () => string> = {
  switched_off: () => t("art.err.switchedOff"),
  owner_only: () => t("art.err.ownerOnly"),
  no_shop: () => t("art.err.noShop"),
  not_found: () => t("art.err.notFound"),
  not_settled: () => t("art.err.notSettled"),
  feature_disabled: () => t("art.err.featureOff"),
  artifact_origin_not_configured: () => t("art.err.noOrigin"),
  too_many: () => t("art.err.tooMany", { max: MAX_ARTIFACTS }),
  too_large: () => t("art.err.tooLarge", { max: MAX_ARTIFACT_BYTES / 1024 }),
  invalid_title: () => t("art.err.title"),
  invalid_kind: () => t("art.err.kind"),
  invalid_text: () => t("art.err.empty"),
  invalid_source: () => t("art.err.source"),
  skills_off: () => t("skl.err.switchedOff"),
  invalid_skills: () => t("skl.err.invalid"),
};

export const refusal = (code: string): OpError => new OpError(code, (REFUSED[code] ?? (() => t("rt.change.refused")))());

type Handlers = { [K in keyof ArtifactOps]: (p: ArtifactOps[K]["params"]) => Promise<ArtifactOps[K]["result"]> };

/** The artifact ops over `link`. `allowed` is the Settings switch, `skills` its second switch (tests give their own). */
export function artifactHandlers(link: OwnerLink, allowed: () => boolean = () => artifactSettings().publish,
  skills: () => boolean = () => artifactSettings().skills): Handlers {
  const removals = new RemovalRequests();
  const ok = (answer: ShopAnswer, shop: string, changing: boolean): unknown => {
    if (answer.kind === "ok") return answer.json;
    if (answer.kind === "left") throw link.departed(shop, answer.departure);
    if (answer.kind === "refused") throw refusal(answer.code);
    if (answer.kind === "signed_out") throw new OpError("signed_out", t("rt.signedOut"));
    if (answer.kind === "offline") throw new OpError("offline", t("rt.offline"));
    // A 503 that says why publishing cannot happen is a refusal, not an outage.
    if (answer.code === "artifact_origin_not_configured") throw refusal(answer.code);
    throw new OpError("unavailable", changing ? t("rt.change.noReply") : t("art.err.unavailable"));
  };
  /** Before anything: the switch on, and a runtime that is not showing a kept read. */
  const open = () => {
    if (!allowed()) throw refusal("switched_off");
    link.live();
  };
  /** The shop a change names, checked with nothing sent: one of the person's shops, which they own. */
  const target = (shop: string): string => {
    const role = link.roleAt(shop);
    if (!role) throw new OpError("not_found", t("rt.notFound"));
    if (role !== "owner") throw refusal("owner_only");
    return shop;
  };

  return {
    "artifacts.list": async () => {
      // Installing skills from a link needs the origin the list names, so the skills switch alone opens the read too.
      if (!allowed() && !skills()) throw refusal("switched_off");
      link.live();
      const viewed = await link.viewed();
      if (!viewed) throw refusal("no_shop");
      if (viewed.role !== "owner") throw refusal("owner_only");
      const read = decodeList(ok(await link.read(viewed.shop, ARTIFACTS_PATH), viewed.shop, false));
      if (!read) throw new OpError("unavailable", t("art.err.unreadable"));
      return { shop: viewed.shop, ...read };
    },

    "artifacts.publish": async (p) => {
      open();
      const plan = await takeSettled(p.ask, "publish");
      if (!plan) throw refusal("not_settled");
      const shop = target(plan.shop);
      const refused = shareRefusal(plan);
      if (refused) throw refusal(refused);
      const answer = await link.write(shop, ARTIFACTS_PATH, shareBody(plan));
      // Without a usable reply the API may have published already. A known configuration refusal still means no write.
      if (answer.kind === "offline" || (answer.kind === "unavailable" && answer.code !== "artifact_origin_not_configured")) {
        throw publishUnknown();
      }
      const json = ok(answer, shop, true);
      const made = isObj(json) ? decodeLink(json.artifact) : null;
      if (!made) throw publishUnknown();
      return { link: made };
    },

    "artifacts.publishSkills": async (p) => {
      open();
      if (!skills()) throw refusal("skills_off");
      const plan = await takeSettled(p.ask, "skills");
      if (!plan) throw refusal("not_settled");
      const shop = target(plan.shop);
      // The bundle's rules again, a key in any file included, before anything is sent.
      const refused = skillsPlanRefusal(plan);
      if (refused) throw new OpError(refused.reason, bundleWords(refused));
      let json: unknown;
      try {
        json = ok(await link.write(shop, ARTIFACTS_PATH, skillsBody(plan)), shop, true);
      } catch (e) {
        // The API's own switch for skills is said as such: pages may be on while skills are not.
        if (e instanceof OpError && e.code === "feature_disabled") throw new OpError("feature_disabled", t("skl.err.featureOff"));
        if (e instanceof OpError && e.code === "too_large") throw new OpError("too_large", bundleWords({ reason: "too_large" }));
        throw e;
      }
      const made = isObj(json) ? decodeLink(json.artifact) : null;
      if (!made) throw new OpError("unavailable", t("rt.change.unreadable"));
      return { link: made };
    },

    "artifacts.removal": async (p) => {
      open();
      const shop = target(p.plan.shop);
      const json = ok(await link.write(shop, `${ARTIFACTS_PATH}/removal`, { id: p.plan.id, title: p.plan.title }), shop, true);
      const approval = removals.opened(json, shop, p.plan.id, { action: "artifact.remove", artifactId: p.plan.id, title: p.plan.title });
      if (!approval) throw new OpError("unavailable", t("rt.change.unreadable"));
      return approval;
    },
    "artifacts.removalDecision": async (p) => {
      open();
      const held = removals.get(p.approval.id);
      if (!held || held.request.revision !== p.approval.revision) throw refusal("not_settled");
      const shop = target(held.shop);
      const json = ok(await link.write(shop, `${ARTIFACTS_PATH}/removal/decision`, {
        approval: p.approval.id, seenRevision: p.approval.revision, approve: p.approve,
      }), shop, true);
      if (!removals.decided(p.approval.id, json, p.approve)) throw new OpError("unavailable", t("rt.change.unreadable"));
      return {};
    },
    "artifacts.remove": async (p) => {
      open();
      const held = removals.get(p.ask);
      if (!held?.approved) throw refusal("not_settled");
      if (held.request.expiresAt! <= Date.now()) throw refusal("approval_expired");
      const shop = target(held.shop);
      const json = ok(await link.write(shop, ARTIFACTS_REMOVE_PATH, { id: held.target, approval: p.ask }), shop, true);
      if (!isObj(json) || json.id !== held.target) throw new OpError("unavailable", t("rt.change.unreadable"));
      held.approved = false;
      return { id: held.target };
    },
  };
}
