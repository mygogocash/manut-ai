// What the pane beside a lane says as pages of text (item 163h, panePages.ts): cut by byte on a whole character, held to the room a snapshot
// has once it is JSON, masked, and named by ids the window can only hand back. The words are the Diff, Tests and Preview's own.
import { describe, expect, it } from "vitest";
import { t } from "../i18n";
import type { LaneTests } from "../code/lane";
import { NOT_STARTED, type PreviewRun } from "../code/previewRun";
import type { PreviewRecord } from "../code/previewStore";
import type { DiffFile } from "../lib/protocol";
import { clean, diffText, ENTRIES_PER_PAGE, entryId, entryPage, entryPath, fileListOf, pageOf, previewPage, resourceOf, SIDE_BYTES, testsText, textPage } from "./panePages";
import { byteLength, decodeSnapshot, LIMITS, PROTOCOL_VERSION } from "./protocol";

// a made-up secret, never a real one
const KEY = `ghp_${"X".repeat(36)}`;
const bytes = (s: string) => new TextEncoder().encode(s);
const json = (s: string) => byteLength(JSON.stringify(s)) - 2;

/** Every page of `text` from the top, joined, as a window that follows `hasMore` would read it. */
function readAll(text: string, maxRaw: number, maxJson: number): string[] {
  const all = bytes(text);
  const pages: string[] = [];
  let offset = 0;
  for (let guard = 0; guard < 10_000; guard++) {
    const page = pageOf(all, offset, maxRaw, maxJson);
    expect(page, `offset ${offset}`).not.toBeNull();
    pages.push(page!.text);
    if (!page!.hasMore) return pages;
    expect(page!.end, "a page that moves").toBeGreaterThan(offset);
    offset = page!.end;
  }
  throw new Error("paging did not end");
}

describe("a page of a resource's text", () => {
  it("joins back to the whole text, whatever it holds, cutting only on a whole character", () => {
    for (const text of ["", "a", "short\ntext", "x".repeat(5000), "界".repeat(2000), "😀".repeat(1500), `${"line of words\n".repeat(900)}tail`, "a界😀\n".repeat(700)]) {
      const pages = readAll(text, 4096, 4096);
      expect(pages.join(""), text.slice(0, 20)).toBe(text);
      for (const page of pages) expect(byteLength(page)).toBeLessThanOrEqual(4096);
    }
  });

  it("ends a page at a line when one is near its end, so a line is not cut for nothing", () => {
    const text = "abcdefghi\n".repeat(1000);
    const first = pageOf(bytes(text), 0, 1000, 10_000)!;
    expect(first.text.endsWith("\n")).toBe(true);
    // with no line end near, it is cut at the bytes the field allows
    const flat = pageOf(bytes("x".repeat(3000)), 0, 1000, 10_000)!;
    expect(flat.text).toHaveLength(1000);
  });

  it("holds a page to the room it has once written as JSON, where one control character costs six bytes", () => {
    const text = "\u0001".repeat(40_000);
    expect(json(text)).toBe(240_000);
    const pages = readAll(text, LIMITS.fileChunkBytes, SIDE_BYTES - 1024);
    expect(pages.join("")).toBe(text);
    for (const page of pages) expect(json(page)).toBeLessThanOrEqual(SIDE_BYTES - 1024);
    expect(pages.length).toBeGreaterThan(1);
    // so a snapshot that carries one is whole, and the decoder takes it
    const snapshot = { kind: "snapshot", identity: { version: PROTOCOL_VERSION, ownerEpoch: 1, scopeGeneration: 1, displayGeneration: 1, target: { kind: "lane", laneId: "l" }, sequence: 1 }, view: { kind: "lane", title: "t", draft: "", offset: 0, hasMore: false, items: [], side: { kind: "file", bufferId: "b:1", bufferVersion: 1, offset: 0, totalBytes: 40_000, text: pages[0], path: "a", editable: true, cut: false, state: "clean", conflict: null, error: null } } };
    expect(decodeSnapshot(snapshot).ok).toBe(true);
  });

  it("keeps a byte order mark, at the start of the text and at the start of a page: a page is as long as its bytes", () => {
    const text = "\uFEFFfirst line\nsecond";
    const all = bytes(text);
    const page = pageOf(all, 0, 4096, 4096)!;
    expect(page.text).toBe(text);
    expect(byteLength(page.text)).toBe(all.length);
    // a mark that begins a later page is the text's own, and is kept too
    const split = bytes("ab\uFEFFcd");
    const first = pageOf(split, 0, 2, 100)!;
    const second = pageOf(split, first.end, 100, 100)!;
    expect(first.text).toBe("ab");
    expect(second.text).toBe("\uFEFFcd");
  });

  it("is of an offset that starts a character, and refuses one that does not, or one past the end", () => {
    const all = bytes("a界b");
    expect(pageOf(all, 1, 100, 100)?.text).toBe("界b");
    for (const offset of [2, 3, -1, 1.5, 99, NaN]) expect(pageOf(all, offset, 100, 100), String(offset)).toBeNull();
    // the end is a place to start, and says nothing more
    expect(pageOf(all, all.length, 100, 100)).toEqual({ text: "", end: all.length, hasMore: false });
  });

  it("is the page of a text for the snapshot: the wire's own limit for text, and the room a snapshot has", () => {
    const resource = resourceOf("diff", "y".repeat(LIMITS.textBytes * 3));
    const page = textPage(resource, 0)!;
    expect(byteLength(page.text)).toBeLessThanOrEqual(LIMITS.textBytes);
    expect(page.hasMore).toBe(true);
    expect(textPage(resource, page.text.length)!.offset).toBe(page.text.length);
    expect(textPage(resource, 1.5)).toBeNull();
  });
});

