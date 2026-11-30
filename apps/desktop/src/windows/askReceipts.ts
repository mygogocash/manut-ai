// Render receipts for the asks main publishes to a lane's window (item 163e, docs/second-window.md "An ask appears once and settles once").
//
// A window answers an ask by naming it: its item, its request, the presentation version it was shown and a receipt. The receipt is main's
// own record that it published exactly that ask, in exactly those words and choices, to exactly that window under the shop and runtime then
// current. It is not a command, a ledger or a decision: it only lets main tell an answer to what the person saw from an answer to
// something older. `ApprovalItem` has no revision of its own to compare, so main keeps one here: it counts up each time what an ask shows
// changes, as the paired phone's does (src/remote/project.ts, `Projector`), and the runtime's own revision checks stay what they were.
//
// A receipt is valid only while it is the one main published last for that ask. Publishing a changed ask, a different ask, or no live ask
// replaces or drops it, so a revised, replaced, removed or settled ask refuses every receipt it gave before. Receipts are issued in a
// round (`begin`, `stamp`, then `commit` once the shell took the snapshot, or `rollback` when it did not), so what a window can answer
// to is what the shell holds for it, never a snapshot that did not arrive.

/** What a published ask carries, besides its words: the receipt, and the version of its presentation. */
export interface Stamp {
  readonly renderReceipt: string;
  readonly presentationVersion: number;
}

interface Live extends Stamp {
  /** everything that makes up what the person sees of the ask, and the scope it was shown under */
  readonly print: string;
  /** the shop the app showed when it was published */
  readonly shop: string | null;
}

/** The receipt of an ask that is no longer to be answered. It is never one main issued, so it opens nothing. */
export const SETTLED = "settled";

export class AskReceipts {
  #live = new Map<string, Live>();
  #round: Map<string, Live> | null = null;
  // Kept past an ask's removal, so one that comes back with the same identity goes on counting and an old version is never given twice.
  readonly #counted = new Map<string, number>();

  /** Starts issuing for one snapshot. */
  begin(): void {
    this.#round = new Map();
  }

  /** The stamp for the ask `key` as `print` shows it. The same print is the same receipt and version; a changed one is the next. */
  stamp(key: string, print: string, shop: string | null): Stamp {
    const round = (this.#round ??= new Map());
    let entry = round.get(key);
    if (!entry) {
      const was = this.#live.get(key);
      if (was && was.print === print && was.shop === shop) entry = was;
      else {
        const presentationVersion = (this.#counted.get(key) ?? 0) + 1;
        this.#counted.set(key, presentationVersion);
        entry = { renderReceipt: crypto.randomUUID(), presentationVersion, print, shop };
      }
      round.set(key, entry);
    }
    return { renderReceipt: entry.renderReceipt, presentationVersion: entry.presentationVersion };
  }

  /** What a settled ask is published with: its version as it was, and a receipt that opens nothing. */
  settled(key: string): Stamp {
    return { renderReceipt: SETTLED, presentationVersion: this.#counted.get(key) ?? 1 };
  }

  /** The shell took the snapshot: what it holds is what was stamped, and an ask not stamped in it is no longer to be answered. */
  commit(): void {
    if (this.#round) this.#live = this.#round;
    this.#round = null;
  }

  /** The shell did not take it: the receipts of the one before stay as they are. */
  rollback(): void {
    this.#round = null;
  }

  /** The record of ask `key` when `ref` is exactly the receipt and version main published for it last; otherwise null. The caller
   *  then compares its `print` with what the ask shows now. */
  verify(key: string, ref: Stamp): { readonly print: string; readonly shop: string | null } | null {
    const live = this.#live.get(key);
    if (!live || ref.renderReceipt !== live.renderReceipt || ref.presentationVersion !== live.presentationVersion) return null;
    return { print: live.print, shop: live.shop };
  }

  /** The window is gone: no receipt opens anything. */
  clear(): void {
    this.#live = new Map();
    this.#round = null;
  }
}
