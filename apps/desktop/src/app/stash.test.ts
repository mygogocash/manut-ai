// Drafts kept for later (item 95, app/stash.ts): the list at the top of Home holds five, newest first; a sixth lets the
// oldest go with an Undo; each draft's files are saved in a folder of its own and that folder goes with the draft; a
// draft taken into a chat fills that chat's box with its words and files and sends nothing; the list comes back after a
// restart.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_FILES } from "../chat/parts/attachFiles";
import {
  MAX_HANDOFFS,
  MAX_LOOSE_BOXES,
  STASH_KEY,
  STASH_MAX,
  UNDO_MS,
  draftFolders,
  dropDraft,
  filesOf,
  handBack,
  intoChat,
  isNewestHandoff,
  joinDraft,
  keepNewest,
  handLoose,
  letGo,
  parseStash,
  readFiles,
  releaseFiles,
  reloadStash,
  setDraftFiles,
  stashDraft,
  stashed,
  takeDraft,
  takeHanded,
  takeLoose,
  undoLetGo,
  type DraftFiles,
  type Stashed,
} from "./stash";
import { clearDrafts, getDraft, setDraft } from "./drafts";
import { setDraftShop } from "./draftScope";
import { createStore, type BridgeLike, type OutFile } from "../state/store";

/** A page's storage and the shell's session files, both in memory. */
function world() {
  const store = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  const disk = new Map<string, Uint8Array>();
  const removed: string[] = [];
  const host: DraftFiles = {
    saveFile: async (folder, name, data) => {
      if (name === "unsaveable.bin") throw new Error("disk full");
      const path = `/home/you/.manut/session-files/${folder}/1-${name}`;
      disk.set(path, data);
      return path;
    },
    readFile: async (path) => {
      const d = disk.get(path);
      if (!d) throw new Error("not a file Manut AI saved");
      return d;
    },
    removeFiles: async (folder) => {
      removed.push(folder);
      for (const k of [...disk.keys()]) if (k.includes(`/session-files/${folder}/`)) disk.delete(k);
    },
  };
  setDraftFiles(() => host);
  reloadStash();
  return { store, disk, removed };
}

/** A composer chip's file, as the box hands it over (its bytes as base64). */
const out = (name: string, text: string, kind: OutFile["kind"] = "image"): OutFile => ({
  name,
  size: text.length,
  kind,
  url: null,
  attach: kind === "image" ? "image" : "file",
  read: async () => btoa(text),
});

beforeEach(() => clearDrafts());
afterEach(() => {
  vi.useRealTimers();
  setDraftFiles(null);
  delete (globalThis as { localStorage?: unknown }).localStorage;
  reloadStash();
});

describe("the list", () => {
  it("keeps five, newest first; a sixth lets the oldest go and says which", () => {
    const e = (n: number): Stashed => ({ id: `d${n}`, text: `draft ${n}`, files: [], at: n, folder: null, from: "home", shop: "" });
    let list: Stashed[] = [];
    for (let n = 1; n <= STASH_MAX; n++) {
      const r = keepNewest(list, e(n));
      expect(r.dropped).toBeNull();
      list = r.list;
    }
    expect(list.map((x) => x.id)).toEqual(["d5", "d4", "d3", "d2", "d1"]);
    const r = keepNewest(list, e(6));
    expect(r.list.map((x) => x.id)).toEqual(["d6", "d5", "d4", "d3", "d2"]);
    expect(r.dropped?.id).toBe("d1");
  });

  it("reads back what was saved, leaving out what cannot be read", () => {
    const ok = { id: "d1", text: "reply to Mali", files: [{ name: "a.png", size: 3, kind: "image", path: "/p/a.png" }], at: 5, folder: "s912345678", from: "kami" };
    const raw = JSON.stringify([ok, { id: "d2", text: "", files: [], at: 6 }, { nonsense: true }, { ...ok, id: "d3", at: 9, files: [{ name: 1 }], text: "words" }]);
    expect(parseStash(raw).map((x) => [x.id, x.files.length])).toEqual([
      ["d3", 0],
      ["d1", 1],
    ]);
    expect(parseStash("not json")).toEqual([]);
    expect(parseStash(null)).toEqual([]);
  });

  it("joins a taken draft's words after what a box held, a blank line between", () => {
    expect(joinDraft("", "the draft")).toBe("the draft");
    expect(joinDraft("already here\n", "the draft")).toBe("already here\n\nthe draft");
    expect(joinDraft("already here", "")).toBe("already here");
  });
});

