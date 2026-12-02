// Settings › Worktrees' saved choices (src/lib/worktrees.ts): the defaults, what a damaged or hand-edited value becomes, and when
// a merged clean-up is due.
import { beforeEach, describe, expect, it } from "vitest";
import { CLEAN_EVERY_MS, cleanupDue, lastCleanup, markCleanup, parseProjectWorktrees, parseWorktrees, prefixProblem, projectsWithOwnWorktrees, projectWorktrees, setProjectWorktrees, setWorktreeSettings, startOf, WORKTREE_DEFAULTS, worktreeSettings } from "./worktrees";
import { sparseProblem } from "./worktrees";

const store = new Map<string, string>();

describe("sparse lane folders", () => {
  it.each([
    [[""], "empty"], [[42], "empty"], [["/apps"], "absolute"], [["C:\\apps"], "absolute"], [["\\\\host\\apps"], "absolute"],
    [[".."], "parent"], [["apps/../web"], "parent"], [["apps\\..\\web"], "parent"], [["--help"], "option"],
    [["apps\nweb"], "control"], [["apps\u0000web"], "control"], [["apps\u007fweb"], "control"], [["apps\u0085web"], "control"],
    [["a".repeat(201)], "long"], [["é".repeat(101)], "long"], [Array(51).fill("apps"), "count"],
  ])("refuses %j with why", (folders, why) => expect(sparseProblem(folders as unknown[])).toBe(why));

  it("accepts empty, nested names, spaces, Unicode and the byte and count limits", () => {
    for (const folders of [[], ["apps/web", "shared files", "日本語", "a..b", "apps/-web"], ["é".repeat(100)], Array(50).fill("apps")]) {
      expect(sparseProblem(folders)).toBeNull();
    }
  });
});
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
});

describe("the choices", () => {
  it("default to the folder under the app's data, no remote start, kit/, remove for a deleted chat, and no merged clean-up", () => {
    expect(worktreeSettings()).toEqual({ root: "", remote: false, prefix: "kit/", cleanDeleted: true, cleanMerged: false });
    expect(startOf(worktreeSettings())).toEqual({ root: "", remote: false });
  });

  it("are kept, and a changed one reaches the next read", () => {
    setWorktreeSettings({ remote: true, prefix: "team/ana/", root: "/Users/fon/lanes", cleanMerged: true });
    expect(worktreeSettings()).toEqual({ root: "/Users/fon/lanes", remote: true, prefix: "team/ana/", cleanDeleted: true, cleanMerged: true });
    setWorktreeSettings({ cleanDeleted: false });
    expect(worktreeSettings()).toMatchObject({ cleanDeleted: false, remote: true });
  });

  it("never keep a prefix the check refuses, or a folder that is not absolute", () => {
    setWorktreeSettings({ prefix: "Bad Prefix", root: "relative/lanes" });
    expect(worktreeSettings()).toMatchObject({ prefix: "kit/", root: "" });
    expect(parseWorktrees('{"prefix":"--x/","root":"/a\\nb","remote":"yes"}')).toEqual(WORKTREE_DEFAULTS);
    for (const damaged of [null, "", "not json", "[]", "null", "42"]) expect(parseWorktrees(damaged), String(damaged)).toEqual(WORKTREE_DEFAULTS);
  });

  it("explain a refused prefix", () => {
    expect(prefixProblem("")).toBe("empty");
    expect(prefixProblem("kit")).toBe("slash");
    expect(prefixProblem("Kit/")).toBe("form");
    expect(prefixProblem("a/b/c/")).toBe("form");
    expect(prefixProblem("team/ana/")).toBeNull();
  });
});

describe("when a merged clean-up runs", () => {
  it("is due the first time and then once an hour, never sooner", () => {
    expect(cleanupDue(1000, undefined)).toBe(true);
    expect(cleanupDue(1000 + CLEAN_EVERY_MS - 1, 1000)).toBe(false);
    expect(cleanupDue(1000 + CLEAN_EVERY_MS, 1000)).toBe(true);
    // a clock set back is not a reason to wait for ever
    expect(cleanupDue(500, 1000)).toBe(true);
  });

  it("remembers the last run for each project", () => {
    expect(lastCleanup("/w/a")).toBeUndefined();
    markCleanup("/w/a", 10);
    markCleanup("/w/b", 20);
    expect([lastCleanup("/w/a"), lastCleanup("/w/b")]).toEqual([10, 20]);
  });
});

describe("one project's own choices (item 99)", () => {
  it("keeps sparse folders per project, drops a damaged list whole, and never takes a global list", () => {
    setProjectWorktrees("/w/shop", { sparse: ["apps/web", "shared files"] });
    expect(projectWorktrees("/w/shop/").sparse).toEqual(["apps/web", "shared files"]);
    expect(startOf(worktreeSettings("/w/shop")).sparse).toEqual(["apps/web", "shared files"]);
    expect(startOf(worktreeSettings("/w/other")).sparse).toBeUndefined();
    expect(parseProjectWorktrees(JSON.stringify({ "/w/a": { sparse: ["apps", "../escape"], remote: true } }))).toEqual({ "/w/a": { remote: true } });
    expect(parseWorktrees(JSON.stringify({ sparse: ["apps"] }))).toEqual(WORKTREE_DEFAULTS);
    setProjectWorktrees("/w/shop", { sparse: null });
    expect(projectsWithOwnWorktrees()).toEqual([]);
  });
  it("override every project's where set, follow them elsewhere, and keep where lanes are made one choice", () => {
    setWorktreeSettings({ root: "/w/lanes", prefix: "team/", remote: false });
    setProjectWorktrees("/w/shop/", { prefix: "shop/", remote: true });
    // the same folder however its path is spelled
    expect(worktreeSettings("/w/shop")).toEqual({ ...worktreeSettings(), prefix: "shop/", remote: true });
    expect(worktreeSettings("/w/shop").root).toBe("/w/lanes");
    expect(worktreeSettings("/w/other")).toEqual(worktreeSettings());
    expect(projectsWithOwnWorktrees()).toEqual(["/w/shop"]);
  });

  it("go back to every project's choice one at a time, and the project is forgotten once it sets none", () => {
    setProjectWorktrees("/w/shop", { prefix: "shop/", cleanMerged: true });
    setProjectWorktrees("/w/shop", { prefix: null });
    expect(projectWorktrees("/w/shop")).toEqual({ cleanMerged: true });
    setProjectWorktrees("/w/shop", { cleanMerged: null });
    expect(projectWorktrees("/w/shop")).toEqual({});
    expect(projectsWithOwnWorktrees()).toEqual([]);
  });

  it("read as the very same object while nothing changed, so a view reading them does not draw itself without end", () => {
    expect(projectWorktrees("/w/none")).toBe(projectWorktrees("/w/none"));
    setProjectWorktrees("/w/shop", { remote: true });
    expect(projectWorktrees("/w/shop")).toBe(projectWorktrees("/w/shop"));
  });

  it("read back only what can be used: a bad prefix, a relative folder or a damaged value follows every project's", () => {
    expect(parseProjectWorktrees(JSON.stringify({ "/w/a": { prefix: "Bad Prefix", remote: true }, "rel/b": { remote: true }, "/w/c": "x" }))).toEqual({ "/w/a": { remote: true } });
    expect(parseProjectWorktrees("{not json")).toEqual({});
    setProjectWorktrees("/w/a", { prefix: "Bad Prefix" });
    expect(projectWorktrees("/w/a")).toEqual({});
  });
});
