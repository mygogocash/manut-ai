// @vitest-environment jsdom
// Item 377: a person who signs out on purpose leaves nothing half done on this computer (the owner, 15 Dec 2026), and a session that only
// ran out keeps its typing ("Signed out while away: Typing is kept.", docs/design/redesign/flows/account.md). These fill every place that
// keeps part of a message not sent, in two workspaces and a coding chat, then sign out through the app's own session and see each one
// empty; and see that what every other end of a session runs (`forgetShop`) leaves all of it.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { carry, getCarried, noteChip } from "../chat/box/carry";
import { allWaiting, reloadWaiting, WAITING_KEY, waitFor, waitingIn } from "../chat/box/later";
import { forgetShop, sessionFor } from "../runtime/http";
import { getStore, type OutFile } from "../state/store";
import { heldNotes, holdNote, pullKey, resetHeld } from "../tasks/pullNotes";
import type { BoardRow } from "../tasks/board";
import { draftGen, setDraftShop } from "./draftScope";
import { allDrafts, allUnsentWords, clearDrafts, draftLeftOut, getDraft, leftOutKeys, otherDrafts, putWordsBack, setDraft, setUnsentWords, unsentWordsOf } from "./drafts";
import { parseResume, RESUME_KEY } from "./resume";
import { clearHalfDone, startSignOutClear } from "./signOutClear";
import { draftFolders, handLoose, intoChat, reloadStash, setDraftFiles, STASH_KEY, stashDraft, stashed, takeDraft, takeHanded, takeLoose, undoLetGo } from "./stash";

const outFile = (name: string, text: string): OutFile => ({ name, size: text.length, kind: "file", url: null, attach: "file", read: async () => btoa(text) });
/** `outFile`, whose reads are recorded in `reads` by name as each begins; with `held`, a read ends only once that has settled. */
const readFile = (name: string, text: string, reads: string[], held: Promise<void> = Promise.resolve()): OutFile => ({
  ...outFile(name, text),
  read: async () => {
    reads.push(name);
    await held;
    return btoa(text);
  },
});
const row: BoardRow = { source: "github", repo: "o/r", folder: "/code/shop", pull: { number: 12, title: "T", url: "u", head: "fix/x", base: "main", state: "open", labels: [], author: "noi", created: 1, updated: 2, checks: null, review: "changes", conflict: false, same: false } };

/** A disk for the saved copies of Drafts' files: what was saved, each save asked of it by file name as it began (kept apart from what was
 *  saved, so a save asked for counts whether or not it landed), and the folders it was told to remove. `hold` makes each save wait for
 *  `release`, and `saving` is told when the first one has begun. */
function disk(hold = false) {
  const saved = new Map<string, Uint8Array>();
  const saves: string[] = [];
  const removed: string[] = [];
  let release: () => void = () => undefined;
  const gate = hold ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
  let began: () => void = () => undefined;
  const saving = new Promise<void>((resolve) => (began = resolve));
  setDraftFiles(() => ({
    saveFile: async (folder, name, data) => {
      saves.push(name);
      began();
      await gate;
      const path = `/saved/${folder}/${name}`;
      saved.set(path, data);
      return path;
    },
    readFile: async (path) => saved.get(path) ?? Promise.reject(new Error("not saved")),
    removeFiles: async (folder) => void removed.push(folder),
  }));
  return { saves, removed, release: () => release(), saving };
}

