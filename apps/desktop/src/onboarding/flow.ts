// The first-run setup's rules (Onboarding.tsx draws them): the design canvas's Welcome.dc.html, then three steps in its
// Onboarding.dc.html look, About you, What Buddy helps with and Your team, then Home. The flow shows on a first run until
// the person finishes it or presses Skip for now, and Settings can open it again on About you.
//
// Item 300 (the owner, 4 Dec 2026) made the steps general: the app is for anyone who works with ChatGPT and for small and
// medium businesses of any kind, so the setup asks what Buddy should help with rather than where a shop sells, and asks
// for no channel (channels stay in Customize › Connections for whoever needs them).
//
// Everything here is pure: the store holds a FlowState while the setup is open and moves it with flowReduce, and saves
// and ends the setup itself (store.ts, firstRunDo and firstRunEnd), because only the store can write to this computer.
import { cut, KINDS, SHOP_LIMITS, templatesFor, toggleIn, type Kind, type ShopProfile } from "./shop";
import { MEMBER_TEMPLATES } from "../runtime/mission";

/** Set to "1" once the setup was finished or skipped. The fork already read this key to tell a first run from a later
 *  one (i18n `readLang` takes the system's language only before it is set), so the setup reuses it rather than adding a
 *  second answer to the same question. */
export const ONBOARDED_KEY = "manut.onboarded";

export type Step = "about" | "help" | "team";
export type Screen = "welcome" | Step;

/** The steps, in order: 1 About you, 2 What Buddy helps with, 3 Your team. */
export const STEPS: readonly Step[] = ["about", "help", "team"];
const SCREENS: readonly Screen[] = ["welcome", ...STEPS];

/** Where the setup opens: Welcome on a first run, About you when Settings opens it again. */
export type FirstRunEntry = "welcome" | "about";

/** Whether the setup opens as the app starts, given what this computer holds under ONBOARDED_KEY: on Welcome until it
 *  was finished or skipped once, and never on its own after that. Anything but "1" counts as not yet, so a computer
 *  that cannot keep the answer shows the setup each time rather than skip it unseen. */
export function firstRunEntry(onboarded: string | null): FirstRunEntry | null {
  return onboarded === "1" ? null : "welcome";
}

/** What a step still needs before its Next moves on. */
export type Problem = "kinds";

/** About you asks for nothing it cannot do without: a freelancer may have no business name, and the rest can wait.
 *  What Buddy helps with needs at least one kind of work, since Your team offers members from it. Welcome and Your
 *  team need nothing. */
export function problemsOf(screen: Screen, d: ShopProfile): Problem[] {
  return screen === "help" && !d.kinds.length ? ["kinds"] : [];
}

export interface FlowState {
  screen: Screen;
  /** What the person typed and picked so far. Text stays as typed, spaces and all, until the store keeps it. */
  draft: ShopProfile;
  /** What a refused Next found missing on this screen, shown until each is fixed. */
  problems: Problem[];
}

export type TextField = "person" | "shop" | "does" | "role";

export type FlowEvent =
  | { type: "next" }
  | { type: "back" }
  | { type: "edit"; field: TextField; value: string }
  | { type: "kind"; kind: Kind }
  | { type: "member"; name: string };

export function startFlow(entry: FirstRunEntry, saved: ShopProfile): FlowState {
  return { screen: entry, draft: saved, problems: [] };
}

/** Whether the setup fills the window. While it does, the app's shortcuts stay quiet: they would change screens the
 *  person cannot see behind it. */
export const isFirstRunOpen = (ui: { firstRun: FlowState | null }): boolean => ui.firstRun !== null;

/** A change keeps only the problems it did not fix. A new problem waits for the next press of Next: telling someone
 *  off for a field they have not reached yet only gets in the way. */
function edited(s: FlowState, draft: ShopProfile): FlowState {
  const left = problemsOf(s.screen, draft);
  return { ...s, draft, problems: s.problems.filter((p) => left.includes(p)) };
}

/** The members chosen that still fit the kinds picked: taking a kind of work away takes away a member only it offered,
 *  so Your team never adds someone the person can no longer see there. */
function keepMembers(kinds: readonly Kind[], members: readonly string[]): string[] {
  const offered = templatesFor(kinds);
  return members.filter((m) => offered.includes(m));
}

/** One move of the setup. A move that changes nothing returns the same state, so the store can tell. */
export function flowReduce(s: FlowState, e: FlowEvent): FlowState {
  const at = SCREENS.indexOf(s.screen);
  switch (e.type) {
    case "next": {
      // The last step's button ends the setup, which is the store's to do.
      if (s.screen === "team") return s;
      const problems = problemsOf(s.screen, s.draft);
      if (problems.length) return { ...s, problems };
      return { screen: SCREENS[at + 1], draft: s.draft, problems: [] };
    }
    case "back":
      return at > 0 ? { ...s, screen: SCREENS[at - 1], problems: [] } : s;
    case "edit":
      return edited(s, { ...s.draft, [e.field]: cut(e.value, SHOP_LIMITS[e.field]) });
    case "kind": {
      const kinds = toggleIn(KINDS, s.draft.kinds, e.kind);
      return edited(s, { ...s.draft, kinds, members: keepMembers(kinds, s.draft.members) });
    }
    case "member":
      // Only a member Your team offers for the kinds picked can be chosen.
      if (!templatesFor(s.draft.kinds).includes(e.name)) return s;
      return edited(s, { ...s.draft, members: toggleIn(Object.keys(MEMBER_TEMPLATES), s.draft.members, e.name) });
  }
}

/** How the stepper marks a step: done once passed, now while open, nothing before it is reached. */
export function stepMark(step: Step, screen: Screen): "done" | "now" | "" {
  const at = SCREENS.indexOf(screen);
  const it = SCREENS.indexOf(step);
  return at > it ? "done" : at === it ? "now" : "";
}
