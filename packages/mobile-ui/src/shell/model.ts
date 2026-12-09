// The shell's rules without the drawing (item 336, Gate G2 in docs/decisions/2026-12-05-mobile-redesign.md), so each is
// tested on its own (test/shellModel.test.ts): which tabs the bar holds, the back stack a page opened from another page
// keeps, and when the bar tucks away for the keyboard.
//
// Nothing here answers anything. A tab, Back or a closed drawer only changes where the person is; an ask is answered by its
// own buttons alone, through the remote, which settles it through approval-core.

/** The three tabs the bar always holds, in order (Gate G2: a strict three-tab bar). */
export const ROOT_TABS = ["home", "manut", "more"] as const;
export type RootTab = (typeof ROOT_TABS)[number];

/** How many tabs a person may pin beside the three (Gate G2: "up to 2 user-pinned tabs via long-press"). */
export const MAX_PINNED = 2;

/** A tab the host pins beside the three (item 335c's store and item 339's long-press set them; none by default). The id is
 *  the host's own name for a page it knows how to open, such as `needs`. */
export interface PinnedTab {
  readonly id: string;
  /** The tab's name, which a screen reader says and which shows under a picture it has none of. */
  readonly label: string;
  /** A count beside it (what waits), or nothing. */
  readonly badge?: number;
}

export type TabId = RootTab | `pin:${string}`;

export const pinTab = (id: string): TabId => `pin:${id}`;

/** The pinned tabs the bar draws: the host's list in its order, each id once, none named like a root tab, none the host
 *  cannot open (`known`), and at most `MAX_PINNED`. A tab that would go nowhere is left out, never drawn dead. */
export function pinnedOf(list: readonly PinnedTab[] | undefined, known: (id: string) => boolean = () => true): PinnedTab[] {
  const seen = new Set<string>();
  const out: PinnedTab[] = [];
  for (const tab of list ?? []) {
    if (out.length === MAX_PINNED) break;
    if (seen.has(tab.id) || (ROOT_TABS as readonly string[]).includes(tab.id) || !known(tab.id)) continue;
    seen.add(tab.id);
    out.push(tab);
  }
  return out;
}

/** Where the person is: the tab's root page first, then each page opened from the one before it. Never empty. */
export type Stack<P> = readonly [P, ...P[]];

/** A tab, a drawer row or the app's opening puts a page at the root: there is nothing to go back to. */
export const rootOf = <P>(page: P): Stack<P> => [page];

/** A page opened from another (a chat from Needs you, a tile from More) goes on top, so Back returns where the person was. */
export const pushOnto = <P>(stack: Stack<P>, page: P): Stack<P> => [...stack, page];

/** Back: the page under the top one. At a root there is nowhere to go, and the stack stays as it is. */
export const popOff = <P>(stack: Stack<P>): Stack<P> => (stack.length > 1 ? (stack.slice(0, -1) as unknown as Stack<P>) : stack);

export const canGoBack = <P>(stack: Stack<P>): boolean => stack.length > 1;

/** The page on screen. */
export const topOf = <P>(stack: Stack<P>): P => stack[stack.length - 1] as P;

/** The keyboard is up: the bar tucks away, and the pill above it docks just over the keyboard instead. */
export const tucked = (keyboard: number): boolean => keyboard > 0;

/** How far above the keyboard the docked pill sits, in CSS pixels (the brief: 8 to 12). shell.css holds the same number. */
export const DOCK_GAP_PX = 10;

// On a tablet the drawer stays open beside the page as a sidebar (Gate G2; machines.md), 300 CSS pixels wide: the width of
// `.pf-drawer.side` in frame.css. No script reads it, so the stylesheet is its one home.
