// The pane beside a lane in its own window, as markup (item 163h), in all four languages. There is no document in this node test, so each
// state is drawn to a string; what a person does in it is paneActions.test.ts, and the real browser is e2e/lane-pane-window.spec.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { designFrameName } from "../code/designPick";
import { PANE_HINT_KEY } from "../code/paneHint";
import { FRAME_SANDBOX } from "../code/previewFrame";
import { DICT, LANGS, setLang, type Lang } from "../i18n";
import { PaneView } from "./PaneView";
import type { OpenFile, PageState, PaneActions, PaneState } from "./paneActions";

const page = (over: Partial<PageState> = {}): PageState => ({ pane: "diff", resourceId: "diff:1", text: "src/a.ts (+1 -1)\n@@ -1 +1 @@\n-old\n+new", hasMore: false, next: 0, entries: [], frame: null, ...over });
const file = (over: Partial<OpenFile> = {}): OpenFile => ({ bufferId: "b:1", path: "src/a.ts", text: "export const a = 1;\n", editable: true, partial: false, cut: false, editing: false, state: "clean", conflict: null, error: null, tooLarge: false, unsent: false, busy: false, discarding: false, ...over });
const state = (over: Partial<PaneState> = {}): PaneState => ({ chip: "diff", asking: false, page: page(), file: null, note: null, ...over });
const stub = (s: PaneState): PaneActions => ({
  getState: () => s,
  subscribe: () => () => {},
  choose: async () => ({ kind: "unavailable" }),
  more: async () => ({ kind: "unavailable" }),
  open: async () => ({ kind: "unavailable" }),
  back: async () => ({ kind: "unavailable" }),
  startEdit() {},
  change() {},
  save: async () => ({ kind: "unavailable" }),
  keepEditing() {},
  loadDisk: async () => ({ kind: "unavailable" }),
  closeEdit() {},
  keepDraft() {},
  discard: async () => ({ kind: "unavailable" }),
  flush: async () => true,
  dispose() {},
});
const draw = (s: PaneState) => renderToStaticMarkup(<PaneView pane={stub(s)} scope="lane-1" onNote={() => true} />);
const escaped = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

afterEach(() => {
  setLang("en");
  delete (globalThis as { window?: unknown }).window;
});

describe("the chips", () => {
  it("are the four panes, with the one that is shown pressed, in each language's own words", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const markup = draw(state({ chip: "tests", page: page({ pane: "tests", text: "no tests" }) }));
      for (const view of ["diff", "preview", "tests", "files"] as const) {
        expect(markup, `${lang} ${view}`).toContain(`data-testid="second-chip-${view}"`);
        expect(markup, `${lang} ${view}`).toContain(escaped(DICT[lang][`lane.pane.${view}` as const]));
      }
      expect(markup.match(/aria-pressed="true"/g), lang).toHaveLength(1);
      expect(markup).toMatch(/aria-pressed="true"[^>]*data-testid="second-chip-tests"/);
    }
  });
});

// item 251b: the design canvas's Code board ends on a line under the chips that says what the owner's view is and where to change it. The
// window draws the line and no link, since it holds no store to open Settings with; the main window's pane has both (LanePane.test.tsx).
// Since item 358 the line has a close, which both windows draw and which keeps the line closed on this Mac (code/paneHint.ts).
describe("the board's last line under the chips", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is drawn once, between the chips and the page, in each language's own words, with a close and no link in it", () => {
    for (const lang of LANGS) {
      setLang(lang);
      const markup = draw(state());
      expect(markup.match(/data-testid="second-pane-hint"/g), lang).toHaveLength(1);
      // the mark (`data-pane-hint`) is how a close heard from the main window finds out that the focus is on this line (code/paneHint.ts)
      expect(markup, lang).toContain('data-testid="second-pane-hint" data-pane-hint=""');
      expect(markup, lang).toContain(`<span class="second-pane-hint-t">${escaped(DICT[lang]["lane.pane.viewHint"])}</span>`);
      expect(markup.indexOf('data-testid="second-chip-files"'), lang).toBeLessThan(markup.indexOf('data-testid="second-pane-hint"'));
      expect(markup.indexOf('data-testid="second-pane-hint"'), lang).toBeLessThan(markup.indexOf('data-testid="second-view-diff"'));
      // the link's words are the main window's: this window has no way to open Settings, so it does not offer one
      expect(markup, lang).not.toContain(escaped(DICT[lang]["lane.pane.viewLink"]));
      // the one button in the line is its close, named in the language's own words
      const line = markup.slice(markup.indexOf('data-testid="second-pane-hint"'), markup.indexOf('data-testid="second-view-diff"'));
      expect(line.match(/<button /g), lang).toHaveLength(1);
      expect(line, lang).toContain(`aria-label="${escaped(DICT[lang]["lane.pane.viewClose"])}"`);
      expect(line, lang).toContain('data-testid="second-pane-hint-close"');
      if (lang !== "en") {
        expect(DICT[lang]["lane.pane.viewHint"], lang).not.toBe(DICT.en["lane.pane.viewHint"]);
        expect(DICT[lang]["lane.pane.viewClose"], lang).not.toBe(DICT.en["lane.pane.viewClose"]);
      }
    }
  });

  it("is there for every chip, as the chips are", () => {
    for (const chip of ["diff", "preview", "tests", "files"] as const) expect(draw(state({ chip, page: null })), chip).toContain('data-testid="second-pane-hint"');
  });

  it("is not drawn once the person closed it on this Mac, in either window, and the chips and the page are as they were", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => (key === PANE_HINT_KEY ? "1" : null) });
    for (const chip of ["diff", "preview", "tests", "files"] as const) {
      const markup = draw(state({ chip, page: null }));
      expect(markup, chip).not.toContain("second-pane-hint");
      for (const view of ["diff", "preview", "tests", "files"] as const) expect(markup, `${chip} ${view}`).toContain(`data-testid="second-chip-${view}"`);
      expect(markup, chip).toContain(`data-testid="second-view-${chip}"`);
    }
  });

  it("is drawn when storage holds anything else, or cannot be read", () => {
    for (const stored of ["0", "", "true", "yes", null]) {
      vi.stubGlobal("localStorage", { getItem: () => stored });
      expect(draw(state()), String(stored)).toContain('data-testid="second-pane-hint"');
    }
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(draw(state())).toContain('data-testid="second-pane-hint"');
  });
});

