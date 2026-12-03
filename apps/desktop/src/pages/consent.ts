// Settings › Shop › Permission, the shop's consent to cloud work (item 232), kept apart from the page so it can be tested without
// one: how the consent is said, the one question asked before it is taken back, and how a change reaches the runtime. The rules
// are the API's: the runtime applies them (src/runtime/consent.ts), and nothing here decides who may see or change it.
//
// The words are the approval link's (apps/web/src/approve/strings.ts), as the owner decided on 3 Dec 2026, and one sentence the
// link does not have, which says what taking the consent back does as the API does it (docs/decisions/232-cloud-consent.md).
// Giving it is one press with no question, as on the link: it sends, posts, pays and deletes nothing, and every reply it lets the
// team send still asks the owner first. Taking it back stops the team's work for the shop, so the owner is told what stops first.
import { dayText } from "../app/time";
import { t } from "../i18n";
import type { CloudConsent } from "../runtime/consent";
import { unavailable } from "./load";

/** The team member the link's words name: the one who writes the shop's replies to customers (apps/api/src/pilot.ts,
 *  `MEMBER_NAME`, the name the link's page gives). */
export const REPLY_WRITER = "Nam";

/** The line under the switch: when the consent was given or taken back, or that it never was. */
export function stateLine(c: CloudConsent, nowMs: number): string {
  if (c.at === null) return t("consent.never");
  return t(c.cloudWork ? "consent.on" : "consent.off", { day: dayText(c.at, nowMs) });
}

// ---- the question --------------------------------------------------------------------------------------------------------

export interface ConsentUi {
  /** the question before taking the consent back is open; nothing is changed until the owner answers it */
  asking: boolean;
  /** a change is on its way: nothing else can be asked */
  busy: boolean;
  /** the change on its way gives the consent, which the line under the switch says ("Allowing") */
  giving: boolean;
  /** why the last change did not happen, in the page's words */
  error: string | null;
}

export const CONSENT_START: ConsentUi = { asking: false, busy: false, giving: false, error: null };

export type ConsentAction =
  /** the switch was turned off: the question opens */
  | { type: "ask" }
  /** Not now: the question closes and nothing changes */
  | { type: "cancel" }
  | { type: "begin"; giving: boolean }
  | { type: "done" }
  | { type: "failed"; message: string }
  | { type: "reset" };

/** Moves the page between asking, waiting on the runtime and done. One question at a time, and none while a change is on its way,
 *  so the owner cannot change it twice at once. */
export function consentReduce(s: ConsentUi, a: ConsentAction): ConsentUi {
  switch (a.type) {
    case "ask":
      return s.busy ? s : { ...s, asking: true, error: null };
    case "cancel":
      return s.busy ? s : { ...s, asking: false, error: null };
    case "begin":
      return { ...s, busy: true, giving: a.giving, error: null };
    case "done":
      return CONSENT_START;
    // A refusal keeps the question open, so the owner can read why and try again.
    case "failed":
      return { ...s, busy: false, giving: false, error: a.message };
    case "reset":
      return CONSENT_START;
  }
}

/** What pressing the switch does: on gives the consent at once, as the link's Allow does, and off opens the question, so nothing
 *  is sent until the owner answers it. Nothing while a change is on its way or the question is already open. */
export function switched(ui: ConsentUi, on: boolean): "give" | "ask" | null {
  if (ui.busy || ui.asking) return null;
  return on ? "give" : "ask";
}

// ---- what a refusal says --------------------------------------------------------------------------------------------------

/** What the page says to the runtime's refusals that it words itself, by code, in the owner's language. Any other refusal is said
 *  in the runtime's own words. */
const REFUSALS = new Map<string, () => string>([
  ["owner_only", () => t("consent.err.ownerOnly")],
  ["no_shop", () => t("consent.err.noShop")],
  ["not_found", () => t("rt.notFound")],
]);

export function refusalText(code: string, message: string): string {
  return REFUSALS.get(code)?.() ?? message;
}

/** A refusal that no second try changes: the person is not the shop's owner, is in no shop, or the shop is not theirs. */
export const settled = (code: string): boolean => REFUSALS.has(code);

// ---- how a change reaches the runtime -------------------------------------------------------------------------------------

/** The two things the page asks of the runtime, through the page's own client. */
export interface ConsentCalls {
  /** the consent of the shop the switcher shows */
  read(): Promise<CloudConsent>;
  /** gives or takes back the consent of `shop`, the shop it was read for */
  set(shop: string, cloudWork: boolean): Promise<CloudConsent>;
}

/** What the consent is now and how the page moves on. */
export interface ConsentStep {
  data: CloudConsent;
  action: ConsentAction;
}

/** The consent read again after a change that failed, or the one the page already had when it cannot be read, or when the read is
 *  of another shop because the switcher moved meanwhile. */
async function fresh(calls: ConsentCalls, data: CloudConsent): Promise<CloudConsent> {
  try {
    const next = await calls.read();
    return next.shop === data.shop ? next : data;
  } catch {
    return data;
  }
}

/** Gives (`cloudWork: true`) or takes back (`false`) the consent of the shop it was read for, and says how it went. A change that
 *  failed reads the consent again, as the runtime's words say ("Checking whether it changed"): an answer can be lost on its way
 *  back after the API made the change, and the switch must show what the API keeps. */
export async function consentSet(calls: ConsentCalls, data: CloudConsent, cloudWork: boolean): Promise<ConsentStep> {
  try {
    return { data: await calls.set(data.shop, cloudWork), action: { type: "done" } };
  } catch (e) {
    const why = unavailable(e);
    const message = why.kind === "unavailable" ? refusalText(why.code, why.message) : t("consent.err.unavailable");
    const now = await fresh(calls, data);
    // The API made the change and only its answer was lost: it is done, and the question has nothing left to ask.
    if (now !== data && now.cloudWork === cloudWork) return { data: now, action: { type: "done" } };
    return { data: now, action: { type: "failed", message } };
  }
}
