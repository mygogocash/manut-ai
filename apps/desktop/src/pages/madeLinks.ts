// Pure helpers and state types for artifact links shown on the Artifacts page's list of what the team made
// (UX #1132b; docs/decisions/ux-1132-artifact-link-mark.md). Kept apart from the page so every rule can be tested
// without rendering a page: matching links by `source.made`, comparing timestamps strictly for "changed after it was
// shared", honoring the single-page limit (`MAX_ARTIFACTS`, 50), counting pre-1132a links without a `source`, and
// classifying stop-sharing errors.
import { dayText, hhmm } from "../app/time";
import { t } from "../i18n";
import { MAX_ARTIFACTS, type ArtifactLink } from "../runtime/artifacts";

/** What the Made list knows about the current workspace's live artifact links:
 *  - `none`: Practice, publishing switched off, or signed out; shows no marks and no sharing error.
 *  - `owner_only`: the signed-in person is a helper; shows no marks and never "Not shared".
 *  - `reading`: first read for this workspace is in flight.
 *  - `failed`: links read failed with no cached links for this workspace; shows "Couldn't check sharing".
 *  - `ready`: links read for `shop` (capped at `MAX_ARTIFACTS`). When `lastKnown` is true, they are from the
 *    last successful read for `shop` (offline or a failed refresh; `checkFailed` is true when a refresh failed). */
export type MadeLinksState =
  | { kind: "none" }
  | { kind: "owner_only" }
  | { kind: "reading" }
  | { kind: "failed" }
  | { kind: "ready"; shop: string; links: ArtifactLink[]; lastKnown: boolean; checkFailed?: boolean };

/** An inline Stop sharing removal ask open for one specific link of one made item. */
export interface LinkStopState {
  shop: string;
  madeId: string;
  madeTitle: string;
  link: ArtifactLink;
  phase: "confirm" | "busy" | "error";
  error: string | null;
  /** Incremented on each failure so focus moves cleanly to Try again even when the same error repeats. */
  errorCount: number;
}

/** Outcome announcement for link actions in the Made section, fed into its single polite live region. */
export type LinkNotice = { kind: "ok" | "err"; text: string; seq: number } | null;

/** Honors `MAX_ARTIFACTS` (50) as one page of links; any extra items past the limit are ignored. */
export function linkPage(links: readonly ArtifactLink[]): ArtifactLink[] {
  return links.length <= MAX_ARTIFACTS ? [...links] : links.slice(0, MAX_ARTIFACTS);
}

/** Live links within the page limit whose `source.made` matches `madeId`. Links without a `source` never match. */
export function linksOf(links: readonly ArtifactLink[], madeId: string): ArtifactLink[] {
  return linkPage(links).filter((l) => l.source?.made === madeId);
}

/** Pre-1132a links (or files from this Mac and skill bundles) that carry no `source`, capped at `MAX_ARTIFACTS`. */
export function unsourcedLinks(links: readonly ArtifactLink[]): ArtifactLink[] {
  return linkPage(links).filter((l) => !l.source);
}

/** True strictly when the item was updated after the shared version (`itemAt > sourceAt`); equal is NOT changed. */
export function changedSince(itemAt: number, sourceAt: number): boolean {
  return Number.isFinite(itemAt) && Number.isFinite(sourceAt) && itemAt > sourceAt;
}

/** When a link was shared, formatted in two locale slots (`day`, `time`) matching `shareSourceText`. */
export function linkWhenText(createdAtSec: number, nowMs: number): string {
  return t("made.links.when", { day: dayText(createdAtSec, nowMs), time: hhmm(new Date(createdAtSec * 1000)) });
}

/** The row mark text for an artifact with `count` (>= 1) live links, labelled as last known when offline/stale. */
export function markText(count: number, lastKnown: boolean): string {
  const who = t("shr.anyone");
  if (count <= 1) return t(lastKnown ? "made.links.markOneOffline" : "made.links.markOne", { who });
  return t(lastKnown ? "made.links.markManyOffline" : "made.links.markMany", { who, n: count });
}

/** Removes one confirmed-stopped link id from a cached list so a failed follow-up read never draws it back. */
export function withoutLinkId(links: readonly ArtifactLink[], id: string): ArtifactLink[] {
  return links.filter((l) => l.id !== id);
}

/** True when the API reported `not_found`, meaning the link was already stopped elsewhere. */
export function isNotFoundError(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === "not_found";
}

/** True when the stop request's outcome is unknown (lost reply or dropped connection). */
export function isUnknownStopOutcome(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "unavailable" || code === "offline";
}

/** True when the approval itself is terminal and a retry needs a fresh `RemovalIntent`. */
export function isTerminalApprovalError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && [
    "approval_expired",
    "approval_not_found",
    "not_settled",
    "superseded",
    "approval_mismatch",
    "approval_owner_mismatch",
  ].includes(code);
}

/** Plain words for a stop-sharing error, falling back to `shr.err.stop`. */
export function stopErrorText(e: unknown): string {
  const msg = (e as { message?: unknown } | null)?.message;
  return typeof msg === "string" && msg.trim() !== "" ? msg : t("shr.err.stop");
}
