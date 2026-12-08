// The first chat after a first run (item 329; docs/design/redesign/flows/account.md, "Name your workspace", step 3): Manut says
// hello in place of the day's greeting and offers two things it can do right now. The cards come from what the person picked
// on the setup's chip rows: the first asks about the first place people write to them, if any was picked, and the second about
// what they do. With nothing picked (the flow's "Partial") they are general ones, and the hello adds the one question Manut asks
// later, in chat. Pure, so a test reads every rule without a page.
import { MAX_TEXT } from "@manut/shop-memory";
import { listText, t, type Key } from "../i18n";
import { CHANNELS, cut, DOES, type Channel, type Does, type ShopProfile } from "../onboarding/shop";

export const DOES_NAME: Record<Does, Key> = {
  products: "onb.does.products",
  service: "onb.does.service",
  food: "onb.does.food",
  content: "onb.does.content",
  coding: "onb.does.coding",
  other: "onb.does.other",
};

export const PLACE_NAME: Record<Channel, Key> = {
  line: "onb.ch.line",
  facebook: "onb.ch.facebook",
  instagram: "onb.ch.instagram",
  shopee: "onb.ch.shopee",
  lazada: "onb.ch.lazada",
  inperson: "onb.ch.inperson",
};

const DO_CARD: Record<Does, Key> = {
  products: "onb.starter.products",
  service: "onb.starter.service",
  food: "onb.starter.food",
  content: "onb.starter.content",
  coding: "onb.starter.coding",
  other: "onb.starter.other",
};

/** Manut's hello: names the workspace when it has a name. */
export function helloLine(workspace: string): string {
  const name = workspace.trim();
  return name ? t("onb.hello", { name }) : t("onb.hello0");
}

/** The two starter cards. The first is about the places people write from, the first one picked in the chips' own order, or
 *  setting up the team when none was; the second is about the first thing the person does, or planning the week when none. */
export function helloStarters(p: Pick<ShopProfile, "does" | "places">): [string, string] {
  // Chips come in their own order whatever order they were pressed in, so the same picks always give the same cards.
  const place = CHANNELS.find((c) => p.places.includes(c) && c !== "inperson");
  const first = place ? t("onb.starter.reply", { place: listText([t(PLACE_NAME[place])]) }) : t("onb.starter.team");
  const does = DOES.find((d) => p.does.includes(d)) ?? "other";
  return [first, t(DO_CARD[does])];
}

/** One short confirmed fact summarizing the answers the person gave to Manut's skipped-question follow-up (item 329b),
 *  saved via `memory.remember` so Manut and the team keep it across sessions. Bounded to `MAX_TEXT` so every locale stays
 *  within the runtime's fact length limit even if every chip is picked. */
export function firstRunAskFact(p: Pick<ShopProfile, "does" | "places">): string {
  const does = DOES.filter((d) => p.does.includes(d)).map((d) => t(DOES_NAME[d]));
  const places = CHANNELS.filter((c) => p.places.includes(c)).map((c) => t(PLACE_NAME[c]));
  if (does.length === 0 && places.length === 0) return "";
  const raw =
    does.length > 0 && places.length > 0
      ? t("onb.chatAsk.factBoth", { does: listText(does), places: listText(places) })
      : does.length > 0
        ? t("onb.chatAsk.factDoes", { does: listText(does) })
        : t("onb.chatAsk.factPlaces", { places: listText(places) });
  return cut(raw, MAX_TEXT);
}
