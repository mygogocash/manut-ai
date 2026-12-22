// A held editor keeps unsaved words in memory across Files, Quick open and pane switches, never in localStorage.
import { changes } from "../lib/changes";
import { maskSecrets } from "../lib/secrets";
import { readFile, readSaved, relativeFile, type FilesHost, type FileView } from "./fileRead";

export const MAX_EDIT_BYTES = 256 * 1024;
export interface EditState {
  file: FileView; editing: boolean; text: string; baseline: string; hash: string;
  conflict: string | null; busy: boolean; error: string | null; saved: boolean; discarding: boolean;
  /** The comparison the editor shows (item 255): the draft against the version last saved, or against the file as it is on disk now. */
  compare: "saved" | "disk" | null;
  /** The file's words on disk, read for the comparison with the disk, and never put into the draft. */
  disk: string | null;
  /** The save in flight is auto save's, so the person may go on typing during it, as they may not during a Save of their own. */
  autoSaving: boolean;
  /** A save did not go through (the file changed on disk, or could not be written), so auto save waits for a save of the person's own. */
  autoPaused: boolean;
}
const errorCode = (e: unknown) => typeof e === "string" ? e : e instanceof Error ? e.message : "unwritten";
export class FileEditorFlow {
  private state: EditState;
  private listeners = changes();
  constructor(
    readonly dir: string,
    file: FileView,
    private host: FilesHost,
    private updated: (file: FileView) => void = () => {},
    private onSaved: () => void = () => {},
  ) {
    const safe = readFile(file);
    this.state = { file: safe, editing: false, text: safe.content, baseline: safe.content, hash: safe.hash ?? "", conflict: null, busy: false, error: null, saved: false, discarding: false, compare: null, disk: null, autoSaving: false, autoPaused: false };
  }
  get = () => this.state;
  subscribe = (f: () => void) => this.listeners.subscribe(f);
  private put(patch: Partial<EditState>) { this.state = { ...this.state, ...patch }; this.listeners.emit(); }
  accept(file: FileView) {
    if (this.state.editing || this.state.busy) return;
    const safe = readFile(file);
    this.put({ file: safe, text: safe.content, baseline: safe.content, hash: safe.hash ?? "", saved: false });
  }
  begin() { if (this.state.file.hash && this.host.laneFileSave) this.put({ editing: true, error: null, autoPaused: false }); }
  // Typing goes on during an auto save (the words typed meanwhile are the next save's), never during a save of the person's own.
  change(text: string) { if (this.state.editing && (!this.state.busy || this.state.autoSaving)) this.put({ text, saved: false }); }
  keepEditing() { if (!this.state.busy) this.put({ conflict: null }); }
  close() {
    if (this.state.busy) return;
    if (this.state.text !== this.state.baseline) { this.put({ discarding: true }); return; }
    this.put({ editing: false, conflict: null, discarding: false, compare: null, disk: null, autoPaused: false });
  }
  keepDraft() { this.put({ discarding: false }); }
  discard() { if (!this.state.busy) this.put({ text: this.state.baseline, editing: false, conflict: null, discarding: false, error: null, compare: null, disk: null, autoPaused: false }); }
  /** Shows the draft against the version last saved (the words the file had when it was opened or last saved here). */
  compareSaved() { if (this.state.editing) this.put({ compare: "saved", disk: null }); }
  endCompare() { this.put({ compare: null, disk: null }); }
  /** Reads the file as it is on disk now and shows the draft against it, for a person deciding what to do about a file that changed
   *  underneath. The draft is not touched. A file the page does not hold whole (cut short, or with something hidden in it) is not compared:
   *  its words would not be the file's. */
  async compareDisk() {
    if (!this.state.editing || this.state.busy) return;
    this.put({ busy: true, error: null });
    try {
      if (!this.host.laneFile) throw new Error("unread");
      const file = readFile(await this.host.laneFile(this.dir, this.state.file.path));
      if (file.path !== this.state.file.path) throw new Error("unread");
      // The shell gives a hash only to a view it cut and masked nothing in (fileRead.ts), so a view without one is not the file's words.
      if (!file.hash) throw new Error("not_comparable");
      this.put({ compare: "disk", disk: file.content });
    } catch (e) { this.put({ error: errorCode(e) === "not_comparable" ? "not_comparable" : "compare_unread", compare: null, disk: null }); }
    finally { this.put({ busy: false }); }
  }
  async loadDisk() {
    if (this.state.busy) return;
    this.put({ busy: true, error: null });
    try {
      if (!this.host.laneFile) throw new Error("unread");
      const file = readFile(await this.host.laneFile(this.dir, this.state.file.path));
      if (file.path !== this.state.file.path) throw new Error("unread");
      this.put({ file, text: file.content, baseline: file.content, hash: file.hash ?? "", editing: !!file.hash, conflict: null, saved: false, error: file.hash ? null : "not_editable", compare: null, disk: null, autoPaused: false });
      this.updated(file);
    } catch (e) { this.put({ error: errorCode(e) }); }
    finally { this.put({ busy: false }); }
  }
  /** Saves the draft because the person has auto save on. It is the ordinary save and never an overwrite, so a file that changed on disk
   *  is left as it is, auto save waits, and the person is told as they are for a Save of their own. A draft that is already saved is not
   *  written again. */
  async autoSave() {
    const s = this.state;
    if (!s.editing || s.busy || s.conflict || s.autoPaused || s.discarding || s.text === s.baseline) return;
    await this.save(false, true);
  }
  async save(overwrite = false, auto = false) {
    if (!this.state.editing || this.state.busy || !this.host.laneFileSave) return;
    if (overwrite && !this.state.conflict) return;
    if (new TextEncoder().encode(this.state.text).length > MAX_EDIT_BYTES) { this.put({ error: "too_large", autoPaused: true }); return; }
    const text = this.state.text;
    const expected = overwrite ? this.state.conflict! : this.state.hash;
    this.put({ busy: true, autoSaving: auto, error: null, saved: false });
    try {
      const result = readSaved(await this.host.laneFileSave(this.dir, this.state.file.path, text, expected));
      if (result.status === "conflict") { this.put({ conflict: result.hash, autoPaused: true }); return; }
      // The saved words are the person's own and never came from the shell, so the page masks them itself for the view, as
      // the shell would mask the file read again (item 205), and gives the view no hash when that hid something: words
      // that now need masking cannot be reopened as a raw editor.
      const shown = maskSecrets(text);
      const file = readFile({ ...this.state.file, content: shown, hash: shown === text ? result.hash : undefined });
      // What was written is what `text` was when the save began. During an auto save the person may have typed on, and then the draft is
      // not the saved words: it is not marked saved, and the next auto save writes it. The disk comparison is of a file that has just been
      // written over, so it is closed; the comparison with the saved words stays and now shows what is left.
      this.put({ file, hash: result.hash, baseline: text, conflict: null, saved: this.state.text === text, autoPaused: false, disk: null, compare: this.state.compare === "disk" ? null : this.state.compare });
      this.onSaved();
      this.updated(file);
    } catch (e) { this.put({ error: errorCode(e), autoPaused: true }); }
    finally { this.put({ busy: false, autoSaving: false }); }
  }
}

