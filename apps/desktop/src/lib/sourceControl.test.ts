// Settings › Source control › For one project (item 99, src/lib/sourceControl.ts): what a project may set for itself, how a damaged or
// hand-edited value is read, that a project follows every project's choice for what it leaves out, and that its choices reach what
// reads them with the project. The global choices are code/AutoPull.test.tsx's.
import { beforeEach, describe, expect, it } from "vitest";
import { parseProjectSource, projectSource, projectsWithOwnSource, setProjectSource, setSourceSettings, SOURCE_DEFAULTS, sourceSettings, startMethod } from "./sourceControl";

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
