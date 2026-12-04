// Reading a ChatGPT export (item 311), from a real zip made from the hand-made fixture (testExport.ts): the tree walk keeps only
// the branch the chat was left on (an edit and a regenerated answer leave theirs out), system, tool and thought nodes are left
// out and a file keeps its name, a second import adds nothing, a bad file is refused with its reason, and an export of thousands
// of chats is read in pieces that give the window its turns.
import { describe, expect, it } from "vitest";
import { arrayItems, NotArray } from "./jsonItems";
import { previewOf, toChat } from "./conversation";
import { ExportError, importExport, scanExport } from "./read";
import { memoryChatStore } from "./store";
import { branched, emptyChat, exportZip, FIXTURE, noCurrent, numbered, withTools, zipOf } from "./testExport";
import { entryStream, zipEntries } from "./zip";

async function* chunked(text: string, size: number) {
  for (let i = 0; i < text.length; i += size) yield text.slice(i, i + size);
}
const all = async (g: AsyncIterable<string>) => {
  const out: string[] = [];
  for await (const s of g) out.push(s);
  return out;
};

describe("the tree walk", () => {
  it("keeps only the path to the node the chat was left on: the edited question and the regenerated answer", () => {
    const c = toChat(branched)!;
    expect(c.id).toBe("conv-branched");
    expect(c.title).toBe("Price list for the spring menu");
    expect(c.messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "Write a price list for a spring menu"],
      ["assistant", "Here is a spring price list"],
    ]);
    expect(c.created).toBe(branched.create_time);
    expect(c.updated).toBe(branched.update_time);
  });

  it("leaves out system, tool, call and thought nodes, and keeps a file's name, not its bytes", () => {
    const c = toChat(withTools)!;
    expect(c.messages).toEqual([
      { role: "user", text: "Add up this week's sales", at: withTools.create_time + 1, files: ["sales-week.csv"] },
      { role: "assistant", text: "This week's sales add up to 4,200 baht.", at: withTools.create_time + 5 },
    ]);
    expect(previewOf(c)).toBe("This week's sales add up to 4,200 baht.");
  });

  it("ends at the newest leaf when the export names no current node", () => {
    expect(toChat(noCurrent)!.messages.map((m) => m.text)).toEqual(["Is it open on Sunday?", "Yes, from ten to four."]);
  });

  it("refuses what is not a conversation, keeps one with nothing shown as empty, and survives a loop in the tree", () => {
    expect(toChat(null)).toBeNull();
    expect(toChat({ title: "no id", mapping: {} })).toBeNull();
    expect(toChat({ id: "x" })).toBeNull();
    expect(toChat(emptyChat)!.messages).toEqual([]);
    const loop = { id: "loop", current_node: "a", mapping: { a: { parent: "b", message: { author: { role: "user" }, content: { content_type: "text", parts: ["hi"] } } }, b: { parent: "a" } } };
    expect(toChat(loop)!.messages.map((m) => m.text)).toEqual(["hi"]);
  });
});

describe("the array splitter", () => {
  it("hands each object whole, however the text is cut, with brackets and quotes inside strings", async () => {
    const items = [{ a: '["}{' }, { b: [1, { c: "\\\"" }] }, { d: "ไทย 日本" }];
    const text = ` \n${JSON.stringify(items, null, 1)}\n`;
    for (const size of [1, 3, 7, 1000]) expect((await all(arrayItems(chunked(text, size)))).map((s) => JSON.parse(s))).toEqual(items);
  });

  it("refuses text that is not an array of objects, or is cut short", async () => {
    await expect(all(arrayItems(chunked('{"a":1}', 4)))).rejects.toBeInstanceOf(NotArray);
    await expect(all(arrayItems(chunked("[1,2]", 4)))).rejects.toBeInstanceOf(NotArray);
    await expect(all(arrayItems(chunked('[{"a":1}', 4)))).rejects.toBeInstanceOf(NotArray);
    expect(await all(arrayItems(chunked("[]", 1)))).toEqual([]);
  });
});

