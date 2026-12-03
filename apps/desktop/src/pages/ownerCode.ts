// The owner's link code on Settings › People (docs/several-shops.md, "What links an owner's account to a pilot shop"), without the
// screen: asking for the code, how long it stays on the screen, and what is left once it ends. OwnerCodePane.tsx draws it.
//
// What it asks goes through a `CodeMaker`: the runtime this page runs, through its `shops.ownerCode` op. Connected's asks the API
// with the person's sign-in; Practice's gives a pretend code and sends nothing.
//
// The code is a credential until it ends: whoever gets it can ask the operator to link a shop to the account that made it. The
// rules this module keeps, each with a test that fails without it:
// - The code is held in one place, the `showing` state, and nowhere else: not the store (which is partly saved for a restart), not
//   storage, not a log, not an address and not the words of an error. Every other state holds none, so "gone" is gone and never
//   only hidden.
// - A code is on the screen while it lasts and no longer: until the API's end time, and never past the 15 minutes the API gives a
//   code, whatever this computer's clock makes of that time (`codeEndsAt`), and not longer for a clock that is set back while the
//   code shows: the code's time from its receipt is also counted on a clock that only goes forward (`steady`), and the code ends at
//   whichever end comes first. A look that finds the wall clock was set back moves the end the screen shows onto the time the
//   code has, so its line and its "ends at" are true. At the end the state becomes `ended` and the code is dropped, by a timer and,
//   for a window the system slowed or put to sleep, by `check`, which `watchCode` calls on every tick of the screen's clock, on
//   focus and when the page becomes visible.
// - One request at a time, and a new request drops the code on the screen first: what is shown is only ever the newest answer,
//   since a new code replaces the last one on the API.
// - Putting it away (`done`) and leaving the page (`dispose`) drop the code, and an answer still on its way is never shown. A
//   session that ends while the page stays open, or a sign-in as someone else, leaves the page for this rule's purposes: the page
//   keys the section by who is signed in (`linkOf`), so React starts it afresh and disposes the old one.
import { dayTime } from "../app/time";
import { t } from "../i18n";
import { isBridgeError } from "../lib/protocol";
import type { SignInState } from "../runtime/http/session";
import { OWNER_CODE_LIFE_MS } from "../runtime/ownerCode";

/** Whether the person signed in with a code sent to their email: that sign-in's tenant is `email:` and a hash of the address
 *  (docs/sign-in-options.md), and Apple's is `apple:` and the account's subject. Settings › Developer words the row the same way. */
export const signedInByEmail = (signIn: SignInState | null): boolean => signIn?.kind === "signed_in" && signIn.tenant.startsWith("email:");

/** What the page knows about the person, for the section that asks for the code: whether they signed in by email, whether this is
 *  Practice, and who they are signed in as ("" when no one is). The section starts afresh when the account changes, so a code never
 *  outlives the sign-in it was asked with: a session that ended while the page stayed open takes the code with it, and so does a
 *  sign-in as someone else. */
export const linkOf = (signIn: SignInState | null, practice: boolean): { email: boolean; practice: boolean; account: string } => ({
  email: signedInByEmail(signIn),
  practice,
  account: signIn?.kind === "signed_in" ? signIn.tenant : "",
});

/** What the page needs from a runtime: ask for a code, or throw its refusal (`{ code, message }`). */
export interface CodeMaker {
  ask(): Promise<{ code: string; expiresAt: number }>;
}

/** What the section is showing. Only `showing` holds the code. */
export type OwnerCodeState =
  /** nothing asked yet, or the code put away */
  | { kind: "idle" }
  /** a request is on its way */
  | { kind: "asking" }
  /** the code, and when it stops being shown (ms since the epoch) */
  | { kind: "showing"; code: string; endsAt: number }
  /** the code ended: nothing of it is kept */
  | { kind: "ended" }
  /** the runtime did not give a code: its refusal's code, and its own words for a code the page has none for */
  | { kind: "failed"; code: string; message: string };

const IDLE: OwnerCodeState = { kind: "idle" };

/** How much more time the wall clock may give the code than the steady clock does before the wall clock is taken to have been set
 *  back, in ms: the two clocks drift apart by a few ms a minute, and a second is far beyond that. */
const SET_BACK_MS = 1000;

/** When a code received at `receivedAt` (ms) stops being shown: when the API says it ends (`expiresAt`, seconds), and never later
 *  than the 15 minutes the API gives a code. A clock that runs behind cannot keep a code on the screen after it has ended on the
 *  API; one that runs ahead only ends it sooner, which is safe, since the person asks again. (A clock that is set back after the
 *  code arrived is the flow's `steady` clock's to answer, since this end is a time on the clock that moved.) */
export function codeEndsAt(receivedAt: number, expiresAt: number): number {
  return Math.min(expiresAt * 1000, receivedAt + OWNER_CODE_LIFE_MS);
}

/** The flow's state and what it does, outside React: `useSyncExternalStore` reads `get` and `subscribe`, and a test drives it with a
 *  fake maker and a fake clock. Every method is safe to call at any time: one that does not apply does nothing. */
export class OwnerCodeFlow {
  private state: OwnerCodeState = IDLE;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Counts the asks and the dropped ones, so the answer to an ask that was put away is never shown. */
  private round = 0;
  /** When the code on the screen ends on `steady`: how long it had when it arrived, counted from then. Read only while `showing`. */
  private steadyEnd = 0;

