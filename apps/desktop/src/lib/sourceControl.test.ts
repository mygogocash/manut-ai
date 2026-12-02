// Settings › Source control › For one project (item 99, src/lib/sourceControl.ts): what a project may set for itself, how a damaged or
// hand-edited value is read, that a project follows every project's choice for what it leaves out, and that its choices reach what
// reads them with the project. The global choices are code/AutoPull.test.tsx's.
import { beforeEach, describe, expect, it } from "vitest";
import { forgetProjectSource, parseProjectSource, projectSource, projectsWithOwnSource, setProjectSource, setSourceSettings, SOURCE_DEFAULTS, sourceSettings, sourceSettingsOf, startMethod } from "./sourceControl";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
});

describe("what a project keeps", () => {
  it("is nothing to begin with: every project's choices, as one object each time", () => {
    expect(projectSource("/w/shop")).toEqual({});
    expect(projectSource("/w/shop")).toBe(projectSource("/w/other"));
    expect(sourceSettings("/w/shop")).toBe(sourceSettings());
    expect(sourceSettings("/w/shop")).toEqual(SOURCE_DEFAULTS);
    expect(projectsWithOwnSource()).toEqual([]);
  });

  it("is read back checked: a value that is not usable is left out, a project with none is left out, and so is a path that is not one", () => {
    const raw = JSON.stringify({
      "/w/shop": { autoPull: true, mergeMethod: "squash", dropCredits: true },
      "/w/odd": { autoPull: "yes", mergeMethod: "fast-forward", dropCredits: 1, other: true },
      "/w/half": { autoPull: false, mergeMethod: "last" },
      "C:\\w\\win": { dropCredits: false },
      "relative/path": { autoPull: true },
      "/w/null": null,
      "/w/list": [],
    });
    expect(parseProjectSource(raw)).toEqual({
      "/w/shop": { autoPull: true, mergeMethod: "squash", dropCredits: true },
      "/w/half": { autoPull: false, mergeMethod: "last" },
      "C:\\w\\win": { dropCredits: false },
    });
    for (const damaged of [null, "", "not json", "[]", "7", '"x"']) expect(parseProjectSource(damaged), String(damaged)).toEqual({});
  });

  it("keeps a project on a Windows network share, which pathKey writes as \\\\server\\share, and not a path that is not absolute", () => {
    const raw = JSON.stringify({ "\\\\server\\share\\repo": { autoPull: true }, "C:\\code\\shop": { dropCredits: true }, "\\single": { autoPull: true }, "server/share": { autoPull: true } });
    expect(parseProjectSource(raw)).toEqual({ "\\\\server\\share\\repo": { autoPull: true }, "C:\\code\\shop": { dropCredits: true } });
    // and a choice set for it through the page's own path is kept and read back
    expect(setProjectSource("\\\\server\\share\\repo\\", { mergeMethod: "rebase" })).toBe(true);
    expect(projectSource("\\\\server\\share\\repo")).toEqual({ mergeMethod: "rebase" });
    expect(projectsWithOwnSource()).toEqual(["\\\\server\\share\\repo"]);
  });

  it("keeps at most a hundred projects", () => {
    const many = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`/w/p${i}`, { autoPull: true }]));
    expect(Object.keys(parseProjectSource(JSON.stringify(many)))).toHaveLength(100);
  });
});

