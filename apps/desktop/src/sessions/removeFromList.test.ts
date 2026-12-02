// "Remove from list" (SessionsSection.tsx): the folder leaves the added ones, and the source-control choices kept for it go with it, so
// whatever is checked out at that path next starts on every project's choice (the lead's review of item 99, 99c), but for an own
// "Automatically pull: off", which only makes the app do less and which a folder that stays on screen must not lose (the review of 99c).
// The worktree choices that make the app do more go the same way, and an own "no" stays (item 99d). Another folder's choices stay,
// nothing else about the folder list changes, and the removal is whole or nothing (CodeRabbit's finding on PR 151); what cannot be made
// whole is told, and held for a try later (item 99d, CodeRabbit's last findings on PR 151).
import { beforeEach, describe, expect, it } from "vitest";
import { parseProjectSource, projectSource, projectsWithOwnSource, setProjectSource, setSourceSettings, sourceSettings, startMethod } from "../lib/sourceControl";
import { parseProjectWorktrees, projectWorktrees, projectsWithOwnWorktrees, setProjectWorktrees, setWorktreeSettings, worktreeSettings } from "../lib/worktrees";
import { addFolder, addedFolders, getFolderPrefs, isFolderGone, isFolderStuck, parseFolderPrefs, setFolderGone, setFolderPrefs, setFolderStuck } from "./folders";
import { dropStranded, removeFromList } from "./removeFromList";

const FOLDERS = "manut.term.folders";
const CHOICES = "manut.source.projects";
const LANES = "manut.worktrees.projects";
const store = new Map<string, string>();
/** Keys that storage will not write (full, or blocked); it says nothing of it, as storage does not. */
const refused = new Set<string>();
/** Writes a key takes before storage refuses it, as when it fills up: a key not named here takes them all. */
const takes = new Map<string, number>();
/** Writes left before storage takes no more, as when the app is killed: what was written stays and nothing after it reaches storage.
 *  Null: no limit. */
let budget: number | null = null;
/** How many writes reached storage, whatever came of them after. */
let written = 0;
beforeEach(() => {
  store.clear();
  refused.clear();
  takes.clear();
  budget = null;
  written = 0;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refused.has(k)) throw new Error("full");
      const left = takes.get(k);
      if (left !== undefined) {
        if (left <= 0) throw new Error("full");
        takes.set(k, left - 1);
      }
      if (budget !== null) {
        if (budget <= 0) return;
        budget--;
      }
      written++;
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
  };
  dropStranded();
  setFolderPrefs({ collapsed: [], order: [] });
  for (const f of ["/w/shop", "/w/other"]) {
    setFolderGone(f, false);
    setFolderStuck(f, false);
  }
});

