// Main's side of the pane beside a lane in the lane's own window (item 163h, docs/second-window.md "The pane in the window"). It reads what
// the pane shows for ONE lane, the one the window was given, and carries out what the window asks of the pane's files. It is the lane's own
// pane read and written through the paths the main window's pane uses, with the lane named once, here, and never taken from the chat in
// view, the selected bot or a path the window sent:
//
//   - the lane's folder, chat and chip come from `PanePort`, which is built from the lane's id (owner.ts);
//   - a window names a file only by an id this module issued with a list it published (`entryPath`), and an edit buffer only by one it
//     issued for that file, so a window cannot read or write a file main did not list, nor one of another lane;
//   - the edit buffers (the unsaved words, the base they were made from, a save conflict) are main's (code/editBuffers.ts), the very ones
//     the main window's editor shows. The window sends its keystrokes here and sees the buffer's state; it holds nothing a return to main
//     could lose, and a save is one operation that the shell's mailbox runs once.
//
// Nothing here decides an ask, sends a message or starts a process. A read is a request to look: it moves the window's cursor and the
// page follows in a later snapshot (reading the folder or a file takes the shell's time, and the mailbox runs one operation at a time, so
// no operation waits for a read). A write (an edit, a save, a load from disk) is judged against the buffer as main holds it right now.
import { MAX_EDIT_BYTES, type FileEditorFlow } from "../code/fileEdit";
import type { FileView } from "../code/fileRead";
import type { FilesState } from "../code/fileStore";
import type { LaneTests } from "../code/lane";
import { folderReader, type LaneFolder } from "../code/laneFolder";
import { isLive } from "../code/previewRun";
import type { PreviewRecord } from "../code/previewStore";
import { t } from "../i18n";
import type { DiffFile } from "../lib/protocol";
import {
  clean,
  diffText,
  entryPage,
  entryPath,
  fileListOf,
  FILE_CHUNK_JSON,
  pageOf,
  previewPage,
  resourceOf,
  testsText,
  textPage,
  type FileList,
  type Resource,
} from "./panePages";
import { byteLength, LIMITS, type Action, type FileError, type FileState, type Pane, type Refusal, type Side } from "./protocol";

/** What main lends the pane of one lane. Built for one lane: every method is of that lane's folder and chat, which the lane's id named. */
export interface PanePort {
  /** The lane's own folder, null when it works in the developer's own folder, and undefined when it is not a lane that runs as a chat. */
  folder(): string | null | undefined;
  /** The chip main keeps for the lane, which is where the window's pane starts. */
  chip(): Pane;
  /** What the chat's events say changed: the files, and the text that moves when they may have (laneFolder.ts `changeMark`). */
  events(): { readonly mark: string; files(): DiffFile[] };
  /** The shell's read of the lane's folder (`lane_diff`); null where it cannot be read. */
  readFolder(): Promise<LaneFolder | null>;
  tests(): LaneTests;
  preview(): PreviewRecord;
  /** Reads the folder's project to choose the preview's command, as the Preview view does when it is looked at and nothing runs. */
  readPreview(): void;
  files(): FilesState;
  loadFiles(): Promise<void>;
  /** Reads a file of the lane's folder into the file store (`showFile`). `path` is one this lane listed. */
  showFile(path: string): Promise<void>;
  /** The edit buffer of `file` in the lane's folder: the one held, with what is unsaved in it, or a new one. */
  buffer(file: FileView): FileEditorFlow;
  /** Whether this host can write a file at all. */
  canSave(): boolean;
  /** This display is done with `flow`, the buffer it was given for `path` (item 163o): the buffer is let go of when it holds nothing to keep, and
   *  kept when it is being edited or saved (`releaseBuffer`), so an unsaved edit is never lost to a window that closed. A port that does not
   *  say has no buffers to let go of. */
  release?(path: string, flow: FileEditorFlow): void;
  /** The pane's owner has ended: the lane is main's again (item 163p). What the window left for main to show, a file it opened, is shown now and
   *  not when it was opened, since main's pane is not the window's to open while the lane is away. A port that does not say leaves nothing. */
  end?(): void;
  /** `wake` is called when anything the pane shows may have changed; returns how to stop. */
  subscribe(wake: () => void): () => void;
}

