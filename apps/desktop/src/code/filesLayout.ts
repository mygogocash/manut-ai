// The Files view's two columns (item 352). Named, so the view, its stylesheet and its tests say the same numbers.

/** The tree column's width in CSS pixels. It does not resize by dragging in this item. */
export const FILES_TREE_PX = 240;
/** Below this width of the Files view itself (not the window), the tree folds behind a Files button in the tab row. At it, it is not folded. */
export const FILES_FOLD_PX = 560;
/** Whether a view `width` pixels wide folds its tree. A width of 0 is a view not measured yet, which is not folded. */
export const isFolded = (width: number): boolean => width > 0 && width < FILES_FOLD_PX;
/** How long the folded tree stays over the file after a single click, so a second click of a double click still reaches the row. Slightly
 *  over the usual system double-click interval (500ms on Windows and macOS defaults is the longest; the tree closes sooner than that
 *  on purpose, because a person who clicked once is waiting to read the file). */
export const DOUBLE_CLICK_MS = 350;
