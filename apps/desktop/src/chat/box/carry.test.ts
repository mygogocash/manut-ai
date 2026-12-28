// The chat box's notes and carried context (item 97): the selection's caps and the form a note goes out in, the scope
// rule, reading a sent message back into its parts, and the chips kept across a restart and cleared by a send.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetDraftShop, setDraftShop, slotOf } from "../../app/draftScope";
import { rowsOf } from "../activity/diffLayout";
import { pickedLines } from "../activity/diffNote";
import { Bubble } from "../parts/Bubble";
import { CarriedChips } from "./BoxParts";
import { isNoteKey } from "./SelectionNote";
import {
  addCarried,
  atText,
  bareText,
  carry,
  CARRY_KEY,
  chipTitle,
  chipWords,
  cutQuote,
  dropCarried,
  getCarried,
  goes,
  noteBlock,
  noteChip,
  NOTES_MAX,
  onlyTyped,
  parseCarry,
  QUOTE_MAX,
  scopeRefusal,
  setCarried,
  setCarryStorage,
  splitSent,
  tookIn,
  throughOf,
  THROUGH_KEY,
  withThrough,
  THREADS_MAX,
  withCarried,
  type Carried,
  type CarryStorage,
  type ThreadChip,
} from "./carry";

const SHOP = { shop: "northlight" };

class Mem implements CarryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

const thread = (ref: string, scope = SHOP): ThreadChip => ({ kind: "thread", id: `t-${ref}`, ref, title: `Chat ${ref}`, text: `Context of ${ref}`, scope });

describe("a note on a selection", () => {
  it("quotes the selection whole up to the cap, line ends made plain", () => {
    expect(cutQuote("  first line\r\nsecond line  \n\n")).toEqual({ quote: "  first line\nsecond line", more: 0 });
    const exact = "x".repeat(QUOTE_MAX);
    expect(cutQuote(exact)).toEqual({ quote: exact, more: 0 });
  });

  it("cuts a longer selection at the cap with how much was left out, never silently", () => {
    const long = "y".repeat(QUOTE_MAX + 1234);
    const c = noteChip(long, "too long", SHOP, "n1")!;
    expect(c.quote).toHaveLength(QUOTE_MAX);
    expect(c.more).toBe(1234);
    const block = noteBlock(c);
    expect(block.split("\n").at(-2)).toBe("> (cut here: 1,234 more characters not sent)");
    expect(block.split("\n").at(-1)).toBe("Note: too long");
  });

  it("never cuts a character made of two code units in half", () => {
    const text = "a".repeat(QUOTE_MAX - 1) + "😀" + "b";
    const { quote, more } = cutQuote(text);
    expect(quote).toBe("a".repeat(QUOTE_MAX - 1));
    expect(more).toBe(3);
  });

  it("goes out as `>` lines, an empty line as `>` alone, and the note under it", () => {
    const c = noteChip("Pay by QR\n\nor cash", "  ask   about\nfees ", SHOP, "n1")!;
    expect(c.note).toBe("ask about fees");
    expect(noteBlock(c)).toBe("> Pay by QR\n>\n> or cash\nNote: ask about fees");
    expect(noteBlock({ quote: "only this", more: 0, note: "" })).toBe("> only this");
  });

  it("has nothing to quote in an empty selection", () => {
    expect(noteChip(" \n ", "note", SHOP)).toBeNull();
  });

  it("says what it is on its chip: the first words, then the note", () => {
    expect(chipWords(noteChip("The PromptPay QR goes on the receipt and the order page", "keep it", SHOP)!)).toBe("“The PromptPay QR goes on the…” · keep it");
    expect(chipWords(noteChip("Short", "", SHOP)!)).toBe("“Short”");
  });
});

