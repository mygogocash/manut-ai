// Which mode the relay link runs in (item 274), from the two kept choices: Reach this Mac from your phone, and the
// webhook-only link a workflow's webhook card offers. Kept apart from state.ts, which builds the whole app's RemoteMac,
// so the rule is tested alone.
import type { RemoteMode } from "./host";

export interface KeptChoice {
  readonly on: boolean;
  readonly consent: { readonly at: number; readonly version: number } | null;
}

/** The version of the webhook-only sheet's words (`wf.hook.only.consent`). Raise it whenever their promise changes. */
export const HOOKS_ONLY_CONSENT_VERSION = 1;

/** Whether `choice` is on under a sheet at least as new as `version`: the safe reading of an old consent is "ask again". */
export function choiceHolds(choice: KeptChoice, version: number): boolean {
  return choice.on && choice.consent !== null && choice.consent.version >= version;
}

/** The mode the link should run in, or null for none. The phone switch wins, since its link carries webhooks too; the
 *  webhook-only one is used only while that switch is off, so turning the phone switch off leaves a person who asked for
 *  webhooks with them, and phones out. */
export function linkMode(phones: KeptChoice, phonesVersion: number, hooks: KeptChoice): RemoteMode | null {
  if (choiceHolds(phones, phonesVersion)) return "phones";
  if (choiceHolds(hooks, HOOKS_ONLY_CONSENT_VERSION)) return "hooks";
  return null;
}

/** Reads a kept choice. Anything unreadable is off with no consent. */
export function readKept(raw: string | null | undefined): KeptChoice {
  try {
    const saved = raw ? (JSON.parse(raw) as { on?: unknown; consent?: { at?: unknown; version?: unknown } | null }) : null;
    const consent = saved?.consent;
    const given = consent && Number.isSafeInteger(consent.at) && Number.isSafeInteger(consent.version)
      ? { at: consent.at as number, version: consent.version as number } : null;
    return { on: saved?.on === true, consent: given };
  } catch {
    return { on: false, consent: null };
  }
}
