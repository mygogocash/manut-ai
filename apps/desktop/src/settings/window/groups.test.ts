// Which pages the Settings window's list shows a person (groups.ts, item 326): You, Shop and App, the developer pages under the hood,
// and for a helper at someone else's shop what the app always showed them, with Permission (the owner's) left out and nothing greyed
// in its place.
import { describe, expect, it } from "vitest";
import { APP_PAGES, HOOD_PAGES } from "../pages";
import { GROUPS, HOOD_IDS, mayOpen, pagesOf, type Viewer } from "./groups";

const owner: Viewer = { people: true, consent: true, security: true };
/** an owner whose runtime has no shop people and no cloud work (the demo runtime, a websocket one) */
const bare: Viewer = { people: false, consent: false, security: false };
/** a helper at someone else's shop: the runtime has people, but they are not the owner, so no Permission */
const helper: Viewer = { people: true, consent: false, security: false };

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

  it("list the developer pages under the hood, in the order pages.ts has them", () => {
    expect(HOOD_IDS).toEqual(HOOD_PAGES.map((p) => p.id));
    expect(HOOD_IDS.length).toBeGreaterThan(0);
  });
});

describe("what an owner is shown", () => {
  it("is You (their details, their keys, their voice), the Workspace's team, people, permission, security, plan and data, then the App's own pages", () => {
    expect(pagesOf("you", owner)).toEqual(["general", "appearance", "shortcuts", "ai", "voice"]);
    expect(pagesOf("shop", owner)).toEqual(["bots", "people", "consent", "security", "plan", "data", "answers", "sharing"]);
    expect(pagesOf("app", owner)).toEqual(["updates"]);
  });

  it("leaves out the people and the permission where the runtime has none, and keeps the team, plan and data", () => {
    expect(pagesOf("shop", bare)).toEqual(["bots", "plan", "data", "answers", "sharing"]);
    expect(pagesOf("shop", { ...bare, people: true })).toEqual(["bots", "people", "plan", "data", "answers", "sharing"]);
    expect(pagesOf("shop", { ...bare, consent: true })).toEqual(["bots", "consent", "plan", "data", "answers", "sharing"]);
  });
});

describe("what a helper is shown", () => {
  // The drawing shows a helper You and App only; the app has always shown a helper the team and the page that says whose the shop
  // is, so the code wins (groups.ts): a helper's list is the owner's without Permission.
  it("is the owner's list without Permission, which is not drawn greyed either", () => {
    expect(pagesOf("you", helper)).toEqual(pagesOf("you", owner));
    expect(pagesOf("app", helper)).toEqual(pagesOf("app", owner));
    expect(pagesOf("shop", helper)).toEqual(["bots", "people", "plan", "data", "answers", "sharing"]);
    expect(pagesOf("shop", helper)).not.toContain("consent");
    expect(pagesOf("shop", helper)).not.toContain("security");
    expect(mayOpen("security", helper)).toBe(false);
    expect(mayOpen("security", owner)).toBe(true);
    expect(mayOpen("security", bare)).toBe(false);
  });
});

describe("whether a page may be opened", () => {
  it("is always General, so a link to a page that is not theirs has somewhere to land", () => {
    for (const who of [owner, bare, helper]) expect(mayOpen("general", who)).toBe(true);
  });

  it("is the pages an owner is listed, a team member's page and the developer pages", () => {
    for (const id of ["ai", "voice", "bots", "people", "consent", "plan", "data", "remote", "machines", "terminal", "providers", "bot:kami"]) expect(mayOpen(id, owner), id).toBe(true);
  });

  it("is not Permission or People where the runtime has none, and never a page that does not exist", () => {
    expect(mayOpen("consent", bare)).toBe(false);
    expect(mayOpen("people", bare)).toBe(false);
    expect(mayOpen("nope", owner)).toBe(false);
  });

  it("is everything but Permission for a helper: their own pages, the team, People, App and the developer pages", () => {
    expect(mayOpen("consent", helper)).toBe(false);
    for (const id of ["appearance", "shortcuts", "ai", "voice", "updates", "remote", "machines", "bots", "people", "bot:kami", "terminal", "providers", "developer"]) {
      expect(mayOpen(id, helper), id).toBe(true);
    }
  });
});