describe("a project's choices", () => {
  it("are set one at a time, kept as text, and follow the project however its folder is spelled", () => {
    setProjectSource("/w/shop", { autoPull: true });
    setProjectSource("/w/shop/", { mergeMethod: "squash" });
    expect(JSON.parse(store.get("manut.source.projects")!)).toEqual({ "/w/shop": { autoPull: true, mergeMethod: "squash" } });
    expect(projectSource("/w/shop//")).toEqual({ autoPull: true, mergeMethod: "squash" });
    expect(projectsWithOwnSource()).toEqual(["/w/shop"]);
  });

  it("go back to every project's choice when set to null, and the project goes when it has none left", () => {
    setProjectSource("/w/shop", { autoPull: true, dropCredits: true });
    setProjectSource("/w/shop", { autoPull: null });
    expect(projectSource("/w/shop")).toEqual({ dropCredits: true });
    setProjectSource("/w/shop", { dropCredits: null });
    expect(projectsWithOwnSource()).toEqual([]);
    expect(store.get("manut.source.projects")).toBe("{}");
  });

  it("override every project's only where the project set its own, and follow them where it did not", () => {
    setSourceSettings({ autoPull: true, mergeMethod: "rebase", dropCredits: false });
    setProjectSource("/w/shop", { autoPull: false, dropCredits: true });
    expect(sourceSettings("/w/shop")).toEqual({ ...sourceSettings(), autoPull: false, mergeMethod: "rebase", dropCredits: true });
    // another project, and a call with no project, follow every project's
    expect(sourceSettings("/w/other").autoPull).toBe(true);
    expect(sourceSettings().autoPull).toBe(true);
    expect(sourceSettings().dropCredits).toBe(false);
    // every project's choice changing reaches the project's where it left that out
    setSourceSettings({ mergeMethod: "squash" });
    expect(sourceSettings("/w/shop").mergeMethod).toBe("squash");
    expect(sourceSettings("/w/shop").autoPull).toBe(false);
  });

  it("are one object while nothing changes, so a view that reads them does not draw again without end", () => {
    setProjectSource("/w/shop", { autoPull: true });
    const first = sourceSettings("/w/shop");
    expect(sourceSettings("/w/shop")).toBe(first);
    setProjectSource("/w/shop", { dropCredits: true });
    expect(sourceSettings("/w/shop")).not.toBe(first);
    expect(sourceSettings("/w/shop")).toBe(sourceSettings("/w/shop"));
    expect(projectSource("/w/shop")).toBe(projectSource("/w/shop/"));
  });

  it("start a merge on the project's method: its own, else the last one chosen, else every project's", () => {
    setSourceSettings({ lastMethod: "rebase" });
    expect(startMethod(sourceSettings("/w/shop"))).toBe("rebase");
    setProjectSource("/w/shop", { mergeMethod: "squash" });
    expect(startMethod(sourceSettings("/w/shop"))).toBe("squash");
    // "the last one I chose" is a choice a project can make too, against every project's own method
    setSourceSettings({ mergeMethod: "merge" });
    setProjectSource("/w/shop", { mergeMethod: "last" });
    expect(startMethod(sourceSettings("/w/shop"))).toBe("rebase");
    expect(startMethod(sourceSettings("/w/other"))).toBe("merge");
  });

  it("say whether this Mac kept them: true when set or cleared, false past a hundred projects or with storage that cannot be written", () => {
    expect(setProjectSource("/w/shop", { autoPull: true, mergeMethod: "squash" })).toBe(true);
    expect(setProjectSource("/w/shop", { autoPull: null, mergeMethod: null })).toBe(true);
    // a hundred projects with choices of their own fill the place; a hundred and first is not kept, and is said not to be
    for (let i = 0; i < 100; i++) expect(setProjectSource(`/w/p${i}`, { autoPull: true })).toBe(true);
    expect(setProjectSource("/w/one-too-many", { autoPull: true })).toBe(false);
    expect(projectSource("/w/one-too-many")).toEqual({});
    expect(projectsWithOwnSource()).toHaveLength(100);
    // one that already has choices can still change them, and give them up to make room
    expect(setProjectSource("/w/p3", { dropCredits: true })).toBe(true);
    expect(setProjectSource("/w/p3", { autoPull: null, dropCredits: null })).toBe(true);
    expect(setProjectSource("/w/one-too-many", { autoPull: true })).toBe(true);
    // storage that is blocked keeps nothing
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
    expect(setProjectSource("/w/elsewhere", { autoPull: true })).toBe(false);
  });

  it("are ignored when what is kept was written by hand into something else", () => {
    store.set("manut.source.projects", '{"/w/shop":{"autoPull":"on"}}');
    expect(sourceSettings("/w/shop")).toEqual(sourceSettings());
    store.set("manut.source.projects", "{broken");
    expect(projectsWithOwnSource()).toEqual([]);
  });
});

