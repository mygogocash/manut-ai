// An item's Rename, Download and Delete on the Artifacts page (item 237q2; the board's row menu, flows/more.md "Artifacts" step 3),
// kept apart from the page so each road can be tested without one. The page draws `state` and `note`; this does the work.
//
// - Rename changes only the name, by the one rule for a name (`madeNameRefusal`), and only while the name is still the one the
//   person saw (`was`), so a late rename cannot undo a newer one. A refusal keeps the form open with the person's words.
// - Download saves what Copy gives (`downloadOf`) through the shell's save dialog (saveFile.ts), never by drawing a page.
// - Delete opens the removal ask at once (removalIntent.ts): an approval naming the exact item, which only the ask's Delete settles
//   yes, and Keep settles no. A post or a page that went out is only taken off this list; the ask says so.
//
// Every step takes the controller's generation before it waits and drops its answer unless it is still the latest: a workspace
// switch, a sign-in change and the page going away each call `reset`, which also settles an open removal ask no. An item changes
// only in the list of the workspace it was changed in (`MadeLoader.renamed`, `removed`).
import { t } from "../i18n";
import { downloadOf, madeNameRefusal, type MadeItem, type MadeOps } from "../runtime/made";
import { RemovalIntent } from "../runtime/removalIntent";
import { errText } from "./made";
import type { SaveResult } from "./saveFile";

type Ops = MadeOps;

/** What the page shows of a change: nothing, the rename form, or the removal ask. */
export type ChangeState =
  | { kind: "idle" }
  | { kind: "renaming"; shop: string; id: string; was: string; draft: string; busy: boolean; error: string | null }
  | { kind: "deleting"; shop: string; id: string; name: string; live: boolean; busy: boolean; error: string | null };

/** The line under the item after a change: done, or why nothing was done. */
export type ChangeNote = { kind: "ok" | "err"; text: string } | null;

export interface ChangeDeps {
  rename(p: Ops["made.rename"]["params"]): Promise<Ops["made.rename"]["result"]>;
  removal(p: Ops["made.removal"]["params"]): Promise<Ops["made.removal"]["result"]>;
  decide(approval: Ops["made.removal"]["result"], approve: boolean): Promise<unknown>;
  remove(ask: string): Promise<Ops["made.remove"]["result"]>;
  save(name: string, ext: string, text: string): Promise<SaveResult>;
  /** The list's own changes, for the workspace they were made in. */
  renamed(shop: string, id: string, name: string): void;
  removed(shop: string, id: string): void;
  /** Read the list again: a change went out and its answer was lost, so what it did is read rather than guessed. */
  reload(): void;
  onChange(state: ChangeState, note: ChangeNote): void;
}

/** Why a name cannot be used, in words, or null. */
export function nameError(name: string): string | null {
  const why = madeNameRefusal(name);
  return why === "empty" ? t("made.rename.empty") : why === "too_long" ? t("made.rename.tooLong") : why === "control" ? t("made.rename.oneLine") : null;
}

/** A failure whose outcome is unknown: the request may have gone out and its answer was lost. */
const unknownOutcome = (e: unknown): boolean => (e as { code?: unknown } | null)?.code === "unavailable";

/** A refusal that says the list is out of date: the item was renamed or deleted by someone else since it was read. */
const staleList = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "made_changed" || code === "not_found";
};

export class MadeChanges {
  private gen = 0;
  private intent: RemovalIntent | null = null;
  state: ChangeState = { kind: "idle" };
  note: ChangeNote = null;

  constructor(private readonly deps: ChangeDeps) {}

  private set(state: ChangeState, note: ChangeNote = this.note): void {
    this.state = state;
    this.note = note;
    this.deps.onChange(state, note);
  }

  /** Forgets every change on its way and settles an open removal ask no: the workspace changed, or the page went away. */
  reset(): void {
    this.gen += 1;
    const intent = this.intent;
    this.intent = null;
    if (intent) void intent.cancel().catch(() => undefined);
    this.set({ kind: "idle" }, null);
  }

  /** Closes the rename form or the removal ask without changing anything. A removal ask is settled no. */
  async cancel(): Promise<void> {
    const s = this.state;
    if (s.kind === "deleting") return this.keep();
    if (s.kind === "renaming" && !s.busy) this.set({ kind: "idle" });
  }

  startRename(shop: string | null, item: MadeItem): void {
    if (shop === null || !item.changeable || this.state.kind !== "idle") return;
    this.set({ kind: "renaming", shop, id: item.id, was: item.title, draft: item.title, busy: false, error: null }, null);
  }