describe("the caps a message holds", () => {
  it("takes at most eight notes, and says so for a ninth", () => {
    let list: Carried[] = [];
    for (let i = 0; i < NOTES_MAX; i++) list = addCarried(list, noteChip(`q${i}`, "", SHOP, `n${i}`)!).list;
    expect(list).toHaveLength(8);
    const r = addCarried(list, noteChip("ninth", "", SHOP)!);
    expect(r.refused).toBe("notes");
    expect(r.list).toHaveLength(8);
  });

  it("takes each chat once, and at most three chats", () => {
    let list: Carried[] = [];
    for (let i = 0; i < THREADS_MAX; i++) list = addCarried(list, thread(String(i))).list;
    expect(addCarried(list, thread("0")).refused).toBe("same");
    expect(addCarried(list, thread("9")).refused).toBe("threads");
    // notes still fit beside three chats
    expect(addCarried(list, noteChip("q", "", SHOP)!).refused).toBeNull();
  });
});

describe("the shop and account a chip belongs to", () => {
  it("refuses another shop, and another account of the same agent", () => {
    expect(scopeRefusal({ shop: "a" }, { shop: "b" })).toBe("shop");
    expect(scopeRefusal({ shop: "a" }, { shop: "a" })).toBeNull();
    expect(scopeRefusal({ account: "claude:work" }, { account: "claude:home" })).toBe("account");
    expect(scopeRefusal({ account: "claude:work" }, { account: "claude:work" })).toBeNull();
  });

  it("does not compare what a side does not name, nor accounts of two agents", () => {
    expect(scopeRefusal({ account: "claude:work" }, { shop: "a" })).toBeNull();
    expect(scopeRefusal({ shop: "a" }, {})).toBeNull();
    expect(scopeRefusal({ account: "claude:work" }, { account: "codex:default" })).toBeNull();
  });

  it("refuses a chip anywhere one of the shops it passed through differs (item 121)", () => {
    // a coding chat that took in shop a's context gives chips that carry shop a with them
    const via = { account: "claude:work", through: ["a"] };
    expect(scopeRefusal(via, { shop: "b" })).toBe("shop");
    expect(scopeRefusal(via, { shop: "a" })).toBeNull();
    expect(scopeRefusal(via, {})).toBeNull();
    expect(scopeRefusal(via, { account: "claude:work" })).toBeNull();
    // a team chat that took in another shop's context, before the rule: refused in its own shop too
    expect(scopeRefusal({ shop: "a", through: ["b"] }, { shop: "a" })).toBe("shop");
    // a chip made where no shop is listed carries the empty shop, which another shop's chat refuses
    expect(scopeRefusal({ shop: "", through: [] }, { shop: "a" })).toBe("shop");
    expect(goes([thread("x", { through: ["a"] } as never), thread("y", {} as never)], { shop: "b" }).map((c) => c.id)).toEqual(["t-y"]);
  });

  it("sends only what may go to this chat, and leaves out the rest", () => {
    const mine = noteChip("ours", "yes", SHOP, "n1")!;
    const theirs = noteChip("theirs", "no", { shop: "other" }, "n2")!;
    const sent = withCarried("  Can you check this?  ", [mine, theirs, thread("x")], SHOP);
    expect(sent).toBe("> ours\nNote: yes\n\nContext of x\n\nCan you check this?");
    expect(goes([mine, theirs], SHOP)).toEqual([mine]);
    // only chips, nothing typed
    expect(withCarried("", [mine], SHOP)).toBe("> ours\nNote: yes");
  });
});