  constructor(
    private readonly maker: CodeMaker,
    private readonly now: () => number = Date.now,
    /** A clock that only goes forward, in ms from some start, as `performance.now` gives it. `now` is the wall clock, which the
     *  person or the system can set back while a code shows, and a code must not stay on the screen longer for that. */
    private readonly steady: () => number = () => performance.now(),
  ) {}

  /** The state as of now; the same object until something changes. An arrow, so it can be handed to React as it is. */
  readonly get = (): OwnerCodeState => this.state;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** Get a code, or Get a new code: drops the code on the screen, asks once, and shows the answer until it ends. */
  readonly ask = async (): Promise<void> => {
    if (this.state.kind === "asking") return;
    this.drop();
    const mine = ++this.round;
    this.set({ kind: "asking" });
    try {
      const { code, expiresAt } = await this.maker.ask();
      if (mine !== this.round) return;
      const received = this.now();
      const endsAt = codeEndsAt(received, expiresAt);
      // An end that has already passed (a clock far ahead of the API's) is never shown, not even for a moment.
      if (endsAt <= received) return this.set({ kind: "ended" });
      this.steadyEnd = this.steady() + (endsAt - received);
      this.set({ kind: "showing", code, endsAt });
      this.check();
    } catch (e) {
      if (mine !== this.round) return;
      this.set({ kind: "failed", code: isBridgeError(e) ? e.code : "internal", message: isBridgeError(e) && typeof e.message === "string" ? e.message : "" });
    }
  };

  /** Ends the code if its time has come, and otherwise waits out what is left with the one timer there is. The timer calls it, and
   *  so does the screen's clock, since a window the system slowed or put to sleep may have run the timer late, and a timer may
   *  fire a moment before the clock agrees. The time is up when either clock says so: a computer that slept moves the wall clock on
   *  and not the steady one, and a wall clock that was set back leaves the code more time by it than it has had. */
  readonly check = (): void => {
    const s = this.state;
    if (s.kind !== "showing") return;
    this.drop();
    const wallLeft = s.endsAt - this.now();
    const steadyLeft = this.steadyEnd - this.steady();
    const left = Math.min(wallLeft, steadyLeft);
    if (left > 0) {
      // A wall clock that was set back leaves the code more time by it than it has, and the screen counts down and says when the code
      // ends by `endsAt`, so the end is moved to where the clock now puts the time the code has. The few ms by which the two clocks
      // drift apart are not that, and move nothing.
      if (wallLeft - steadyLeft > SET_BACK_MS) this.set({ kind: "showing", code: s.code, endsAt: this.now() + steadyLeft });
      this.timer = setTimeout(this.check, left);
      return;
    }
    this.set({ kind: "ended" });
  };

  /** Done: puts the code away before it ends. An answer still on its way is not shown. */
  readonly done = (): void => {
    this.drop();
    this.round++;
    this.set(IDLE);
  };

  /** The page was left: nothing of the code is kept, and an answer still on its way is not shown. No one is told, since no one is
   *  looking; and the flow stays usable, since a page can be mounted again (React's checks mount, leave and mount a page once). */
  readonly dispose = (): void => {
    this.drop();
    this.round++;
    this.state = IDLE;
  };

  private drop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(next: OwnerCodeState): void {
    this.state = next;
    for (const fn of [...this.listeners]) fn();
  }
}

/** How often the screen looks at a code that is showing, in ms: the line that counts down moves once a second. */
export const LOOK_EVERY_MS = 1000;

/** What a window and a document give the look: the events it listens to. */
export interface Listens {
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

/** Looks at the flow while a code is on the screen: once a second, and when the window comes back to the front (its `focus`, and
 *  the document's `visibilitychange`), since a window the system slowed or put to sleep may have run the flow's own timer late, or
 *  not at all. Each look asks the flow to end a code whose time has come, and then has the screen draw again, so the line that counts
 *  down moves and a code that ended is gone. It is a function of its own, and not inside the screen's hook, so a test can drive it
 *  with a fake clock and fake events. Returns what stops it, which leaves no timer and no listener behind. */
export function watchCode(flow: Pick<OwnerCodeFlow, "check">, draw: () => void, win: Listens, doc: Listens): () => void {
  const look = () => {
    flow.check();
    draw();
  };
  const id = setInterval(look, LOOK_EVERY_MS);
  win.addEventListener("focus", look);
  doc.addEventListener("visibilitychange", look);
  return () => {
    clearInterval(id);
    win.removeEventListener("focus", look);
    doc.removeEventListener("visibilitychange", look);
  };
}

// ---- the words ---------------------------------------------------------------------------------------------------------------------

/** How long the code has left, as a quiet line says it: "14 minutes left", and in its last minute "Less than a minute left". Minutes
 *  are rounded up, so a code just made reads 15 and not 14, and "2 minutes left" holds until a single minute is left, which the last
 *  line takes: no line ever says "1 minute", so none of the dictionaries needs a singular. */
export function leftWords(msLeft: number): string {
  const minutes = Math.ceil(msLeft / 60_000);
  return minutes <= 1 ? t("linkcode.left.soon") : t("linkcode.left.many", { n: minutes });
}

/** When the code ends, as the screen says it: "It works once, and it ends at 14:20." */
export const endsWords = (endsAt: number, now: number): string => t("linkcode.ends", { time: dayTime(endsAt, now) });

/** What a refusal says, by its code, in the page's words. A code the page has no words for is said in the runtime's own. */
export function failureWords(code: string, message: string): string {
  if (code === "signed_out") return t("rt.signedOut");
  if (code === "offline") return t("rt.offline");
  if (code === "unavailable") return t("linkcode.fail.unavailable");
  return message || t("linkcode.failed");
}