describe("a repository that several project folders hold (the lead's review of item 99, 99c)", () => {
  it("takes each choice from the first of its folders, in path order, that set its own, and every project's where none did", () => {
    setSourceSettings({ autoPull: false, mergeMethod: "merge", dropCredits: false });
    setProjectSource("/w/site-b", { mergeMethod: "squash", dropCredits: true });
    setProjectSource("/w/site-a", { mergeMethod: "rebase" });
    // the method is site-a's (first in path order), the credits are site-b's (the only one that set them), the pull is every project's
    expect(sourceSettingsOf(["/w/site-b", "/w/site-a"])).toEqual({ ...sourceSettings(), mergeMethod: "rebase", dropCredits: true });
    expect(sourceSettingsOf(["/w/site-b", "/w/site-a"]).autoPull).toBe(false);
    // the same answer whichever clone the app listed first
    expect(sourceSettingsOf(["/w/site-a", "/w/site-b"])).toEqual(sourceSettingsOf(["/w/site-b", "/w/site-a"]));
    // and every project's choice reaches what no clone set
    setSourceSettings({ autoPull: true });
    expect(sourceSettingsOf(["/w/site-a", "/w/site-b"]).autoPull).toBe(true);
  });

  it("counts a choice set to off as set, so it wins over every project's on and over a later clone's on", () => {
    setSourceSettings({ dropCredits: true });
    setProjectSource("/w/site-b", { dropCredits: false });
    expect(sourceSettingsOf(["/w/site-a", "/w/site-b"]).dropCredits).toBe(false);
    setProjectSource("/w/site-c", { dropCredits: true });
    expect(sourceSettingsOf(["/w/site-a", "/w/site-b", "/w/site-c"]).dropCredits).toBe(false);
  });

  it("is that project's alone for one folder and every project's for none, and a folder spelled two ways is one", () => {
    setSourceSettings({ mergeMethod: "merge" });
    setProjectSource("/w/site-a", { mergeMethod: "squash" });
    expect(sourceSettingsOf(["/w/site-a"])).toBe(sourceSettings("/w/site-a"));
    expect(sourceSettingsOf([])).toBe(sourceSettings());
    expect(sourceSettingsOf(["/w/site-a", "/w/site-a/"])).toEqual(sourceSettings("/w/site-a"));
    // a project that set none beside one that did takes the one that did
    expect(startMethod(sourceSettingsOf(["/w/site-z", "/w/site-a"]))).toBe("squash");
  });
});