describe("a sent message read back", () => {
  it("finds the notes in front, and what was typed after them", () => {
    const text = withCarried("What do you think?\n\nSecond paragraph", [noteChip("Line one\nline two", "check", SHOP)!, noteChip("Another", "", SHOP)!], SHOP);
    expect(splitSent(text)).toEqual({
      quotes: [
        { quote: "Line one\nline two", note: "check" },
        { quote: "Another", note: "" },
      ],
      contexts: [],
      rest: "What do you think?\n\nSecond paragraph",
    });
    expect(bareText(text)).toBe("What do you think?\n\nSecond paragraph");
  });

  it("finds a chat's context by its first line", () => {
    const block = 'Context from the chat "PromptPay":\nThe app copied this.\nTitle: PromptPay\nEnd of the context from "PromptPay".';
    const r = splitSent(`${block}\n\nGo on from here`);
    expect(r.contexts).toEqual([{ title: "PromptPay", body: 'The app copied this.\nTitle: PromptPay\nEnd of the context from "PromptPay".' }]);
    expect(r.rest).toBe("Go on from here");
  });

  it("leaves a message that starts with the person's own text as it is", () => {
    const text = "> a quote typed by hand\nand two lines after\nit";
    expect(splitSent(text)).toEqual({ quotes: [], contexts: [], rest: text });
    expect(splitSent("Plain message").rest).toBe("Plain message");
  });

  // Item 383c3c: only words that are all typed may be read as a request for the team.
  it("tells a message that is all typed words from one with anything a box brought in, beside them or as text in front of them", () => {
    const note = noteChip("Line one", "check", SHOP)!;
    const context = 'Context from the chat "PromptPay":\nThe app copied this.\nEnd of the context from "PromptPay".';
    for (const typed of ["Write a post", "  Write a post \n", "Write a post\n\n> as he said", "> a quote typed by hand\nand two lines after\nit"]) {
      expect(onlyTyped(withCarried(typed, [], SHOP), typed), typed).toBe(true);
    }
    const went = withCarried("Write a post", [note], SHOP);
    expect(onlyTyped(went, "Write a post")).toBe(false);
    expect(onlyTyped(withCarried("", [note], SHOP), "")).toBe(false);
    for (const back of [went, `\n${went}\n`, withCarried("", [note], SHOP), `${context}\n\nWrite a post`, context]) {
      expect(onlyTyped(back.trim(), back), back).toBe(false);
    }
  });
});

