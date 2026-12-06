// The first chat after a first run (item 329; docs/design/redesign/flows/account.md, "Name your workspace", step 3): Manut says
// hello in place of the day's greeting and offers two things it can do right now. The cards come from what the person picked
// on the setup's chip rows: the first asks about the first place people write to them, if any was picked, and the second about
// what they do. With nothing picked (the flow's "Partial") they are general ones, and the hello adds the one question Manut asks
// later, in chat. Pure, so a test reads every rule without a page.
import { listText, t, type Key } from "../i18n";
import { DOES, CHANNELS, type Channel, type Does, type ShopProfile } from "../onboarding/shop";

const PLACE_NAME: Record<Channel, Key> = {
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
