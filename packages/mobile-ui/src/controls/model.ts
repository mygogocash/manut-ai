// What the live More and Settings controls decide, without the drawing (item 344a): Scheduled (the team's routines, with
// pause, resume, the night reply allowance and Remove), Customize (what Manut remembers, with the three-step Forget) and the
// read-only Budget. Each view draws only what its host's `ControlsApi` gives it, so a host with no cloud session (the phone
// today) draws none of it, and a helper, whose API refuses the owner's routes, is given none of them: a control the person may
// not use is left out, never greyed.
//
// Nothing here sends anything by itself. A view calls the host's method only from a button the person pressed, and closing,
// swiping or leaving a view calls nothing, so a Forget that was opened and never decided simply runs out (ten minutes) in the
// API, as an ask does.

/** A host's answer: what it gave, or the API's own refusal code (`owner_only`, `not_found`, `already_known`, `fact_changed`, ...),
 *  which the view puts in words, or shows as a general "did not work" where it does not know the code. */
export type Done<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string };

/** One routine as Scheduled shows it. `night` is the owner's standing allowance, while it holds. */
export interface RoutineItem {
  readonly id: string;
  readonly name: string;
  /** The trigger in the API's words ("Every day at 08:00"). */
  readonly when: string;
  readonly paused: boolean;
  /** When it runs next, as the API says it (an ISO instant), or null while it is paused. */
  readonly next: string | null;
  /** The allowance's window, while the owner's night reply allowance holds on this routine; null when it does not. */
  readonly night: { readonly from: string; readonly to: string } | null;
  /** The routine's own night window where approval-core would let the owner turn the allowance on (a reply routine on a window that
   *  crosses midnight); null otherwise. Only then is the switch drawn, and the window is what the owner is shown before agreeing. A
   *  routine that is not allowable and has no allowance shows no switch. */
  readonly window: { readonly from: string; readonly to: string } | null;
}

export interface ScheduledApi {
  list(): Promise<Done<readonly RoutineItem[]>>;
  pause(id: string): Promise<Done<RoutineItem>>;
  resume(id: string): Promise<Done<RoutineItem>>;
  /** Turns the night reply allowance on, only for a routine whose `allowable` is true. The host sends exactly `{ routineId, scope }`. */
  allow(id: string): Promise<Done<RoutineItem>>;
  /** Takes the allowance back. */
  stop(id: string): Promise<Done<RoutineItem>>;
  /** Takes the routine away, with its runs. Asked once in the view first ("Remove this routine?"), as the desktop does. */
  remove(id: string): Promise<Done<string>>;
}

/** One thing Manut remembers. `source` is already in words (where it came from). */
export interface FactItem {
  readonly id: string;
  readonly text: string;
  readonly status: "confirmed" | "waiting";
  readonly source: string;
  readonly corrected: boolean;
}

/** The ask a Forget opens: the API's own request, named by its id and the revision the person was shown. */
export interface ForgetAsk {
  readonly id: string;
  readonly revision: number;
}

export interface CustomizeApi {
  list(): Promise<Done<readonly FactItem[]>>;
  remember(text: string): Promise<Done<FactItem>>;
  confirm(id: string): Promise<Done<FactItem>>;
  correct(id: string, text: string): Promise<Done<FactItem>>;
  /** Step 1 of Forget: opens the ask naming this fact and its exact words. Opening never forgets anything. */
  openForget(fact: FactItem): Promise<Done<ForgetAsk>>;
  /** Step 2: the owner's answer to that ask. `true` only from the Forget button; Keep sends `false`. */
  decideForget(ask: ForgetAsk, approve: boolean): Promise<Done<null>>;
  /** Step 3: forgets the fact, with the yes that was just settled. Called only after `decideForget(ask, true)` answered ok. */
  forget(fact: FactItem, ask: ForgetAsk): Promise<Done<null>>;
}

/** What the live controls need from a host: each part is given only where it works and where the person may use it. */
export interface ControlsHost {
  readonly scheduled?: ScheduledApi;
  readonly customize?: CustomizeApi;
}

/** The facts as Customize lists them: what waits for the person's OK first, then the rest, each group in the order read. */
export function orderedFacts(facts: readonly FactItem[]): FactItem[] {
  return [...facts.filter((f) => f.status === "waiting"), ...facts.filter((f) => f.status === "confirmed")];
}

/** The most characters a fact takes (docs/pilot-api.md, "Memory": 1 to 280). */
export const FACT_LIMIT = 280;

/** Whether `text` is something the API would take as a fact, so the Save and Remember buttons are not offered for nothing. */
export function factTextOk(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= 1 && [...trimmed].length <= FACT_LIMIT;
}