describe("Remove from list", () => {
  it("takes the folder off the added ones and forgets its source-control choices, and no other folder's", () => {
    setSourceSettings({ mergeMethod: "merge" });
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/other"));
    setProjectSource("/w/shop", { mergeMethod: "squash", dropCredits: true });
    setProjectSource("/w/other", { autoPull: true });
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other", "/w/shop"]);
    expect(removeFromList("/w/shop")).toBe(true);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other"]);
    expect(projectsWithOwnSource()).toEqual(["/w/other"]);
    expect(projectSource("/w/other")).toEqual({ autoPull: true });
    // a different repository checked out at the same path later starts on every project's choice
    expect(startMethod(sourceSettings("/w/shop"))).toBe("merge");
    expect(sourceSettings("/w/shop").dropCredits).toBe(false);
  });

  it("forgets the worktree choices that make the app do more, and no other folder's, with the source-control ones (item 99d)", () => {
    setWorktreeSettings({ remote: false, cleanDeleted: false, cleanMerged: false });
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true, cleanDeleted: true, prefix: "shop/", sparse: ["apps/web"] });
    setProjectWorktrees("/w/other", { remote: true, cleanMerged: true });
    setProjectSource("/w/shop", { dropCredits: true });
    expect(removeFromList("/w/shop")).toBe(true);
    // a different repository checked out at the same path later fetches nothing and removes nothing, as every project's choices say
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: false, cleanDeleted: false, cleanMerged: false });
    expect(projectSource("/w/shop")).toEqual({});
    // what only names or narrows is kept, and another folder's choices are not touched
    expect(projectWorktrees("/w/shop")).toEqual({ prefix: "shop/", sparse: ["apps/web"] });
    expect(projectWorktrees("/w/other")).toEqual({ remote: true, cleanMerged: true });
    expect(projectsWithOwnWorktrees().sort()).toEqual(["/w/other", "/w/shop"]);
  });

  it("never loosens a stricter worktree choice: an own no stays, so a folder that stays on screen does not start fetching or removing folders (item 99d)", () => {
    setWorktreeSettings({ remote: true, cleanDeleted: true, cleanMerged: true });
    setProjectWorktrees("/w/shop", { remote: false, cleanDeleted: false, cleanMerged: false });
    expect(removeFromList("/w/shop")).toBe(true);
    expect(projectWorktrees("/w/shop")).toEqual({ remote: false, cleanDeleted: false, cleanMerged: false });
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: false, cleanDeleted: false, cleanMerged: false });
  });

  it("also clears the folder's gone mark, as it always did", () => {
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setFolderGone("/w/shop", true);
    removeFromList("/w/shop");
    expect(isFolderGone("/w/shop")).toBe(false);
  });

  it("forgets the choices even when the folder is not among the added ones: its group stays while a session runs there, and its choices go", () => {
    setProjectSource("/w/shop", { dropCredits: true });
    removeFromList("/w/shop");
    expect(projectSource("/w/shop")).toEqual({});
  });

  it("never loosens a stricter choice: an own Automatically pull: off stays, so a folder that stays on screen does not start pulling (the review of 99c)", () => {
    setSourceSettings({ autoPull: true, mergeMethod: "merge" });
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    expect(sourceSettings("/w/shop").autoPull).toBe(false);
    expect(removeFromList("/w/shop")).toBe(true);
    expect(addedFolders(getFolderPrefs())).toEqual([]);
    // the folder still does not pull, though every project's choice is to
    expect(sourceSettings("/w/shop").autoPull).toBe(false);
    expect(projectSource("/w/shop")).toEqual({ autoPull: false });
    expect(sourceSettings("/w/other").autoPull).toBe(true);
    // what only starts the ask is forgotten, as it always was
    expect(startMethod(sourceSettings("/w/shop"))).toBe("merge");
    expect(sourceSettings("/w/shop").dropCredits).toBe(false);
  });

  it("keeps that off for a folder that was never one of the added ones too, and forgets an own on, which makes the app do more", () => {
    setSourceSettings({ autoPull: true });
    setProjectSource("/w/session-only", { autoPull: false, dropCredits: true });
    setProjectSource("/w/eager", { autoPull: true });
    expect(removeFromList("/w/session-only")).toBe(true);
    expect(projectSource("/w/session-only")).toEqual({ autoPull: false });
    expect(sourceSettings("/w/session-only").autoPull).toBe(false);
    // an own on makes the app do more where every project's is off, so it goes like any other choice
    setSourceSettings({ autoPull: false });
    expect(sourceSettings("/w/eager").autoPull).toBe(true);
    expect(removeFromList("/w/eager")).toBe(true);
    expect(projectSource("/w/eager")).toEqual({});
    expect(sourceSettings("/w/eager").autoPull).toBe(false);
  });
});

