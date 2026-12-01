import type { IntentRunner, Outcome } from "./intentRunner";
import { byteLength, LIMITS, type FileError, type FileState, type FileView, type Pane, type PaneEntry, type PaneView, type Side, type Snapshot } from "./protocol";
import type { ViewState } from "./viewClient";

// What a person does in the pane beside a lane in its own window (item 163h, docs/second-window.md "The pane in the window"): read a pane,
// open a file, edit it and save it, as checked intents for main to carry out. The window holds no file and no buffer. The words typed in the
// editor are copied to main while they are typed, as the box's draft is, and main's buffer is the one that is saved, in conflict, or still
// there when the lane goes back to main. Nothing here reads a disk, a folder or a store, or names a file by a path: a file is opened by an
// id main gave it in a list, and every file action names the buffer main issued. This module imports nothing of the owner, so it is part of
// a secondary's page.

/** The editor's words reach main this long after the last key, and at least this often while the person keeps typing, as the box's do. */
export const FILE_MS = 300;
export const FILE_MAX_MS = 1_500;
/** How long a return waits for an edit to reach main before it gives up and leaves the lane where it is. */
export const FILE_FLUSH_MS = 3_000;
/** How long the pane says it is asking, after main took a read, before it says the page did not come. */
export const ASK_MS = 5_000;

/** What a person is told in the pane, by the key `second.pane*` or `second.file*` of its words. */
export type PaneNote = "not_read" | "not_kept";

/** The pane's text so far: the pages of one resource that this window has asked for, joined from the top. */
export interface PageState {
  readonly pane: Pane;
  readonly resourceId: string;
  /** The text of the Diff, Tests or Preview, and for the file list the lines that say how it was read. */
  readonly text: string;
  readonly hasMore: boolean;
  /** Where the next page starts: a byte of the text, or an entry of the list. */
  readonly next: number;
  readonly entries: readonly PaneEntry[];
  readonly frame: string | null;
}

/** The file open in the pane, and the editor over it. */
export interface OpenFile {
  readonly bufferId: string;
  readonly path: string;
  /** What the viewer or the editor shows. While the person is editing it is what they typed here, which main holds as its buffer. */
  readonly text: string;
  /** Main says the file can be edited, and the whole of it is here. */
  readonly editable: boolean;
  /** The file is longer than one page of the wire, so only its beginning is here and it is read only. */
  readonly partial: boolean;
  readonly cut: boolean;
  readonly editing: boolean;
  /** The buffer as main holds it. */
  readonly state: FileState;
  /** A newer version on disk that a save found, until the person chooses Keep editing. */
  readonly conflict: string | null;
  readonly error: FileError | null;
  /** The words are more than one chunk of the wire carries, so they cannot go to main until they are shorter. */
  readonly tooLarge: boolean;
  /** Typed words that main does not hold yet. */
  readonly unsent: boolean;
  /** A save or a load from disk goes. */
  readonly busy: boolean;
  /** Asking whether to throw the unsaved words away. */
  readonly discarding: boolean;
}

export interface PaneState {
  /** The chip that is pressed. */
  readonly chip: Pane;
  /** A read of the pane has been asked for and its page has not come yet. */
  readonly asking: boolean;
  readonly page: PageState | null;
  readonly file: OpenFile | null;
  readonly note: PaneNote | null;
}

export interface PaneActions {
  getState(): PaneState;
  subscribe(listener: () => void): () => void;
  /** Asks main for a pane from its top. An edit that main does not hold yet reaches it first. */
  choose(pane: Pane): Promise<Outcome>;
  /** Asks for the next page of the text, or of the list. */
  more(): Promise<Outcome>;
  /** Opens a file of the list, by the id main gave it. */
  open(entryId: string): Promise<Outcome>;
  /** Back to the list of files. */
  back(): Promise<Outcome>;
  startEdit(): void;
  /** The editor's words changed. Held here at once and passed on to main shortly. */
  change(text: string): void;
  /** Saves what main holds, once. `overwrite` replaces the newer version on disk that a save found. */
  save(overwrite?: boolean): Promise<Outcome>;
  /** Hides the conflict and goes on editing. Nothing is merged, and nothing is written. */
  keepEditing(): void;
  /** Replaces the words with the file on disk, as the person chose. */
  loadDisk(): Promise<Outcome>;
  /** Closes the editor, after asking when there are words that are not saved. */
  closeEdit(): void;
  keepDraft(): void;
  discard(): Promise<Outcome>;
  /** Passes on any edit main does not hold yet. False when it could not, and then the lane is not returned. */
  flush(): Promise<boolean>;
  dispose(): void;
}

