// The first-run setup's rules: whether it shows, where it opens, how its steps move, what each step needs before Next
// moves on, and which members its last step lets the person choose.
import { describe, expect, it } from "vitest";
import { EMPTY_SHOP, type ShopProfile } from "./shop";
import { firstRunEntry, flowReduce, isFirstRunOpen, problemsOf, startFlow, stepMark, STEPS, type FlowEvent, type FlowState, type Screen } from "./flow";

const run = (s: FlowState, ...events: FlowEvent[]) => events.reduce(flowReduce, s);
const fresh = () => startFlow("welcome", EMPTY_SHOP);
/** The setup open on any screen, as the steps before it would leave it. */
const at = (screen: Screen, draft: ShopProfile): FlowState => ({ screen, draft, problems: [] });
const me = (over: Partial<ShopProfile> = {}): ShopProfile => ({ ...EMPTY_SHOP, person: "Fon", kinds: ["writing", "customers"], ...over });

describe("whether the setup shows", () => {
  it("opens on Welcome until the person has finished or skipped it once, then never on its own", () => {
    expect(firstRunEntry(null)).toBe("welcome");
    expect(firstRunEntry("")).toBe("welcome");
    expect(firstRunEntry("0")).toBe("welcome");
    expect(firstRunEntry("1")).toBeNull();
  });

  it("is open while it holds a screen", () => {
    expect(isFirstRunOpen({ firstRun: fresh() })).toBe(true);
    expect(isFirstRunOpen({ firstRun: null })).toBe(false);
  });

  it("opens from Settings on About you, holding what was saved", () => {
    const saved = me();
    expect(startFlow("about", saved)).toEqual({ screen: "about", draft: saved, problems: [] });
  });
});

describe("the steps", () => {
  it("are About you, what Manut helps with and Your team, after Welcome", () => {
    expect(STEPS).toEqual(["about", "help", "team"]);
  });

  it("go forward with Next, and back one at a time to Welcome", () => {
    let s = run(fresh(), { type: "next" });
    expect(s.screen).toBe("about");
    s = run(s, { type: "next" });
    expect(s.screen).toBe("help");
    s = run(s, { type: "kind", kind: "research" }, { type: "next" });
    expect(s.screen).toBe("team");
    // the last step ends the setup itself (the store's firstRunEnd): Next there moves nowhere
    expect(run(s, { type: "next" })).toBe(s);
    expect(run(s, { type: "back" }).screen).toBe("help");
    expect(run(s, { type: "back" }, { type: "back" }).screen).toBe("about");
    const w = run(s, { type: "back" }, { type: "back" }, { type: "back" });
    expect(w.screen).toBe("welcome");
    expect(run(w, { type: "back" })).toBe(w);
  });

  it("keep what was typed when going back and forth", () => {
    const s = run(fresh(), { type: "next" }, { type: "edit", field: "person", value: "Fon" }, { type: "back" }, { type: "next" });
    expect(s.draft.person).toBe("Fon");
  });

  it("mark the steps before the current one done and the current one now", () => {
    expect(STEPS.map((st) => stepMark(st, "welcome"))).toEqual(["", "", ""]);
    expect(STEPS.map((st) => stepMark(st, "about"))).toEqual(["now", "", ""]);
    expect(STEPS.map((st) => stepMark(st, "help"))).toEqual(["done", "now", ""]);
    expect(STEPS.map((st) => stepMark(st, "team"))).toEqual(["done", "done", "now"]);
  });
});

describe("About you", () => {
  it("needs nothing before Next moves on: a freelancer may have no business name", () => {
    expect(problemsOf("about", EMPTY_SHOP)).toEqual([]);
    expect(run(startFlow("about", EMPTY_SHOP), { type: "next" }).screen).toBe("help");
  });

  it("keeps typed words as they are while typing, spaces too, up to each field's limit", () => {
    const s = run(startFlow("about", EMPTY_SHOP), { type: "edit", field: "shop", value: "Bright " }, { type: "edit", field: "does", value: "x".repeat(500) }, { type: "edit", field: "role", value: "y".repeat(500) });
    expect(s.draft.shop).toBe("Bright ");
    expect(s.draft.does).toHaveLength(160);
    expect(s.draft.role).toHaveLength(60);
  });
});

describe("What Manut helps with", () => {
  it("needs at least one kind of work before Next moves on", () => {
    expect(problemsOf("help", EMPTY_SHOP)).toEqual(["kinds"]);
    expect(problemsOf("help", me())).toEqual([]);
  });

  it("stays put on a refused Next and says what is missing, until a kind is picked", () => {
    let s = run(startFlow("about", EMPTY_SHOP), { type: "next" }, { type: "next" });
    expect(s).toMatchObject({ screen: "help", problems: ["kinds"] });
    s = run(s, { type: "kind", kind: "coding" });
    expect(s.problems).toEqual([]);
    // a problem is not shown before Next is pressed
    expect(run(startFlow("about", EMPTY_SHOP), { type: "next" }, { type: "kind", kind: "coding" }, { type: "kind", kind: "coding" }).problems).toEqual([]);
  });

  it("toggles kinds in the list's order, and taking a kind away takes away a member only it offered", () => {
    let s = run(at("help", me({ members: ["nam", "pim"] })), { type: "kind", kind: "documents" });
    expect(s.draft.kinds).toEqual(["writing", "documents", "customers"]);
    s = run(s, { type: "kind", kind: "customers" });
    expect(s.draft).toMatchObject({ kinds: ["writing", "documents"], members: ["pim"] });
  });
});

describe("Your team", () => {
  it("adds a member only when the person presses its Add, and a second press takes it off again", () => {
    let s = at("team", me());
    expect(s.draft.members).toEqual([]);
    s = run(s, { type: "member", name: "pim" }, { type: "member", name: "nam" });
    expect(s.draft.members).toEqual(["nam", "pim"]);
    expect(run(s, { type: "member", name: "nam" }).draft.members).toEqual(["pim"]);
  });

  it("takes only a member it offers for the kinds picked", () => {
    const s = at("team", me());
    // documents was not picked, so Ton is not offered; Kit and Buddy are never templates
    for (const name of ["ton", "kit", "buddy", "nobody"]) expect(run(s, { type: "member", name }), name).toBe(s);
  });

  it("needs nothing before the setup ends", () => {
    expect(problemsOf("team", EMPTY_SHOP)).toEqual([]);
  });
});