describe("what main published is drawn as text, never as markup", () => {
  const hostile = '<img src=x onerror="window.__pwned=1"> & <script>alert(1)</script>';
  it("holds for a diff, a file's words, a path in the list, an error and a conflict token", () => {
    const diff = draw(state({ page: page({ text: `+${hostile}\n-${hostile}` }) }));
    const list = draw(state({ chip: "files", page: page({ pane: "files", text: hostile, entries: [{ id: "e:1.0", label: hostile }] }) }));
    const open = draw(state({ chip: "files", page: null, file: file({ text: hostile, path: hostile, editing: true, conflict: hostile }) }));
    for (const markup of [diff, list, open]) {
      expect(markup).not.toContain("<img");
      expect(markup).not.toContain("<script");
      expect(markup).toContain(escaped(hostile));
    }
  });

  it("marks the lines of a diff by their first character, once each", () => {
    const markup = draw(state());
    expect(markup).toContain('class="pd-hunk">@@ -1 +1 @@');
    expect(markup).toContain('class="pd-del">-old');
    expect(markup).toContain('class="pd-add">+new');
  });
});

describe("the pane's pages", () => {
  it("offers Show more only where main says there is more, and says it is asking while it asks", () => {
    expect(draw(state())).not.toContain("second-pane-more");
    expect(draw(state({ page: page({ hasMore: true }) }))).toContain('data-testid="second-pane-more"');
    expect(draw(state({ asking: true }))).toContain('data-testid="second-pane-asking"');
    expect(draw(state())).not.toContain("second-pane-asking");
    expect(draw(state({ note: "not_read" }))).toContain('data-testid="second-pane-notread"');
  });

  it("lists the files as buttons, each a label main gave, with the status lines above", () => {
    const markup = draw(state({ chip: "files", page: page({ pane: "files", text: "Reading files…", entries: [{ id: "e:1.0", label: "README.md" }, { id: "e:1.1", label: "src/a.ts" }] }) }));
    expect(markup.match(/data-testid="second-file"/g)).toHaveLength(2);
    expect(markup).toContain("README.md");
    expect(markup).toContain('data-testid="second-files-status"');
  });
});

describe("the preview's frame is the main window's component, with its sandbox, name and address", () => {
  const src = "http://localhost:5173/";
  const preview = (frame: string | null) => state({ chip: "preview", page: page({ pane: "preview", text: "Running", frame }) });

  it("is drawn for an address that passes the frame rules, with the sandbox, the name and the referrer rule it has in the main window", () => {
    (globalThis as { window?: unknown }).window = { location: { origin: "tauri://localhost" } };
    const markup = draw(preview(src));
    expect(markup).toContain(`sandbox="${FRAME_SANDBOX}"`);
    expect(markup).toContain(`src="${src}"`);
    expect(markup).toContain(`name="${escaped(designFrameName(src, "tauri://localhost"))}"`);
    expect(markup).toContain('referrerPolicy="no-referrer"');
    // no allow-top-navigation, pop-ups, modals or downloads: the page cannot move the window or open another
    for (const token of ["allow-top-navigation", "allow-popups", "allow-modals", "allow-downloads"]) expect(markup).not.toContain(token);
    expect(markup.match(/<iframe /g)).toHaveLength(1);
  });

  it("is not drawn for an address that is not this computer's, one at another host, or the window's own, and says why", () => {
    (globalThis as { window?: unknown }).window = { location: { origin: "http://localhost:5173" } };
    for (const [address, why] of [["https://example.com/", "not_loopback"], ["http://127.0.0.1:5173/", "unnamed"], [src, "own"]] as const) {
      const markup = draw(preview(address));
      expect(markup, address).not.toContain("<iframe");
      expect(markup, address).toContain(`data-why="${why}"`);
    }
  });

  it("has no Design panel to press until there is a frame, and draws none for a page that has none", () => {
    (globalThis as { window?: unknown }).window = { location: { origin: "tauri://localhost" } };
    expect(draw(preview(null))).not.toContain("second-preview-reload");
    expect(draw(preview(src))).toContain('data-testid="lane-design-toggle"');
  });
});

