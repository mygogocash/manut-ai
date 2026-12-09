// An item's Rename, Download and Delete on the Artifacts page (item 237q2, madeChanges.ts): each sends exactly what it names, once;
// a failure leaves the form or the ask as it was with the person's words; an answer that may have changed something is read
// again, not guessed; a late answer after a workspace switch changes nothing; and Delete settles only through its ask.
import { beforeEach, describe, expect, it } from "vitest";
import { setLang, t } from "../i18n";
import { OpError } from "../runtime/opError";
import type { MadeItem } from "../runtime/made";
import { MadeChanges, type ChangeDeps } from "./madeChanges";
import type { SaveResult } from "./saveFile";

const SHOP = "pilot:shop-a";
const item = (over: Partial<MadeItem> = {}): MadeItem => ({ id: "made-1", kind: "page", title: "Menu", who: "pim", at: 1, status: "done",
  body: { format: "html", text: "<h1>Menu</h1>" }, chat: null, changeable: true, ...over });

/** A promise and the hands that settle it, so a test resolves the late answer when it chooses. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(over: Partial<ChangeDeps> = {}) {
  const log: unknown[][] = [];
  const deps: ChangeDeps = {
    rename: async (p) => (log.push(["rename", p]), { id: p.id, name: p.name }),
    removal: async (p) => (log.push(["removal", p]), { id: "ask-1", revision: 1 }),
    decide: async (a, yes) => (log.push(["decide", a.id, yes]), {}),
    remove: async (ask) => (log.push(["remove", ask]), { id: "made-1" }),
    save: async (name, ext, text) => (log.push(["save", name, ext, text]), "saved" as SaveResult),
    renamed: (shop, id, name) => void log.push(["renamed", shop, id, name]),
    removed: (shop, id) => void log.push(["removed", shop, id]),
    reload: () => void log.push(["reload"]),
    onChange: () => undefined,
    ...over,
  };
  return { c: new MadeChanges(deps), log };
}

beforeEach(() => setLang("en"));

describe("Rename", () => {
  it("sends the trimmed name and the name the person saw, then changes the list and says so", async () => {
    const { c, log } = setup();
    c.startRename(SHOP, item());
    expect(c.state).toMatchObject({ kind: "renaming", draft: "Menu", was: "Menu" });
    c.type("  Lunch menu ");
    await c.saveRename();
    expect(log).toEqual([["rename", { shop: SHOP, id: "made-1", name: "Lunch menu", was: "Menu" }], ["renamed", SHOP, "made-1", "Lunch menu"]]);
    expect(c.state).toEqual({ kind: "idle" });
    expect(c.note).toEqual({ kind: "ok", text: t("made.renamed") });
  });

  it("refuses a name by the one rule with nothing sent, and an unchanged name closes with nothing sent", async () => {
    const { c, log } = setup();
    c.startRename(SHOP, item());
    for (const [name, words] of [["", "made.rename.empty"], ["a".repeat(121), "made.rename.tooLong"], ["two\nlines", "made.rename.oneLine"]] as const) {
      c.type(name);
      await c.saveRename();
      expect(c.state).toMatchObject({ kind: "renaming", draft: name, error: t(words) });
    }
    c.type(" Menu ");
    await c.saveRename();
    expect(c.state).toEqual({ kind: "idle" });
    expect(log).toEqual([]);
  });

  it("offers nothing for an item the person may not change", () => {
    const { c } = setup();
    c.startRename(SHOP, item({ changeable: undefined }));
    c.startDelete(SHOP, item({ changeable: false }));
    c.startRename(null, item());
    expect(c.state).toEqual({ kind: "idle" });
  });

  it("keeps the form and the person's words after a refusal, and reads the list again when the answer was lost", async () => {
    let fail: unknown = new OpError("made_changed", t("made.err.changed"));
    const { c, log } = setup({ rename: async () => { throw fail; } });
    c.startRename(SHOP, item());
    c.type("Lunch");
    await c.saveRename();
    expect(c.state).toMatchObject({ kind: "renaming", draft: "Lunch", busy: false, error: t("made.err.changed") });
    // The refusal says the list is out of date, so it is read again; the retry still carries the name seen, and the person reviews first.
    expect(log).toEqual([["reload"]]);
    log.length = 0;
    fail = new OpError("not_found", t("rt.notFound"));
    await c.saveRename();
    expect(log).toEqual([["reload"]]);
    log.length = 0;
    fail = new OpError("unavailable", t("rt.change.noReply"));
    await c.saveRename();
    expect(c.state).toMatchObject({ kind: "renaming", draft: "Lunch", busy: false, error: t("made.err.unconfirmed") });
    expect(log).toEqual([["reload"]]);
  });

  it("drops a rename's late answer after the workspace changed: nothing in the new list changes", async () => {
    const gate = later<{ id: string; name: string }>();
    const { c, log } = setup({ rename: () => gate.promise });
    c.startRename(SHOP, item());
    c.type("Lunch");
    const saving = c.saveRename();
    expect(c.state).toMatchObject({ busy: true });
    c.reset();
    gate.resolve({ id: "made-1", name: "Lunch" });
    await saving;
    expect(log).toEqual([]);
    expect(c.state).toEqual({ kind: "idle" });
    expect(c.note).toBeNull();
  });
});

describe("Download", () => {
  it("saves what Copy gives with the kind of what it holds, and says only what happened", async () => {
    const results: SaveResult[] = ["saved", "cancelled", "failed", "not_yet"];
    const { c, log } = setup({ save: async (name, ext, text) => (log.push(["save", name, ext, text]), results.shift()!) });
    const notes: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      await c.download(item({ kind: "sheet", title: "Prices / June", body: { format: "rows", rows: [["Dish", "Price"], ["Som\ttam", "60"]] } }));
      notes.push(c.note);
    }
    expect(log[0]).toEqual(["save", "Prices June", "tsv", "Dish\tPrice\nSom tam\t60"]);
    expect(notes).toEqual([{ kind: "ok", text: t("made.saved") }, null, { kind: "err", text: t("made.saveFailed") }, { kind: "err", text: t("made.saveNotYet") }]);
  });

  it("saves a page as its code, Markdown as written, and nothing for an item with nothing in it yet", async () => {
    const { c, log } = setup();
    await c.download(item());
    await c.download(item({ body: { format: "markdown", text: "# Notes" }, title: "Notes" }));
    await c.download(item({ body: { format: "text", text: "Hi" }, title: "Post" }));
    await c.download(item({ body: null }));
    expect(log).toEqual([["save", "Menu", "html", "<h1>Menu</h1>"], ["save", "Notes", "md", "# Notes"], ["save", "Post", "txt", "Hi"]]);
  });

  it("says nothing of a save that ends after the workspace changed", async () => {
    const gate = later<SaveResult>();
    const { c } = setup({ save: () => gate.promise });
    const saving = c.download(item());
    c.reset();
    gate.resolve("saved");
    await saving;
    expect(c.note).toBeNull();
  });
});

describe("Delete through the removal ask", () => {
  it("opens an ask naming the exact item at once, and deletes only on its Delete, once", async () => {
    const { c, log } = setup();
    c.startDelete(SHOP, item());
    expect(c.state).toEqual({ kind: "deleting", shop: SHOP, id: "made-1", name: "Menu", live: false, busy: false, error: null });
    await c.confirm();
    expect(log).toEqual([["removal", { shop: SHOP, id: "made-1", name: "Menu" }], ["decide", "ask-1", true], ["remove", "ask-1"], ["removed", SHOP, "made-1"]]);
    expect(c.state).toEqual({ kind: "idle" });
    expect(c.note).toEqual({ kind: "ok", text: t("made.removed") });
    await c.confirm();
    expect(log).toHaveLength(4);
  });

  it("says a live post was only taken off the list", async () => {
    const { c } = setup();
    c.startDelete(SHOP, item({ status: "live", kind: "post" }));
    expect(c.state).toMatchObject({ live: true });
    await c.confirm();
    expect(c.note).toEqual({ kind: "ok", text: t("made.removedLive") });
  });

  it("Keep, and a workspace switch, settle the ask no and delete nothing", async () => {
    const { c, log } = setup();
    c.startDelete(SHOP, item());
    await c.keep();
    expect(log).toEqual([["removal", { shop: SHOP, id: "made-1", name: "Menu" }], ["decide", "ask-1", false]]);
    expect(c.state).toEqual({ kind: "idle" });
    log.length = 0;
    c.startDelete(SHOP, item());
    c.reset();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(log).toEqual([["removal", { shop: SHOP, id: "made-1", name: "Menu" }], ["decide", "ask-1", false]]);
  });

  it("keeps the ask after a lost answer, reads the list again, and uses the same approval when Delete is pressed again", async () => {
    let lost = true;
    const { c, log } = setup({
      remove: async (ask) => {
        log.push(["remove", ask]);
        if (lost) throw new OpError("unavailable", t("rt.change.noReply"));
        return { id: "made-1" };
      },
    });
    c.startDelete(SHOP, item());
    await c.confirm();
    expect(c.state).toMatchObject({ kind: "deleting", busy: false, error: t("made.err.unconfirmed") });
    expect(log.at(-1)).toEqual(["reload"]);
    lost = false;
    await c.confirm();
    expect(log.filter((l) => l[0] === "removal")).toHaveLength(1);
    expect(log.filter((l) => l[0] === "remove")).toEqual([["remove", "ask-1"], ["remove", "ask-1"]]);
    expect(c.state).toEqual({ kind: "idle" });
  });

  it("drops a delete's late answer after the workspace changed: the new list is not touched", async () => {
    const gate = later<{ id: string }>();
    const { c, log } = setup({ remove: () => gate.promise });
    c.startDelete(SHOP, item());
    const confirming = c.confirm();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    c.reset();
    gate.resolve({ id: "made-1" });
    await confirming;
    expect(log.some((l) => l[0] === "removed")).toBe(false);
    expect(c.state).toEqual({ kind: "idle" });
  });

  it("closes the ask with why when it could not be opened, so a new press opens a new one", async () => {
    const { c } = setup({ removal: async () => { throw new OpError("owner_only", t("made.err.ownerOnly")); } });
    c.startDelete(SHOP, item());
    await c.confirm();
    expect(c.state).toEqual({ kind: "idle" });
    expect(c.note).toEqual({ kind: "err", text: t("made.err.ownerOnly") });
  });
});