/** Everything a person can leave half done, in shop-a and shop-b and in a coding chat, and the saved folders it made. */
async function halfDone() {
  setDraftShop("shop-a");
  setDraft("buddy", "a's half-typed words");
  // words of a long file that came back short, with their mark, and the words of a file Attach as file made, still in its box
  putWordsBack("kami", ["w".repeat(30_000)], "typed after", "shop-a");
  setUnsentWords("buddy", ["the words in a file"], "box-1", "shop-a");
  const aside = (await stashDraft({ text: "kept for later in a", files: [outFile("prices.txt", "hello")], from: "buddy" }))!;
  // a draft taken from Drafts into a chat whose box has not taken it yet
  const taken = (await stashDraft({ text: "taken into friren", files: [outFile("menu.txt", "soup")], from: "home" }))!;
  intoChat(getStore(), "friren", takeDraft(taken.id)!);
  handLoose("buddy", [new File(["png"], "window.png")], "shop-a");
  carry("buddy", noteChip("a quoted line", "my note on it", {})!);
  setDraftShop("shop-b");
  setDraft("buddy", "b's half-typed words");
  const asideB = (await stashDraft({ text: "kept for later in b", files: [outFile("b.txt", "bee")], from: "buddy" }))!;
  // a coding chat belongs to no workspace
  setDraft("agent:s1", "fix the failing test");
  carry("agent:s1", noteChip("+const a = 1;", "why this?", {})!);
  holdNote(row, noteChip("+const b = 2;", "and this", {}, undefined, { file: "src/a.ts", range: { from: 3, to: 4, side: "new" } })!);
  // a message kept to send when the coding agent's account is out of its limit (Send later)
  waitFor("agent:s2", "run the tests when the limit resets", { cli: "claude", account: "default", until: 1_800_000_000 });
  // the restart snapshot as a page wrote it a moment ago, with the drafts of both workspaces
  localStorage.setItem(
    RESUME_KEY,
    JSON.stringify({ v: 1, at: 1, bot: "buddy", bots: ["buddy"], view: "chat", session: null, panelOpen: false, panelTab: "details", runsFull: false, runId: null, sessions: [], drafts: { buddy: "b's half-typed words", "agent:s1": "fix the failing test" }, leftOut: ["buddy"], unsent: { buddy: "file words" }, shop: "shop-b", others: { "shop-a": { drafts: { buddy: "a's half-typed words" } } } }),
  );
  return { folders: [aside.folder, taken.folder, asideB.folder] };
}

/** Whether every place that keeps part of a message not sent is empty, in both workspaces and the coding chat. */
function expectNothingLeft() {
  for (const shop of ["shop-a", "shop-b"]) {
    setDraftShop(shop);
    expect(getDraft("buddy"), shop).toBe("");
    expect(getDraft("kami"), shop).toBe("");
    expect(draftLeftOut("kami"), shop).toBe(false);
    expect(unsentWordsOf("buddy"), shop).toBe("");
    expect(stashed(), shop).toEqual([]);
    expect(takeHanded("friren"), shop).toBeNull();
    expect(takeLoose("buddy"), shop).toEqual([]);
  }
  expect(getDraft("agent:s1")).toBe("");
  expect(allDrafts()).toEqual({});
  expect(otherDrafts()).toEqual({});
  expect(allUnsentWords()).toEqual({});
  expect(leftOutKeys()).toEqual([]);
  expect(getCarried("buddy")).toEqual([]);
  expect(getCarried("agent:s1")).toEqual([]);
  expect(heldNotes(pullKey(row))).toEqual([]);
  expect(allWaiting()).toEqual([]);
  expect(getStore().getState().ui.draft).toBeNull();
  // what a restart reads: the Drafts list, the chips, the messages kept for a limit's reset and the snapshot's draft parts
  expect(JSON.parse(localStorage.getItem(STASH_KEY) ?? "[]")).toEqual([]);
  expect(localStorage.getItem("manut.box.carry") ?? "{}").not.toMatch(/note/);
  expect(localStorage.getItem(WAITING_KEY)).toBeNull();
  const snap = parseResume(localStorage.getItem(RESUME_KEY))!;
  expect(snap.drafts).toEqual({});
  expect(snap.leftOut).toBeUndefined();
  expect(snap.unsent).toBeUndefined();
  expect(snap.others).toBeUndefined();
  // and the startup sweep keeps no saved folder of a draft
  expect(draftFolders()).toEqual([]);
}

beforeEach(() => {
  localStorage.clear();
  reloadStash();
  reloadWaiting();
});
afterEach(() => {
  clearDrafts();
  localStorage.clear();
  reloadStash();
  reloadWaiting();
  resetHeld();
  setDraftFiles(null);
});