/** What became of a request: done, refused with no effect, or an outcome nobody can know. */
export type Verdict = { readonly kind: "done" } | { readonly kind: "refused"; readonly reason: Refusal } | { readonly kind: "unknown" };
const DONE: Verdict = Object.freeze({ kind: "done" });
const no = (reason: Refusal): Verdict => ({ kind: "refused", reason });

export interface PaneOwner {
  /** What the window shows beside the lane now; undefined when there is nothing to show. */
  side(): Side | undefined;
  /** Moves whenever what `side` says may have changed, so a caller can tell that it need not ask. */
  revision(): number;
  /** Carries out a pane request. Null for an action that is not the pane's. */
  run(action: Action): Promise<Verdict> | Verdict | null;
  subscribe(wake: () => void): () => void;
  /** Lets go of every listener and read. An edit buffer stays in main, with what is unsaved in it. */
  stop(): void;
}

/** The codes the editor has words for (files.edit*, files.write*); any other word from the shell is the general one. */
const FILE_ERRORS: ReadonlySet<string> = new Set<FileError>(["too_large", "path_refused", "not_a_lane", "already_exists", "untracked", "not_editable", "write_unsupported", "unwritten"]);
const fileError = (code: string | null): FileError | null => (code === null ? null : FILE_ERRORS.has(code) ? (code as FileError) : "unwritten");

const encoder = new TextEncoder();
/** The id main gives a list of files (`files:` and eight hex digits of the paths listed, panePages.ts `fileListOf`). */
const LIST_ID = /^files:[0-9a-f]{8}$/;

interface Buffer {
  readonly id: string;
  readonly path: string;
  readonly flow: FileEditorFlow;
  /** Counts what moved the buffer's base (a save, a load from disk, a conflict): not the window's own typing. */
  version: number;
  /** The file as the file store last gave it to the buffer, so `accept` is called once for each. */
  accepted: FileView;
  /** What the buffer's words were last made into for the wire, and the bytes a chunk is cut from. */
  wire: { raw: string; own: boolean; shown: string; encoded: Uint8Array } | null;
  off(): void;
}

interface Cursor {
  pane: Pane;
  /** The resource the text page was of when it was asked for. */
  resource: string | null;
  /** Bytes of the text for the Diff, Tests and Preview, entries for the file list. */
  offset: number;
  /** The path of the file open in the window, when one is. */
  file: string | null;
}

