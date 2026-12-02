// "Remove from list" (SessionsSection.tsx): the folder leaves the added ones, and the source-control choices kept for it go with it, so
// whatever is checked out at that path next starts on every project's choice (the lead's review of item 99, 99c), but for an own
// "Automatically pull: off", which only makes the app do less and which a folder that stays on screen must not lose (the review of 99c).
// Another folder's choices stay, nothing else about the folder list changes, and the removal is whole or nothing (CodeRabbit's finding
// on PR 151).
import { beforeEach, describe, expect, it } from "vitest";
import { projectSource, projectsWithOwnSource, setProjectSource, setSourceSettings, sourceSettings, startMethod } from "../lib/sourceControl";
import { addFolder, addedFolders, getFolderPrefs, isFolderGone, setFolderGone, setFolderPrefs } from "./folders";
import { removeFromList } from "./removeFromList";

const FOLDERS = "manut.term.folders";
const CHOICES = "manut.source.projects";
const store = new Map<string, string>();
/** Keys that storage will not write (full, or blocked); it says nothing of it, as storage does not. */
const refused = new Set<string>();
beforeEach(() => {
  store.clear();
  refused.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refused.has(k)) throw new Error("full");
      store.set(k, v);
    },
    removeItem: (k: string) => void store.delete(k),
  };
  setFolderPrefs({ collapsed: [], order: [] });
  setFolderGone("/w/shop", false);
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
    setFolderGone("/w/shop", true);
    return { list: store.get(FOLDERS), choices: store.get(CHOICES) };
  };
  /** Nothing is half done: the list and the choices are as they were, in storage and as the app reads them. */
  const unchanged = (was: { list?: string; choices?: string }) => {
    expect(store.get(FOLDERS)).toBe(was.list);
    expect(store.get(CHOICES)).toBe(was.choices);
    expect(addedFolders(getFolderPrefs())).toEqual(["/w/other", "/w/shop"]);
    expect(projectSource("/w/shop")).toEqual({ mergeMethod: "squash", dropCredits: true });
    expect(isFolderGone("/w/shop")).toBe(true);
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