describe("kept by chat", () => {
  afterEach(resetDraftShop);

  it("keeps separate chips through a switch and restart, with coding chats shared and mismatched chips still refused", () => {
    setDraftShop("a");
    const a = noteChip("one", "", { shop: "a" })!;
    const b = noteChip("two", "", { shop: "b" })!;
    carry("buddy", a);
    carry("agent:s", a);
    setDraftShop("b");
    expect(getCarried("buddy")).toEqual([]);
    expect(getCarried("agent:s")).toEqual([a]);
    carry("buddy", b);
    carry("buddy", a);
    setCarryStorage(mem);
    expect(goes(getCarried("buddy"), { shop: "b" })).toEqual([b]);
    expect(withCarried("", getCarried("buddy"), { shop: "b" })).toBe(noteBlock(b));
    setDraftShop("a");
    expect(getCarried("buddy")).toEqual([a]);
  });

  it.each([true, false])("files old chips by named shop or first workspace only, even if already known (%s)", (known) => {
    const own = noteChip("already here", "", { shop: "a" })!;
    const old = noteChip("before", "", {})!;
    const other = noteChip("elsewhere", "", { shop: "b" })!;
    mem.setItem(CARRY_KEY, JSON.stringify({ buddy: [old, other], [slotOf("buddy", "a")]: [own] }));
    if (known) setDraftShop("a");
    setCarryStorage(mem);
    if (!known) expect(getCarried("buddy")).toEqual([old]);
    setDraftShop("a");
    expect(getCarried("buddy")).toEqual([own, old]);
    expect(JSON.parse(mem.getItem(CARRY_KEY)!)).not.toHaveProperty("buddy");
    resetDraftShop();
    setDraftShop("b");
    setCarryStorage(mem);
    expect(getCarried("buddy")).toEqual([other]);
  });

  it("does not let a plain key address a different workspace's slot", () => {
    setDraftShop("a");
    carry("buddy", noteChip("one", "", {})!);
    const slot = slotOf("buddy");
    resetDraftShop();
    expect(getCarried(slot)).toEqual([]);
    setCarried(slot, []);
    setDraftShop("a");
    expect(getCarried("buddy")).toHaveLength(1);
  });

  it("keeps scoped chips first and applies the note limit and id check during adoption", () => {
    const notes = Array.from({ length: NOTES_MAX + 1 }, (_, i) => noteChip(String(i), "", {}, String(i))!);
    const own = slotOf("buddy", "a");
    mem.setItem(CARRY_KEY, JSON.stringify({ [own]: notes.slice(0, -2), buddy: notes.slice(-3) }));
    setCarryStorage(mem);
    setDraftShop("a");
    expect(getCarried("buddy")).toEqual(notes.slice(0, NOTES_MAX));
  });

  let mem: Mem;
  beforeEach(() => {
    mem = new Mem();
    setCarryStorage(mem);
  });

  it("remembers every shop whose context a chat took in, so its own chips carry them on (item 121)", () => {
    // shop a's chat, brought into a coding chat and sent there
    tookIn("agent:s1", [thread("a1", { shop: "a" })]);
    expect(throughOf("agent:s1")).toEqual(["a"]);
    expect(withThrough("agent:s1", { account: "claude:work" })).toEqual({ account: "claude:work", through: ["a"] });
    // that coding chat's context, brought into another coding chat, carries shop a on
    tookIn("agent:s2", [thread("s1", withThrough("agent:s1", { account: "claude:work" }) as never)]);
    expect(throughOf("agent:s2")).toEqual(["a"]);
    // and then into shop b's chat it is refused, two hops on
    expect(scopeRefusal(withThrough("agent:s2", {}), { shop: "b" })).toBe("shop");
    // a chat that took in nothing gives its scope as it was
    expect(withThrough("agent:s9", { account: "codex:default" })).toEqual({ account: "codex:default" });
    // kept across a restart, and read back only as a list of shops
    setCarryStorage(mem);
    expect(throughOf("agent:s2")).toEqual(["a"]);
    const raw = JSON.parse(mem.getItem(THROUGH_KEY)!);
    raw["agent:bad"] = "a";
    raw["agent:mixed"] = ["b", 3];
    mem.setItem(THROUGH_KEY, JSON.stringify(raw));
    setCarryStorage(mem);
    expect(throughOf("agent:bad")).toEqual([]);
    expect(throughOf("agent:mixed")).toEqual(["b"]);
    // a chip saved with the shops it passed through reads back with them; a wrong kind is no chip
    carry("agent:s3", thread("x", { through: ["a"] } as never));
    setCarryStorage(mem);
    expect(getCarried("agent:s3")[0]?.scope).toEqual({ through: ["a"] });
    expect(parseCarry(JSON.stringify({ k: [{ kind: "thread", id: "t", ref: "r", title: "T", text: "x", scope: { through: "a" } }] }))).toEqual({});
  });

  it("keeps no such record of a team chat: its key is the same in every workspace, and it takes in only its own workspace's words", () => {
    tookIn("buddy", [thread("a1", { shop: "a" })]);
    tookIn("fold:buddy:t1", [thread("a1", { shop: "a" })]);
    expect(withThrough("buddy", { shop: "b" })).toEqual({ shop: "b" });
    expect(mem.getItem(THROUGH_KEY)).toBeNull();
    // one kept before is left behind, and goes from the disk with the next one written
    mem.setItem(THROUGH_KEY, JSON.stringify({ buddy: ["a"], "fold:buddy:t1": ["a"], "agent:s1": ["a"] }));
    setCarryStorage(mem);
    expect(["buddy", "fold:buddy:t1", "agent:s1"].map(throughOf)).toEqual([[], [], ["a"]]);
    tookIn("agent:s2", [thread("a1", { shop: "b" })]);
    expect(JSON.parse(mem.getItem(THROUGH_KEY)!)).toEqual({ "agent:s1": ["a"], "agent:s2": ["b"] });
  });

  it("keeps a chat's notes across a restart, and reads back only what it can", () => {
    expect(carry("agent:s3", noteChip("keep me", "and this", SHOP, "n1")!)).toBeNull();
    // a restart reads storage again
    setCarryStorage(mem);
    expect(getCarried("agent:s3")).toEqual([{ kind: "note", id: "n1", quote: "keep me", more: 0, note: "and this", scope: SHOP }]);
    const raw = JSON.parse(mem.getItem(CARRY_KEY)!);
    raw["agent:s3"].push({ kind: "note", id: "bad" }, { kind: "thread", id: "t", ref: "r", title: "T", text: "", scope: SHOP }, "junk");
    raw["other"] = "not a list";
    expect(parseCarry(JSON.stringify(raw))).toEqual({ "agent:s3": getCarried("agent:s3") });
    expect(parseCarry("{not json")).toEqual({});
  });

  it("holds the caps on what it reads back", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ kind: "note", id: `n${i}`, quote: `q${i}`, more: 0, note: "", scope: SHOP }));
    expect(parseCarry(JSON.stringify({ buddy: many })).buddy).toHaveLength(NOTES_MAX);
  });

  it("forgets a chip removed, and the chat once a send cleared it", () => {
    carry("buddy", noteChip("one", "", SHOP, "n1")!);
    carry("buddy", noteChip("two", "", SHOP, "n2")!);
    dropCarried("buddy", "n1");
    expect(getCarried("buddy").map((c) => c.id)).toEqual(["n2"]);
    setCarried("buddy", []);
    setCarryStorage(mem);
    expect(getCarried("buddy")).toEqual([]);
    expect(JSON.parse(mem.getItem(CARRY_KEY)!)).toEqual({});
  });

  it("says why a chip was not added, and keeps the list as it was", () => {
    for (let i = 0; i < NOTES_MAX; i++) carry("buddy", noteChip(`q${i}`, "", SHOP, `n${i}`)!);
    expect(carry("buddy", noteChip("ninth", "", SHOP)!)).toBe("notes");
    expect(getCarried("buddy")).toHaveLength(NOTES_MAX);
  });
});