describe("a resource", () => {
  it("is named by its pane and by the text it has, so a page of another text is never joined to it", () => {
    const a = resourceOf("diff", "one");
    expect(a.id).toMatch(/^diff:[0-9a-f]{8}$/);
    expect(resourceOf("diff", "one").id).toBe(a.id);
    expect(resourceOf("diff", "two").id).not.toBe(a.id);
    expect(resourceOf("tests", "one").id).toMatch(/^tests:/);
  });

  it("hides a key and mends a lone surrogate, which a Rust string could not hold", () => {
    const r = resourceOf("diff", `token ${KEY} and \ud800 broken`);
    expect(r.text).not.toContain(KEY);
    expect(r.text).not.toMatch(/[\ud800-\udfff]/);
    expect(clean(KEY)).not.toContain(KEY);
    expect(new TextDecoder().decode(r.bytes)).toBe(r.text);
  });
});

const file = (path: string, over: Partial<DiffFile> = {}): DiffFile => ({ path, kind: "update", lines: ["@@ -1 +1 @@", "-old", "+new"], added: 1, removed: 1, ...over });

describe("the Diff's words", () => {
  it("lists each file with its counts and its lines as the pane draws them, then what the list left out", () => {
    const text = diffText({ files: [file("src/a.ts"), file("src/b.ts", { from: "src/old.ts", lines: [" context"], added: 0, removed: 0 })], moreFiles: 3 });
    expect(text).toBe(["src/a.ts (+1 -1)\n@@ -1 +1 @@\n-old\n+new", "src/old.ts -> src/b.ts (+0 -0)\n context", t("lane.pane.diff.moreFiles", { n: 3 })].join("\n\n"));
  });

  it("says what a file with no lines, or with some left out, says in the timeline", () => {
    const text = diffText({ files: [file("img.png", { lines: [], note: "binary" }), file("big.ts", { more: 40 })], moreFiles: 0 });
    expect(text).toContain(`img.png (+1 -1)\n${t("diff.binary")}`);
    expect(text).toContain(t("diff.more", { n: 40 }));
  });

  it("hides a key typed into the code, line by line", () => {
    expect(diffText({ files: [file("a.ts", { lines: [`+const token = "${KEY}"`], added: 1, removed: 0 })], moreFiles: 0 })).not.toContain(KEY);
  });

  it("says it is reading, or could not read, and when nothing changed", () => {
    expect(diffText(null)).toBe(t("lane.pane.diff.reading"));
    expect(diffText(null, "failed")).toBe(t("lane.pane.diff.readFailed"));
    expect(diffText({ files: [], moreFiles: 0 })).toBe(t("lane.pane.diff.none"));
  });
});

const ok = (over: Partial<NonNullable<LaneTests["last"]>> = {}): LaneTests["last"] => ({ say: { key: "lane.pane.tests.at", vars: { time: "09:30" } }, tone: "ok", names: [], more: 0, at: 0, command: "pnpm test", ...over });

