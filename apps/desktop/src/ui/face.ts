// A team member's face and a person's (item 322, upgraded in N4): the approved Cast heads drawn by @manut/faces in the
// member's colours on a 30% portrait ground, with strict render-boundary validation and legacy saved-look carry-over.
// This file says which look each member wears and which state its face shows; Avatar.tsx draws it, and face.css sizes its
// box, its ground-color ring and the small state dot.
//
// Manut (the lead, whose id is still `buddy`) wears Manut's reserved curled head and cannot be changed. Every other member
// wears the look the person chose for them in the look editor (the store's `ui.faces`, kept on this computer for the team
// it was chosen in: Practice, or a shop), else its own default, else a free colour no one else on the team has, wearing
// nothing. A person (the owner, a helper) is round and wears nothing, so nobody mistakes an AI member for a person.
import { MANUT_LOOK, OWNER_LOOK, SWATCH_IDS, lookOf, parsePick, personLook, swatch, type FaceLook, type FacePick, type FaceState, type SwatchId } from "@manut/faces";
import { BUDDY } from "../lib/lead";
import { teamKey } from "../runtime";
import type { AppState } from "../state/store";
import { statusIn, type MemberStatus } from "../pages/team";

export type { FaceState };

/** Portrait size used for every member row in the side menu (`sidebar/TeamList.tsx`). */
export const SIDE_MENU_FACE = 36;

/** Supported portrait size range across desktop consumers (from 20px inline tags to 144px look editor preview). */
export const FACE_SIZE_RANGE = { min: 20, max: 144 } as const;

/** The state a member's face shows for each of the app's member statuses (team.ts `memberStatus`). Working is the one that
 *  moves. Could not finish has no face of its own in the redesign: the face stands at rest and the red words beside it say
 *  what happened. Not connected shows the plain face with no state, and the word beside it says why. */
const STATE_OF: Record<MemberStatus, FaceState | null> = {
  working: "work",
  needs: "ask",
  paused: "paused",
  idle: "idle",
  stuck: "idle",
  offline: null,
  // Its state is not known yet, so the face shows none and the word beside it says Checking…
  checking: null,
  // nor is this one's: the read that would say so failed, and the word beside it says that
  unread: null,
};

export function faceState(status: MemberStatus): FaceState | null {
  return STATE_OF[status];
}

// Manut's id and how a person reads an id are in lib/lead.ts, since the state layer needs them and this file imports the store; they
// are exported from here as well, where the faces' code has always found them. Manut's face is reserved, and the look editor is
// not offered for it.
export { BUDDY, shownId } from "../lib/lead";

/** The app's own members' looks, each paired with its Cast head and compatible accessory so both legacy and new builds
 *  render them cleanly: Nam as Mali (peach, headset), Pim as Ploy (lilac, beret), Ton as Arm (butter, coin), Kit as Kit
 *  (sky, cap), plus the Cast names directly. */
export const DEFAULT_PICKS: Readonly<Record<string, FacePick>> = {
  nam: { colour: "peach", accessory: "headset", head: "mali" },
  pim: { colour: "lilac", accessory: "beret", head: "ploy" },
  ton: { colour: "butter", accessory: "coin", head: "arm" },
  kit: { colour: "sky", accessory: "cap", head: "kit" },
  mali: { colour: "peach", accessory: "headset", head: "mali" },
  nok: { colour: "mint", accessory: "glasses", head: "nok" },
  ploy: { colour: "lilac", accessory: "beret", head: "ploy" },
  arm: { colour: "butter", accessory: "coin", head: "arm" },
  guest: { colour: "aqua", accessory: "flower", head: "guest" },
};

const hashOf = (id: string) => {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
};

/** A record's own entry only: a member's id is the runtime's, and one named like a property every object has
 *  (`constructor`, `toString`) must read as having no look of its own, not as that property. */
const own = <T>(rec: Readonly<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined);

/** The pick a member wears: the person's validated choice, else the member's own default, else none (the team list gives it
 *  one). Any corrupted or unrecognised saved pick fails closed to null here at the render boundary. */
export function pickOf(member: string, chosen: Readonly<Record<string, FacePick>>): FacePick | null {
  const rawChosen = own(chosen, member);
  if (rawChosen !== undefined) {
    const safe = parsePick(rawChosen);
    if (safe) return safe;
  }
  return own(DEFAULT_PICKS, member) ?? null;
}

/** Plain member look in a swatch colour (no cast head, wearing nothing), used for unknown/unassigned members. */
function plainMemberLook(colour: SwatchId): FaceLook {
  const s = swatch(colour);
  return { ground: s.ground, figure: s.figure, wear: s.wear, accessory: "none", plain: true };
}

/** Every member's look on a team (`members`: the ids the runtime lists). Manut wears Manut's own head. A member with a look
 *  of its own (chosen, or the app's default for it) wears it; the others, in the order of their ids, take the colours the
 *  team leaves free, wearing nothing, so two members never look alike in a list. */
export function teamLooks(members: readonly string[], chosen: Readonly<Record<string, FacePick>> = {}): Map<string, FaceLook> {
  const out = new Map<string, FaceLook>();
  const taken = new Set<SwatchId>();
  const rest: string[] = [];
  for (const m of new Set(members)) {
    if (m === BUDDY) {
      out.set(m, MANUT_LOOK);
      continue;
    }
    const pick = pickOf(m, chosen);
    if (pick) {
      out.set(m, lookOf(pick));
      taken.add(pick.colour);
    } else rest.push(m);
  }
  const free = SWATCH_IDS.filter((c) => !taken.has(c));
  const pool = free.length ? free : SWATCH_IDS;
  rest.sort().forEach((m, i) => out.set(m, plainMemberLook(pool[i % pool.length])));
  return out;
}