describe("drawn", () => {
  const key = (over: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: "N", code: "KeyN", metaKey: false, ctrlKey: false, altKey: false, shiftKey: true, ...over });

  it("opens a note from the keyboard with Cmd+Shift+N on a Mac and Ctrl+Shift+N elsewhere, by where the key stands", () => {
    expect(isNoteKey(key({ metaKey: true }), true)).toBe(true);
    expect(isNoteKey(key({ ctrlKey: true }), false)).toBe(true);
    expect(isNoteKey(key({ ctrlKey: true }), true)).toBe(false);
    expect(isNoteKey(key({ metaKey: true, shiftKey: false }), true)).toBe(false);
    // a Korean layout prints another letter on the same key
    expect(isNoteKey(key({ metaKey: true, key: "ㅜ" }), true)).toBe(true);
  });

  it("draws a chip for each note and chat, a refused one red with why, each with its x", () => {
    const html = renderToString(createElement(CarriedChips, { chatKey: "buddy", scope: SHOP, list: [noteChip("Pay by QR", "ask", SHOP, "n1")!, noteChip("Elsewhere", "", { shop: "other" }, "n2")!, thread("x")] }));
    expect(html.match(/data-testid="carry-chip"/g)).toHaveLength(3);
    expect(html).toContain("“Pay by QR” · ask");
    expect(html).toContain('data-refused="true"');
    expect(html).toContain("Made in another workspace, so it will not be sent here");
    expect(html.match(/data-testid="carry-remove"/g)).toHaveLength(3);
    // a chat's context opens to show its text; nothing is open at first
    expect(html).toContain('data-testid="carry-open"');
    expect(html).not.toContain('data-testid="carry-panel"');
  });

  it("draws a sent note in the person's own bubble as their quote, with their note under it", () => {
    const text = withCarried("Is this right?", [noteChip("The fee is 2%", "check the fee", SHOP)!], SHOP);
    const html = renderToString(createElement(Bubble, { item: { kind: "user", text } }));
    expect(html).toContain('data-testid="bubble-user"');
    expect(html).toContain('data-testid="bubble-carry"');
    expect(html).toContain("The fee is 2%");
    expect(html).toContain("check the fee");
    expect(html).toContain("Is this right?");
    expect(html).not.toContain("&gt; The fee");
  });
});

