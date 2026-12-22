// The asks before an artifact link is published or removed (item 83). A link can be opened by anyone who has it, so publishing
// one is asked first, every time, as approval-core's kind `public_post`, which only the owner may decide; removing one cannot be
// undone, so it is asked too, as kind `command` (it changes the shop's own records). Each ask is opened here as an approval-core
// request whose detail is exactly what it shows: the shop, the title, the kind, the size and, for a publish, the text itself.
//
// approval-core settles each request once (`packages/approval-core`: a request leaves waiting once, only an option it offered can
// be chosen, an id is never reused). The runtime's `artifacts.publish` and `artifacts.remove` take nothing but an ask's id, and
// `takeSettled` hands them the ask's own detail only when approval-core settled it with a yes, and only once: an ask declined,
// withdrawn, expired, still waiting or already used publishes nothing. So there is no other way to a public link from this app.
// An agent that asks to share a file is shown this same ask, with the file's text in it, and nothing is published until the
// person says yes to that (item 246, src/jobs/shareChats.ts).
// A chat shared as a read-only link (gap-share-chat) is asked the same way, as a `public_post` whose detail names the conversation
// and whether its details are included; the API makes the copy from the conversation it keeps.
//
// On this Mac the person is the owner of the shop whose links they manage: the runtime refuses a shop they only help at before
// anything is asked.
//
// A bundle of skills (item 84) is asked the same way, as a `public_post` whose detail is the exact bundle, every file's text in it.
// Its Yes is refused here (`not_reviewed`, and the ask stays waiting) until every file it shows was opened or the person ticked
// that they looked at every file (fileReview.ts), so an unreviewed bundle cannot reach a yes whatever the page draws.
//
// A page from something the team made names that item and its version (`source`, item 1132a; runtime/made.ts `sharePlanOf`). The
// ask holds the source as part of its detail, by its two fields alone, and a yes publishes exactly that source: `artifacts.publish`
// takes nothing but the ask's id, so no caller can give or swap one afterwards. Its words are `shareSourceText`, which item 1132b
// draws in the ask; until then the ask holds a source it does not show (docs/runtime-adapter.md, "No way round it").
import { InMemoryApprovalStore, type ApprovalOption, type ApprovalRecord } from "@manut/approval-core";
import { dayText, hhmm } from "../app/time";
import { t } from "../i18n";
import type { RemovePlan, SharePlan } from "./artifacts";
import type { ChatSharePlan } from "./chatLinks";
import { FileReview } from "./fileReview";
import { fileKeys, type SkillsPlan } from "./skillBundle";

/** What every ask offers: yes, this once, or no. approval-core has no standing yes, so neither does the ask. */
const ARTIFACT_OPTIONS: readonly ApprovalOption[] = [
  { id: "yes", label: "yes", effect: "approve" },
  { id: "no", label: "no", effect: "decline" },
];

/** Who decides on this Mac, as approval-core records it. */
const DECIDED_BY = "this-mac";

/** How long an ask waits for its answer. One left open longer is refused as expired and asked again. */
export const ASK_WAITS_MS = 15 * 60 * 1000;

type Detail = { what: "publish"; plan: SharePlan } | { what: "remove"; plan: RemovePlan } | { what: "skills"; plan: SkillsPlan }
  | { what: "chat"; plan: ChatSharePlan };

let clock: () => number = () => Date.now();
let store = new InMemoryApprovalStore({ now: () => clock() });
/** The asks a runtime has already acted on. An ask is used once, whatever came of the request it allowed. */
let spent = new Set<string>();
/** Each bundle ask's record of the files looked at. */
let reviews = new Map<string, FileReview>();
let seq = 0;

/** Tests: start from no asks, with a clock of their own. */
export function resetArtifactAsks(now: () => number = () => Date.now()): void {
  clock = now;
  store = new InMemoryApprovalStore({ now: () => clock() });
  spent = new Set();
  reviews = new Map();
}

async function open(kind: "public_post" | "command", detail: Detail): Promise<string> {
  const id = `artifact-${detail.what}-${clock().toString(36)}-${(seq += 1)}`;
  const opened = await store.open({ id, kind, options: ARTIFACT_OPTIONS, detail, expiresAt: clock() + ASK_WAITS_MS });
  if (!opened.ok) throw new Error(opened.refused);
  return id;
}

/** A page's plan as its ask keeps it: a copy of its own, with the source by its two fields alone, so nothing a caller added to the
 *  source is kept. The ask holds the source; item 1132b draws it (`shareSourceText`). */
function sharePlanCopy(plan: SharePlan): SharePlan {
  const { source, ...rest } = plan;
  return source ? { ...rest, source: { made: source.made, at: source.at } } : { ...rest };
}

/** Opens the ask to publish `plan`, and answers its id. Nothing is sent. The ask keeps a copy (and approval-core one of its own), so
 *  a caller that changes its plan after asking, its source included, changes nothing a yes publishes. */