describe("the Tests' words", () => {
  const time = () => "09:30";
  it("says there are none, or what runs and what the last run said, with when and whether it is of older code", () => {
    expect(testsText({ running: [], last: null, stale: false })).toBe(t("lane.pane.tests.none"));
    const text = testsText({ running: ["pnpm test --watch"], last: ok({ names: ["adds up", "rounds"], more: 2, why: "lane.pane.why.exit" }), stale: true }, time);
    expect(text).toContain(`${t("lane.pane.tests.running")}\n$ pnpm test --watch`);
    expect(text).toContain("$ pnpm test");
    expect(text).toContain("  adds up\n  rounds");
    expect(text).toContain(`  ${t("lane.moreNames", { n: 2 })}`);
    expect(text).toContain(t("lane.pane.why.exit"));
    expect(text).toContain(t("lane.pane.tests.at", { time: "09:30" }));
    expect(text.endsWith(t("lane.pane.tests.stale"))).toBe(true);
    expect(testsText({ running: [], last: ok(), stale: false }, time)).not.toContain(t("lane.pane.tests.stale"));
  });

  it("puts the lines the runner said were wrong under their test, and the end of what the run printed last, after the stale line", () => {
    const last = ok({
      tone: "err",
      names: ["adds up", "rounds"],
      wrong: [{ name: "adds up", lines: ["expected 4 to equal 5", "  at total (cart.ts:12:3)"] }],
      output: "FAIL adds up\nexpected 4 to equal 5\n",
    });
    const text = testsText({ running: [], last, stale: true }, time);
    // a test the runner said nothing under keeps its bare name, and the lines are the runner's own, indented under their test
    expect(text).toContain("  adds up\n    expected 4 to equal 5\n      at total (cart.ts:12:3)\n  rounds\n");
    expect(text.endsWith(`${t("lane.pane.tests.output")}\nFAIL adds up\nexpected 4 to equal 5\n`)).toBe(true);
    expect(text.indexOf(t("lane.pane.tests.output"))).toBeGreaterThan(text.indexOf(t("lane.pane.tests.stale")));
    // a run that kept no output has no such block, and a pass has no wrong lines to show
    const bare = testsText({ running: [], last: ok({ names: ["adds up"] }), stale: false }, time);
    expect(bare).not.toContain(t("lane.pane.tests.output"));
    expect(bare).toContain("  adds up\n");
  });

  it("hides a key in the kept output once more, as it does every pane's text", () => {
    // the lane masks what it keeps (`keptOutput`), so this is a record some other code made: the resource still hides the key
    const text = testsText({ running: [], last: ok({ output: `token ${KEY}\n`, wrong: [] }), stale: false }, time);
    expect(resourceOf("tests", text).text).not.toContain(KEY);
    expect(resourceOf("tests", text).text).toContain(t("lane.pane.tests.output"));
  });
});

const run = (over: Partial<PreviewRun>): PreviewRun => ({ ...NOT_STARTED, ...over });
const record = (r: PreviewRun, over: Partial<PreviewRecord> = {}): PreviewRecord => ({ dir: "/work/lane", reading: false, project: null, plan: { argv: ["pnpm", "run", "dev"], label: "pnpm run dev" }, readWhy: null, run: r, openFailed: false, token: 1, ...over });