export function createPaneOwner(port: PanePort): PaneOwner {
  let stopped = false;
  let revision = 0;
  const wakes = new Set<() => void>();
  const bump = () => {
    revision += 1;
    for (const wake of [...wakes]) wake();
  };

  let cursor: Cursor = { pane: port.chip(), resource: null, offset: 0, file: null };

  // ---- the Diff: the folder, read by the rule the pane reads it by (laneFolder.ts folderReader) -------------------------------
  const feed: { got: LaneFolder | null; failed: boolean; reader: ReturnType<typeof folderReader> | null } = { got: null, failed: false, reader: null };
  function wantFolder(on: boolean) {
    if (!on) {
      feed.reader?.stop();
      feed.reader = null;
      return;
    }
    if (feed.reader) return;
    feed.reader = folderReader(
      () => port.readFolder(),
      (got) => {
        feed.got = got;
        feed.failed = false;
        bump();
      },
      {
        fail: () => {
          feed.failed = true;
          bump();
        },
      },
    );
    feed.reader.poke();
  }

  // ---- what each resource says, kept while what it is made from is the same ------------------------------------------------------
  let diffMemo: { key: unknown[]; resource: Resource } | null = null;
  function diffResource(): Resource {
    const dir = port.folder();
    const events = port.events();
    const key = [feed.got, feed.failed, dir === null, events.mark];
    if (diffMemo && diffMemo.key.every((k, i) => k === key[i])) return diffMemo.resource;
    // the folder where the shell read it, else what the chat's events say, as the pane draws it
    const files = feed.got ? feed.got.files : events.files();
    const folder = feed.got ?? (files.length > 0 || dir === null ? { files, moreFiles: 0 } : null);
    const resource = resourceOf("diff", diffText(folder, feed.failed ? "failed" : "reading"));
    diffMemo = { key, resource };
    return resource;
  }
  let previewMemo: { record: PreviewRecord; dir: string | null; resource: Resource; frame: string | null } | null = null;
  function previewResource(): { resource: Resource; frame: string | null } {
    const record = port.preview();
    const dir = port.folder() ?? null;
    if (previewMemo && previewMemo.record === record && previewMemo.dir === dir) return previewMemo;
    const page = previewPage(record, dir);
    previewMemo = { record, dir, resource: resourceOf("preview", page.text), frame: page.frame };
    return previewMemo;
  }
  const testsResource = (): Resource => resourceOf("tests", testsText(port.tests()));
  let listMemo: { source: unknown; list: FileList } | null = null;
  function fileList(state: FilesState): FileList {
    if (listMemo && listMemo.source === state.files) return listMemo.list;
    listMemo = { source: state.files, list: fileListOf(state.files?.paths ?? []) };
    return listMemo.list;
  }

  // ---- the edit buffers, by the id this module issued ------------------------------------------------------------------------------
  const buffers = new Map<string, Buffer>();
  const byPath = new Map<string, Buffer>();
  let issued = 0;
  // set while the window's own words are being put in a buffer, so that they do not count as something that moved its base
  let applying = false;
  function bufferFor(file: FileView): Buffer {
    let b = byPath.get(file.path);
    if (!b) {
      const flow = port.buffer(file);
      // A buffer held from before (this lane's file was open in an editor earlier, here or in the main window) is brought up to the file as
      // it is now, as the main window's editor does when it opens one. One being edited keeps its words. One that is only open, with nothing
      // changed and no conflict, is closed first, since an editor that is open takes no new words from the file.
      const held = flow.get();
      if (held.editing && !held.busy && held.text === held.baseline && !held.conflict) flow.close();
      flow.accept(file);
      const made: Buffer = {
        id: `b:${++issued}`,
        path: file.path,
        flow,
        version: 1,
        accepted: file,
        wire: null,
        off: flow.subscribe(() => {
          if (!applying) made.version += 1;
          bump();
        }),
      };
      b = made;
      buffers.set(b.id, b);
      byPath.set(b.path, b);
      return b;
    }
    // a file read again is given to a buffer that is not being edited, as the main window's editor does; one being edited keeps its words
    if (b.accepted !== file) {
      b.accepted = file;
      b.flow.accept(file);
    }
    return b;
  }
  /** The file's words may be edited from the window only when main is sure they are the file's own: it read the whole of it and none of it
   *  was masked (`readFile` gives a hash only then), and the host can write. An edit that is going on goes on while the buffer knows the hash
   *  to save against, which a save of words that look like a key keeps though the file's masked view loses its own. A file that is not
   *  is read only. */
  const editable = (b: Buffer): boolean => {
    const s = b.flow.get();
    return port.canSave() && !s.file.cut && (s.editing ? s.hash !== "" : !!s.file.hash);
  };

  /** The buffer's words as the page carries them, and their bytes. An editable buffer's words are the person's own, typed or read from a
   *  file nothing was hidden in, so they go as they are: masking them would put the mask in the editor and, saved, in the file. A read only
   *  file's words are made safe for the wire (a key hidden, a lone surrogate mended). */
  function wireOf(b: Buffer): NonNullable<Buffer["wire"]> {
    const raw = b.flow.get().text;
    const own = editable(b);
    if (!b.wire || b.wire.raw !== raw || b.wire.own !== own) {
      const shown = own ? raw : clean(raw);
      b.wire = { raw, own, shown, encoded: encoder.encode(shown) };
    }
    return b.wire;
  }

  /** The first page of the buffer's words when it is the whole of them, and null when the buffer is longer than one page of the wire. The
   *  window edits only what it was shown whole: an edit made over a head would write the file back without its tail. */
  function wholePage(b: Buffer): { text: string; end: number } | null {
    const bytes = wireOf(b).encoded;
    const page = pageOf(bytes, 0, LIMITS.fileChunkBytes, FILE_CHUNK_JSON);
    return page && page.end === bytes.length ? page : null;
  }

  function filePage(path: string, state: FilesState): Side | null {
    if (state.selected !== path || !state.file || state.file.path !== path) return null;
    const file = state.file;
    if (file.kind !== "text" && file.kind !== "markdown") return null;
    const b = bufferFor(file);
    const s = b.flow.get();
    const bytes = wireOf(b).encoded;
    // A file goes to the window in one piece (the window edits what it has whole, and nothing else): one that is longer than a chunk of the
    // wire, or than the room a snapshot has for it, is shown from its beginning and is read only there.
    const page = pageOf(bytes, 0, LIMITS.fileChunkBytes, FILE_CHUNK_JSON);
    if (!page) return null;
    const whole = page.end === bytes.length;
    const can = whole && editable(b);
    const dirty = s.text !== s.baseline;
    const fileState: FileState = s.busy ? "busy" : dirty ? "dirty" : s.saved ? "saved" : "clean";
    return {
      kind: "file",
      bufferId: b.id,
      bufferVersion: b.version,
      offset: 0,
      totalBytes: bytes.length,
      text: page.text,
      path: s.file.path,
      editable: can,
      cut: s.file.cut,
      state: fileState,
      conflict: s.conflict,
      error: fileError(s.error),
    };
  }

  function listPage(state: FilesState, notice: string | null): Side {
    const dir = port.folder();
    const list = fileList(state);
    const wanted = cursor.pane === "files" ? cursor.offset : 0;
    const page = entryPage(list, wanted) ?? entryPage(list, 0)!;
    const lines: string[] = [];
    if (dir === null) lines.push(t("files.unavailable"));
    else {
      if (notice) lines.push(notice);
      if (state.reading) lines.push(t("files.loading"));
      if (state.failed) lines.push(t("files.unavailable"));
      if (state.fileFailed) lines.push(t("files.readFailed"));
      if (state.files?.cut) lines.push(t("files.listCut"));
      if (state.files && list.paths.length === 0) lines.push(t("files.empty"));
    }
    return { kind: "pane", pane: "files", resourceId: list.id, offset: page.offset, hasMore: page.hasMore, text: clean(lines.join("\n")), frame: null, entries: page.entries };
  }

  function side(): Side | undefined {
    if (stopped) return undefined;
    const dir = port.folder();
    if (dir === undefined) return undefined;
    switch (cursor.pane) {
      case "diff":
      case "tests":
      case "preview": {
        const pane = cursor.pane;
        const made = pane === "diff" ? { resource: diffResource(), frame: null } : pane === "tests" ? { resource: testsResource(), frame: null } : previewResource();
        // an offset into a text that has since changed starts the new one at its top, so a page never joins another text's
        const offset = cursor.resource === made.resource.id ? cursor.offset : 0;
        const page = textPage(made.resource, offset) ?? textPage(made.resource, 0);
        if (!page) return undefined;
        return { kind: "pane", pane, resourceId: made.resource.id, offset: page.offset, hasMore: page.hasMore, text: page.text, frame: made.frame, entries: [] };
      }
      case "files": {
        const state = port.files();
        if (cursor.file !== null && dir !== null) {
          const open = filePage(cursor.file, state);
          if (open) return open;
          // a file that is a picture or not text has no page of text: the list says so, and a file still being read leaves the list as it is
          const read = state.selected === cursor.file && state.file?.path === cursor.file;
          if (read) return listPage(state, `${cursor.file}\n${t("files.binary")}`);
        }
        return listPage(state, null);
      }
    }
  }

  // ---- the stores the pane reads, watched while this owner lives ---------------------------------------------------------------
  // The stores tell of every change in the app, and most are of other chats. What the pane looks at is read again only when what the
  // cursor is on may have moved, so a wake is not a projection for a change that is none of this lane's.
  let lastLive = isLive(port.preview().run);
  let lastMark = port.events().mark;
  const signature = (): unknown[] => {
    switch (cursor.pane) {
      case "diff":
        return [lastMark];
      case "tests":
        return [testsResource().id];
      case "preview":
        return [port.preview(), port.folder()];
      case "files":
        return [port.files(), port.folder()];
    }
  };
  let seen = signature();
  const offPort = port.subscribe(() => {
    if (stopped) return;
    const dir = port.folder();
    const mark = port.events().mark;
    if (mark !== lastMark) {
      lastMark = mark;
      // the chat's events say a file may have changed: the folder and the list are read again, by the same rule as the pane's
      feed.reader?.poke();
      if (cursor.pane === "files" && dir) void port.loadFiles();
    }
    // the Preview reads the folder when it is looked at and nothing runs, and again when a run ends
    const live = isLive(port.preview().run);
    if (cursor.pane === "preview" && dir && lastLive && !live) port.readPreview();
    lastLive = live;
    const now = signature();
    if (now.length === seen.length && now.every((x, i) => x === seen[i])) return;
    seen = now;
    bump();
  });

  /** What the cursor needs read, started when it moves there. */
  function look() {
    seen = signature();
    const dir = port.folder();
    wantFolder(cursor.pane === "diff" && !!dir);
    if (!dir) return;
    if (cursor.pane === "files") {
      const state = port.files();
      if (!state.files && !state.reading) void port.loadFiles();
    }
    if (cursor.pane === "preview" && !isLive(port.preview().run)) port.readPreview();
  }
  look();

  // ---- the window's requests -----------------------------------------------------------------------------------------------------

  function readText(a: Extract<Action, { kind: "pane-read" }>): Verdict {
    const current = a.pane === "diff" ? diffResource() : a.pane === "tests" ? testsResource() : previewResource().resource;
    // the bare name starts the pane at its top; an id continues a text, and only the text it names
    if (a.resourceId === a.pane) {
      if (a.offset !== 0) return no("malformed");
    } else if (a.resourceId !== current.id) return no("stale_sequence");
    if (!textPage(current, a.offset)) return no("malformed");
    cursor = { pane: a.pane, resource: current.id, offset: a.offset, file: null };
    look();
    bump();
    return DONE;
  }

  function readFiles(a: Extract<Action, { kind: "pane-read" }>): Verdict {
    const state = port.files();
    const list = fileList(state);
    const id = a.resourceId;
    if (id === "files" || id === list.id) {
      if (!Number.isSafeInteger(a.offset) || a.offset > list.paths.length) return no("malformed");
      cursor = { pane: "files", resource: list.id, offset: a.offset, file: null };
      look();
      bump();
      return DONE;
    }
    if (id.startsWith("e:")) {
      // the only way a window's words become a path: an entry of the list main published, and only of the list it still holds
      const path = port.folder() ? entryPath(list, id) : null;
      if (!path) return no("stale_sequence");
      if (a.offset !== 0) return no("malformed");
      cursor = { pane: "files", resource: list.id, offset: cursor.pane === "files" ? cursor.offset : 0, file: path };
      void port.showFile(path);
      bump();
      return DONE;
    }
    // The id of a list main has since replaced (the files changed under it): the window read it before the new one reached it, and reads again,
    // as it does for the id of a text (item 163o). Any other id names nothing main ever issued.
    if (LIST_ID.test(id)) return no("stale_sequence");
    return no("not_available");
  }

  function edit(a: Extract<Action, { kind: "file-edit" }>): Verdict {
    const b = buffers.get(a.bufferId);
    if (!b) return no("not_available");
    // the base the window edited from is not the buffer's now (a save, a load from disk): it reads again, and the words it holds are its own
    if (a.bufferVersion !== b.version) return no("stale_sequence");
    if (!editable(b) || !wholePage(b)) return no("not_available");
    if (a.totalBytes > MAX_EDIT_BYTES) return no("too_large");
    // The window sends the words in one piece, which is the whole buffer: a chunk that is only part of it is no edit, and nothing is put in
    // the buffer from it.
    if (a.offset !== 0 || a.totalBytes !== byteLength(a.text)) return no("malformed");
    const flow = b.flow;
    // a buffer being saved or read is not changed under that: the window says it again once it is done
    if (flow.get().busy) return no("not_available");
    applying = true;
    try {
      if (!flow.get().editing) flow.begin();
      flow.change(a.text);
    } finally {
      applying = false;
    }
    return flow.get().text === a.text ? DONE : no("not_available");
  }

  async function save(a: Extract<Action, { kind: "file-save" }>): Promise<Verdict> {
    const b = buffers.get(a.bufferId);
    if (!b) return no("not_available");
    if (a.bufferVersion !== b.version) return no("stale_sequence");
    const before = b.flow.get();
    // nothing to save from a buffer that is not being edited or is busy, and an overwrite only of a conflict the buffer holds
    if (!editable(b) || !wholePage(b) || !before.editing || before.busy) return no("not_available");
    if (a.conflict === "overwrite" && !before.conflict) return no("not_available");
    await b.flow.save(a.conflict === "overwrite");
    // saved, or the file on disk had moved on and the conflict is held in the buffer: either way the request ran to its end and the buffer says
    // which. A write that failed says why in the buffer's error and wrote nothing; it is not made again from here.
    return b.flow.get().error ? no("not_available") : DONE;
  }

  /** Load from disk: the file on disk replaces the buffer's words. Main's own check comes first, as its editor's banner makes it (item 163o):
   *  words that are not saved are dropped only where the buffer holds a conflict, which is the state the person is offered this choice in.
   *  Anywhere else the window's prompt would be the only guard, and a stray or an older request would throw an edit away; throwing words
   *  away on purpose is `file-discard`. A buffer with nothing unsaved loses nothing, and is read again. */
  async function reload(a: Extract<Action, { kind: "file-reload" }>): Promise<Verdict> {
    const b = buffers.get(a.bufferId);
    if (!b) return no("not_available");
    if (a.bufferVersion !== b.version) return no("stale_sequence");
    const s = b.flow.get();
    if (s.busy) return no("not_available");
    if (s.text !== s.baseline && !s.conflict) return no("not_available");
    await b.flow.loadDisk();
    return b.flow.get().error ? no("not_available") : DONE;
  }

  /** Close: the editor of a buffer with nothing unsaved is closed, as the main editor's Close does (item 163o), so the buffer is not left open
   *  in main for a window that closed it. Unsaved words are not dropped by it: the person keeps them or says `file-discard`. */
  function close(a: Extract<Action, { kind: "file-close" }>): Verdict {
    const b = buffers.get(a.bufferId);
    if (!b) return no("not_available");
    if (a.bufferVersion !== b.version) return no("stale_sequence");
    const s = b.flow.get();
    if (s.busy || s.text !== s.baseline) return no("not_available");
    b.flow.close();
    return b.flow.get().editing ? no("not_available") : DONE;
  }

  /** Discard: the person was asked in the window whether to throw the unsaved words away and said yes. Main's buffer goes back to the words
   *  it last read or saved and its editor closes, as the main editor's Discard does (item 163o). The base the window saw must still be the
   *  buffer's, so a discard made over an older view (a save or a load moved the buffer since) is refused and read again. */
  function discard(a: Extract<Action, { kind: "file-discard" }>): Verdict {
    const b = buffers.get(a.bufferId);
    if (!b) return no("not_available");
    if (a.bufferVersion !== b.version) return no("stale_sequence");
    if (b.flow.get().busy) return no("not_available");
    b.flow.discard();
    const s = b.flow.get();
    return s.editing || s.text !== s.baseline ? no("not_available") : DONE;
  }

  return {
    side,
    revision: () => revision,
    run(action) {
      if (stopped) return no("not_available");
      switch (action.kind) {
        case "pane-read":
          return port.folder() === undefined ? no("not_available") : action.pane === "files" ? readFiles(action) : readText(action);
        case "file-edit":
          return edit(action);
        case "file-save":
          return save(action);
        case "file-reload":
          return reload(action);
        case "file-close":
          return close(action);
        case "file-discard":
          return discard(action);
        default:
          return null;
      }
    },
    subscribe(wake) {
      wakes.add(wake);
      return () => void wakes.delete(wake);
    },
    stop() {
      stopped = true;
      offPort();
      feed.reader?.stop();
      feed.reader = null;
      for (const b of buffers.values()) {
        b.off();
        // A buffer that is only open, with nothing changed and no conflict, is closed first, as `bufferFor` closes one it finds, so that letting
        // it go is a release and not a keep. One being edited or saved stays in main whatever this does (`releaseBuffer`): an unsaved word is
        // never lost to a window that went (item 163o).
        const s = b.flow.get();
        if (s.editing && !s.busy && s.text === s.baseline && !s.conflict) b.flow.close();
        port.release?.(b.path, b.flow);
      }
      buffers.clear();
      byPath.clear();
      wakes.clear();
      port.end?.();
    },
  };
}
