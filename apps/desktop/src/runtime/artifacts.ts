import type { RemovalApproval } from "./removalIntent";
// What the Artifacts page asks of a runtime about the shop's artifact links (item 83; docs/pilot-api.md, "Artifact links"): the
// links the owner made, a page published as a link anyone with it can open, and a link removed. Like the memory, routine and People
// ops, the shapes live here beside the runtime, and `OpMap` in lib/protocol.ts extends them, so a runtime that does not answer one
// does not compile.
//
// A link is public, so neither change takes what to publish or remove from its caller. `artifacts.publish` and `artifacts.remove`
// take only the id of an ask the person settled through approval-core (artifactAsks.ts), and the runtime reads what to do from that
// ask: exactly the title, the kind and the text the person was shown, and once. There is no op that publishes or removes anything
// else, so the page, an agent or anything else in this app has one way to a public link: the ask.
//
// The limits are the API's (apps/api/src/artifact-store.ts), checked here first so nothing the API would refuse is ever sent, and
// so the ask never shows a page that could not be published.

/** What a link can be: an HTML or Markdown page, or a bundle of skills (item 84, src/runtime/skillBundle.ts). */
export const ARTIFACT_KINDS = ["html", "markdown", "skills"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];
/** The two kinds of page a file can be shared as. */
const PAGE_KINDS = ["html", "markdown"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

/** The most text one page holds, in UTF-8 bytes (`MAX_ARTIFACT_BYTES` in the API). */
export const MAX_ARTIFACT_BYTES = 128 * 1024;
/** The largest body the shell's request command sends (src-tauri/src/api_link.rs). */
export const MAX_REQUEST_BYTES = 256 * 1024;
/** The longest title (`MAX_TITLE` in the API), in characters as JavaScript counts them. */
export const MAX_TITLE = 120;
/** The most links one shop holds (`MAX_ARTIFACTS` in the API). */
export const MAX_ARTIFACTS = 50;
/** The longest id a link's source names (`MAX_SOURCE_MADE` in the API), in characters. */
export const MAX_SOURCE_MADE = 200;
/** A source's id: the made list's id rule (`CURSOR_ID` in http/made.ts), which the API keeps for a link's source (`SOURCE_MADE`). */
const SOURCE_MADE = new RegExp(`^[A-Za-z0-9._:-]{1,${MAX_SOURCE_MADE}}$`);

/** Which of the team's made items a page is, and which version of it (item 1132a): the item's id (`MadeItem.id`) and when it last
 *  changed, in seconds (`MadeItem.at`). A link keeps it, so the owner's list can say which item and version each link opens. */
export interface ArtifactSource {
  made: string;
  /** when the item last changed, in seconds, as the made list says it */
  at: number;
}

/** Whether publishing is open now, as the API says it: on, switched off by the operator, or with no web address for links yet. */
export type Publishing = "on" | "feature_disabled" | "artifact_origin_not_configured";

/** One of the shop's links. `url` is the public link; null while the API has no web address for links. */
export interface ArtifactLink {
  id: string;
  title: string;
  kind: ArtifactKind;
  /** the page's size in UTF-8 bytes */
  bytes: number;
  /** when it was published, in seconds */
  createdAt: number;
  url: string | null;
  /** the made item and version the page came from, its time in seconds; absent for a file shared from this Mac, a bundle of skills,
   *  and every link made before item 1132a */
  source?: ArtifactSource;
}

/** What one ask to publish shows, and all that is published when it is settled with a yes. */
export interface SharePlan {
  /** the shop it is published for, as `artifacts.list` named it */
  shop: string;
  title: string;
  kind: PageKind;
  text: string;
  /** the text's size in UTF-8 bytes */
  bytes: number;
  /** the made item and version the page is, for something the team made (`sharePlanOf`); absent for a file from this Mac or one an
   *  agent asked to share. The ask holds it, and a publish sends exactly it (artifactAsks.ts). */
  source?: ArtifactSource;
}

/** What one ask to remove a link shows, and the link it removes when it is settled with a yes. */
export interface RemovePlan {
  shop: string;
  id: string;
  title: string;
  url: string | null;
}

export interface ArtifactOps {
  /** The links of the shop the switcher shows, newest first, the shop they were read for, and whether publishing is open now. Refused
   *  `owner_only` for a shop the person only helps at, and `no_shop` while they are in none. */
  "artifacts.list": {
    params: Record<string, never>;
    /** `skillPublishing`: whether bundles of skills can be published now (item 84); `origin`: the links' own web address, which a
     *  link to install skills from must be on, or null while there is none. */
    result: { shop: string; publishing: Publishing; skillPublishing: Publishing; origin: string | null; links: ArtifactLink[] };
  };
  /** Publishes the page ask `ask` showed, once that ask was settled with a yes (artifactAsks.ts). Refused `not_settled` for any other
   *  ask, and for one already used. */
  "artifacts.publish": { params: { ask: string }; result: { link: ArtifactLink } };
  /** Publishes the bundle of skills ask `ask` showed (item 84), once it was settled with a yes after every file was looked at.
   *  Refused `skills_off` while Settings › Artifacts › Allow sharing skills by link is off, and `not_settled` for any other ask. */
  "artifacts.publishSkills": { params: { ask: string }; result: { link: ArtifactLink } };
  "artifacts.removal": { params: { plan: RemovePlan }; result: RemovalApproval };
  "artifacts.removalDecision": { params: { approval: RemovalApproval; approve: boolean }; result: Record<string, never> };
  /** Removes the link ask `ask` named, once that ask was settled with a yes. */
  "artifacts.remove": { params: { ask: string }; result: { id: string } };
}

/** The kind of page a file name says, or null for a file that is neither HTML nor Markdown. */
export function kindOfFile(name: string): PageKind | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name.trim())?.[1]?.toLowerCase();
  if (ext === "html" || ext === "htm") return "html";
  if (ext === "md" || ext === "markdown") return "markdown";
  return null;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/** A title for a page from its file's name: the name without its extension, on one line, cut to `MAX_TITLE`. */