describe("a note on lines selected in a diff (item 146)", () => {
  // the canvas's change, in a hunk that starts at line 12: a line of context, one removed, two added
  const rows = rowsOf(["@@ -12,4 +12,5 @@", "   const total = invoice.items.reduce(sum, 0);", "-  return <PayByTransfer amount={total} />;", "+  const qr = promptPayQR(PAYEE_ID, total);", "+  return <PromptPayQR value={qr} />;", " }"]);
  const picked = (...i: number[]) => pickedLines("apps/web/src/checkout.tsx", i.map((n) => rows[n]))!;
  const added = picked(3, 4);
  const chip = () => noteChip(added.quote, "check the QR", SHOP, "d1", added.at)!;

  it("carries the file and the line range, with the person's words beside them", () => {
    expect(chip()).toMatchObject({ kind: "note", id: "d1", note: "check the QR", at: { file: "apps/web/src/checkout.tsx", range: { from: 13, to: 14, side: "new" } } });
    expect(chip().quote).toBe(["+  const qr = promptPayQR(PAYEE_ID, total);", "+  return <PromptPayQR value={qr} />;"].join("\n"));
  });

  it("names the place in Paradev's form: the path, then L12 or L12-L18, and what is not the new file's said in words", () => {
    expect(atText({ file: "src/a.ts", range: { from: 12, to: 18, side: "new" } })).toBe("src/a.ts:L12-L18");
    expect(atText({ file: "src/a.ts", range: { from: 12, to: 12, side: "new" } })).toBe("src/a.ts:L12");
    expect(atText({ file: "src/a.ts", range: { from: 40, to: 42, side: "old" } })).toBe("src/a.ts:L40-L42 (deleted lines, numbered as before the change)");
    expect(atText({ file: "src/a.ts", range: { from: 12, to: 13, side: "mixed" } })).toBe("src/a.ts:L12-L13 (across deleted and added lines, numbered after the change)");
    // no hunk header numbered the lines: the file alone
    expect(atText({ file: "src/a.ts" })).toBe("src/a.ts");
  });

  it("goes out with the place as the quote's first line, the lines as a patch, and the note under them", () => {
    expect(noteBlock(chip())).toBe(["> apps/web/src/checkout.tsx:L13-L14", "> +  const qr = promptPayQR(PAYEE_ID, total);", "> +  return <PromptPayQR value={qr} />;", "Note: check the QR"].join("\n"));
    // a note on any other text is as it was
    expect(noteBlock(noteChip("The fee is 2%", "check", SHOP, "n1")!)).toBe("> The fee is 2%\nNote: check");
  });

  it("keeps the removed lines marked, so the agent can tell them from the added", () => {
    const mixed = picked(1, 2, 3);
    const block = noteBlock(noteChip(mixed.quote, "", SHOP, "d2", mixed.at)!);
    expect(block.split("\n")).toEqual([
      "> apps/web/src/checkout.tsx:L12-L13 (across deleted and added lines, numbered after the change)",
      ">    const total = invoice.items.reduce(sum, 0);",
      "> -  return <PayByTransfer amount={total} />;",
      "> +  const qr = promptPayQR(PAYEE_ID, total);",
    ]);
  });

  it("is read back from a sent message as part of the quote, with the person's words and message after it", () => {
    const sent = withCarried("Please fix it.", [chip()], SHOP);
    const parts = splitSent(sent);
    expect(parts.quotes).toHaveLength(1);
    expect(parts.quotes[0].quote.split("\n")[0]).toBe("apps/web/src/checkout.tsx:L13-L14");
    expect(parts.quotes[0].note).toBe("check the QR");
    expect(parts.rest).toBe("Please fix it.");
  });

  it("says the file's last two parts and the lines on its chip, and the whole path in its tooltip", () => {
    const words = chipWords(chip());
    expect(words.startsWith("src/checkout.tsx:L13-L14 · “+ const qr")).toBe(true);
    expect(words.endsWith(" · check the QR")).toBe(true);
    const title = chipTitle(chip());
    expect(title.startsWith("apps/web/src/checkout.tsx:L13-L14 · “+ const qr")).toBe(true);
    expect(title.endsWith(" · check the QR")).toBe(true);
    // a note on any other text is as it was
    expect(chipTitle(noteChip("Pay by QR", "ask", SHOP, "n1")!)).toBe("“Pay by QR” · ask");
    const html = renderToString(createElement(CarriedChips, { chatKey: "buddy", scope: SHOP, list: [chip()] }));
    expect(html).toContain("src/checkout.tsx:L13-L14");
    expect(html).toContain('title="apps/web/src/checkout.tsx:L13-L14');
  });

  it("is kept like any chip, across a restart, and adding it sends nothing: it waits above the box until the person sends", () => {
    const mem = new Mem();
    setCarryStorage(mem);
    expect(carry("agent:s7", chip())).toBeNull();
    // the only thing it touched is what the box keeps beside the unsent text
    expect([...mem.data.keys()]).toEqual([CARRY_KEY]);
    setCarryStorage(mem);
    expect(getCarried("agent:s7")).toEqual([chip()]);
    // it goes out only when a message is made of it (Send), and a chip made under another account is left out as any is
    expect(withCarried("", getCarried("agent:s7"), SHOP)).toContain("> apps/web/src/checkout.tsx:L13-L14");
    expect(withCarried("", getCarried("agent:s7"), { shop: "other" })).toBe("");
  });

  it("reads back a saved place only as far as it can be trusted", () => {
    const save = (at: unknown) => parseCarry(JSON.stringify({ k: [{ kind: "note", id: "n", quote: "q", more: 0, note: "", scope: SHOP, at }] })).k?.[0];
    const good = { file: "src/a.ts", range: { from: 3, to: 5, side: "mixed" } };
    expect(save(good)).toMatchObject({ at: good });
    // a range that cannot be right is dropped and the file stays; no file, no place
    for (const range of [{ from: 5, to: 3, side: "new" }, { from: 0, to: 1, side: "new" }, { from: 1.5, to: 2, side: "new" }, { from: 1, to: 2, side: "left" }, "x"]) {
      expect(save({ file: "src/a.ts", range })).toMatchObject({ at: { file: "src/a.ts" } });
      expect((save({ file: "src/a.ts", range }) as { at: { range?: unknown } }).at.range).toBeUndefined();
    }
    for (const at of [null, "src/a.ts", [], { file: "" }, { file: 3 }, { range: good.range }]) expect((save(at) as { at?: unknown }).at, JSON.stringify(at)).toBeUndefined();
    // the chip is a note either way
    expect(save({ file: "x" })).toMatchObject({ kind: "note", quote: "q" });
  });

  it("drops __proto__ from stored carry/through JSON, never walks Object.prototype on lookups, and preserves a bot named prototype", () => {
    const chipPayload = [{ kind: "note", id: "n1", quote: "q", more: 0, note: "", scope: SHOP }];
    const parsed = parseCarry(`{"__proto__":${JSON.stringify(chipPayload)},"prototype":${JSON.stringify(chipPayload)},"buddy":${JSON.stringify(chipPayload)}}`);
    expect(Object.keys(parsed)).toEqual(["prototype", "buddy"]);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(false);

    const mem = new Mem();
    mem.setItem(THROUGH_KEY, '{"__proto__":["shop-x"],"agent:s1":["shop-a"]}');
    setCarryStorage(mem);
    expect(throughOf("agent:s1")).toEqual(["shop-a"]);
    expect(throughOf("toString")).toEqual([]);
    expect(throughOf("constructor")).toEqual([]);
    expect(throughOf("__proto__")).toEqual([]);
    expect(getCarried("toString")).toEqual([]);
    expect(getCarried("constructor")).toEqual([]);
    setCarried("__proto__", [chip()]);
    expect(getCarried("__proto__")).toEqual([]);
    tookIn("__proto__", [chip()]);
    expect(throughOf("__proto__")).toEqual([]);
  });
});