describe("Remove from list is whole or nothing (CodeRabbit's finding on PR 151)", () => {
  /** Two added folders, the first with choices of its own that are forgotten, and found gone. */
  const setup = () => {
    setSourceSettings({ mergeMethod: "merge" });
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/other"));
    setProjectSource("/w/shop", { mergeMethod: "squash", dropCredits: true });
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true, prefix: "shop/" });
    setFolderGone("/w/shop", true);
    return { list: store.get(FOLDERS), choices: store.get(CHOICES), lanes: store.get(LANES) };
  };
  /** Nothing is half done: the list and the choices are as they were, in storage and as the app reads them. */
  const unchanged = (was: { list?: string; choices?: string; lanes?: string }) => {
    expect(store.get(FOLDERS)).toBe(was.list);
    expect(store.get(CHOICES)).toBe(was.choices);
    expect(store.get(LANES)).toBe(was.lanes);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other", "/w/shop"]);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "squash", dropCredits: true });
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true, cleanMerged: true, prefix: "shop/" });
    expect(isFolderGone("/w/shop")).toBe(true);
    // put right in full, so there is nothing to say
    expect(isFolderStuck("/w/shop")).toBe(false);
  };

  it("changes nothing when storage refuses the choices: the folder stays on the list, with them", () => {
    const was = setup();
    refused.add(CHOICES);
    expect(removeFromList("/w/shop")).toBe(false);
    unchanged(was);
  });

  it("puts the choices back when storage refuses the list, so a folder that comes back is not without them and a later checkout is not left with them", () => {
    const was = setup();
    refused.add(FOLDERS);
    expect(removeFromList("/w/shop")).toBe(false);
    unchanged(was);
  });

  it("puts the source-control choices back when storage refuses the worktree choices, which come second (item 99d)", () => {
    const was = setup();
    refused.add(LANES);
    expect(removeFromList("/w/shop")).toBe(false);
    unchanged(was);
  });

  it("goes through when it is done again once storage keeps what it is given, as the menu still offers it", () => {
    setup();
    refused.add(FOLDERS);
    expect(removeFromList("/w/shop")).toBe(false);
    refused.clear();
    expect(removeFromList("/w/shop")).toBe(true);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other"]);
    expect(JSON.parse(store.get(FOLDERS)!).added).toEqual(["/w/other"]);
    expect(projectSource("/w/shop")).toEqual({});
    expect(isFolderGone("/w/shop")).toBe(false);
  });

  it("leaves the list to stand alone when there is no choice to forget: storage that cannot keep it holds the removal for this run, as for any change to the list", () => {
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    refused.add(FOLDERS);
    expect(removeFromList("/w/shop")).toBe(true);
    expect(addedFolders(getFolderPrefs())).toEqual([]);
  });
});