describe("a deliberate sign-out", () => {
  it("empties every place that keeps part of a message not sent, in every workspace and the coding chats, and removes the saved copies", async () => {
    const d = disk();
    const { folders } = await halfDone();
    // the store shows the words of the draft taken into friren's box
    expect(getStore().getState().ui.draft).toMatchObject({ bot: "friren" });
    const before = draftGen();
    clearHalfDone();
    expect(draftGen()).toBe(before + 1);
    expectNothingLeft();
    expect(new Set(d.removed)).toEqual(new Set(folders));
  });

  it("is what Sign out runs, through the app's own session, once however often main starts it", async () => {
    disk();
    await halfDone();
    startSignOutClear();
    startSignOutClear();
    const before = draftGen();
    await sessionFor("https://signout-clear.test").signOut();
    expect(draftGen()).toBe(before + 1);
    expectNothingLeft();
  });

  it("brings back no Undo for a draft the Drafts list let go just before", async () => {
    disk();
    setDraftShop("shop-a");
    for (const n of [1, 2, 3, 4, 5, 6]) await stashDraft({ text: `draft ${n}`, from: "buddy" }, n);
    expect(stashed()).toHaveLength(5);
    clearHalfDone();
    undoLetGo();
    expect(stashed()).toEqual([]);
  });

  it("keeps nothing of a Set aside whose files were still being saved: the copies go once the save ends, and the list stays empty", async () => {
    const d = disk(true);
    const reads: string[] = [];
    setDraftShop("shop-a");
    const saving = stashDraft({ text: "set aside as I left", files: [readFile("a.txt", "a", reads), readFile("b.txt", "b", reads)], from: "buddy" });
    await d.saving;
    clearHalfDone();
    d.release();
    expect(await saving).toBeNull();
    expect(stashed()).toEqual([]);
    expect(JSON.parse(localStorage.getItem(STASH_KEY) ?? "[]")).toEqual([]);
    // the second file was neither read nor saved, and the folder the first save made is removed once that save has landed
    expect(reads).toEqual(["a.txt"]);
    expect(d.saves).toEqual(["a.txt"]);
    expect(d.removed).toEqual([expect.stringMatching(/^s9\d{8}$/)]);
  });

  it("saves nothing of a Set aside whose first file was still being read, and asks for no folder to be removed, since none was made", async () => {
    const d = disk();
    const reads: string[] = [];
    let readEnds: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (readEnds = resolve));
    setDraftShop("shop-a");
    const saving = stashDraft({ text: "set aside as I left", files: [readFile("a.txt", "a", reads, held), readFile("b.txt", "b", reads)], from: "buddy" });
    // the first read has begun: a Set aside reads each file as it reaches it, before anything waits
    expect(reads).toEqual(["a.txt"]);
    clearHalfDone();
    readEnds();
    expect(await saving).toBeNull();
    expect(d.saves).toEqual([]);
    expect(reads).toEqual(["a.txt"]);
    expect(d.removed).toEqual([]);
    expect(stashed()).toEqual([]);
  });

  it("clears again, on a second Sign out, what was typed between the two", async () => {
    clearHalfDone();
    setDraftShop("shop-a");
    setDraft("buddy", "typed while the first sign-out waited on the API");
    clearHalfDone();
    expect(getDraft("buddy")).toBe("");
  });
});

describe("every other end of a session", () => {
  // A session the API ended, a new sign-in over the one held, and Settings moving off the shop all run `forgetShop` (runtime/http/index.ts),
  // and none of them is a sign-out the person chose (session.test.ts proves the session's side: `onSignOut` runs for neither).
  it("keeps the typing, the Drafts list, the files waiting for a box, the chips and the messages kept for a limit's reset, in every workspace", async () => {
    const d = disk();
    await halfDone();
    const before = draftGen();
    await forgetShop();
    expect(draftGen()).toBe(before);
    setDraftShop("shop-a");
    expect(getDraft("buddy")).toBe("a's half-typed words");
    expect(draftLeftOut("kami")).toBe(true);
    expect(unsentWordsOf("buddy")).toBe("the words in a file");
    expect(stashed().map((e) => e.text)).toEqual(["kept for later in a"]);
    expect(takeLoose("buddy").map((f) => f.name)).toEqual(["window.png"]);
    expect(takeHanded("friren")?.text).toBe("taken into friren");
    expect(getCarried("buddy")).toHaveLength(1);
    setDraftShop("shop-b");
    expect(getDraft("buddy")).toBe("b's half-typed words");
    expect(stashed().map((e) => e.text)).toEqual(["kept for later in b"]);
    expect(getDraft("agent:s1")).toBe("fix the failing test");
    expect(heldNotes(pullKey(row))).toHaveLength(1);
    expect(waitingIn("agent:s2")?.text).toBe("run the tests when the limit resets");
    expect(parseResume(localStorage.getItem(RESUME_KEY))!.drafts).toEqual({ buddy: "b's half-typed words", "agent:s1": "fix the failing test" });
    expect(d.removed).toEqual([]);
  });
});
