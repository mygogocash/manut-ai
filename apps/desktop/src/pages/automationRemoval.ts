// The Automations page's Delete on Connected (item 238c): a row is one of the team's routines, so its question opens the same exact
// ask Customize's Remove opens (item 238b), and nothing leaves the page without the owner's yes. This is the wiring, apart from the
// page, so a test can drive it with stand-ins.
import { RemovalIntent } from "../runtime/removalIntent";

/** The store's actions this needs: which shop the routines were read for, and the two steps of the ask. */
export interface RemovalCalls {
  routineList(): Promise<{ shop: string | null }>;
  routineRemoval(shop: string | null, routine: string, name: string): Promise<{ id: string; revision: number }>;
  routineRemovalDecision(shop: string | null, approval: { id: string; revision: number }, approve: boolean): Promise<unknown>;
}

/** The ask for removing `routine` (named `name` as the owner saw it), opened when this is made and settled by the intent's own
 *  steps: only `approve` settles yes, and `cancel` settles no. The shop is the one the list was read for when it opened, so the
 *  yes goes to the shop the ask names even if the switcher moved meanwhile. */
export function removalAsk(calls: RemovalCalls, routine: string, name: string): RemovalIntent {
  let shop: string | null = null;
  return new RemovalIntent({
    open: async () => {
      shop = (await calls.routineList()).shop;
      return calls.routineRemoval(shop, routine, name);
    },
    decide: (approval, approve) => calls.routineRemovalDecision(shop, approval, approve).then(() => undefined),
  });
}

/** Whether one mounted instance of a form is still the one on screen. A save that outlives its form (a shop switch remounts it) must
 *  not close the replacement form the owner has since started typing in, so `onDone` runs only while the instance that began the
 *  save is alive. The routine itself is made either way; only the close is skipped. */
export function formLife(): { alive: () => boolean; end: () => void; closeIfAlive: (close: () => void) => void } {
  let live = true;
  return {
    alive: () => live,
    end: () => {
      live = false;
    },
    closeIfAlive: (close) => {
      if (live) close();
    },
  };
}
