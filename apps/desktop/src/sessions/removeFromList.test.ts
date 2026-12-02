// "Remove from list" (SessionsSection.tsx): the folder leaves the added ones, and the source-control choices kept for it go with it, so
// whatever is checked out at that path next starts on every project's choice (the lead's review of item 99, 99c). Another folder's
// choices stay, and nothing else about the folder list changes.
import { beforeEach, describe, expect, it } from "vitest";
import { projectSource, projectsWithOwnSource, setProjectSource, setSourceSettings, sourceSettings, startMethod } from "../lib/sourceControl";
import { addFolder, addedFolders, getFolderPrefs, isFolderGone, setFolderGone, setFolderPrefs } from "./folders";
import { removeFromList } from "./removeFromList";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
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
    removeFromList("/w/shop");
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
});