describe("Remove from list tells what it could not put back, and holds it for a try later (item 99d, CodeRabbit's finding on PR 151)", () => {
  const BEFORE = { source: { mergeMethod: "squash", dropCredits: true }, lanes: { remote: true, cleanMerged: true, prefix: "shop/" } } as const;
  /** Two added folders, the first with choices of its own in both places, and a list that storage will refuse. */
  const setup = () => {
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/other"));
    setProjectSource("/w/shop", BEFORE.source);
    setProjectWorktrees("/w/shop", BEFORE.lanes);
    setProjectSource("/w/other", { autoPull: true });
  };
  /** The rollback is refused too: each of the two records took the one write that forgot, and is full for the one that would put back. */
  const failRollback = () => {
    refused.add(FOLDERS);
    takes.set(CHOICES, 1);
    takes.set(LANES, 1);
  };
  const forgotten = () => {
    expect(projectSource("/w/shop")).toEqual({});
    expect(projectWorktrees("/w/shop")).toEqual({ prefix: "shop/" });
  };
  const back = () => {
    expect(projectSource("/w/shop")).toEqual(BEFORE.source);
    expect(projectWorktrees("/w/shop")).toEqual(BEFORE.lanes);
  };

  it("says so when the choices could not be put back: the folder stays listed, the removal is not done, and the folder is marked, with nothing hidden", () => {
    setup();
    failRollback();
    expect(removeFromList("/w/shop")).toBe(false);
    expect(isFolderStuck("/w/shop")).toBe(true);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other", "/w/shop"]);
    // the choices are as the app reads them: forgotten, and nothing says otherwise
    forgotten();
    // another folder is neither marked nor touched
    expect(isFolderStuck("/w/other")).toBe(false);
    expect(projectSource("/w/other")).toEqual({ autoPull: true });
  });

  it("says nothing when the choices went back, however the removal stopped", () => {
    setup();
    refused.add(FOLDERS);
    expect(removeFromList("/w/shop")).toBe(false);
    expect(isFolderStuck("/w/shop")).toBe(false);
    back();
  });

  it("holds what could not be put back, and puts it back when removing again once storage keeps what it is given, then removes the folder as asked", () => {
    setup();
    failRollback();
    removeFromList("/w/shop");
    refused.clear();
    takes.clear();
    expect(removeFromList("/w/shop")).toBe(true);
    expect(isFolderStuck("/w/shop")).toBe(false);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other"]);
    expect(JSON.parse(store.get(FOLDERS)!).added).toEqual(["/w/other"]);
    forgotten();
    expect(worktreeSettings("/w/shop")).toMatchObject({ remote: false, cleanMerged: false });
  });

  it("gives the choices back, and says no more, when the removal still cannot be done but storage keeps the choices again", () => {
    setup();
    failRollback();
    removeFromList("/w/shop");
    forgotten();
    // the list is refused still, the choices are not: a removal tried again finds them forgotten, puts them back, and stops as it did
    takes.clear();
    expect(removeFromList("/w/shop")).toBe(false);
    expect(isFolderStuck("/w/shop")).toBe(false);
    back();
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other", "/w/shop"]);
  });

  it("stays marked, and keeps holding the choices, while storage still refuses to take them back", () => {
    setup();
    failRollback();
    removeFromList("/w/shop");
    expect(removeFromList("/w/shop")).toBe(false);
    expect(isFolderStuck("/w/shop")).toBe(true);
    forgotten();
    // and storage keeping them again later is still enough: nothing was lost by trying
    refused.clear();
    takes.clear();
    expect(removeFromList("/w/shop")).toBe(true);
    expect(isFolderStuck("/w/shop")).toBe(false);
  });

  it("never overwrites what the person chose for the folder in between, nor for another folder", () => {
    setup();
    failRollback();
    removeFromList("/w/shop");
    // storage works again, and the person sets a method for the folder and another folder's choices, before trying again
    takes.clear();
    setProjectSource("/w/shop", { mergeMethod: "rebase" });
    setProjectSource("/w/other", { dropCredits: true });
    expect(removeFromList("/w/shop")).toBe(false);
    // what was held fills only what the folder has no choice for: the new method stands, and the credits come back with the rest
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "rebase", dropCredits: true });
    expect(projectWorktrees("/w/shop")).toEqual(BEFORE.lanes);
    expect(projectSource("/w/other")).toEqual({ autoPull: true, dropCredits: true });
  });

  it("never brings back what the person reset while it was held, nor a kept choice the person cleared, and brings back the rest (CodeRabbit's findings on PR 160)", () => {
    setup();
    failRollback();
    removeFromList("/w/shop");
    forgotten();
    // storage works again, and the person resets the method to every project's and clears the branch prefix the removal had left
    takes.clear();
    setProjectSource("/w/shop", { mergeMethod: null });
    setProjectWorktrees("/w/shop", { prefix: null });
    // a removal tried again puts back what is held, forgets it again, and stops on the list, which is refused still, putting it back once more
    expect(removeFromList("/w/shop")).toBe(false);
    expect(isFolderStuck("/w/shop")).toBe(false);
    expect(projectSource("/w/shop")).toEqual({ dropCredits: true });
    expect(projectWorktrees("/w/shop")).toEqual({ remote: true, cleanMerged: true });
  });

  it("does not stop another folder from being removed while one is marked", () => {
    setup();
    failRollback();
    removeFromList("/w/shop");
    refused.clear();
    takes.clear();
    expect(removeFromList("/w/other")).toBe(true);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/shop"]);
    expect(isFolderStuck("/w/shop")).toBe(true);
  });
});

