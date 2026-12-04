// Which pages the Settings window's list shows a person (groups.ts, item 326): You, Shop and App, the developer pages under the hood,
// and for a helper at someone else's shop only what is theirs, with nothing greyed in the place of the rest.
import { describe, expect, it } from "vitest";
import { APP_PAGES, HOOD_PAGES } from "../pages";
import { GROUPS, hoodFor, mayOpen, pagesOf, type Viewer } from "./groups";

const owner: Viewer = { helping: false, people: true, consent: true };
/** an owner whose runtime has no shop people and no cloud work (the demo runtime, a websocket one) */
const bare: Viewer = { helping: false, people: false, consent: false };
/** a helper at someone else's shop: the runtime has people, but they are not the owner, so no Permission either */
const helper: Viewer = { helping: true, people: true, consent: false };

describe("the groups", () => {
  it("are You, then Shop, then App, each named in the dictionary", () => {
    expect(GROUPS.map((g) => g.id)).toEqual(["you", "shop", "app"]);
    expect(GROUPS.map((g) => g.label)).toEqual(["set.groupYou", "set.shop", "set.groupApp"]);
  });

  it("hold every page of the app that is not a developer page, so none falls out of the list", () => {
    for (const p of APP_PAGES) {
      if (p.where === "hood") continue;
      expect(p.group, `${p.id} has no group`).toBeDefined();
      expect(pagesOf(p.group!, owner), p.id).toContain(p.id);
    }
    // and a developer page is never in a group: it is under the hood
    for (const p of HOOD_PAGES) for (const g of GROUPS) expect(pagesOf(g.id, owner), `${p.id} in ${g.id}`).not.toContain(p.id);
  });
});

describe("what an owner is shown", () => {
  it("is You (their details, their keys, their voice), the Shop's team, people and permission, then the App's own pages", () => {
    expect(pagesOf("you", owner)).toEqual(["general", "shortcuts", "voice"]);
    expect(pagesOf("shop", owner)).toEqual(["bots", "people", "consent"]);
    expect(pagesOf("app", owner)).toEqual(["remote", "machines"]);
    expect(hoodFor(owner)).toEqual(HOOD_PAGES.map((p) => p.id));
  });

  it("leaves out the people and the permission where the runtime has none, and keeps the team", () => {
    expect(pagesOf("shop", bare)).toEqual(["bots"]);
    expect(pagesOf("shop", { ...bare, people: true })).toEqual(["bots", "people"]);
    expect(pagesOf("shop", { ...bare, consent: true })).toEqual(["bots", "consent"]);
  });
});

describe("what a helper is shown", () => {
  it("is You and App only: the Shop's pages and the developer pages are not theirs, and are not drawn greyed either", () => {
    expect(pagesOf("you", helper)).toEqual(pagesOf("you", owner));
    expect(pagesOf("app", helper)).toEqual(pagesOf("app", owner));
    expect(pagesOf("shop", helper)).toEqual([]);
    expect(hoodFor(helper)).toEqual([]);
  });
});

describe("whether a page may be opened", () => {
  it("is always General, so a link to a page that is not theirs has somewhere to land", () => {
    for (const who of [owner, bare, helper]) expect(mayOpen("general", who)).toBe(true);
  });

  it("is the pages an owner is listed, a team member's page and the developer pages", () => {
    for (const id of ["voice", "bots", "people", "consent", "remote", "machines", "terminal", "providers", "bot:kami"]) expect(mayOpen(id, owner), id).toBe(true);
  });

  it("is not Permission or People where the runtime has none, and never a page that does not exist", () => {
    expect(mayOpen("consent", bare)).toBe(false);
    expect(mayOpen("people", bare)).toBe(false);
    expect(mayOpen("nope", owner)).toBe(false);
  });

  it("is not the Shop's, a team member's or the hood's for a helper, and is theirs for You and App", () => {
    for (const id of ["bots", "people", "consent", "bot:kami", "terminal", "providers", "developer"]) expect(mayOpen(id, helper), id).toBe(false);
    for (const id of ["shortcuts", "voice", "remote", "machines"]) expect(mayOpen(id, helper), id).toBe(true);
  });
});
