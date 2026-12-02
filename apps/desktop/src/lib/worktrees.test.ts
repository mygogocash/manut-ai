// Settings › Worktrees' saved choices (src/lib/worktrees.ts): the defaults, what a damaged or hand-edited value becomes, and when
// a merged clean-up is due.
import { beforeEach, describe, expect, it } from "vitest";
import { CLEAN_EVERY_MS, cleanupDue, forgetProjectWorktrees, lastCleanup, markCleanup, parseProjectWorktrees, parseWorktrees, prefixProblem, projectsWithOwnWorktrees, projectWorktrees, setProjectWorktrees, setWorktreeSettings, startOf, WORKTREE_DEFAULTS, worktreeSettings } from "./worktrees";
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

describe("forgetting a project's choices that make the app do more (item 99d, as source control's, 99c)", () => {
  const RAW = "manut.worktrees.projects";

  it("forgets the choices that are on and make the app do more, for that project and no other, however its folder is spelled", () => {
    setWorktreeSettings({ remote: false, cleanDeleted: false, cleanMerged: false });
    setProjectWorktrees("/w/shop", { remote: true, cleanDeleted: true, cleanMerged: true });
    setProjectWorktrees("/w/other", { remote: true, cleanMerged: true });
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: true, cleanDeleted: true, cleanMerged: true });
    expect(forgetProjectWorktrees("/w/shop/")).toMatchObject({ changed: true });
    expect(JSON.parse(store.get(RAW)!)).toEqual({ "/w/other": { remote: true, cleanMerged: true } });
    expect(projectsWithOwnWorktrees()).toEqual(["/w/other"]);
    // whatever is checked out at that path next starts on every project's choices: nothing fetches, nothing is removed
    expect(worktreeSettings("/w/shop")).toEqual(worktreeSettings());
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: false, cleanDeleted: false, cleanMerged: false });
    expect(projectWorktrees("/w/other")).toEqual({ remote: true, cleanMerged: true });
  });

  it("never loosens a stricter choice: an own no stays, as do the prefix and the sparse folders, so a folder that stays on screen does not start doing more", () => {
    setWorktreeSettings({ remote: true, cleanDeleted: true, cleanMerged: true });
    setProjectWorktrees("/w/shop", { remote: false, cleanDeleted: false, cleanMerged: false, prefix: "shop/", sparse: ["apps/web"] });
    const before = store.get(RAW);
    // an own no and the rest are what is kept already: nothing to forget, so nothing is written
    expect(forgetProjectWorktrees("/w/shop")).toMatchObject({ changed: false });
    expect(store.get(RAW)).toBe(before);
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: false, cleanDeleted: false, cleanMerged: false, prefix: "shop/", sparse: ["apps/web"] });
    // one that is on goes beside one that is off, which stays
    setProjectWorktrees("/w/shop", { remote: true });
    expect(forgetProjectWorktrees("/w/shop")).toMatchObject({ changed: true });
    expect(projectWorktrees("/w/shop")).toEqual({ cleanDeleted: false, cleanMerged: false, prefix: "shop/", sparse: ["apps/web"] });
    // so every project's remote start is on again for it, and the two it turned off still are
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: true, cleanDeleted: false, cleanMerged: false });
  });

  it("forgets the project outright when it set nothing else, and does nothing, writing nothing, for one that set none", () => {
    setProjectWorktrees("/w/shop", { cleanMerged: true });
    setProjectWorktrees("/w/other", { prefix: "other/" });
    expect(forgetProjectWorktrees("/w/shop")).toMatchObject({ changed: true });
    expect(projectsWithOwnWorktrees()).toEqual(["/w/other"]);
    const before = store.get(RAW);
    expect(forgetProjectWorktrees("/w/never-set")).toMatchObject({ changed: false });
    expect(forgetProjectWorktrees("")).toMatchObject({ changed: false });
    expect(forgetProjectWorktrees("/w/other")).toMatchObject({ changed: false });
    expect(store.get(RAW)).toBe(before);
  });

  it("is told as not kept, and changes nothing, when storage refuses the write", () => {
    setProjectWorktrees("/w/shop", { remote: true });
    const before = store.get(RAW);
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    expect(forgetProjectWorktrees("/w/shop")).toBeNull();
    expect(store.get(RAW)).toBe(before);
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true });
  });

  it("hands back a way to put the choices back that says whether this Mac kept it, and puts back only what the project has no choice for now", () => {
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true, prefix: "shop/" });
    setProjectWorktrees("/w/other", { cleanDeleted: true });
    const forgot = forgetProjectWorktrees("/w/shop");
    expect(projectWorktrees("/w/shop")).toEqual({ prefix: "shop/" });
    // the person set another project's choices, and a prefix and a merged clean-up of this project's, before the undo
    setProjectWorktrees("/w/other", { remote: true });
    setProjectWorktrees("/w/shop", { prefix: "mine/", cleanMerged: false });
    expect(forgot!.undo()).toBe(true);
    // what was forgotten is back unless the project chose again meanwhile: the remote start returns, the merged clean-up stays off
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true, cleanMerged: false, prefix: "mine/" });
    expect(projectWorktrees("/w/other")).toEqual({ cleanDeleted: true, remote: true });
  });

  it("puts back only what it forgot: a prefix that stayed and was cleared meanwhile does not return, nor does a choice the person reset to every project's (CodeRabbit's finding on PR 160)", () => {
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true, prefix: "shop/", sparse: ["apps/web"] });
    const forgot = forgetProjectWorktrees("/w/shop");
    expect(projectWorktrees("/w/shop")).toEqual({ prefix: "shop/", sparse: ["apps/web"] });
    // the person clears the prefix, and resets the remote start, which was forgotten, so that leaves no trace in what is stored
    setProjectWorktrees("/w/shop", { prefix: null, remote: null });
    expect(forgot!.undo()).toBe(true);
    expect(projectWorktrees("/w/shop")).toEqual({ cleanMerged: true, sparse: ["apps/web"] });
  });

  it("gives back nothing that it did not take, and overwrites nothing, whoever changed it: another window's setters write the same storage and are not seen here (CodeRabbit's finding on PR 160)", () => {
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true, prefix: "shop/" });
    const forgot = forgetProjectWorktrees("/w/shop");
    // another window clears the prefix and turns the merged clean-up off, which this window's setters never saw
    store.set(RAW, JSON.stringify({ "/w/shop": { cleanMerged: false } }));
    expect(forgot!.undo()).toBe(true);
    // the remote start comes back, the clean-up stays as the other window set it, and the prefix that stayed and was cleared does not return
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true, cleanMerged: false });
  });

  it("notes a choice only when it took: one that storage refused did not change, so the putting back may still give the old one back (CodeRabbit's finding on PR 160)", () => {
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true });
    const forgot = forgetProjectWorktrees("/w/shop");
    const ok = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    setProjectWorktrees("/w/shop", { cleanMerged: false });
    (globalThis as { localStorage?: unknown }).localStorage = ok;
    expect(forgot!.undo()).toBe(true);
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true, cleanMerged: true });
  });

  it("begins afresh at each forgetting: what the person set after an earlier removal, which went through and was never undone, does not hide a choice from the next undo (CodeRabbit's finding on PR 160)", () => {
    setProjectWorktrees("/w/shop", { remote: true });
    forgetProjectWorktrees("/w/shop");
    // that removal was done, so nothing put anything back; the folder comes back later and the person chooses again
    setProjectWorktrees("/w/shop", { remote: true });
    const second = forgetProjectWorktrees("/w/shop");
    expect(projectsWithOwnWorktrees()).toEqual([]);
    expect(second!.undo()).toBe(true);
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true });
  });

  it("says when storage refused the putting back, and the choices are still forgotten, so whoever holds the undo can try again", () => {
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true });
    const forgot = forgetProjectWorktrees("/w/shop");
    expect(projectsWithOwnWorktrees()).toEqual([]);
    const ok = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    expect(forgot!.undo()).toBe(false);
    expect(projectsWithOwnWorktrees()).toEqual([]);
    // storage keeps what it is given again, and the same undo puts them back
    (globalThis as { localStorage?: unknown }).localStorage = ok;
    expect(forgot!.undo()).toBe(true);
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true, cleanMerged: true });
  });
});
