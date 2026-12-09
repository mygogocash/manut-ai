// Practice's own record of each member's powers (item 237m): which powers the owner set to Never, by workspace and member. The
// record is what `decide` in @manut/member-grants reads at the moment a member would ask, so the rule lives there and this file
// only keeps and reads it.
//
// The person's own Practice workspace keeps its choices on this computer, so a Never set there is still Never after the app
// restarts. A workspace made in Practice is made afresh at every start (`teamLasts` in runtime/index.ts), so its choices are kept
// for the run only, never handed to the next workspace made in its place. Every read goes to the store itself rather than to a copy,
// so a choice made in another window of the app is the one the next ask reads.
import { withChoice, type ChoiceRefusal, type MemberChoices } from "@manut/member-grants";
import type { PowerChoice } from "../mission";
import { OWN_SHOP } from "./shops";

/** Where the person's own workspace keeps its choices. */
export const PRACTICE_POWERS_KEY = "manut.practice.powers.v1";

/** The longest record this file reads, in UTF-16 units as `localStorage` holds it. The roster bounds what is written to a few hundred
 *  characters, so a longer one is not this code's, and it is read as unreadable: every power then stands as Asks first. */
export const MAX_POWERS_RECORD = 16_384;

type Store = Pick<Storage, "getItem" | "setItem">;
/** Workspace, then member, then that member's record, as kept. */
type Kept = Record<string, Record<string, unknown>>;

const defaultStore = (): Store | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

/** A write that did not land: the record is as it was before it. */
export class PowersNotSaved extends Error {}

export class PracticePowers {
  /** The choices of workspaces that do not outlive the run, by workspace. */
  private readonly forRun = new Map<string, Record<string, unknown>>();

  constructor(private readonly store: Store | undefined = defaultStore()) {}

  /** Back to no choices for the run's workspaces. What the person's own workspace keeps stays, as the app's restart keeps it. */
  reset(): void {
    this.forRun.clear();
  }

  /** The member's record in `shop` as it stands now, for `decide`. Anything that cannot be read is `undefined`, which `decide`
   *  reads as nothing set to Never. */
  read(shop: string, member: string): unknown {
    if (shop !== OWN_SHOP) return this.forRun.get(shop)?.[member];
    const kept = this.readKept();
    return kept && Object.hasOwn(kept, shop) && Object.hasOwn(kept[shop]!, member) ? kept[shop]![member] : undefined;
  }

  /** Sets one power of `member` in `shop`, by the package's rule (`withChoice`). A refusal changes nothing; a write the store
   *  refuses throws `PowersNotSaved` and changes nothing either. */
  choose(shop: string, member: string, power: string, answer: PowerChoice): { ok: true; choices: MemberChoices } | { ok: false; reason: ChoiceRefusal } {
    const next = withChoice(this.read(shop, member), member, power, answer);
    if (!next.ok) return next;
    if (shop !== OWN_SHOP) {
      this.forRun.set(shop, { ...this.forRun.get(shop), [member]: next.choices });
      return next;
    }
    // An unreadable record starts again from nothing set to Never, as `read` reads it, and is replaced whole.
    const kept = this.readKept() ?? {};
    const out: Kept = { ...kept, [shop]: { ...kept[shop], [member]: next.choices } };
    try {
      if (!this.store) throw new Error("no store");
      const text = JSON.stringify(out);
      // A record `readKept` would refuse is never written: it would read back as nothing set to Never and quietly drop every
      // power already kept (CodeRabbit on #852). The old record stays.
      if (text.length > MAX_POWERS_RECORD) throw new Error("too long");
      this.store.setItem(PRACTICE_POWERS_KEY, text);
    } catch {
      throw new PowersNotSaved();
    }
    return next;
  }

  private readKept(): Kept | undefined {
    try {
      const raw = this.store?.getItem(PRACTICE_POWERS_KEY);
      if (typeof raw !== "string" || raw.length > MAX_POWERS_RECORD) return undefined;
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
      for (const v of Object.values(parsed)) if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
      return parsed as Kept;
    } catch {
      return undefined;
    }
  }
}