describe("the zip", () => {
  it("lists its entries and reads one, deflated or stored", async () => {
    for (const stored of [false, true]) {
      const blob = new Blob([(await zipOf({ "a.txt": "hello", "dir/conversations.json": "[]" }, stored)) as BlobPart]);
      const entries = await zipEntries(blob);
      expect(entries.map((e) => [e.name, e.method])).toEqual([
        ["a.txt", stored ? 0 : 8],
        ["dir/conversations.json", stored ? 0 : 8],
      ]);
      expect(await new Response(await entryStream(blob, entries[0])).text()).toBe("hello");
    }
  });

  it("finds the real end record when the archive's comment holds a record-shaped signature", async () => {
    const zip = await zipOf({ "conversations.json": JSON.stringify(FIXTURE) });
    const fake = new Uint8Array(30);
    new DataView(fake.buffer).setUint32(0, 0x06054b50, true);
    const out = new Uint8Array(zip.length + fake.length);
    out.set(zip);
    out.set(fake, zip.length);
    new DataView(out.buffer).setUint16(zip.length - 22 + 20, fake.length, true);
    expect(await scanExport(new Blob([out as BlobPart]), new Set())).toMatchObject({ chats: 3 });
  });

  it("refuses an entry whose bytes do not match the recorded CRC, though the JSON is still valid", async () => {
    const text = JSON.stringify([numbered(1)]);
    const zip = await zipOf({ "conversations.json": text }, true);
    const at = new TextDecoder().decode(zip).indexOf("Answer 1");
    zip[at] = "B".charCodeAt(0);
    const blob = new Blob([zip as BlobPart]);
    await expect(scanExport(blob, new Set())).rejects.toMatchObject({ why: "not_zip" });
    await expect(importExport(blob, memoryChatStore(), new Set())).rejects.toMatchObject({ why: "not_zip" });
  });
});

describe("the look and the import", () => {
  it("counts the chats and their dates, skips the one with nothing shown, and imports them", async () => {
    const file = await exportZip(FIXTURE);
    const seen: number[] = [];
    const scan = await scanExport(file, new Set(), { onProgress: (d, t) => seen.push(d / t) });
    expect(scan).toEqual({ chats: 3, first: branched.create_time, last: noCurrent.update_time, already: 0, skipped: 1 });
    expect(seen[seen.length - 1]).toBe(1);
    const store = memoryChatStore();
    expect(await importExport(file, store, new Set())).toEqual({ added: 3, replaced: 0, skipped: 1 });
    const heads = await store.heads();
    expect(heads.map((h) => h.id).sort()).toEqual(["conv-branched", "conv-nocurrent", "conv-tools"]);
    expect((await store.get("conv-tools"))?.messages[0].files).toEqual(["sales-week.csv"]);
  });

  it("a second import of the same file adds nothing: the same ids are written over", async () => {
    const file = await exportZip(FIXTURE, true);
    const store = memoryChatStore();
    await importExport(file, store, new Set());
    const have = new Set((await store.heads()).map((h) => h.id));
    expect((await scanExport(file, have)).already).toBe(3);
    expect(await importExport(file, store, have)).toEqual({ added: 0, replaced: 3, skipped: 1 });
    expect(await store.heads()).toHaveLength(3);
  });

  it("refuses a bad file with its reason", async () => {
    const why = async (b: Blob) => scanExport(b, new Set()).then(() => "read", (e: unknown) => (e instanceof ExportError ? e.why : String(e)));
    expect(await why(new Blob(["not a zip at all, only some words that go on for a while"]))).toBe("not_zip");
    expect(await why(new Blob([(await zipOf({ "photo.jpg": "x" })) as BlobPart]))).toBe("no_chats");
    expect(await why(new Blob([(await zipOf({ "conversations.json": '{"not":"a list"}' })) as BlobPart]))).toBe("not_export");
    // a zip whose entry was cut short
    const whole = await zipOf({ "conversations.json": JSON.stringify(FIXTURE) });
    expect(await why(new Blob([whole.slice(0, 40) as BlobPart, whole.slice(whole.length - 22) as BlobPart]))).toBe("not_zip");
  });

  it("reads thousands of chats in pieces, giving the window turns, and stops when cancelled", async () => {
    const many = Array.from({ length: 5000 }, (_, i) => numbered(i));
    const file = await exportZip(many);
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    const store = memoryChatStore();
    const t0 = Date.now();
    const res = await importExport(file, store, new Set());
    clearInterval(timer);
    expect(res.added).toBe(5000);
    expect(await store.heads()).toHaveLength(5000);
    // the reader gave the event loop back while it worked, rather than holding it for the whole read
    if (Date.now() - t0 > 100) expect(turns).toBeGreaterThan(1);
    const stop = new AbortController();
    stop.abort();
    await expect(scanExport(file, new Set(), { signal: stop.signal })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("a cancel that lands after the last chat was read writes nothing more and reports no success", async () => {
    const file = await exportZip(FIXTURE, true);
    // while the last piece is read: the final batch is not written
    const early = new AbortController();
    const store = memoryChatStore();
    await expect(importExport(file, store, new Set(), { signal: early.signal, onProgress: (d, t) => d === t && early.abort() })).rejects.toMatchObject({ name: "AbortError" });
    expect(await store.heads()).toHaveLength(0);
    // while the final batch is written: no success is reported, and what was written stays
    const late = new AbortController();
    const inner = memoryChatStore();
    const slow = { ...inner, put: async (c: Parameters<typeof inner.put>[0]) => (await inner.put(c), late.abort()) };
    await expect(importExport(file, slow, new Set(), { signal: late.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(await inner.heads()).toHaveLength(3);
  });
});