/** One member's look outside a team list (a row about someone the runtime no longer lists): Manut's, the chosen or default
 *  one, else a plain member colour from the id alone. */
export function memberLook(member: string, chosen: Readonly<Record<string, FacePick>> = {}): FaceLook {
  if (member === BUDDY) return MANUT_LOOK;
  const pick = pickOf(member, chosen);
  return pick ? lookOf(pick) : plainMemberLook(SWATCH_IDS[hashOf(member) % SWATCH_IDS.length]);
}

/** What of the store a member's look is read from: the team the runtime lists, the person's choices and the shop being
 *  viewed. */
type LookState = Pick<AppState, "bots"> & { ui?: Pick<AppState["ui"], "faces">; shops?: Pick<AppState["shops"], "current"> };

/** What a member wears as the look editor opens on it: what the team list draws, said as a choice of the set. */
export function pickIn(state: LookState, member: string): FacePick {
  const chosen = chosenIn(state);
  const direct = pickOf(member, chosen);
  if (direct) return direct;
  const look = lookIn(state, member);
  const colour = SWATCH_IDS.find((c) => lookOf({ colour: c, accessory: "none" }).ground === look.ground) ?? SWATCH_IDS[0];
  return { colour, accessory: look.accessory ?? "none" };
}

let looksMemo: { bots: AppState["bots"]; chosen: Readonly<Record<string, FacePick>>; looks: Map<string, FaceLook> } | null = null;
const NONE: Readonly<Record<string, FacePick>> = {};

/** The looks the person chose for the team being viewed (runtime/index.ts `teamKey`: this run's runtime and the shop the
 *  switcher shows), by member: Practice's Nam and a shop's Nam are each their own. The same object while neither the
 *  choices nor the shop change, so lookIn's memo holds. */
function chosenIn(state: Pick<LookState, "ui" | "shops">): Readonly<Record<string, FacePick>> {
  return own(state.ui?.faces ?? {}, teamKey(state.shops?.current ?? null)) ?? NONE;
}

/** A member's look as the store has the team and the person's choices, the same object while neither changes (so a face
 *  that subscribes to it draws again only when the team or a look changes, never on a streamed token). */
export function lookIn(state: LookState, member: string): FaceLook {
  const chosen = chosenIn(state);
  if (!looksMemo || looksMemo.bots !== state.bots || looksMemo.chosen !== chosen)
    looksMemo = { bots: state.bots, chosen, looks: teamLooks(state.bots.map((b) => b.name), chosen) };
  let look = looksMemo.looks.get(member);
  if (!look) {
    look = memberLook(member, chosen);
    looksMemo.looks.set(member, look);
  }
  return look;
}

/** A person's face: round and wearing nothing. The owner (`null`) wears the logo's own ground; a helper or an invite one of
 *  the set's colours from their id, so it stays theirs when the list around them changes. */
export function personFace(id: string | null): FaceLook {
  return id === null ? OWNER_LOOK : personLook(SWATCH_IDS[hashOf(id) % SWATCH_IDS.length]);
}

type StateFrom = Pick<AppState, "bots" | "chats" | "shops"> & Partial<Pick<AppState, "threads">>;

let stateMemo: { bots: AppState["bots"]; chats: AppState["chats"]; threads: AppState["threads"] | undefined; shop: string | null; out: Map<string, FaceState | null> } | null = null;

/** The state a member's face shows, by the Team page's own rule (team.ts `statusIn`) from what the store holds: the
 *  member as the runtime lists it, their chats and the asks waiting on the person in the workspace shown. Null for a member the runtime does not
 *  list, and for Not connected. Worked out once per store change for each member, however many faces show them. */
export function faceStateIn(state: StateFrom, member: string): FaceState | null {
  const { bots, chats, threads } = state;
  const shop = state.shops.current;
  if (!stateMemo || stateMemo.bots !== bots || stateMemo.chats !== chats || stateMemo.threads !== threads || stateMemo.shop !== shop) stateMemo = { bots, chats, threads, shop, out: new Map() };
  const memo = stateMemo.out;
  if (memo.has(member)) return memo.get(member)!;
  const bot = bots.find((b) => b.name === member);
  const st = bot ? faceState(statusIn(state, bot)) : null;
  memo.set(member, st);
  return st;
}

/** The states that carry a small dot where the face is too small for its drawing to say them (the redesign's Face: below
 *  24px use the state dot): amber for an ask, green for done, blue for work. The others say theirs in the drawing itself,
 *  greyed for paused, or not at all. */
export const DOT_STATES: ReadonlySet<FaceState> = new Set<FaceState>(["ask", "done", "work"]);

/** The size below which a face's state shows as a dot as well as in the drawing. */
export const DOT_BELOW = 24;

/** Whether a face of `size` px showing `state` wears the state's dot: a state that has one shows it where the drawing is too
 *  small to say it, and always over the member's own picture, which cannot show a state at all. */
export function wearsDot(state: FaceState | null, size: number, picture: boolean): boolean {
  return state !== null && DOT_STATES.has(state) && (size < DOT_BELOW || picture);
}