describe("a removal that stops after any write leaves no folder off the list with its choices behind (item 99d, CodeRabbit's finding on PR 151)", () => {
  /** What a later session finds, read from storage as it reads it, and not from what the app that stopped held in memory. */
  const found = () => {
    const listed = addedFolders(parseFolderPrefs(store.get(FOLDERS) ?? null)).includes("/w/shop");
    const source = parseProjectSource(store.get(CHOICES) ?? null)["/w/shop"] ?? {};
    const lanes = parseProjectWorktrees(store.get(LANES) ?? null)["/w/shop"] ?? {};
    // a choice that makes the app do more: any of source control's but an own off, and a worktree choice that is on
    const more = Object.entries(source).some(([k, v]) => !(k === "autoPull" && v === false)) || lanes.remote === true || lanes.cleanMerged === true || lanes.cleanDeleted === true;
    return { listed, more, source, lanes };
  };
  /** The state a removal starts from: the folder listed, with choices in both places, and an own off beside them. */
  const setup = () => {
    setFolderPrefs(addFolder(getFolderPrefs(), "/w/shop"));
    setProjectSource("/w/shop", { autoPull: false, mergeMethod: "squash", dropCredits: true });
    setProjectWorktrees("/w/shop", { remote: true, cleanMerged: true, cleanDeleted: true, prefix: "shop/" });
  };

  it("writes the choices before the list, one write each, so the folder is never off the list while a choice that does more is left", () => {
    setup();
    written = 0;
    expect(removeFromList("/w/shop")).toBe(true);
    // the source choices, the worktree choices, and the list: three writes
    expect(written).toBe(3);
    const done = found();
    expect(done.listed).toBe(false);
    expect(done.more).toBe(false);
    for (let stopAfter = 0; stopAfter <= 3; stopAfter++) {
      store.clear();
      dropStranded();
      setFolderPrefs({ collapsed: [], order: [] });
      setup();
      // the app is killed after `stopAfter` more writes: nothing after them reaches storage, whatever the code goes on to do
      budget = stopAfter;
      removeFromList("/w/shop");
      const after = found();
      budget = null;
      if (after.listed) continue;
      expect(after.more, `stopped after ${stopAfter} writes, the folder is off the list`).toBe(false);
    }
  });

  it("finds, after each stop, one of four states: nothing changed; the source-control choices forgotten and the worktree ones not yet; both forgotten with the folder still listed; or all of it done", () => {
    const states: string[] = [];
    for (let stopAfter = 0; stopAfter <= 3; stopAfter++) {
      store.clear();
      dropStranded();
      setFolderPrefs({ collapsed: [], order: [] });
      setup();
      budget = stopAfter;
      removeFromList("/w/shop");
      const f = found();
      budget = null;
      const source = f.source.mergeMethod === "squash";
      const lanes = f.lanes.remote === true;
      const left = source && lanes ? "all its choices" : source ? "its source-control choices" : lanes ? "its worktree choices" : "none that does more";
      states.push(`${f.listed ? "listed" : "off the list"} with ${left}`);
    }
    // never "off the list" with a choice left: the one state the order of the writes rules out
    expect(states).toEqual(["listed with all its choices", "listed with its worktree choices", "listed with none that does more", "off the list with none that does more"]);
  });

  it("finishes the removal in a later session from any of those states, since what it forgets is only what is left", () => {
    for (let stopAfter = 0; stopAfter <= 3; stopAfter++) {
      store.clear();
      dropStranded();
      setFolderPrefs({ collapsed: [], order: [] });
      setup();
      budget = stopAfter;
      removeFromList("/w/shop");
      budget = null;
      // a later session: the list is read from storage, the choices show as they are, and Remove from list goes through
      dropStranded();
      setFolderPrefs(parseFolderPrefs(store.get(FOLDERS) ?? null));
      expect(removeFromList("/w/shop"), `after ${stopAfter} writes`).toBe(true);
      expect(found(), `after ${stopAfter} writes`).toMatchObject({ listed: false, more: false });
      expect(sourceSettings("/w/shop").mergeMethod).toBe(sourceSettings().mergeMethod);
    }
  });
});
