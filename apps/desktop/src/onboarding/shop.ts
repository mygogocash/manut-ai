// The person and their work, as the first-run setup takes them (Onboarding.tsx): their name, what they call their work
// or business, what they do in one line, their role, the kinds of work Buddy should help with, and the team members they
// chose. The store keeps one copy on this computer under `manut.shop`, the way it keeps the theme and the look, and the
// account row at the bottom of the menu names the person and their business from it ("Fon, Baan Mali" in the design
// canvas's sample world).
//
// Item 300 (the owner, 4 Dec 2026): the app is for anyone who works with ChatGPT and for small and medium businesses of
// any kind, so the profile no longer asks what a shop sells or where. A copy an earlier version kept (`sells`, `places`,
// `main`) is read once into the new fields: its line of what was sold, with where, becomes "what you do", and its places
// become the kinds of work they stood for. The key and the type keep their old names, as internal names do; only the
// words a person reads changed.
//
// These functions are pure, so the rules can be tested without a page or a store.
import { t } from "../i18n";
import { MEMBER_TEMPLATES } from "../runtime/mission";

/** Where the profile is saved on this computer. */
export const SHOP_KEY = "manut.shop";

/** The kinds of work the setup offers Buddy's help with, in the order it lists them. */
export const KINDS = ["writing", "research", "documents", "customers", "marketing", "planning", "coding"] as const;
export type Kind = (typeof KINDS)[number];

export interface ShopProfile {
  /** What the person wants to be called; "" when they did not say. */
  person: string;
  /** What they call their work or business: a company, a studio, or their own name; "" when not given. */
  shop: string;
  /** What they do, in one line; "" when not given. */
  does: string;
  /** Their role in that work; "" when not given. */
  role: string;
  /** What Buddy should help with, in KINDS' order. */
  kinds: Kind[];
  /** The members' templates the person chose to add on Your team (MEMBER_TEMPLATES' names), in its order. */
  members: string[];
}

export const EMPTY_SHOP: ShopProfile = { person: "", shop: "", does: "", role: "", kinds: [], members: [] };

/** The most each field keeps, in characters. A name or a line of what someone does fits well inside these; the limits
 *  only stop a pasted page from filling the account row and the stored copy. */
export const SHOP_LIMITS = { person: 60, shop: 80, does: 160, role: 60 } as const;

/** At most `max` characters, cut between characters: a cut by UTF-16 units would split an emoji in half. */
export function cut(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join("") : s;
}

/** Saved text: no spaces around it, and each run of spaces, tabs or line breaks inside it made one space. */
function words(v: unknown, max: number): string {
  return typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max) : "";
}

/** Each known item of `list` once, in `list`'s order, whatever order it came in. */
function known<T extends string>(list: readonly T[], v: unknown): T[] {
  return Array.isArray(v) ? list.filter((c) => v.includes(c)) : [];
}

const TEMPLATE_NAMES = Object.keys(MEMBER_TEMPLATES);

/** The places an earlier version offered, by the names it saved, as their own brand names: they are kept in the
 *  migrated line of what the person does, so they stay in that line's words rather than the app's language. */
const OLD_PLACES: Readonly<Record<string, string>> = {
  line: "LINE",
  shopee: "Shopee",
  lazada: "Lazada",
  facebook: "Facebook",
  instagram: "Instagram",
};

/** Whether a stored copy is an earlier version's: it has none of the new fields and some of the old ones. */
function isOld(o: Record<string, unknown>): boolean {
  return !("does" in o) && !("kinds" in o) && ("sells" in o || "places" in o);
}

/** An earlier version's copy in the new fields, read once. What it sold and where become one line ("Candles (Shopee,
 *  LINE)"), and where it sold becomes the kinds of work those places are for: any place is customers' messages, and
 *  Facebook or Instagram are posts as well. The main channel is dropped: the setup no longer asks for one. */