export type FileAction = "new" | "rename" | "move" | "delete";
export interface ActionState { kind: FileAction; path: string; to: string; tracked: boolean; busy: boolean; error: string | null }
export class FileActions {
  private state: ActionState | null = null;
  private listeners = changes();
  /** `changed` is told the file to show now (null after a delete) and, for a rename, a move or a delete, which file the action was about, so
   *  the Files tabs (item 352) can rename or close that file's tab. A new file has no earlier one. */
  constructor(private dir: string, private host: FilesHost, private changed: (path: string | null, from?: { kind: FileAction; path: string }) => void | Promise<void>) {}
  get = () => this.state;
  subscribe = (f: () => void) => this.listeners.subscribe(f);
  private put(state: ActionState | null) { this.state = state; this.listeners.emit(); }
  ask(kind: FileAction, file?: FileView) {
    if (this.state?.busy || (kind !== "new" && !file)) return;
    const path = file?.path ?? "";
    this.put({ kind, path, to: kind === "rename" ? path.slice(path.lastIndexOf("/") + 1) : kind === "move" ? path : "", tracked: file?.tracked === true, busy: false, error: null });
  }
  target(to: string) { if (this.state && !this.state.busy) this.put({ ...this.state, to }); }
  cancel() { if (!this.state?.busy) this.put(null); }
  async confirm() {
    const s = this.state;
    if (!s || s.busy) return;
    const to = s.kind === "rename" ? s.path.slice(0, s.path.lastIndexOf("/") + 1) + s.to : s.to;
    if (s.kind !== "delete" && (!relativeFile(to) || (s.kind === "rename" && s.to.includes("/")))) { this.put({ ...s, error: "path_refused" }); return; }
    this.put({ ...s, busy: true, error: null });
    try {
      if (s.kind === "new") { if (!this.host.laneFileNew) throw new Error("unwritten"); await this.host.laneFileNew(this.dir, to); }
      else if (s.kind === "delete") { if (!this.host.laneFileRemove) throw new Error("unwritten"); await this.host.laneFileRemove(this.dir, s.path, !s.tracked); }
      else { if (!this.host.laneFileRename) throw new Error("unwritten"); await this.host.laneFileRename(this.dir, s.path, to); }
    } catch (e) { const error = errorCode(e); this.put({ ...s, tracked: error === "untracked" ? false : s.tracked, error }); return; }
    this.put(null);
    await this.changed(s.kind === "delete" ? null : to, s.kind === "new" ? undefined : { kind: s.kind, path: s.path });
  }
}