describe("keeping and dropping a draft with its files", () => {
  it("saves each file in the draft's own folder, keeps the list across a restart, and Delete removes the folder", async () => {
    const w = world();
    const d = (await stashDraft({ text: "the receipt and the shelf", files: [out("receipt.png", "PNG"), out("shelf.txt", "row 3", "file")], from: "kami" }))!;
    expect(d.folder).toMatch(/^s9\d{8}$/);
    expect(d.files.map((f) => [f.name, f.kind, f.path])).toEqual([
      ["receipt.png", "image", `/home/you/.manut/session-files/${d.folder}/1-receipt.png`],
      ["shelf.txt", "file", `/home/you/.manut/session-files/${d.folder}/1-shelf.txt`],
    ]);
    expect(new TextDecoder().decode(w.disk.get(d.files[1].path))).toBe("row 3");
    expect(draftFolders()).toEqual([d.folder]);
    // a restart: the list comes back from storage
    expect(JSON.parse(w.store.get(STASH_KEY)!)).toHaveLength(1);
    reloadStash();
    expect(stashed().map((x) => x.text)).toEqual(["the receipt and the shelf"]);
    dropDraft(d.id);
    expect(stashed()).toEqual([]);
    expect(w.removed).toEqual([d.folder]);
    expect(w.disk.size).toBe(0);
  });

  it("saves a picture's own bytes, not the smaller copy that goes with a message (item 324b)", async () => {
    const w = world();
    const big = { ...out("big.png", "SMALL"), readOriginal: async () => btoa("ORIGINAL") };
    const d = (await stashDraft({ text: "set aside", files: [big], from: "kami" }))!;
    expect(new TextDecoder().decode(w.disk.get(d.files[0].path))).toBe("ORIGINAL");
  });

  it("keeps nothing when a file cannot be saved, so the box keeps its draft, and leaves no files behind", async () => {
    const w = world();
    await expect(stashDraft({ text: "with a bad file", files: [out("ok.png", "x"), out("unsaveable.bin", "y", "file")], from: "kami" })).rejects.toThrow("disk full");
    expect(stashed()).toEqual([]);
    expect(w.removed).toHaveLength(1);
    expect(w.disk.size).toBe(0);
  });

  it("keeps nothing for an empty box", async () => {
    world();
    expect(await stashDraft({ text: "  \n", from: "home" })).toBeNull();
    expect(stashed()).toEqual([]);
  });

  // item 324: the box counts code points, so a text it takes whole must be kept whole here, across a restart too
  it("keeps whole a text the box takes whole: 12,000 emoji are 24,000 UTF-16 units and one each to the box", async () => {
    const w = world();
    const emoji = "\u{1F600}".repeat(12_000);
    const d = (await stashDraft({ text: emoji, from: "kami" }))!;
    expect(d.text).toBe(emoji);
    reloadStash();
    expect(stashed()[0].text).toBe(emoji);
    expect(JSON.parse(w.store.get(STASH_KEY)!)[0].text).toBe(emoji);
  });

  it("cuts at the 20,000th code point, as a chat's draft is cut, and never in the middle of a pair", async () => {
    world();
    const emoji = "\u{1F600}";
    const d = (await stashDraft({ text: emoji.repeat(20_001), from: "kami" }))!;
    // 20,000 emoji of two units each: the cut falls between two of them, never between the halves of one
    expect(d.text).toBe(emoji.repeat(20_000));
    expect(d.text.length).toBe(40_000);
    // a list saved with more than that is read back cut the same way
    expect(parseStash(JSON.stringify([{ ...d, text: emoji.repeat(20_001) }]))[0].text).toBe(emoji.repeat(20_000));
  });

  it("a sixth lets the oldest go with an Undo; Undo brings it back, files and all", async () => {
    const w = world();
    const first = (await stashDraft({ text: "oldest", files: [out("a.png", "A")], from: "kami" }, 1))!;
    for (let n = 2; n <= 5; n++) await stashDraft({ text: `draft ${n}`, from: "home" }, n);
    await stashDraft({ text: "newest", from: "home" }, 6);
    expect(stashed().map((x) => x.text)).toEqual(["newest", "draft 5", "draft 4", "draft 3", "draft 2"]);
    // its files stay while the Undo is offered
    expect(w.removed).toEqual([]);
    expect(draftFolders()).toContain(first.folder);
    undoLetGo();
    expect(stashed().map((x) => x.text)).toContain("oldest");
    expect(w.disk.size).toBe(1);
  });

  it("without Undo, the draft let go and its files are gone after a while", async () => {
    vi.useFakeTimers();
    const w = world();
    const first = (await stashDraft({ text: "oldest", files: [out("a.png", "A")], from: "kami" }, 1))!;
    for (let n = 2; n <= 6; n++) await stashDraft({ text: `draft ${n}`, from: "home" }, n);
    vi.advanceTimersByTime(UNDO_MS + 1);
    expect(w.removed).toEqual([first.folder]);
    expect(draftFolders()).toEqual([]);
    undoLetGo();
    expect(stashed().map((x) => x.text)).not.toContain("oldest");
  });

  it("a draft let go goes for good as soon as another one is kept", async () => {
    const w = world();
    const first = (await stashDraft({ text: "oldest", files: [out("a.png", "A")], from: "kami" }, 1))!;
    for (let n = 2; n <= 6; n++) await stashDraft({ text: `draft ${n}`, from: "home" }, n);
    await stashDraft({ text: "seventh", from: "home" }, 7);
    expect(w.removed).toContain(first.folder);
    letGo();
  });
});

