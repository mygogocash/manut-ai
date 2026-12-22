// Where the scope a lane was moved into its own window under is kept across a load of main's page (item 221): the page after it takes the
// kept window up only under the same scope (display.ts `takeUp`). A module of its own that imports nothing, so the count of deliberate
// sign-outs (app/draftScope.ts) can let the memo go when that count cannot be kept for a reload (item 377), without loading the display.

/** The scope (runtime, shop and deliberate sign-outs, `LaneAccess.scope`) the lane in the window was moved under, kept for the next page of
 *  main. */
export interface ScopeMemo {
  get(): string | null;
  set(scope: string | null): void;
}

const MEMO_KEY = "manut.window.scope";

/** Session storage, which a reload of main's page keeps and a new launch does not. Storage that cannot be read or written is no memo, so no
 *  kept window is taken up, which is the window closing as it did before item 221. */
export const sessionMemo: ScopeMemo = {
  get() {
    try {
      return sessionStorage.getItem(MEMO_KEY);
    } catch {
      return null;
    }
  },
  set(scope) {
    try {
      if (scope === null) sessionStorage.removeItem(MEMO_KEY);
      else sessionStorage.setItem(MEMO_KEY, scope);
    } catch {
      /* no memo: the next page gives a kept window back */
    }
  },
};