describe("the Preview's words and the address its page may be drawn at", () => {
  it("offers a frame address only while the run is going, and only one that is this computer's", () => {
    const going = previewPage(record(run({ phase: "running", url: "http://localhost:5173/", label: "pnpm run dev", id: 1 })), "/work/lane");
    expect(going.frame).toBe("http://localhost:5173/");
    expect(going.text).toBe(`${t("lane.preview.running", { url: "http://localhost:5173/" })}\n$ pnpm run dev`);
    // an address that is not this computer's is no page for a frame, whatever the run says
    expect(previewPage(record(run({ phase: "running", url: "https://example.com/", label: "x", id: 1 })), "/work/lane").frame).toBeNull();
    expect(previewPage(record(run({ phase: "running", url: "http://localhost:5173/x", label: "x", id: 1 })), "/work/lane").frame).toBeNull();
    for (const phase of ["idle", "starting", "quiet", "stopping", "stopped", "ended", "failed"] as const) {
      expect(previewPage(record(run({ phase, url: "http://localhost:5173/", label: "x", why: "bad_command" })), "/work/lane").frame, phase).toBeNull();
    }
  });

  it("says in words where each stage is, and tells the window where to start and stop", () => {
    const at = (r: Partial<PreviewRun>, over: Partial<PreviewRecord> = {}) => previewPage(record(run(r), over), "/work/lane").text;
    expect(at({})).toBe(`${t("lane.preview.where")}\n$ pnpm run dev\n${t("second.panePreviewStart")}`);
    expect(at({ phase: "starting", label: "pnpm run dev" })).toBe(`${t("lane.preview.starting")}\n$ pnpm run dev`);
    expect(at({ phase: "stopped" })).toBe(`${t("lane.preview.stopped")}\n$ pnpm run dev\n${t("second.panePreviewStart")}`);
    expect(at({ phase: "ended", code: 2, lines: ["boom"] })).toContain(`${t("lane.preview.ended", { code: 2 })}\n${t("lane.preview.lines")}\nboom`);
    expect(at({ phase: "ended", code: null })).toContain(t("lane.preview.endedSignal"));
    expect(at({ phase: "failed", why: "bad_command" })).toContain(t("lane.preview.failed", { why: t("lane.preview.why.bad_command") }));
    expect(at({}, { plan: { none: "no_script" } })).toBe(t("lane.preview.none.no_script"));
    expect(at({}, { plan: null, readWhy: "missing:pnpm" })).toBe(t("lane.preview.why.missing", { manager: "pnpm" }));
    expect(at({}, { plan: null })).toBe(t("lane.preview.reading"));
  });

  it("hides a key in a run's last lines, and a lane with no folder of its own has none", () => {
    expect(previewPage(record(run({ phase: "quiet", label: "pnpm run dev", lines: [`token ${KEY}`] })), "/work/lane").text).not.toContain(KEY);
    expect(resourceOf("preview", `token ${KEY}`).text).not.toContain(KEY);
    expect(previewPage(record(run({ phase: "running", url: "http://localhost:5173/", label: "x", id: 1 })), null)).toEqual({ text: t("lane.preview.only_lane"), frame: null });
  });
});

describe("the list of files, and the only way a window names one", () => {
  const paths = ["src/a.ts", "src/b.ts", "README.md"];
  it("is named by the paths in it, and an entry is an index into exactly this list", () => {
    const list = fileListOf(paths);
    expect(list.id).toMatch(/^files:[0-9a-f]{8}$/);
    expect(fileListOf(paths).id).toBe(list.id);
    expect(fileListOf([...paths, "src/c.ts"]).id).not.toBe(list.id);
    expect(entryId(list, 1)).toMatch(/^e:[0-9a-f]{8}\.1$/);
    expect(entryPath(list, entryId(list, 1))).toBe("src/b.ts");
    expect(entryPath(list, entryId(list, 0))).toBe("src/a.ts");
  });

  it("names nothing an older list, a later index or a path of the window's own would", () => {
    const list = fileListOf(paths);
    const older = fileListOf(["src/a.ts"]);
    expect(entryPath(list, entryId(older, 0))).toBeNull();
    expect(entryPath(list, entryId(list, 3))).toBeNull();
    for (const id of ["", "e:", "src/a.ts", "../../etc/passwd", "e:zzzzzzzz.0", `${entryId(list, 0)}0`, "e:00000000.-1", `e:${list.id.slice(6)}.01`, `e:${list.id.slice(6)}.1.0`, " e:00000000.0"]) {
      expect(entryPath(list, id), id).toBeNull();
    }
  });

  it("offers a path a label can carry, once, and counts what it could not offer", () => {
    const list = fileListOf(["a.ts", "a.ts", "two\nlines.ts", "tab\there.ts", "", "x".repeat(LIMITS.labelBytes + 1), "ok.ts", "\ud800.ts"]);
    expect(list.paths).toEqual(["a.ts", "ok.ts"]);
    expect(list.left).toBe(6);
  });

  it("pages by entries, with a bounded page and ids that name the same list", () => {
    const many = Array.from({ length: ENTRIES_PER_PAGE * 2 + 5 }, (_, i) => `src/f${i}.ts`);
    const list = fileListOf(many);
    const first = entryPage(list, 0)!;
    expect(first.entries).toHaveLength(ENTRIES_PER_PAGE);
    expect(first.hasMore).toBe(true);
    const last = entryPage(list, ENTRIES_PER_PAGE * 2)!;
    expect(last.entries).toHaveLength(5);
    expect(last.hasMore).toBe(false);
    expect(entryPath(list, last.entries[4].id)).toBe(many.at(-1));
    expect(entryPage(list, many.length + 1)).toBeNull();
    expect(entryPage(list, -1)).toBeNull();
    expect(entryPage(fileListOf([]), 0)).toEqual({ entries: [], offset: 0, hasMore: false });
  });
});
