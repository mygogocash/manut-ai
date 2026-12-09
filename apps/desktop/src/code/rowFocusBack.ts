// Where focus goes when a form under a lane's row closes (item 353's List, CodeRabbit on #829). The row's menu opens Put up for
// review's draft and Remove's question under the row; their Cancel, their success and their failure each take the form away, and the
// button the person was on goes with it. The menu itself gives focus back to its "more" button when it closes, so that button is the
// form's opener: when a form closes and focus is left on nothing, it goes back there, before the next paint. Focus the person moved
// somewhere else on purpose is left where it is.
import { useLayoutEffect, useRef } from "react";

/** The "more" button of the row whose `data-testid` is `lane-<id>`, or null once the row is gone. */
export function rowMoreButton(rowId: string): HTMLElement | null {
  const want = `lane-${rowId}`;
  for (const row of document.querySelectorAll<HTMLElement>(".lane-rowed")) {
    if (row.dataset.testid === want) return row.querySelector<HTMLElement>(".lane-more-wrap button");
  }
  return null;
}

/** Whether focus is on nothing: on the page's body, or on nothing at all (the element that had it was taken away). */
const focusLost = (): boolean => !document.activeElement || document.activeElement === document.body;

/** Gives focus back to the row's "more" button when `open` goes from true to false and focus was left on nothing. */
export function useRowFocusBack(open: boolean, rowId: string): void {
  const was = useRef(open);
  useLayoutEffect(() => {
    const closed = was.current && !open;
    was.current = open;
    if (closed && focusLost()) rowMoreButton(rowId)?.focus();
  }, [open, rowId]);
}
