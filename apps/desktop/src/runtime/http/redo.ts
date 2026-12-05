// Do it again with a note, on Connected (item 238g; docs/connected-writes.md, 5): what `jobs.redo` sends to `POST /v1/jobs/redo`, what
// it would refuse with nothing sent, how a refusal reads, and what the run's answer comes to. The host sends it with the shop's own
// session and reads the shop again after (host.ts `redoJob`).
import { t } from "../../i18n";
import { isObj } from "../../lib/guards";

export const JOBS_REDO_PATH = "/v1/jobs/redo";
/** The longest note the API takes, in characters once trimmed (apps/api/src/jobs-redo.ts `MAX_NOTE_CHARS`). */
export const MAX_REDO_NOTE = 500;

/** The note as it is sent, trimmed, or the refusal the API would give it: `invalid_note` for a blank one or one over the limit. */
export function redoNote(note: unknown): { note: string } | { refused: "invalid_note"; blank: boolean } {
  const trimmed = typeof note === "string" ? note.trim() : "";
  if (trimmed === "") return { refused: "invalid_note", blank: true };
  if ([...trimmed].length > MAX_REDO_NOTE) return { refused: "invalid_note", blank: false };
  return { note: trimmed };
}

/** A refusal of the redo route, or of the host's own checks, in the owner's words; null for a code with none of its own. */
export function redoWords(code: string, blank = false): string | null {
  switch (code) {
    case "running":
      return t("job.redo.running");
    case "not_redoable":
      return t("job.redo.notRedoable");
    case "team_paused":
      return t("job.redo.paused");
    case "member_off":
      return t("job.redo.memberOff");
    case "member_paused":
      return t("job.redo.memberPaused");
    case "invalid_note":
      return blank ? t("job.redo.blank") : t("job.redo.long", { max: MAX_REDO_NOTE });
    case "consent_required":
      return t("job.redo.consent");
    case "feature_disabled":
      return t("job.redo.switchedOff");
    default:
      return null;
  }
}

/** What the run came to, from the worker run the route answers (`WorkerRun`), or null for an answer that is not one. A member's job
 *  only drafts, so `done` is a new draft. */
export function decodeRedo(json: unknown): { outcome: "drafted" } | { outcome: "failed"; reason: string } | null {
  if (!isObj(json)) return null;
  if (json.outcome === "done") return isObj(json.draft) && typeof json.draft.text === "string" ? { outcome: "drafted" } : null;
  if (json.outcome === "failed") {
    return { outcome: "failed", reason: typeof json.reason === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(json.reason) ? json.reason : "unknown" };
  }
  return null;
}
