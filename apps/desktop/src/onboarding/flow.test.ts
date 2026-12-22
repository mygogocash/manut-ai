// The first run's rules (item 329): whether it shows, where it opens, how its pages move, what the name needs, the countdown
// over the last ten characters, and the chips that Skip leaves unanswered.
import { describe, expect, it } from "vitest";
import { EMPTY_SHOP, NAME_LIMIT, type ShopProfile } from "./shop";
import { canTryPracticeRehearsal, firstRunEntry, flowReduce, isFirstRunOpen, nameFrom, namePlace, parseFirstRunAsk, parseFirstRunResume, problemsOf, startFlow, unanswered, type FlowEvent, type FlowState } from "./flow";

const run = (s: FlowState, ...events: FlowEvent[]) => events.reduce(flowReduce, s);
const fresh = () => startFlow("welcome", EMPTY_SHOP);

describe("whether the setup shows", () => {
  it("opens on Welcome until the workspace was made once, then never on its own", () => {
    expect(firstRunEntry(null)).toBe("welcome");
    expect(firstRunEntry("")).toBe("welcome");
    expect(firstRunEntry("0")).toBe("welcome");
    expect(firstRunEntry("1")).toBeNull();
  });

  it("is open while it holds a screen", () => {
    expect(isFirstRunOpen({ firstRun: fresh() })).toBe(true);
    expect(isFirstRunOpen({ firstRun: null })).toBe(false);
  });

  it("opens from Settings on the name, holding what was saved", () => {
    const saved: ShopProfile = { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["food"] };
    expect(startFlow("name", saved)).toEqual({ screen: "name", draft: saved, problems: [], making: null });
  });

  it("offers the offline practice rehearsal only when no Connected API is active", () => {
    expect(canTryPracticeRehearsal(false)).toBe(true);
    expect(canTryPracticeRehearsal(undefined)).toBe(true);
    expect(canTryPracticeRehearsal(true)).toBe(false);
  });
});

describe("the pages", () => {
  it("goes Welcome, the name, the chips, and back the same way", () => {
    let s = run(fresh(), { type: "next" });
    expect(s.screen).toBe("name");
    s = run(s, { type: "name", value: "Northlight Studio" }, { type: "next" });
    expect(s.screen).toBe("about");
    s = run(s, { type: "back" });
    expect(s.screen).toBe("name");
    expect(s.draft.shop).toBe("Northlight Studio");
    expect(run(s, { type: "back" }).screen).toBe("welcome");
    // there is nothing before Welcome
    const w = fresh();
    expect(flowReduce(w, { type: "back" })).toBe(w);
  });

  it("refuses Continue on an empty name, or one of only spaces, and says so until it is typed", () => {
    let s = run(fresh(), { type: "next" }, { type: "next" });
    expect(s.screen).toBe("name");
    expect(s.problems).toEqual(["name"]);
    s = run(s, { type: "name", value: "   " });
    expect(problemsOf("name", s.draft)).toEqual(["name"]);
    s = run(s, { type: "name", value: "Fon" });
    expect(s.problems).toEqual([]);
  });

  it("leaves the last page's Continue to the store: it changes nothing here", () => {
    const s = run(fresh(), { type: "next" }, { type: "name", value: "Northlight Studio" }, { type: "next" });
    expect(flowReduce(s, { type: "next" })).toBe(s);
  });

  it("holds still while the workspace is being made", () => {
    const s: FlowState = { ...startFlow("about", { ...EMPTY_SHOP, shop: "Northlight Studio" }), making: "making" };
    for (const e of [{ type: "back" }, { type: "does", kind: "food" }, { type: "skip" }] as FlowEvent[]) expect(flowReduce(s, e)).toBe(s);
  });

  it("clears the creation error at the next move, keeping what was typed", () => {
    const failed: FlowState = { ...startFlow("about", { ...EMPTY_SHOP, shop: "Northlight Studio" }), making: "failed" };
    const s = flowReduce(failed, { type: "does", kind: "food" });
    expect(s.making).toBeNull();
    expect(s.draft).toMatchObject({ shop: "Northlight Studio", does: ["food"] });
  });
});

describe("the name", () => {
  it("is one line of at most forty characters: breaks become spaces, emoji count as one", () => {
    expect(nameFrom("Northlight\nStudio\r\nShop")).toBe("Northlight Studio Shop");
    expect(Array.from(nameFrom("🙂".repeat(50)))).toHaveLength(NAME_LIMIT);
    expect(Array.from(nameFrom("ก".repeat(41)))).toHaveLength(NAME_LIMIT);
  });

  it("counts down only the last ten characters", () => {
    expect(namePlace("a".repeat(29))).toBeNull();
    expect(namePlace("a".repeat(30))).toBe(10);
    expect(namePlace("a".repeat(39))).toBe(1);
    expect(namePlace("a".repeat(40))).toBe(0);
    expect(namePlace("🙂".repeat(35))).toBe(5);
  });
});