describe("taking a draft into another chat", () => {
  /** A store whose runtime counts every request, to show taking a draft asks for none. */
  function counting() {
    const ops: string[] = [];
    const bridge: BridgeLike = {
      connect: async () => undefined,
      onAny: () => () => {},
      onStatus: () => () => {},
      request: (async (op: string) => (ops.push(op), {})) as BridgeLike["request"],
    };
    return { store: createStore(bridge), ops };
  }

  it("puts its words after what that chat's box held and its files in that box; nothing is sent", async () => {
    const w = world();
    const { store, ops } = counting();
    const d = (await stashDraft({ text: "price list for the 12.12 sale", files: [out("prices.png", "PNG!")], from: "kami" }))!;
    setDraft("friren", "hello");
    const taken = takeDraft(d.id)!;
    expect(stashed()).toEqual([]);
    intoChat(store, "friren", taken);
    expect(getDraft("friren")).toBe("hello\n\nprice list for the 12.12 sale");
    expect(store.getState().ui.draft).toMatchObject({ bot: "friren", text: "hello\n\nprice list for the 12.12 sale" });
    // the box takes the files when it shows: read back, then their saved copies go
    const handed = takeHanded("friren")!;
    expect(takeHanded("friren")).toBeNull();
    const { files, missing } = await filesOf(handed);
    expect(files.map((f) => [f.name, f.type, f.size])).toEqual([["prices.png", "image/png", 4]]);
    expect(missing).toEqual([]);
    expect(w.disk.size).toBe(0);
    expect(w.removed).toEqual([d.folder]);
    expect(ops.filter((op) => op.startsWith("chat."))).toEqual([]);
  });

  it("files come back with the change time they were saved with, so two of one name and size stay two", async () => {
    world();
    // two pasted pictures: the same name and size, told apart only by when they were made
    const d = (await stashDraft({ text: "", files: [{ ...out("a.png", "A"), modified: 1_000 }, { ...out("b.png", "B"), modified: 2_000 }], from: "kami" }))!;
    expect(d.files.map((f) => f.modified)).toEqual([1_000, 2_000]);
    // and they survive the list being read back from storage after a restart
    reloadStash();
    const { files } = await filesOf(takeDraft(d.id)!);
    expect(files.map((f) => f.lastModified)).toEqual([1_000, 2_000]);
  });

  it("a draft kept before the change time was saved gives each file a time of its own", async () => {
    world();
    const d = (await stashDraft({ text: "", files: [out("a.png", "A"), out("b.png", "B")], from: "kami" }))!;
    expect(d.files.every((f) => f.modified === undefined)).toBe(true);
    const { files } = await filesOf(takeDraft(d.id)!);
    expect(new Set(files.map((f) => f.lastModified)).size).toBe(2);
  });

  it("a file whose saved copy is gone (a restart in a browser) is named, and the rest still come", async () => {
    const w = world();
    const d = (await stashDraft({ text: "two files", files: [out("a.png", "A"), out("b.png", "B")], from: "kami" }))!;
    w.disk.delete(d.files[0].path);
    const { files, missing } = await filesOf(takeDraft(d.id)!);
    expect(files.map((f) => f.name)).toEqual(["b.png"]);
    expect(missing).toEqual(["a.png"]);
  });

  // The box that takes a draft reads its files and lets the saved copies go only once it holds them: it may be gone before the read ends, and
  // the draft is then handed back for the next box (Composer.tsx), with its copies still there.
  it("reads the files without letting their saved copies go, which the box does once it holds them", async () => {
    const w = world();
    const d = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }))!;
    const taken = takeDraft(d.id)!;
    const { files } = await readFiles(taken);
    expect(files.map((f) => f.name)).toEqual(["a.png"]);
    expect(w.removed).toEqual([]);
    expect(w.disk.size).toBe(1);
    // the fake host removes a folder as it is asked to, so what the call did is there to read at once
    releaseFiles(taken);
    expect(w.removed).toEqual([d.folder]);
    expect(w.disk.size).toBe(0);
  });

  it("hands a draft back for the next box of the chat to take, with its saved copies in place and kept from the sweep of old folders", async () => {
    const w = world();
    const d = (await stashDraft({ text: "words", files: [out("a.png", "A")], from: "kami" }))!;
    const taken = takeDraft(d.id)!;
    handBack("friren", taken);
    expect(w.removed).toEqual([]);
    // SESSIONS prunes every folder that is not named here, and this draft's files are still wanted
    expect(draftFolders()).toEqual([d.folder]);
    expect(takeHanded("friren")?.id).toBe(d.id);
    expect(takeHanded("friren")).toBeNull();
    // the box that took it holds the files once it has read them, and lets the copies go then
    releaseFiles(taken);
    expect(draftFolders()).toEqual([]);
  });

  // The startup sweep of old session folders builds its keep list once (`draftFolders`, sessions.ts), when the host is ready. A box that took a
  // draft before that moment has the draft's files only on disk until it has read them, so the folder stays named until they are let go.
  it("keeps naming a taken draft's folder after a box has taken it, until the box lets its saved copies go", async () => {
    const w = world();
    const d = (await stashDraft({ text: "words", files: [out("a.png", "A")], from: "kami" }))!;
    const taken = takeDraft(d.id)!;
    // out of the list and on its way into a box: no list holds it, and a sweep built now must not remove the files the box is about to read
    expect(draftFolders()).toEqual([d.folder]);
    intoChat({ dispatch: () => undefined }, "friren", taken);
    expect(takeHanded("friren")).toBe(taken);
    expect(draftFolders()).toEqual([d.folder]);
    // read, and still wanted: a box that goes before the read ends hands the draft back
    const { files } = await readFiles(taken);
    expect(files).toHaveLength(1);
    expect(draftFolders()).toEqual([d.folder]);
    releaseFiles(taken);
    expect(w.removed).toEqual([d.folder]);
    expect(draftFolders()).toEqual([]);
  });

  it("names no folder for a taken draft that has no files", async () => {
    world();
    const plain = (await stashDraft({ text: "only words", from: "kami" }))!;
    expect(takeDraft(plain.id)?.folder).toBeNull();
    expect(draftFolders()).toEqual([]);
  });

  it("hands a draft back to the workspace its box was opened in, not the one shown now", async () => {
    world();
    setDraftShop("shop-a");
    const d = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }))!;
    const taken = takeDraft(d.id)!;
    setDraftShop("shop-b");
    handBack("friren", taken, "shop-a");
    expect(takeHanded("friren", "shop-b")).toBeNull();
    expect(takeHanded("friren", "shop-a")?.id).toBe(d.id);
  });

  it("keeps a draft handed to the chat since, and lets go of the files of the one handed back, as a box takes one draft at a time", async () => {
    const w = world();
    const first = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }, 1))!;
    const second = (await stashDraft({ text: "", files: [out("b.png", "B")], from: "kami" }, 2))!;
    const older = takeDraft(first.id)!;
    intoChat({ dispatch: () => undefined }, "friren", takeDraft(second.id)!);
    handBack("friren", older);
    expect(w.removed).toEqual([first.folder]);
    expect(takeHanded("friren")?.id).toBe(second.id);
    expect(takeHanded("friren")).toBeNull();
  });

  // A box that takes the newer draft leaves nothing waiting, so the test for a draft that waits is not enough: the older one is still older.
  it("lets go of the files of a draft handed back after a newer one was handed and a box took it", async () => {
    const w = world();
    const first = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }, 1))!;
    const second = (await stashDraft({ text: "", files: [out("b.png", "B")], from: "kami" }, 2))!;
    const older = takeDraft(first.id)!;
    const newer = takeDraft(second.id)!;
    intoChat({ dispatch: () => undefined }, "friren", newer);
    expect(takeHanded("friren")).toBe(newer);
    expect(isNewestHandoff("friren", newer)).toBe(true);
    expect(isNewestHandoff("friren", older)).toBe(false);
    handBack("friren", older);
    expect(w.removed).toEqual([first.folder]);
    expect(takeHanded("friren")).toBeNull();
  });

  it("hands the draft back when nothing newer was handed to the chat in its workspace, whatever the same key was handed in another", async () => {
    const w = world();
    setDraftShop("shop-a");
    const first = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }, 1))!;
    const older = takeDraft(first.id)!;
    intoChat({ dispatch: () => undefined }, "friren", older);
    expect(takeHanded("friren")).toBe(older);
    // the same chat key in another workspace is another chat: what is handed there is not newer than this
    setDraftShop("shop-b");
    const second = (await stashDraft({ text: "", files: [out("b.png", "B")], from: "kami" }, 2))!;
    intoChat({ dispatch: () => undefined }, "friren", takeDraft(second.id)!);
    expect(isNewestHandoff("friren", older, "shop-a")).toBe(true);
    handBack("friren", older, "shop-a");
    expect(w.removed).toEqual([]);
    expect(takeHanded("friren", "shop-a")).toBe(older);
  });

  it("lets go of the saved copies of a draft that waited for a chat's box when a newer one is handed there, which no box could take as well", async () => {
    const w = world();
    const first = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }, 1))!;
    const second = (await stashDraft({ text: "", files: [out("b.png", "B")], from: "kami" }, 2))!;
    intoChat({ dispatch: () => undefined }, "friren", takeDraft(first.id)!);
    intoChat({ dispatch: () => undefined }, "friren", takeDraft(second.id)!);
    expect(w.removed).toEqual([first.folder]);
    expect(draftFolders()).toEqual([second.folder]);
    expect(takeHanded("friren")?.id).toBe(second.id);
  });

  // The record of which draft a chat was handed last outlives the box that took it (an older draft's read can end after that), so it is held for
  // at most MAX_HANDOFFS chats, the one handed to longest ago forgotten first. A chat it has forgotten has no newer draft to tell of, and a draft
  // handed back to it is the newest, as it was before the record was kept.
  it("remembers the draft handed last to at most MAX_HANDOFFS chats, and counts every draft the newest for a chat it has forgotten", async () => {
    world();
    for (let n = 0; n <= MAX_HANDOFFS; n++) {
      const kept = (await stashDraft({ text: "", files: [out("a.png", "A")], from: "kami" }, n + 1))!;
      intoChat({ dispatch: () => undefined }, `chat${n}`, takeDraft(kept.id)!);
      takeHanded(`chat${n}`);
    }
    const stray = takeDraft((await stashDraft({ text: "", files: [out("z.png", "Z")], from: "kami" }, 1_000))!.id)!;
    // MAX_HANDOFFS + 1 chats were handed to: the first is forgotten, and the other MAX_HANDOFFS are not
    expect(isNewestHandoff("chat0", stray)).toBe(true);
    expect(isNewestHandoff("chat1", stray)).toBe(false);
    expect(isNewestHandoff(`chat${MAX_HANDOFFS}`, stray)).toBe(false);
  });
});

