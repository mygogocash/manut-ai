// Where the focus goes on the memory pane when the control that held it goes with a change to its row, so it never falls to
// the page (.claude/rules/coderabbit-ui.md: focus goes somewhere on every close). The pane is the one place rows carry a
// `data-fact`. Each helper that moves the focus waits a frame, until the page has drawn the change.

const PANE = '[data-testid="memory-pane"]';

const rowOf = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`${PANE} [data-fact="${CSS.escape(id)}"]`);

/** Puts the focus on fact `id`'s row once the page has drawn it in its new list. A row that is not there (the list was read
 *  again and it moved on) leaves the focus where it is. */
export function focusFact(id: string): void {
  requestAnimationFrame(() => rowOf(id)?.focus());
}

/** Puts the focus on the control `testid` in fact `id`'s row once the page has drawn it, or on the row when the row has no
 *  such control: Keep and Escape give the focus back to the row's Forget, which opened the question, and a refused answer
 *  gives it to the question's safe answer, Keep. A row that is not there leaves the focus where it is. */
export function focusInFact(id: string, testid: string): void {
  requestAnimationFrame(() => {
    const row = rowOf(id);
    (row?.querySelector<HTMLElement>(`[data-testid="${testid}"]`) ?? row)?.focus();
  });
}

/** The fact whose row stands after `id`'s in its list, or before it, or else after or before it on the pane: where the focus
 *  goes once `id` is forgotten and its row is gone. A side of a disagreement looks in its own pair first, so the other side
 *  takes the focus. Read while the row is still drawn. */
export function factNear(id: string): string | null {
  const pane = document.querySelector<HTMLElement>(PANE);
  const row = rowOf(id);
  if (!pane || !row) return null;
  const beside = (rows: HTMLElement[]): HTMLElement | null => {
    const at = rows.indexOf(row);
    return rows[at + 1] ?? rows[at - 1] ?? null;
  };
  const list = row.closest<HTMLElement>(".pair, .part");
  const near = (list ? beside([...list.querySelectorAll<HTMLElement>("[data-fact]")]) : null) ?? beside([...pane.querySelectorAll<HTMLElement>("[data-fact]")]);
  return near?.dataset.fact ?? null;
}

/** Puts the focus, once a forgotten fact's row is gone, on the row that stood beside it (`factNear`) wherever it is drawn now
 *  (the other side of a disagreement moves to the facts to check), or on the Remember box when no row is left. */
export function focusAfterForget(near: string | null): void {
  requestAnimationFrame(() => {
    const row = near ? rowOf(near) : null;
    (row ?? document.querySelector<HTMLElement>(`${PANE} [data-testid="remember-input"]`))?.focus();
  });
}