describe("the chips", () => {
  const chips = (s: FlowState, ...e: FlowEvent[]) => run(s, ...e).draft;

  it("pick any number in their own order, and a second press takes one out", () => {
    const base = startFlow("about", { ...EMPTY_SHOP, shop: "Northlight Studio" });
    const d = chips(base, { type: "does", kind: "other" }, { type: "does", kind: "products" }, { type: "place", channel: "instagram" }, { type: "place", channel: "line" });
    expect(d.does).toEqual(["products", "other"]);
    expect(d.places).toEqual(["line", "instagram"]);
    expect(chips({ ...base, draft: d }, { type: "does", kind: "other" }).does).toEqual(["products"]);
  });

  it("are left unanswered by Skip, whatever was picked, and the name stays", () => {
    const base = startFlow("about", { ...EMPTY_SHOP, shop: "Northlight Studio" });
    const d = chips(base, { type: "does", kind: "food" }, { type: "place", channel: "line" }, { type: "skip" });
    expect(d).toMatchObject({ shop: "Northlight Studio", does: [], places: [] });
    expect(unanswered(d)).toBe(true);
    expect(unanswered({ does: ["food"], places: [] })).toBe(false);
    expect(unanswered({ does: [], places: ["line"] })).toBe(false);
  });
});

describe("resuming a mid-way first run and tracking skipped questions (item 329b)", () => {
  it("parses a saved mid-way screen and draft, preserving mid-typing spaces and clamping name length", () => {
    const saved: ShopProfile = { ...EMPTY_SHOP, shop: "Saved Name" };
    expect(parseFirstRunResume(null, saved)).toBeNull();
    expect(parseFirstRunResume("", saved)).toBeNull();
    expect(parseFirstRunResume("{bad json", saved)).toBeNull();
    expect(parseFirstRunResume("[]", saved)).toBeNull();
    expect(parseFirstRunResume(JSON.stringify({ screen: "bogus", draft: {} }), saved)).toBeNull();

    const mid = parseFirstRunResume(
      JSON.stringify({ screen: "name", draft: { shop: " Northlight\nStudio ", does: ["food", "bad"], places: ["line", "nope"] } }),
      saved,
    );
    expect(mid).toEqual({
      screen: "name",
      draft: { ...EMPTY_SHOP, shop: " Northlight Studio ", does: ["food"], places: ["line"] },
    });

    // Limit + 1 on the draft workspace name is cut to NAME_LIMIT.
    const over = parseFirstRunResume(JSON.stringify({ screen: "name", draft: { shop: "a".repeat(NAME_LIMIT + 1) } }), saved);
    expect(Array.from(over!.draft.shop)).toHaveLength(NAME_LIMIT);
  });

  it("keeps an intentionally cleared draft name and falls back to savedShop only when draft omits shop", () => {
    const saved: ShopProfile = { ...EMPTY_SHOP, shop: "Northlight Studio" };
    const cleared = parseFirstRunResume(JSON.stringify({ screen: "name", draft: { shop: "" } }), saved);
    expect(cleared).toEqual({ screen: "name", draft: { ...EMPTY_SHOP, shop: "" } });

    const missing = parseFirstRunResume(JSON.stringify({ screen: "about", draft: { does: ["service"] } }), saved);
    expect(missing).toEqual({ screen: "about", draft: { ...EMPTY_SHOP, shop: "Northlight Studio", does: ["service"] } });
  });

  it("clamps an about resume snapshot with a blank name back to name so the user is never stranded", () => {
    const empty = parseFirstRunResume(JSON.stringify({ screen: "about", draft: { shop: "   ", does: ["food"] } }), EMPTY_SHOP);
    expect(empty).toEqual({ screen: "name", draft: { ...EMPTY_SHOP, shop: "   ", does: ["food"] } });
  });

  it("reopens on the saved mid-way screen until onboarded, then never opens on its own", () => {
    const onName = parseFirstRunResume(JSON.stringify({ screen: "name", draft: { shop: "North" } }), EMPTY_SHOP);
    const onAbout = parseFirstRunResume(JSON.stringify({ screen: "about", draft: { shop: "North", does: ["food"] } }), EMPTY_SHOP);
    expect(firstRunEntry(null, onName)).toBe("name");
    expect(firstRunEntry(null, onAbout)).toBe("about");
    expect(firstRunEntry("1", onAbout)).toBeNull();
  });

  it("marks the in-chat skipped-question follow-up pending only when onboarded, explicitly pending, and still unanswered", () => {
    expect(parseFirstRunAsk("pending", { does: [], places: [] }, "1")).toBe("pending");
    expect(parseFirstRunAsk("pending", { does: [], places: [] }, null)).toBeNull();
    expect(parseFirstRunAsk("done", { does: [], places: [] }, "1")).toBeNull();
    expect(parseFirstRunAsk(null, { does: [], places: [] }, "1")).toBeNull();
    expect(parseFirstRunAsk("pending", { does: ["food"], places: [] }, "1")).toBeNull();
    expect(parseFirstRunAsk("pending", { does: [], places: ["line"] }, "1")).toBeNull();
  });
});
