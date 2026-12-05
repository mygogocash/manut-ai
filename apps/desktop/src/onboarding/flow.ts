// The first-run setup's rules (Onboarding.tsx draws them): Welcome, where the person signs in (or tries Practice), then one
// question, what the workspace is called, with two optional rows of chips under it (what you do, where people write to you)
// (docs/design/redesign/flows/account.md, "Sign up and sign in" and "Name your workspace"; item 329). Then the first chat:
// Home with Manut's hello and two starter cards (pages/firstHello.ts). The setup shows on a first run until the person
// finishes it, and Settings can open it again on the question.
//
// Everything here is pure: the store holds a FlowState while the setup is open and moves it with flowReduce, and saves and
// ends the setup itself (createStore.ts, firstRunMake), because only the store can write to this computer.
import { cut, DOES, NAME_LIMIT, toggleIn, togglePlace, type Channel, type Does, type ShopProfile } from "./shop";

/** Set to "1" once the setup was finished. The fork already read this key to tell a first run from a later one (i18n
 *  `readLang` takes the system's language only before it is set), so the setup reuses it rather than adding a second answer
 *  to the same question. */
export const ONBOARDED_KEY = "manut.onboarded";

/** Welcome, the name, then the two optional chip rows (the flow's steps 1 and 2, one question per page). */
export type Screen = "welcome" | "name" | "about";

/** Where the setup opens: Welcome on a first run, the question when Settings opens it again. */
export type FirstRunEntry = Screen;

/** Whether the setup opens as the app starts, given what this computer holds under ONBOARDED_KEY: on Welcome until it was
 *  finished once, and never on its own after that. Anything but "1" counts as not yet, so a computer that cannot keep the
 *  answer shows the setup each time rather than skip it unseen. */
export function firstRunEntry(onboarded: string | null): FirstRunEntry | null {
  return onboarded === "1" ? null : "welcome";
}

/** What the question still needs before Continue creates the workspace: a name of one to NAME_LIMIT characters. */
export type Problem = "name";

/** How many characters of the name are left to type, shown only for the last ten (the flow's "Name too long": it counts down
 *  the last ten characters). Null while there is more room than that. Counts as the person sees them, an emoji as one. */
export function namePlace(name: string): number | null {
  const left = NAME_LIMIT - Array.from(name).length;
  return left <= 10 ? left : null;
}

export function problemsOf(screen: Screen, d: ShopProfile): Problem[] {
  return screen === "name" && !d.shop.trim() ? ["name"] : [];
}

/** How the workspace's creation stands. "making" is the ring on Continue; "failed" is the error that keeps what was typed. */
export type Making = "making" | "failed" | null;

export interface FlowState {
  screen: Screen;
  /** What the person typed and picked so far. The name stays as typed, spaces and all, until the store keeps it. */
  draft: ShopProfile;
  /** What a refused Continue found missing, shown until it is fixed. */
  problems: Problem[];
  making: Making;
}

export type FlowEvent =
  | { type: "next" }
  | { type: "back" }
  | { type: "name"; value: string }
  | { type: "does"; kind: Does }
  | { type: "place"; channel: Channel }
  /** Skip: both rows are left unanswered, whatever was picked. */
  | { type: "skip" };

export function startFlow(entry: FirstRunEntry, saved: ShopProfile): FlowState {
  return { screen: entry, draft: saved, problems: [], making: null };
}

/** Whether the setup fills the window. While it does, the app's shortcuts stay quiet: they would change screens the
 *  person cannot see behind it. */
export const isFirstRunOpen = (ui: { firstRun: FlowState | null }): boolean => ui.firstRun !== null;

/** One line, as the flow says ("emoji allowed, line breaks not"): breaks become spaces, and the text is cut at the limit. */
export function nameFrom(value: string): string {
  return cut(value.replace(/[\r\n\u2028\u2029]+/g, " "), NAME_LIMIT);
}

/** Whether the person answered neither chip row: Manut asks them later, once, in chat (the flow's "Partial"). */
export const unanswered = (d: Pick<ShopProfile, "does" | "places">): boolean => d.does.length === 0 && d.places.length === 0;

/** One move of the setup. A move that changes nothing returns the same state, so the store can tell. Creating the workspace
 *  is the store's: Continue on the question only checks it here and the store goes on (createStore.ts `firstRunMake`). */
export function flowReduce(s: FlowState, e: FlowEvent): FlowState {
  if (s.making === "making") return s;
  // Typing or picking after an error clears it: the person is trying again.
  const live: FlowState = s.making === "failed" ? { ...s, making: null } : s;
  switch (e.type) {
    case "next": {
      if (s.screen === "welcome") return { ...live, screen: "name", problems: [] };
      // The last page's Continue and Skip create the workspace, which is the store's to do.
      if (s.screen === "about") return s;
      const problems = problemsOf("name", s.draft);
      return problems.length ? { ...s, problems } : { ...live, screen: "about", problems: [] };
    }
    case "back":
      return s.screen === "welcome" ? s : { ...live, screen: s.screen === "about" ? "name" : "welcome", problems: [] };
    case "name": {
      const draft = { ...s.draft, shop: nameFrom(e.value) };
      return { ...live, draft, problems: problemsOf("name", draft) };
    }
    case "does":
      return { ...live, draft: { ...s.draft, does: toggleIn(DOES, s.draft.does, e.kind) } };
    case "place":
      return { ...live, draft: { ...s.draft, places: togglePlace(s.draft.places, e.channel) } };
    case "skip":
      return { ...live, draft: { ...s.draft, does: [], places: [] } };
  }
}

/** What the first chat shows once, after a first run's workspace was made (pages/firstHello.ts): Manut's hello in place of
 *  the greeting, two starter cards, and, when the chips were skipped, the one question Manut asks later. Held in memory
 *  only: it ends at the first send or when the person leaves Home, so a restart shows the usual greeting. */
export interface FirstHello {
  /** both chip rows were left empty, so Manut asks what the person does and where people write to them, once, in chat */
  asks: boolean;
}