describe("forgetting a project's choices (the lead's review of item 99, 99c)", () => {
  it("drops that project's and no other's, however its folder is spelled, and the project follows every project's again", () => {
    setSourceSettings({ mergeMethod: "merge" });
    setProjectSource("/w/shop", { mergeMethod: "squash", dropCredits: true });
    setProjectSource("/w/other", { autoPull: true });
    expect(sourceSettings("/w/shop").mergeMethod).toBe("squash");
    forgetProjectSource("/w/shop/");
    expect(JSON.parse(store.get("manut.source.projects")!)).toEqual({ "/w/other": { autoPull: true } });
    expect(projectsWithOwnSource()).toEqual(["/w/other"]);
    // whatever is checked out at that path next starts with none of them: the same object as every project's, not the one kept for it
    expect(sourceSettings("/w/shop")).toBe(sourceSettings());
    expect(startMethod(sourceSettings("/w/shop"))).toBe("merge");
    expect(projectSource("/w/other")).toEqual({ autoPull: true });
  });

  it("does nothing, and writes nothing, for a project that set none of its own", () => {
    setProjectSource("/w/other", { autoPull: true });
    const before = store.get("manut.source.projects");
    expect(forgetProjectSource("/w/never-set")).toMatchObject({ changed: false });
    expect(store.get("manut.source.projects")).toBe(before);
    expect(forgetProjectSource("")).toMatchObject({ changed: false });
    expect(store.get("manut.source.projects")).toBe(before);
  });

  it("keeps an own Automatically pull: off, which only makes the app do less, and forgets the project's other choices (the review of 99c)", () => {
    setSourceSettings({ autoPull: true, mergeMethod: "merge" });
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    expect(forgetProjectSource("/w/shop")).toMatchObject({ changed: true });
    // the folder still does not pull, though every project's choice is to; what it asked the ask to start with is gone
    expect(projectSource("/w/shop")).toEqual({ autoPull: false });
    expect(sourceSettings("/w/shop").autoPull).toBe(false);
    expect(startMethod(sourceSettings("/w/shop"))).toBe("merge");
    expect(sourceSettings("/w/shop").dropCredits).toBe(false);
    // it stays a project with a choice of its own, which the page lists, truthfully
    expect(projectsWithOwnSource()).toEqual(["/w/shop"]);
  });

  it("forgets an own off that stands alone as nothing to do, and an own on, which makes the app do more, like any other choice", () => {
    setSourceSettings({ autoPull: true });
    setProjectSource("/w/shop", { autoPull: false });
    const before = store.get("manut.source.projects");
    expect(forgetProjectSource("/w/shop")).toMatchObject({ changed: false });
    expect(store.get("manut.source.projects")).toBe(before);
    setSourceSettings({ autoPull: false });
    setProjectSource("/w/shop", { autoPull: true, dropCredits: true });
    expect(forgetProjectSource("/w/shop")).toMatchObject({ changed: true });
    expect(projectSource("/w/shop")).toEqual({});
    expect(sourceSettings("/w/shop").autoPull).toBe(false);
  });

  it("is told as not kept, and changes nothing, when storage refuses the write", () => {
    setProjectSource("/w/shop", { mergeMethod: "squash" });
    const before = store.get("manut.source.projects");
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    expect(forgetProjectSource("/w/shop")).toBeNull();
    expect(store.get("manut.source.projects")).toBe(before);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "squash" });
  });

  it("hands back a way to put the choices back exactly as they were, drawn again for whoever reads them", () => {
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    setProjectSource("/w/other", { autoPull: true });
    const before = store.get("manut.source.projects");
    const seen = sourceSettings("/w/shop");
    const forgot = forgetProjectSource("/w/shop");
    expect(store.get("manut.source.projects")).not.toBe(before);
    forgot!.undo();
    expect(store.get("manut.source.projects")).toBe(before);
    expect(projectSource("/w/shop")).toEqual({ autoPull: false, mergeMethod: "squash", dropCredits: true });
    expect(sourceSettings("/w/shop")).toEqual(seen);
    expect(projectSource("/w/other")).toEqual({ autoPull: true });
  });

  it("says whether this Mac kept the putting back, and the choices are still forgotten when it did not, so whoever holds the undo can try again (item 99d)", () => {
    setProjectSource("/w/shop", { mergeMethod: "squash", dropCredits: true });
    const forgot = forgetProjectSource("/w/shop");
    expect(projectSource("/w/shop")).toEqual({});
    const ok = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    expect(forgot!.undo()).toBe(false);
    expect(projectSource("/w/shop")).toEqual({});
    (globalThis as { localStorage?: unknown }).localStorage = ok;
    expect(forgot!.undo()).toBe(true);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "squash", dropCredits: true });
  });

  it("puts back only what the project has no choice for by then, and touches no other project's, so a try later never overwrites what the person chose (item 99d)", () => {
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    setProjectSource("/w/other", { autoPull: true });
    const forgot = forgetProjectSource("/w/shop");
    // the person chose a method for the folder, and set another project's choices, before the undo
    setProjectSource("/w/shop", { mergeMethod: "rebase" });
    setProjectSource("/w/other", { dropCredits: true });
    expect(forgot!.undo()).toBe(true);
    expect(projectSource("/w/shop")).toEqual({ autoPull: false, mergeMethod: "rebase", dropCredits: true });
    expect(projectSource("/w/other")).toEqual({ autoPull: true, dropCredits: true });
  });

  it("puts back only what it forgot: an own off that stayed, and that the person turned back to every project's meanwhile, does not return (CodeRabbit's finding on PR 160)", () => {
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    const forgot = forgetProjectSource("/w/shop");
    expect(projectSource("/w/shop")).toEqual({ autoPull: false });
    setProjectSource("/w/shop", { autoPull: null });
    expect(forgot!.undo()).toBe(true);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "squash", dropCredits: true });
  });

  it("gives back nothing that it did not take, and overwrites nothing, whoever changed it: another window's setters write the same storage and are not seen here (CodeRabbit's finding on PR 160)", () => {
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    const forgot = forgetProjectSource("/w/shop");
    // another window clears the own off and chooses a method, which this window's setters never saw
    store.set("manut.source.projects", JSON.stringify({ "/w/shop": { mergeMethod: "rebase" } }));
    expect(forgot!.undo()).toBe(true);
    // the credits come back, the method stays as the other window set it, and the off that stayed and was cleared does not return
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "rebase", dropCredits: true });
  });

  it("does not put back a choice the person reset to every project's meanwhile, which leaves no trace in what is stored, and puts back the others (CodeRabbit's finding on PR 160)", () => {
    setProjectSource("/w/shop", { mergeMethod: "squash", dropCredits: true });
    const forgot = forgetProjectSource("/w/shop");
    expect(projectSource("/w/shop")).toEqual({});
    // the method was forgotten, so this changes nothing that is stored, and still says the person chose to follow every project's
    expect(setProjectSource("/w/shop", { mergeMethod: null })).toBe(true);
    expect(forgot!.undo()).toBe(true);
    expect(projectSource("/w/shop")).toEqual({ dropCredits: true });
  });

  it("notes a choice only when it took: one that storage refused did not change, so the putting back may still give the old one back (CodeRabbit's finding on PR 160)", () => {
    setProjectSource("/w/shop", { mergeMethod: "squash", dropCredits: true });
    const forgot = forgetProjectSource("/w/shop");
    const ok = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    expect(setProjectSource("/w/shop", { mergeMethod: "rebase" })).toBe(false);
    (globalThis as { localStorage?: unknown }).localStorage = ok;
    expect(forgot!.undo()).toBe(true);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "squash", dropCredits: true });
  });

  it("begins afresh at each forgetting: what the person set after an earlier removal, which went through and was never undone, does not hide a choice from the next undo (CodeRabbit's finding on PR 160)", () => {
    setProjectSource("/w/shop", { mergeMethod: "squash" });
    forgetProjectSource("/w/shop");
    // that removal was done, so nothing put anything back; the folder comes back later and the person chooses again
    setProjectSource("/w/shop", { mergeMethod: "merge" });
    const second = forgetProjectSource("/w/shop");
    expect(projectSource("/w/shop")).toEqual({});
    expect(second!.undo()).toBe(true);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "merge" });
  });

  it("is told as not kept when the record is full: a project past the hundredth is dropped by every reader, so it is not told as kept (item 99d)", () => {
    setProjectSource("/w/shop", { dropCredits: true });
    const forgot = forgetProjectSource("/w/shop");
    for (let i = 0; i < 100; i++) setProjectSource(`/w/p${i}`, { dropCredits: true });
    expect(forgot!.undo()).toBe(false);
    expect(projectSource("/w/shop")).toEqual({});
  });
});
