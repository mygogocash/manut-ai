// Plain-word failed and stopped step reasons (item 359b; docs/decisions/359-team-pages.md): translates API attempt
// outcome and reason codes into plain localized sentences for both the job canvas (`work.ts`) and the member page
// (`memberWhy.ts`), while preserving human-readable prose and avoiding RegExp lookbehinds for WebKit compatibility.
import { t, type Key } from "../../i18n";
import type { ShopAttempt } from "./shop";

const KNOWN_REASON_KEYS: Readonly<Record<string, Key>> = {
  budget: "job.reason.budget",
  team_paused: "job.reason.teamPaused",
  member_paused: "job.reason.memberPaused",
  member_off: "job.reason.memberOff",
  deadline: "job.reason.deadline",
  silent: "job.reason.silent",
  lease_expired: "job.reason.silent",
  not_connected: "job.reason.notConnected",
  no_connection: "job.reason.notConnected",
  connection_broken: "job.reason.connectionBroken",
  sign_in_broken: "job.reason.connectionBroken",
  not_my_job: "job.reason.notMyJob",
  consent_required: "job.reason.consentRequired",
  feature_disabled: "job.reason.featureDisabled",
  not_counted_in: "job.reason.notCountedIn",
  provider_error: "job.reason.providerError",
  model_error: "job.reason.providerError",
  model_unavailable: "job.reason.providerError",
  empty_draft: "job.reason.emptyDraft",
  sheet_too_large: "job.reason.sheetTooLarge",
  not_a_sheet: "job.reason.notASheet",
  stopped_before_kept: "job.reason.stoppedBeforeKept",
  unavailable: "job.reason.unavailable",
  cancelled: "job.reason.stopped",
  stopped: "job.reason.stopped",
  owner_stopped: "job.reason.stopped",
  failed: "job.reason.unknown",
  active: "job.reason.unknown",
  unknown: "job.reason.unknown",
};

/** Prefixed API trace code, e.g. `failed: budget` or `cancelled: member_off`. */
const PREFIXED_CODE = /^(failed|cancelled|active)\s*:\s*([a-z][a-z0-9_]{0,63})$/;
/** Bare snake_case API code with at least one underscore and bounded length, never matching long prose. */
const SNAKE_CODE = /^[a-z][a-z0-9]*_[a-z0-9_]{0,62}$/;

/** Translates an API attempt reason code into a plain localized sentence. */
export function reasonWords(code: string): string {
  const key = Object.hasOwn(KNOWN_REASON_KEYS, code) ? KNOWN_REASON_KEYS[code] : undefined;
  if (key) return t(key);
  if (code.endsWith("_unavailable")) return t("job.reason.unavailable");
  return t("job.reason.unknown");
}

/** Translates a raw step reason string when it carries an API outcome/reason code (`"failed: budget"`, `"budget"`,
 *  `"not_connected"`, or an unknown `snake_case` code), while leaving human-readable prose untouched. */
export function plainStepReason(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const prefixed = PREFIXED_CODE.exec(trimmed);
  if (prefixed) return reasonWords(prefixed[2]!);
  if (Object.hasOwn(KNOWN_REASON_KEYS, trimmed)) return reasonWords(trimmed);
  if (SNAKE_CODE.test(trimmed)) return reasonWords(trimmed);
  return trimmed;
}

/** Formats one connected attempt's `found` text for `traceStep`: keeps handoffs (`→ member`), live `"active"`, `"done"`,
 *  and `"awaiting_owner"` intact, and translates failed, lapsed active, and cancelled attempts into plain words. */
export function formatStepOutcome(
  a: Pick<ShopAttempt, "status" | "outcome" | "reason" | "handedTo" | "deadline" | "leaseUntil">,
  live: boolean,
  nowMs: number,
): string {
  if (a.handedTo) return `→ ${a.handedTo}`;
  if (live) return a.outcome || a.status;
  if (a.outcome === "done") return "done";
  if (a.outcome === "awaiting_owner") return "awaiting_owner";
  if (a.outcome === "cancelled") return a.reason ? reasonWords(a.reason) : t("job.reason.stopped");
  if (a.outcome === "failed") return a.reason ? plainStepReason(a.reason) : t("job.reason.unknown");
  if (a.status === "active") {
    if (a.deadline !== null && a.deadline <= nowMs) return reasonWords("deadline");
    if (a.leaseUntil !== null && a.leaseUntil <= nowMs) return reasonWords("silent");
    return reasonWords("unknown");
  }
  return a.reason ? plainStepReason(a.reason) : t("job.reason.unknown");
}
