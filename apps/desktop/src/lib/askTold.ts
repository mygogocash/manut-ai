// Asks the person was told of in an earlier life of this page, kept across a restart while the terminal helper is on (item
// 153i; docs/terminal-daemon.md, "How it fits item 108a's hidden machine"). A lane the helper kept can wait on an ask while Manut
// AI is closed or updating. The page that comes back is handed the ask rebuilt as one card under the agent's own request id (rule
// S3), and it has no memory of the page that went: without this, the card would notify, and push to a paired phone, a second time
// for a request that was already told. A notification is sent once for each request id, never twice for one, whichever life of the
// page the request is in.
//
// One ledger for each channel that tells the person (`note`: the system notification, `push`: the wake-up sent to a paired
// phone), so a request told on one is still told on the other. Each keeps the last `TOLD_MAX` ids in this computer's local
// storage. With the switch off nothing is kept and nothing is read, so a page's memory is its own life, as before 153.
import { helperEnabled } from "../terminal/helper";

export const TOLD_MAX = 200;
const KEY = "manut.asks.told";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

export interface Told {
  /** Was `id` told in an earlier life of this page? Always false while the helper is off, and before the switch is read. */
  earlier(id: string): boolean;
  /** `id` is being told now: kept for the next life. Nothing while the helper is off. */
  keep(id: string): void;
  /** Whether the switch has been read, so `earlier` and `keep` answer for this life: a caller that tells the person waits for it
   *  (`toldReady`), or an ask that came first would be told again and not kept. */
  started(): boolean;
}

export interface ToldDeps {
  storage?: Storage;
}

export class ToldLedger implements Told {
  #on = false;
  #started = false;
  #before: ReadonlySet<string> = new Set();
  readonly #storage: Storage | undefined;
  constructor(
    readonly channel: "note" | "push",
    deps: ToldDeps = {},
  ) {
    this.#storage = "storage" in deps ? deps.storage : typeof localStorage === "undefined" ? undefined : localStorage;
  }
  get #key(): string {
    return `${KEY}.${this.channel}`;
  }
  #read(): string[] {
    try {
      const raw = this.#storage?.getItem(this.#key);
      const list: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 256).slice(-TOLD_MAX) : [];
    } catch {
      return [];
    }
  }
  /** The switch has been read: from now on the ledger works, and what an earlier life kept is what this life treats as told. */
  start(on: boolean): void {
    this.#started = true;
    this.#on = on;
    this.#before = on ? new Set(this.#read()) : new Set();
  }
  earlier(id: string): boolean {
    return this.#on && this.#before.has(id);
  }
  started(): boolean {
    return this.#started;
  }
  keep(id: string): void {
    if (!this.#on) return;
    try {
      const ids = this.#read();
      if (!ids.includes(id)) this.#storage?.setItem(this.#key, JSON.stringify([...ids, id].slice(-TOLD_MAX)));
    } catch {
      // Not kept: the ask may be told once more after a restart, which is the cost of a store that will not write.
    }
  }
}

const ledgers = { note: new ToldLedger("note"), push: new ToldLedger("push") };
let ready: Promise<void> | undefined;

/** The saved switch, read once for the life of the page, after which the ledgers work. A caller that tells the person waits
 *  for it, so the first ask of a life is read against what the last life kept. */
export function toldReady(): Promise<void> {
  return (ready ??= helperEnabled().then((on) => {
    for (const ledger of Object.values(ledgers)) ledger.start(on);
  }));
}
// Read at start-up, so the answer is there before the first ask is.
void toldReady();

export const askTold = (channel: "note" | "push"): Told => ledgers[channel];
