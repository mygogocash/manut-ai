// A routine said in the owner's own words, read on Connected through the workspace's free allowance (item 237t2;
// docs/pilot-api.md, "A routine in the owner's words"): `POST /v1/buddy/hosted/routine` with exactly `{ requestId, words }`,
// with the owner session of the workspace whose routines are shown. The API asks the gateway's one model with a fixed
// instruction it holds itself, reads the model's answer with `@manut/routine-rules`' strict reader, and answers only the
// reading (`{ proposal: { action, trigger } }`) or which part was unclear. Nothing is kept: the card the page shows is made
// here by `proposalOf`, through the package's `createRoutine`, so whether the routine asks first is the package's call and
// never the model's, and only Add this routine (`routine.create`) keeps it.
//
// Rules this module keeps:
// - The owner's words go only in the request's body. No error, log or answer here carries them.
// - One request per Enter. `request` is the page's id for that Enter, made before the call; the API's meter refuses a second
//   delivery of it (409 `already_sent`), so the session layer's second post after a 401 spends the allowance once. Nothing
//   here posts again.
// - A lost answer, a transport that reports the link gone (the shell ends a timeout or a dropped connection as "offline", after the POST may have been counted), an answer past `PROPOSE_WAIT_MS` and a second delivery are each "we could not confirm" (`unconfirmed`):
//   the call may have been made and counted. No card is made up and nothing is asked again by itself.
// - Each state of the allowance says itself: off (`allowance_off`), spent (`allowance_used`), unreachable
//   (`allowance_unreachable`), no consent to cloud work (`consent_required`). `needs_model` is left only for an API that has
//   no such route at all, where there truly is no model to ask.
import { routineAnswerOf, type ActionKind, type Trigger } from "@manut/routine-rules";
import { t } from "../../i18n";
import { OpError } from "../opError";
import { proposalOf, type RoutineProposal } from "../routines";
import type { OwnerLink } from "./connections";

export const HOSTED_ROUTINE_PATH = "/v1/buddy/hosted/routine";

/** How long the page waits for the reading, in milliseconds. The API makes one small call (a few dozen tokens of answer), which
 *  takes a few seconds; past this the request is left to finish on its own and the owner is told we could not confirm, since
 *  it may have been made and counted. */
export const PROPOSE_WAIT_MS = 45_000;

/** The id of one Enter (`REQUEST_ID` in apps/api/src/buddy-hosted.ts, the meter's `requestKey`). */
export const PROPOSE_REQUEST = /^[A-Za-z0-9_-]{16,64}$/;

const unconfirmed = () => new OpError("unconfirmed", t("routines.words.unconfirmed"));
const unreachable = () => new OpError("allowance_unreachable", t("routines.words.unreachable"));
/** What could not be told, in words of the model's reading: Practice's own unclear words say that it reads English only, which is
 *  not so of a model, so these have their own. */
const unclear = (part: "when" | "what" | "answer") =>
  part === "when" ? new OpError("unclear_when", t("routines.words.modelWhen"))
    : part === "what" ? new OpError("unclear_what", t("routines.words.modelWhat"))
      : new OpError("unclear", t("routines.words.unclear"));

/** The API's answer read strictly: a proposal's reading, or which part was unclear; null for anything else. */
function readingOf(json: unknown): { action: ActionKind; trigger: Trigger } | { unclear: "when" | "what" | "answer" } | null {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const keys = Object.keys(json);
  if (keys.length !== 1) return null;
  const value = json as Record<string, unknown>;
  if (keys[0] === "unclear") {
    return value.unclear === "when" || value.unclear === "what" || value.unclear === "answer" ? { unclear: value.unclear } : null;
  }
  if (keys[0] !== "proposal") return null;
  const answer = routineAnswerOf(value.proposal);
  return answer && !("unclear" in answer) ? answer : null;
}

/** Reads `words` as a routine for `shop` through the allowance, as one request named `request`. The proposal, or an `OpError`
 *  that says what is known. `waitMs` exists for tests. */
export async function proposeThroughAllowance(link: OwnerLink, shop: string, words: string, request: string,
  waitMs = PROPOSE_WAIT_MS): Promise<{ proposal: RoutineProposal }> {
  if (!PROPOSE_REQUEST.test(request)) throw new OpError("invalid_request", t("rt.change.refused"));
  const name = words.trim();
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), waitMs)));
  let answer: Awaited<ReturnType<OwnerLink["write"]>> | "late";
  try {
    answer = await Promise.race([link.write(shop, HOSTED_ROUTINE_PATH, { requestId: request, words: name }, stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
  if (answer === "late") {
    // A request that has not left yet never will; one that has is left to finish, and its answer is dropped.
    stop.abort();
    throw unconfirmed();
  }
  switch (answer.kind) {
    case "ok": {
      const reading = readingOf(answer.json);
      if (!reading) throw unclear("answer");
      if ("unclear" in reading) throw unclear(reading.unclear);
      // The package makes the card from the reading, with the owner's words as its name, exactly as Practice's reader does.
      const proposal = proposalOf(name, reading.action, reading.trigger);
      if (!proposal) throw unclear("answer");
      return { proposal };
    }
    case "refused":
      switch (answer.code) {
        case "not_enabled":
          throw new OpError("allowance_off", t("routines.words.off"));
        case "allowance_used":
          throw new OpError("allowance_used", t("routines.words.spent"));
        case "consent_required":
          throw new OpError("consent_required", t("routines.words.consent"));
        // The meter has this Enter already: it went before and its answer was lost on the way.
        case "already_sent":
          throw unconfirmed();
        case "not_sent":
          throw unreachable();
        default:
          // A 404 with no code of the allowance's is an API that has no such route: there is no model to ask.
          if (answer.status === 404) throw new OpError("needs_model", t("routines.wordsNotYet"));
          if (answer.status === 429) throw unreachable();
          throw new OpError(answer.code || "refused", t("rt.change.refused"));
      }
    case "left":
      throw link.departed(shop, answer.departure);
    case "signed_out":
      throw new OpError("signed_out", t("rt.signedOut"));
    case "offline":
      // The shell says offline for a timeout or a dropped connection too, after the API may have taken and charged the POST, so
      // this is a lost answer and not a refusal. (The host refuses the op outright, with nothing sent, while only the kept read shows.)
      throw unconfirmed();
    case "unavailable":
      // A 5xx with a code is the API's own answer that nothing was made (`hosted_unavailable`, `not_configured`, a provider's
      // failure); with none, the answer was lost and the call may have been made.
      if (answer.code) throw unreachable();
      throw unconfirmed();
  }
}