// Item 361: Drafts stay with their workspace. Each workspace lists its own five and Home shows the open one's, a sixth lets go the oldest of
// its own workspace, one kept before drafts knew their workspace goes to the first workspace shown, and the files handed to a box are the
// box's in its workspace.
describe("Drafts by workspace (item 361)", () => {
  it("lists the open workspace's drafts alone, and keeps the five of each apart", async () => {
    world();
    setDraftShop("shop-a");
    for (let n = 1; n <= STASH_MAX; n++) await stashDraft({ text: `a${n}`, from: "home" }, n);
    setDraftShop("shop-b");
    expect(stashed()).toEqual([]);
    // shop-a's five are no room taken in shop-b: its first is kept and lets none of shop-a's go
    await stashDraft({ text: "b1", from: "home" }, 10);
    expect(stashed().map((x) => x.text)).toEqual(["b1"]);
    setDraftShop("shop-a");
    expect(stashed().map((x) => x.text)).toEqual(["a5", "a4", "a3", "a2", "a1"]);
  });

  it("lets go the oldest of the workspace that is full, with its files kept for the Undo, and none of another's", async () => {
    const w = world();
    setDraftShop("shop-a");
    const oldest = (await stashDraft({ text: "a oldest", files: [out("a.png", "A")], from: "kami" }, 1))!;
    setDraftShop("shop-b");
    await stashDraft({ text: "b only", from: "home" }, 2);
    setDraftShop("shop-a");
    for (let n = 3; n <= 7; n++) await stashDraft({ text: `a${n}`, from: "home" }, n);
    expect(stashed().map((x) => x.text)).toEqual(["a7", "a6", "a5", "a4", "a3"]);
    expect(w.removed).toEqual([]);
    expect(draftFolders()).toContain(oldest.folder);
    setDraftShop("shop-b");
    expect(stashed().map((x) => x.text)).toEqual(["b only"]);
    setDraftShop("shop-a");
    undoLetGo();
    expect(stashed().map((x) => x.text)).toContain("a oldest");
    expect(w.disk.size).toBe(1);
  });

  it("is kept for the workspace it was set aside in, though another is shown by the time its files are saved", async () => {
    world();
    setDraftShop("shop-a");
    let release!: () => void;
    const slow: OutFile = { ...out("slow.png", "S"), read: () => new Promise<string>((r) => { release = () => r(btoa("S")); }) };
    const pending = stashDraft({ text: "slow", files: [slow], from: "kami" });
    setDraftShop("shop-b");
    release();
    const d = (await pending)!;
    expect(d.shop).toBe("shop-a");
    expect(stashed()).toEqual([]);
    setDraftShop("shop-a");
    expect(stashed().map((x) => x.id)).toEqual([d.id]);
    // a box that names its workspace files there whichever is open
    setDraftShop("shop-b");
    const named = (await stashDraft({ text: "named", from: "kami", shop: "shop-a" }))!;
    expect(named.shop).toBe("shop-a");
    expect(stashed()).toEqual([]);
  });

  it("is listed in the first workspace learnt while its files were being saved, when none was known as it was set aside", async () => {
    world();
    let release!: () => void;
    const slow: OutFile = { ...out("slow.png", "S"), read: () => new Promise<string>((r) => { release = () => r(btoa("S")); }) };
    const pending = stashDraft({ text: "slow", files: [slow], from: "kami" });
    // the list names the workspace meanwhile, and what was filed under none went to it then: this one was not filed yet, and is still its own
    setDraftShop("shop-a");
    release();
    const d = (await pending)!;
    expect(d.shop).toBe("shop-a");
    expect(stashed().map((x) => x.id)).toEqual([d.id]);
    // not stranded under none, where no workspace lists it
    setDraftShop("shop-b");
    expect(stashed()).toEqual([]);
    setDraftShop("shop-a");
    expect(stashed().map((x) => x.id)).toEqual([d.id]);
  });

  it("hands the files of a draft taken into a chat while none was known to the first workspace learnt, for the box that opens after", async () => {
    world();
    const d = (await stashDraft({ text: "with a file", files: [out("a.png", "A")], from: "kami" }))!;
    intoChat({ dispatch: () => undefined }, "kami", takeDraft(d.id)!);
    // the list names the workspace before the box opens, and the box that opens in it names that workspace
    setDraftShop("shop-a");
    expect(takeHanded("kami", "shop-a")?.id).toBe(d.id);
    // once
    expect(takeHanded("kami", "shop-a")).toBeNull();
  });

  it("hands loose files kept for a box while none was known to the first workspace learnt, once, and not to another's box", () => {
    world();
    handLoose("kami", [new File(["x"], "x.png")]);
    handLoose("kami", [new File(["y"], "y.png")]);
    setDraftShop("shop-a");
    expect(takeLoose("kami", "shop-b")).toEqual([]);
    expect(takeLoose("kami", "shop-a").map((f) => f.name)).toEqual(["x.png", "y.png"]);
    expect(takeLoose("kami", "shop-a")).toEqual([]);
  });

  // The files a box leaves unsent when another workspace is shown wait here too (CodeRabbit on #1096), so they are bounded as every
  // buffer is: the files of at most MAX_LOOSE_BOXES boxes wait, and past that the box that has waited longest lets go of its files.
  describe("loose files waiting for a box", () => {
    it.each(["another hand-off", "adoption"])("drops the oldest file when %s takes one box one over its limit", (way) => {
      world();
      const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => new File(["x"], `f${i}.txt`));
      handLoose("kami", files.slice(0, 10), way === "adoption" ? "" : "shop-a");
      handLoose("kami", files.slice(10), "shop-a");
      setDraftShop("shop-a");
      expect(takeLoose("kami").map((f) => f.name)).toEqual(files.slice(1).map((f) => f.name));
      expect(takeLoose("kami")).toEqual([]);
    });

    it("keeps the waiting order across adoption when a twenty-first box arrives", () => {
      world();
      handLoose("first", [new File(["x"], "first.txt")]);
      for (let n = 1; n < MAX_LOOSE_BOXES; n++) wait(n);
      setDraftShop("shop-a");
      wait(MAX_LOOSE_BOXES);
      expect(takeLoose("first")).toEqual([]);
      expect(takeLoose("chat1").map((f) => f.name)).toEqual(["f1.txt"]);
    });

    it("retains the newest files by per-file hand-off order when adoption merges unfiled and workspace queues", () => {
      world();
      handLoose("buddy", [new File(["x"], "f1.txt")]);
      const shopFiles = Array.from({ length: MAX_FILES }, (_, i) => new File(["x"], `a${i + 1}.txt`));
      handLoose("buddy", shopFiles, "shop-a");
      handLoose("buddy", [new File(["x"], "f2.txt")]);
      setDraftShop("shop-a");
      expect(takeLoose("buddy", "shop-a").map((f) => f.name)).toEqual([...shopFiles.slice(1).map((f) => f.name), "f2.txt"]);
    });

    const wait = (n: number) => handLoose(`chat${n}`, [new File(["x"], `f${n}.txt`)], "shop-a");

    it("keep the files of the most boxes there may be, all of them", () => {
      world();
      for (let n = 1; n <= MAX_LOOSE_BOXES; n++) wait(n);
      for (let n = 1; n <= MAX_LOOSE_BOXES; n++) expect(takeLoose(`chat${n}`, "shop-a").map((f) => f.name)).toEqual([`f${n}.txt`]);
    });

    it("let go of the oldest box's files when one more box has files waiting, and keep every other", () => {
      world();
      for (let n = 1; n <= MAX_LOOSE_BOXES + 1; n++) wait(n);
      expect(takeLoose("chat1", "shop-a")).toEqual([]);
      for (let n = 2; n <= MAX_LOOSE_BOXES + 1; n++) expect(takeLoose(`chat${n}`, "shop-a").map((f) => f.name)).toEqual([`f${n}.txt`]);
    });

    it("add to the files a box has waiting without counting it a second box, so no other box's files are let go for it", () => {
      world();
      for (let n = 1; n <= MAX_LOOSE_BOXES; n++) wait(n);
      // a box that is not the oldest gets another file when every place is taken
      handLoose("chat2", [new File(["y"], "more.txt")], "shop-a");
      expect(takeLoose("chat2", "shop-a").map((f) => f.name)).toEqual(["f2.txt", "more.txt"]);
      expect(takeLoose("chat1", "shop-a").map((f) => f.name)).toEqual(["f1.txt"]);
    });
  });

  it("goes to the first workspace shown when it was kept before drafts knew theirs, once, and is saved with it", () => {
    const w = world();
    // as an older version saved it: no workspace in the entry
    w.store.set(STASH_KEY, JSON.stringify([{ id: "d1", text: "kept before", files: [], at: 5, folder: null, from: "kami" }]));
    reloadStash();
    expect(stashed().map((x) => x.text)).toEqual(["kept before"]);
    setDraftShop("shop-a");
    expect(stashed().map((x) => x.id)).toEqual(["d1"]);
    expect(JSON.parse(w.store.get(STASH_KEY)!)[0].shop).toBe("shop-a");
    // it is shop-a's alone: the next workspace shown has none of it
    setDraftShop("shop-b");
    expect(stashed()).toEqual([]);
    setDraftShop("shop-a");
    expect(stashed().map((x) => x.id)).toEqual(["d1"]);
  });

  it("goes to the first workspace shown when it was kept before any was known, with the draft let go beside it", async () => {
    const w = world();
    for (let n = 1; n <= 6; n++) await stashDraft({ text: `draft ${n}`, files: n === 1 ? [out("a.png", "A")] : [], from: "home" }, n);
    expect(stashed().map((x) => x.text)).toEqual(["draft 6", "draft 5", "draft 4", "draft 3", "draft 2"]);
    setDraftShop("shop-a");
    expect(stashed()).toHaveLength(5);
    // the Undo came with them: the draft let go is shop-a's
    undoLetGo();
    expect(stashed().map((x) => x.text)).toContain("draft 1");
    expect(w.disk.size).toBe(1);
  });

  it("ends a workspace's Undo on its own timer, though another is shown by then, and a draft kept in the other is no end to it", async () => {
    vi.useFakeTimers();
    const w = world();
    setDraftShop("shop-a");
    const first = (await stashDraft({ text: "oldest", files: [out("a.png", "A")], from: "kami" }, 1))!;
    for (let n = 2; n <= 6; n++) await stashDraft({ text: `draft ${n}`, from: "home" }, n);
    // shop-b keeps a draft meanwhile: shop-a's files stay for its Undo
    setDraftShop("shop-b");
    await stashDraft({ text: "b1", from: "home" }, 7);
    expect(w.removed).toEqual([]);
    expect(draftFolders()).toEqual([first.folder]);
    // the time is up while shop-b is shown: the files go, and there is no Undo to come back to
    vi.advanceTimersByTime(UNDO_MS + 1);
    expect(w.removed).toEqual([first.folder]);
    expect(draftFolders()).toEqual([]);
    setDraftShop("shop-a");
    undoLetGo();
    expect(stashed().map((x) => x.text)).not.toContain("oldest");
  });

  it("ends the Undo of a draft let go before any workspace was known on its timer once the first workspace has taken it", async () => {
    vi.useFakeTimers();
    const w = world();
    const first = (await stashDraft({ text: "oldest", files: [out("a.png", "A")], from: "kami" }, 1))!;
    for (let n = 2; n <= 6; n++) await stashDraft({ text: `draft ${n}`, from: "home" }, n);
    setDraftShop("shop-a");
    expect(draftFolders()).toContain(first.folder);
    vi.advanceTimersByTime(UNDO_MS + 1);
    expect(w.removed).toEqual([first.folder]);
    undoLetGo();
    expect(stashed().map((x) => x.text)).not.toContain("oldest");
  });

  it("reads the workspace an entry was kept in, and none when it cannot name one", () => {
    const entry = (id: string, shop?: unknown) => ({ id, text: id, files: [], at: Number(id.slice(1)), ...(shop === undefined ? {} : { shop }) });
    const raw = JSON.stringify([entry("d5", "shop-a"), entry("d4", ""), entry("d3", "a\u0000b"), entry("d2", 7), entry("d1")]);
    expect(parseStash(raw).map((x) => [x.id, x.shop])).toEqual([["d5", "shop-a"], ["d4", ""], ["d3", ""], ["d2", ""], ["d1", ""]]);
  });

  it("takes and deletes only the open workspace's drafts: a row left from before a switch leaves another workspace's alone", async () => {
    const w = world();
    setDraftShop("shop-a");
    const d = (await stashDraft({ text: "a's", files: [out("a.png", "A")], from: "kami" }))!;
    setDraftShop("shop-b");
    expect(takeDraft(d.id)).toBeNull();
    dropDraft(d.id);
    expect(w.removed).toEqual([]);
    setDraftShop("shop-a");
    expect(stashed().map((x) => x.id)).toEqual([d.id]);
    dropDraft(d.id);
    expect(stashed()).toEqual([]);
    expect(w.removed).toEqual([d.folder]);
  });

  it("hands files to the box of the workspace they were handed in: the same member's box in another workspace has none", async () => {
    world();
    const store = { dispatch: () => undefined };
    setDraftShop("shop-a");
    handLoose("buddy", [new File(["x"], "a.png")]);
    const d = (await stashDraft({ text: "with a file", files: [out("p.png", "P")], from: "kami" }))!;
    intoChat(store, "buddy", takeDraft(d.id)!);
    // the words join that workspace's draft, and nothing of it shows in the other's box
    expect(getDraft("buddy")).toBe("with a file");
    setDraftShop("shop-b");
    expect(getDraft("buddy")).toBe("");
    expect(takeLoose("buddy")).toEqual([]);
    expect(takeHanded("buddy")).toBeNull();
    // and a box that was opened in shop-a takes them there, once, whichever workspace is open by then
    expect(takeLoose("buddy", "shop-a").map((f) => f.name)).toEqual(["a.png"]);
    expect(takeLoose("buddy", "shop-a")).toEqual([]);
    expect(takeHanded("buddy", "shop-a")?.id).toBe(d.id);
    expect(takeHanded("buddy", "shop-a")).toBeNull();
  });
});