describe("a file", () => {
  const open = (f: Partial<OpenFile>) => draw(state({ chip: "files", page: null, file: file(f) }));

  it("is read as text with Edit when main says it can be edited, and with the reason it cannot be when it cannot", () => {
    expect(open({})).toContain('data-testid="second-file-edit"');
    expect(open({})).toContain('data-testid="second-file-text"');
    expect(open({ editable: false })).not.toContain("second-file-edit");
    expect(open({ editable: false })).toContain(escaped(DICT.en["files.notEditable"]));
    expect(open({ partial: true, editable: false })).toContain('data-testid="second-file-cut"');
    expect(open({ cut: true, editable: false })).toContain(escaped(DICT.en["files.fileCut"]));
  });

  it("is a field with Save and Close while it is edited, the words in it, and what main says of the buffer", () => {
    const markup = open({ editing: true, text: "typed", unsent: true });
    expect(markup).toContain('data-testid="second-file-input"');
    expect(markup).toContain(">typed</textarea>");
    expect(markup).toContain('data-testid="second-file-save"');
    expect(markup).toContain(escaped(DICT.en["files.unsaved"]));
    expect(open({ editing: true, state: "saved" })).toContain(escaped(DICT.en["files.saved"]));
    expect(open({ editing: true, busy: true })).toContain(escaped(DICT.en["files.saving"]));
    expect(open({ editing: true, busy: true })).toMatch(/<button[^>]*disabled=""[^>]*data-testid="second-file-save"/);
  });

  it("shows a conflict with exactly three choices, Keep editing, Load from disk and Overwrite, and none without one", () => {
    const markup = open({ editing: true, state: "dirty", conflict: "a".repeat(64) });
    expect(markup).toContain('data-testid="second-file-conflict"');
    for (const id of ["keep", "load", "overwrite"]) expect(markup).toContain(`data-testid="second-file-${id}"`);
    expect(markup.match(/<button/g)!.length).toBe(open({ editing: true, state: "dirty" }).match(/<button/g)!.length + 3);
    expect(open({ editing: true })).not.toContain("second-file-conflict");
  });

  it("holds the chips and Back while a save goes, so the pane stays on the file until main has finished", () => {
    const idle = open({ editing: true });
    const going = open({ editing: true, busy: true });
    expect(idle).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="second-chip-/);
    for (const id of ["second-chip-diff", "second-chip-files", "second-file-back"]) expect(going).toMatch(new RegExp(`<button[^>]*disabled=""[^>]*data-testid="${id}"`));
  });

  it("asks before it throws words away, and says why a file could not be written in the editor's own words", () => {
    expect(open({ editing: true, discarding: true })).toContain('data-testid="second-file-discard"');
    expect(open({ editing: true })).not.toContain("second-file-discard");
    const words: Record<string, string> = { too_large: "files.editTooLarge", path_refused: "files.writeRefused", not_a_lane: "files.writeRefused", already_exists: "files.exists", untracked: "files.untracked", not_editable: "files.notEditable", write_unsupported: "files.writeUnsupported", unwritten: "files.writeFailed" };
    for (const [code, key] of Object.entries(words)) {
      expect(open({ error: code as never }), code).toContain(escaped(DICT.en[key as keyof typeof DICT.en]));
    }
    expect(open({ editing: true, tooLarge: true })).toContain('data-testid="second-file-toolarge"');
  });

  it("reads in every language with that language's own words, for the editor and for the conflict", () => {
    for (const lang of LANGS as readonly Lang[]) {
      setLang(lang);
      const markup = open({ editing: true, conflict: "a".repeat(64), state: "dirty" });
      for (const key of ["files.conflict", "files.keepEditing", "files.loadDisk", "files.overwrite", "files.save", "files.closeEdit"] as const) {
        expect(markup, `${lang} ${key}`).toContain(escaped(DICT[lang][key]));
      }
    }
  });
});