  type(draft: string): void {
    const s = this.state;
    if (s.kind === "renaming" && !s.busy) this.set({ ...s, draft, error: null });
  }

  async saveRename(): Promise<void> {
    const s = this.state;
    if (s.kind !== "renaming" || s.busy) return;
    const bad = nameError(s.draft);
    if (bad) return this.set({ ...s, error: bad });
    if (s.draft.trim() === s.was) return this.set({ kind: "idle" });
    const gen = this.gen;
    this.set({ ...s, busy: true, error: null });
    try {
      const done = await this.deps.rename({ shop: s.shop, id: s.id, name: s.draft.trim(), was: s.was });
      if (gen !== this.gen) return;
      this.deps.renamed(s.shop, s.id, done.name);
      this.set({ kind: "idle" }, { kind: "ok", text: t("made.renamed") });
    } catch (e) {
      if (gen !== this.gen) return;
      // The form stays as it was, with the person's words, so they can try again; a lost answer is read again, not guessed.
      if (unknownOutcome(e) || staleList(e)) this.deps.reload();
      this.set({ ...s, busy: false, error: unknownOutcome(e) ? t("made.err.unconfirmed") : errText(e, "rt.change.refused") });
    }
  }

  async download(item: MadeItem): Promise<void> {
    const file = downloadOf(item);
    if (!file) return;
    const gen = this.gen;
    this.set(this.state, null);
    const result = await this.deps.save(file.name, file.ext, file.text);
    if (gen !== this.gen) return;
    if (result === "saved") this.set(this.state, { kind: "ok", text: t("made.saved") });
    else if (result === "failed") this.set(this.state, { kind: "err", text: t("made.saveFailed") });
    else if (result === "not_yet") this.set(this.state, { kind: "err", text: t("made.saveNotYet") });
  }

  /** Opens the removal ask for `item` of `shop`, which names that item alone. */
  startDelete(shop: string | null, item: MadeItem): void {
    if (shop === null || !item.changeable || this.state.kind !== "idle") return;
    const deps = this.deps;
    this.intent = new RemovalIntent({
      open: () => deps.removal({ shop, id: item.id, name: item.title }),
      decide: (approval, approve) => deps.decide(approval, approve).then(() => undefined),
    });
    this.set({ kind: "deleting", shop, id: item.id, name: item.title, live: item.status === "live", busy: false, error: null }, null);
  }

  /** The ask's Delete: settles yes, then deletes the item it named, once. */
  async confirm(): Promise<void> {
    const s = this.state;
    const intent = this.intent;
    if (s.kind !== "deleting" || s.busy || !intent) return;
    const gen = this.gen;
    this.set({ ...s, busy: true, error: null });
    try {
      const done = await intent.perform(() => this.intent === intent, (approval) => this.deps.remove(approval.id));
      if (!done) {
        // Deleted after the page moved on: the list of that workspace is read again when it is shown, so nothing is guessed here.
        return;
      }
      this.intent = null;
      this.deps.removed(s.shop, s.id);
      this.set({ kind: "idle" }, { kind: "ok", text: s.live ? t("made.removedLive") : t("made.removed") });
    } catch (e) {
      if (gen !== this.gen || this.intent !== intent) return;
      // A failure that may have deleted it (the answer was lost) is read again; the ask stays, so Delete can be pressed again, and
      // the same approval is used for it.
      if (unknownOutcome(e) || intent.consumed || staleList(e)) this.deps.reload();
      // Opening the ask failed: nothing was asked, so the ask closes and a new press opens a new one.
      if (intent.failedToOpen) {
        this.intent = null;
        return this.set({ kind: "idle" }, { kind: "err", text: errText(e, "rt.change.refused") });
      }
      this.set({ ...s, busy: false, error: unknownOutcome(e) ? t("made.err.unconfirmed") : errText(e, "rt.change.refused") });
    }
  }

  /** The ask's Keep: settles no, and closes. A failed no is reported and the ask stays, so Keep can be pressed again. */
  async keep(): Promise<void> {
    const s = this.state;
    const intent = this.intent;
    if (s.kind !== "deleting" || s.busy || !intent) return;
    const gen = this.gen;
    this.set({ ...s, busy: true, error: null });
    try {
      await intent.cancel();
      if (gen !== this.gen || this.intent !== intent) return;
      this.intent = null;
      this.set({ kind: "idle" });
    } catch (e) {
      if (gen !== this.gen || this.intent !== intent) return;
      this.set({ ...s, busy: false, error: errText(e, "rt.change.refused") });
    }
  }
}