export const askToShare = (plan: SharePlan): Promise<string> => open("public_post", { what: "publish", plan: sharePlanCopy(plan) });

/** The line a publish ask is to show for a page from something the team made (item 1132a), "From “Spring teaser” · version of
 *  21 December, 14:05": the item by the title the ask shows, and the version by when the item last changed, the day as the made
 *  list says it. Null for a page that names no item (a file from this Mac, or one an agent asked to share). The ask holds the
 *  source; item 1132b draws this line in it (`AskPanel`), and until then it is not shown. */
export function shareSourceText(plan: Pick<SharePlan, "title" | "source">, nowMs: number): string | null {
  const source = plan.source;
  if (!source) return null;
  return t("art.ask.source", { item: plan.title.trim(), day: dayText(source.at, nowMs), time: hhmm(new Date(source.at * 1000)) });
}

/** Opens the ask to publish the bundle of skills `plan`, and answers its id. Nothing is sent, and its Yes waits for every file to be
 *  looked at (`reviewOf`). */
export async function askToShareSkills(plan: SkillsPlan): Promise<string> {
  const copy: SkillsPlan = { ...plan, skills: plan.skills.map((s) => ({ name: s.name, files: s.files.map((f) => ({ ...f })) })), scripts: [...plan.scripts] };
  const id = await open("public_post", { what: "skills", plan: copy });
  reviews.set(id, new FileReview(fileKeys(copy.skills)));
  return id;
}

/** The record of what was looked at for bundle ask `id`, which the page marks as files are opened or the tick is set; null for any
 *  other ask. */
export const reviewOf = (id: string): FileReview | null => reviews.get(id) ?? null;

/** Opens the ask to share a chat as `plan` says (gap-share-chat): the conversation, its title and size now, and whether details are
 *  included. A `public_post`, as every link anyone can open is. Nothing is sent. */
export const askToShareChat = (plan: ChatSharePlan): Promise<string> => open("public_post", { what: "chat", plan: { ...plan } });

/** Opens the ask to remove the link `plan` names, and answers its id. Nothing is sent. */
export const askToRemove = (plan: RemovePlan): Promise<string> => open("command", { what: "remove", plan: { ...plan } });

/** What answering an ask did: settled with a yes or a no, or refused by approval-core (`already_decided`, `expired`, `not_found`...),
 *  when nothing may follow it. */
export type ArtifactAnswer = { ok: true; yes: boolean } | { ok: false; refused: string };

/** The person's Yes or No to ask `id`, settled by approval-core's rules. Sends nothing: on a yes, the page then asks the runtime to
 *  act on the ask by its id. */
export async function answerArtifactAsk(id: string, yes: boolean): Promise<ArtifactAnswer> {
  // A bundle not yet looked over cannot be said yes to: nothing is decided, and the ask keeps waiting for the review.
  const review = reviews.get(id);
  if (yes && review && !review.done) return { ok: false, refused: "not_reviewed" };
  const decided = await store.decide({ requestId: id, optionId: yes ? "yes" : "no", seenRevision: 1, decidedBy: DECIDED_BY, role: "owner" },
    { running: {} });
  return decided.ok ? { ok: true, yes } : { ok: false, refused: decided.refused };
}

/** Takes back a waiting ask (the person closed it, or chose another file), so a later answer settles nothing. */
export async function withdrawArtifactAsk(id: string): Promise<void> {
  await store.withdraw(id);
}

/** Where ask `id` stands in approval-core (tests, and a surface that wants to know before it draws its buttons). */
export function artifactAskRecord(id: string): Promise<ApprovalRecord | undefined> {
  return store.get(id);
}

/** The plan ask `id` allows, for the one runtime op that acts on it: its own detail, when approval-core settled it with a yes, it is an
 *  ask of this kind, and it was not used before. It is then used, so a second call answers null whatever the first one did. */
export async function takeSettled(id: unknown, what: "publish"): Promise<SharePlan | null>;
export async function takeSettled(id: unknown, what: "chat"): Promise<ChatSharePlan | null>;
export async function takeSettled(id: unknown, what: "remove"): Promise<RemovePlan | null>;
export async function takeSettled(id: unknown, what: "skills"): Promise<SkillsPlan | null>;
export async function takeSettled(id: unknown, what: Detail["what"]): Promise<SharePlan | RemovePlan | SkillsPlan | ChatSharePlan | null> {
  if (typeof id !== "string") return null;
  const record = await store.get(id);
  // From here to the end nothing waits, so two calls for one ask cannot both find it unused.
  if (!record || record.status !== "decided" || spent.has(id)) return null;
  const chosen = record.request.options.find((option) => option.id === record.decision.optionId);
  const detail = record.request.detail as Detail | undefined;
  if (chosen?.effect !== "approve" || detail?.what !== what) return null;
  if (record.request.kind !== (what === "remove" ? "command" : "public_post")) return null;
  if (what === "skills" && !reviews.get(id)?.done) return null;
  spent.add(id);
  return detail.plan;
}