interface PaneActionsDeps {
  readonly client: { getSnapshot(): ViewState; subscribe(listener: () => void): () => void; resync(): Promise<void> };
  readonly runner: IntentRunner;
  readonly now?: () => number;
}

const NOTHING: readonly PaneEntry[] = Object.freeze([]);

export function createPaneActions(deps: PaneActionsDeps): PaneActions {
  const { client, runner } = deps;
  const now = deps.now ?? Date.now;
  const listeners = new Set<() => void>();
  let disposed = false;

  let chip: Pane = "diff";
  let asking = false;
  let note: PaneNote | null = null;
  let page: PageState | null = null;
  let file: OpenFile | null = null;
  let state: PaneState = Object.freeze({ chip, asking, page, file, note });
  const publish = () => {
    state = Object.freeze({ chip, asking, page, file, note });
    for (const fn of [...listeners]) fn();
  };

  // ---- what main has shown ----------------------------------------------------------------------------------------------------
  /** The pages of the resource now shown, by where each starts, joined while they follow each other from the top. */
  let acc: { resourceId: string; pane: Pane; pages: Map<number, { text: string; hasMore: boolean; entries: readonly PaneEntry[]; frame: string | null }> } | null = null;
  let lastSequence = 0;
  // a read is being waited for: the pane says so until its page comes, and says the page did not come when it does not
  let askTimer: ReturnType<typeof setTimeout> | undefined;
  // the read is of a file, whose page is a file page and not the list that may be shown meanwhile
  let openingFile = false;
  // which read the pane is waiting for: a read that ends after a newer one began says nothing of the newer one's page
  let latestRead = 0;
  function stopAsking() {
    clearTimeout(askTimer);
    askTimer = undefined;
    asking = false;
  }

  function joined(): PageState | null {
    if (!acc) return null;
    const isList = acc.pane === "files";
    let at = 0;
    let text = "";
    const entries: PaneEntry[] = [];
    let last: { text: string; hasMore: boolean; frame: string | null } | null = null;
    for (let part = acc.pages.get(at); part; part = acc.pages.get(at)) {
      last = part;
      if (isList) {
        entries.push(...part.entries);
        at += part.entries.length;
        // an empty page ends the list: it cannot be followed by another
        if (part.entries.length === 0) break;
      } else {
        text += part.text;
        at += byteLength(part.text);
        if (part.text === "") break;
      }
    }
    if (!last) return null;
    return Object.freeze({ pane: acc.pane, resourceId: acc.resourceId, text: isList ? last.text : text, hasMore: last.hasMore, next: at, entries: entries.length ? Object.freeze(entries) : NOTHING, frame: last.frame });
  }

  // The words of the open file's buffer, as far as this window knows what main holds, and the base it was last seen on.
  let held = "";
  // The words the buffer had when main last said it had nothing unsaved: what closing the editor compares the words in it with, since the
  // state main last published is a moment behind the words that have been passed on since.
  let base = "";
  let version = 0;
  let conflictToken: string | null = null;
  let dismissed: string | null = null;
  let editing = false;
  let busy = false;
  let discarding = false;
  let adoptNext = false;
  let reloading = false;
  let text = "";
  let remote: { state: FileState; editable: boolean; cut: boolean; error: FileError | null; path: string; bufferId: string; partial: boolean } | null = null;

  function openFile(): OpenFile | null {
    if (!remote) return null;
    const tooLarge = byteLength(text) > LIMITS.fileChunkBytes;
    return Object.freeze({
      bufferId: remote.bufferId,
      path: remote.path,
      text,
      editable: remote.editable,
      partial: remote.partial,
      cut: remote.cut,
      editing,
      state: remote.state,
      conflict: conflictToken !== null && conflictToken !== dismissed ? conflictToken : null,
      error: remote.error,
      tooLarge,
      unsent: text !== held,
      busy,
      discarding,
    });
  }

  function ingestPane(side: PaneView) {
    if (!acc || acc.resourceId !== side.resourceId) acc = { resourceId: side.resourceId, pane: side.pane, pages: new Map() };
    acc.pages.set(side.offset, { text: side.text, hasMore: side.hasMore, entries: side.entries, frame: side.frame });
    page = joined();
    // a page that starts past the top of a text this window has not seen the top of (it was opened while main was reading further down):
    // read it from the top
    if (side.offset > 0 && !acc.pages.has(0)) void choose(side.pane, true);
    if (!(file && (file.unsent || file.busy))) {
      remote = null;
      file = null;
    }
    // the pane main shows is the pane that is pressed, unless a read this window asked for is still on its way
    if (!asking || side.pane === chip) {
      chip = side.pane;
      if (asking && !openingFile) stopAsking();
      // An open that ended without a file (it is not text, or could not be read) leaves the list with words that say why: the words are the
      // answer, and nothing more is waited for. A list with no words is the one shown while the file is still being read.
      else if (asking && side.pane === "files" && side.text !== "") {
        openingFile = false;
        stopAsking();
      }
    }
  }

  function ingestFile(side: FileView) {
    const whole = side.offset === 0 && byteLength(side.text) === side.totalBytes;
    remote = { state: side.state, editable: side.editable && whole, cut: side.cut, error: side.error, path: side.path, bufferId: side.bufferId, partial: !whole };
    if (!file || file.bufferId !== side.bufferId) {
      // a file opened: a buffer main holds unsaved words in (a lane that went back and came again) is opened in the editor, with them
      held = side.text;
      base = side.text;
      text = side.text;
      version = side.bufferVersion;
      dismissed = null;
      adoptNext = false;
      busy = false;
      discarding = false;
      editing = side.editable && whole && (side.state === "dirty" || side.conflict !== null);
    } else if (side.bufferVersion !== version) {
      // what moved the buffer's base (a save, a load from disk): the words main now holds are taken when none are waiting to go to it, or
      // when the person asked for them (Load from disk), and are never taken over words typed here that main does not hold
      version = side.bufferVersion;
      if (text === held || adoptNext) {
        held = side.text;
        text = side.text;
        adoptNext = false;
      }
    }
    // main says nothing is unsaved: what the editor holds now that main does not hold is unsaved, and what it holds as main does is not
    if (side.state === "clean" || side.state === "saved") base = side.text;
    // Main says the buffer cannot be edited from here (the file grew past one page, or lost its hash): the editor goes, with the words kept
    // to read, and no edit is made over a head of the file
    if (!remote.editable) {
      editing = false;
      discarding = false;
    }
    conflictToken = side.conflict;
    if (conflictToken === null) dismissed = null;
    file = openFile();
    chip = "files";
    openingFile = false;
    stopAsking();
  }

  function ingest() {
    const view = client.getSnapshot();
    const snapshot: Snapshot | null = view.ready ? view.snapshot : null;
    if (!snapshot || snapshot.identity.sequence === lastSequence) return;
    lastSequence = snapshot.identity.sequence;
    const side: Side | undefined = snapshot.view.kind === "lane" ? snapshot.view.side : undefined;
    if (!side) return;
    if (side.kind === "pane") ingestPane(side);
    else ingestFile(side);
    publish();
  }

  const refresh = () => {
    if (file) file = openFile();
    publish();
  };

  // ---- the editor's words, passed to main as they are typed ---------------------------------------------------------------------
  let timer: ReturnType<typeof setTimeout> | undefined;
  let typingSince: number | null = null;
  let pumping: Promise<boolean> | null = null;
  let failures = 0;

  const schedule = (ms: number) => {
    if (disposed || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      typingSince = null;
      void pump();
    }, ms);
  };
  const typed = () => {
    typingSince ??= now();
    clearTimeout(timer);
    timer = undefined;
    schedule(Math.max(0, Math.min(FILE_MS, typingSince + FILE_MAX_MS - now())));
  };

  /** Passes the editor's words to main until main holds what the editor shows. False when it could not. */
  function pump(): Promise<boolean> {
    if (pumping) return pumping;
    const work = (async () => {
      while (!disposed && file && editing && !reloading && text !== held && byteLength(text) <= LIMITS.fileChunkBytes) {
        const words = text;
        const bufferId = remote!.bufferId;
        const outcome = await runner.run((view) => {
          const side = view.view.kind === "lane" ? view.view.side : undefined;
          if (side?.kind !== "file" || side.bufferId !== bufferId) return null;
          // the base this edit is made on is the one main has now, so a save in between does not make it stale
          return { kind: "file-edit", bufferId, bufferVersion: side.bufferVersion, offset: 0, totalBytes: byteLength(words), text: words };
        });
        if (outcome.kind === "done") {
          held = words;
          failures = 0;
          if (note === "not_kept") note = null;
          refresh();
          continue;
        }
        // The same words set again are the same edit, so setting them again is safe, unlike a save. A window that main is not answering is
        // tried again every second, and said so once it has failed a few times in a row.
        failures += 1;
        if (failures >= 3 && note !== "not_kept") {
          note = "not_kept";
          refresh();
        }
        schedule(1000);
        return false;
      }
      return !file || !editing || text === held || reloading;
    })().finally(() => {
      pumping = null;
    });
    pumping = work;
    return work;
  }

  async function flush(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    typingSince = null;
    if (!file || !editing || text === held) return true;
    // an edit longer than one chunk cannot go, and is not a reason to hold the lane here for ever: it says so, and the return waits
    if (byteLength(text) > LIMITS.fileChunkBytes) return false;
    let give: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<boolean>((resolve) => (give = setTimeout(() => resolve(false), FILE_FLUSH_MS)));
    const settled = (async () => {
      for (let round = 0; round < 3; round++) {
        if (!(await pump())) return false;
        if (text === held) return true;
      }
      return text === held;
    })();
    return Promise.race([settled, limit]).finally(() => clearTimeout(give));
  }

  // ---- reads --------------------------------------------------------------------------------------------------------------------

  /** Leaves the file for another page: its words reach main first, since the pane would otherwise drop them with the file. */
  async function leaveFile(): Promise<boolean> {
    // a save or a load from disk is going on the file: the pane stays on it until main has finished, as the buttons say
    if (busy) return false;
    if (!file || !editing || text === held) return true;
    if (await flush()) return true;
    note = "not_kept";
    refresh();
    return false;
  }

  async function read(pane: Pane, resourceId: string, offset: number, keepFile = false, ofFile = false): Promise<Outcome> {
    if (!keepFile && !(await leaveFile())) return { kind: "unavailable" };
    const mine = ++latestRead;
    note = null;
    chip = pane;
    asking = true;
    openingFile = ofFile;
    clearTimeout(askTimer);
    askTimer = setTimeout(() => {
      askTimer = undefined;
      if (disposed || !asking) return;
      asking = false;
      openingFile = false;
      note = "not_read";
      publish();
    }, ASK_MS);
    publish();
    const outcome = await runner.run(() => ({ kind: "pane-read", pane, resourceId, offset }));
    if (disposed || mine !== latestRead) return outcome;
    if (outcome.kind !== "done") {
      stopAsking();
      openingFile = false;
      note = "not_read";
      publish();
      return outcome;
    }
    // The page follows in a snapshot main publishes after it took the request. When what main shows is already the page asked for, it
    // publishes nothing new, and there is no page to wait for.
    await client.resync();
    if (disposed || mine !== latestRead) return outcome;
    ingest();
    const latest = client.getSnapshot().snapshot;
    const side = latest?.view.kind === "lane" ? latest.view.side : undefined;
    if (asking && side && !ofFile && ((side.kind === "pane" && side.pane === pane) || (side.kind === "file" && pane === "files"))) {
      stopAsking();
      publish();
    }
    return outcome;
  }

  function choose(pane: Pane, rewind = false): Promise<Outcome> {
    return read(pane, pane, 0, rewind);
  }

  /** Asks main to replace the buffer's words: by the file on disk (`file-reload`, the conflict's Load from disk) or by the words it last read or
   *  saved, with its editor closed (`file-discard`, the answer to the question about unsaved words). What is typed here and not yet in main is
   *  given up by either choice, so it is not sent on the way, and the words main then holds are taken (`adoptNext`). */
  async function replace(kind: "file-reload" | "file-discard"): Promise<Outcome> {
    if (!file || busy) return { kind: "unavailable" };
    // The version of the buffer the person answered about: what this window saw of it when they pressed the button (item 163p). Both verbs throw
    // words away, so they are made against it on every attempt and not against whatever the view holds when the attempt is made.
    const confirmed = version;
    busy = true;
    reloading = true;
    note = null;
    clearTimeout(timer);
    timer = undefined;
    typingSince = null;
    adoptNext = true;
    refresh();
    try {
      if (pumping) await pumping;
      const outcome = await ofBuffer(kind, confirmed);
      if (outcome.kind !== "done") adoptNext = false;
      return outcome;
    } finally {
      busy = false;
      reloading = false;
      refresh();
    }
  }

  /** One of the verbs that act on the buffer as a whole, made against the base the window sees when its turn comes (item 163o). With `confirmed`,
   *  the version of the buffer the person answered about (item 163p), it is made against that and nothing else: the runner builds the action
   *  again from a view read again when its first try is refused for an older one, and a buffer that has moved since the answer (the main window's
   *  editor, a save) is not the one they were asked about, so no action is made and nothing is thrown away. */
  function ofBuffer(kind: "file-reload" | "file-discard" | "file-close", confirmed?: number): Promise<Outcome> {
    const bufferId = remote!.bufferId;
    return runner.run((view) => {
      const side = view.view.kind === "lane" ? view.view.side : undefined;
      if (side?.kind !== "file" || side.bufferId !== bufferId) return null;
      if (confirmed !== undefined && side.bufferVersion !== confirmed) return null;
      return { kind, bufferId, bufferVersion: side.bufferVersion };
    });
  }

  const actions: PaneActions = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    choose: (pane) => choose(pane),
    more() {
      if (!page || !page.hasMore) return Promise.resolve({ kind: "unavailable" });
      return read(page.pane, page.resourceId, page.next, true);
    },
    open: (entryId) => read("files", entryId, 0, false, true),
    back: () => read("files", "files", 0),

    startEdit() {
      if (!file || !file.editable) return;
      editing = true;
      refresh();
    },
    change(words) {
      if (!file || !editing) return;
      if (words === text) return;
      text = words;
      refresh();
      typed();
    },
    async save(overwrite = false) {
      if (!file || !editing || busy) return { kind: "unavailable" };
      busy = true;
      // a conflict this save finds is shown again, even when the same one was hidden before
      dismissed = null;
      note = null;
      refresh();
      try {
        // the words in the editor reach main first, so what is saved is what is on the screen
        if (!(await flush())) {
          note = "not_kept";
          return { kind: "unavailable" };
        }
        const bufferId = remote!.bufferId;
        return await runner.run((view) => {
          const side = view.view.kind === "lane" ? view.view.side : undefined;
          if (side?.kind !== "file" || side.bufferId !== bufferId) return null;
          return { kind: "file-save", bufferId, bufferVersion: side.bufferVersion, conflict: overwrite ? "overwrite" : "check" };
        });
      } finally {
        busy = false;
        refresh();
      }
    },
    keepEditing() {
      if (!conflictToken) return;
      dismissed = conflictToken;
      refresh();
    },
    loadDisk: () => replace("file-reload"),
    closeEdit() {
      if (!file || !editing || busy) return;
      if (text !== held || text !== base || file.state === "dirty") {
        discarding = true;
        refresh();
        return;
      }
      // nothing is unsaved: the editor closes here, and main's buffer is told, so it is not left open there for a window that closed it
      // (item 163o). Should main not take it, the buffer stays open there as it always did: nothing is lost, and the next open closes it.
      editing = false;
      discarding = false;
      refresh();
      void ofBuffer("file-close").catch(() => {});
    },
    keepDraft() {
      discarding = false;
      refresh();
    },
    async discard() {
      discarding = false;
      // main throws the unsaved words away and closes its editor (item 163o): its own `file-discard`, so that dropping words is never a side
      // effect of a reload, which main refuses to do outside a conflict
      const outcome = await replace("file-discard");
      if (outcome.kind === "done") {
        editing = false;
        refresh();
      }
      return outcome;
    },
    flush,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      timer = undefined;
      clearTimeout(askTimer);
      off();
      listeners.clear();
    },
  };

  const off = client.subscribe(ingest);
  ingest();
  return actions;
}