function fromOld(o: Record<string, unknown>): Pick<ShopProfile, "does" | "kinds"> {
  const sells = words(o.sells, SHOP_LIMITS.does);
  const places = known(Object.keys(OLD_PLACES), o.places);
  const where = places.map((p) => OLD_PLACES[p]).join(", ");
  const does = sells && where ? `${sells} (${where})` : sells || where;
  const kinds: Kind[] = [];
  if (places.length) kinds.push("customers");
  if (places.includes("facebook") || places.includes("instagram")) kinds.push("marketing");
  return { does: cut(does, SHOP_LIMITS.does), kinds: KINDS.filter((k) => kinds.includes(k)) };
}

/** A profile as it is kept: from what the setup holds when the person moves on, or from a stored copy, which may be
 *  from another version or edited by hand, so anything that is not what a field holds is dropped. */
export function cleanShop(v: unknown): ShopProfile {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return { ...EMPTY_SHOP, kinds: [], members: [] };
  const o = v as Record<string, unknown>;
  const old = isOld(o) ? fromOld(o) : null;
  return {
    person: words(o.person, SHOP_LIMITS.person),
    shop: words(o.shop, SHOP_LIMITS.shop),
    does: old ? old.does : words(o.does, SHOP_LIMITS.does),
    role: words(o.role, SHOP_LIMITS.role),
    kinds: old ? old.kinds : known(KINDS, o.kinds),
    members: known(TEMPLATE_NAMES, o.members),
  };
}

/** The stored copy, or the empty profile when there is none or it cannot be read. */
export function parseShop(raw: string | null | undefined): ShopProfile {
  if (!raw) return cleanShop(null);
  try {
    return cleanShop(JSON.parse(raw));
  } catch {
    return cleanShop(null);
  }
}

/** The stored copy in the shape this version writes, when it is not already: an earlier version's copy is read once
 *  and written back in the new fields, so it is migrated in place and never read the old way again. Null when the copy
 *  is missing, cannot be read, or is already as this version would write it. */
export function migratedShop(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const o: unknown = JSON.parse(raw);
    if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
    const next = JSON.stringify(cleanShop(o));
    return next === raw ? null : next;
  } catch {
    return null;
  }
}

/** `list` with `item` added in `order`'s order, whatever order it was picked in, or taken out when it was already there. */
export function toggleIn<T>(order: readonly T[], list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((p) => p !== item) : order.filter((p) => p === item || list.includes(p));
}

/** Which kinds of work each member's template is for, so Your team offers the members that fit what Buddy was asked to
 *  help with. Research, planning and coding are Buddy's own (and the code editor's), so no member is offered for them. */
const FITS: Readonly<Record<string, readonly Kind[]>> = {
  nam: ["customers"],
  pim: ["marketing", "writing"],
  ton: ["documents"],
};

/** The members' templates that fit the kinds picked, in MEMBER_TEMPLATES' order. */
export function templatesFor(kinds: readonly Kind[]): string[] {
  return TEMPLATE_NAMES.filter((n) => (FITS[n] ?? []).some((k) => kinds.includes(k)));
}

/** Thai vowels written before the consonant they follow in speech (เ แ โ ใ ไ). */
const THAI_LEADING_VOWEL = /^[เ-ไ]$/;

/** A name's first letter, as a capital where the script has one. A Thai name that opens with a vowel written before
 *  its consonant takes the consonant, which is how Thai initials are written: เฟิร์น is ฟ, not เ. */
export function initialOf(name: string): string {
  const chars = Array.from(name.trim());
  const first = chars.find((c) => !THAI_LEADING_VOWEL.test(c)) ?? chars[0] ?? "";
  return first.toLocaleUpperCase();
}

/** What the account row says, and the initial in its round avatar: the person and their business as the canvas writes
 *  them ("Fon, Baan Mali"), "You" for a person who gave no name, and plain "You" until either is known. */
export function accountLabel(p: Pick<ShopProfile, "person" | "shop">): { name: string; initial: string } {
  const person = p.person.trim();
  const shop = p.shop.trim();
  const who = person || t("nav.you");
  return { name: shop ? t("acct.personShop", { person: who, shop }) : who, initial: initialOf(who) };
}