export function titleOfFile(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/\.[A-Za-z0-9]+$/, "");
  return base.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE).trim();
}

/** Whether the API would take `title` as one: 1 to `MAX_TITLE` characters once trimmed, with no control or line-separator character. */
export function titleOk(title: unknown): title is string {
  if (typeof title !== "string") return false;
  const trimmed = title.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_TITLE && !new RegExp(CONTROL.source).test(trimmed);
}

export const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/** Whether the API would take `source` as a page's source: an id by the made list's rule, and a time in seconds that is a whole,
 *  safe number of milliseconds from 0 once rounded, which is how a publish sends it (`shareBody`). */
export function sourceOk(source: unknown): source is ArtifactSource {
  // The shape is checked here rather than with lib/guards.ts: a second window reaches this module (through jobs/shareBlocks.ts),
  // and windows/secondary.test.ts counts every module it reaches.
  if (typeof source !== "object" || source === null || Array.isArray(source)) return false;
  const { made, at } = source as { made?: unknown; at?: unknown };
  if (typeof made !== "string" || !SOURCE_MADE.test(made)) return false;
  return typeof at === "number" && Number.isFinite(at) && at >= 0 && Number.isSafeInteger(Math.round(at * 1000));
}

/** What a publish sends, exactly: the fields the API reads and nothing else. A page's source goes as its item's id and its version in
 *  whole milliseconds, the API's unit for every time, and only those two fields of it. */
export const shareBody = (plan: Pick<SharePlan, "title" | "kind" | "text" | "source">) => ({
  title: plan.title.trim(),
  kind: plan.kind,
  text: plan.text,
  ...(plan.source ? { source: { made: plan.source.made, at: Math.round(plan.source.at * 1000) } } : {}),
});

/** Why the API would refuse to publish this page, by its code, or null when it would take it: a title it can show, a kind it knows,
 *  text that is there and not over `MAX_ARTIFACT_BYTES`, a source it takes when there is one, and a body the shell can send. */
export function shareRefusal(plan: Pick<SharePlan, "title" | "kind" | "text" | "source">):
  "invalid_title" | "invalid_kind" | "invalid_text" | "invalid_source" | "too_large" | null {
  if (!titleOk(plan.title)) return "invalid_title";
  if (!(PAGE_KINDS as readonly string[]).includes(plan.kind)) return "invalid_kind";
  if (typeof plan.text !== "string" || plan.text.length === 0) return "invalid_text";
  if (plan.source !== undefined && !sourceOk(plan.source)) return "invalid_source";
  if (utf8Bytes(plan.text) > MAX_ARTIFACT_BYTES || utf8Bytes(JSON.stringify(shareBody(plan))) > MAX_REQUEST_BYTES) return "too_large";
  return null;
}
