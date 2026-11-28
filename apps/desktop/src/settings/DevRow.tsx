// The one row of Settings (item 128 drew it once for the pages that had each their own): what it is on the left, what to do on the
// right. Every page, General's and each developer page, draws its rows here.
//
// It is also where the search over Settings reaches a page (item 167i, `search/`): while a query is typed, a row with no line in the
// search index, or whose lines do not hold the query, draws nothing, and the words of the ones that stay are marked. With nothing
// typed, or on a page the search does not cover, it is drawn as it always was.
import type { ReactNode } from "react";
import { t, type Key } from "../i18n";
import { Marked, rowFind } from "./search/rowFind";

export function Row({
  title,
  hint,
  hints,
  as,
  testId,
  hintTestId,
  attrs,
  children,
}: {
  title?: string;
  hint?: string;
  /** more notes under the name, each its own line; a note that is null is left out (the terminal's rows) */
  hints?: readonly (string | null | undefined)[];
  /** the key of the row's words in the search index (`search/entries.ts`) when its name is not one: a shop's name, a person's */
  as?: Key;
  testId?: string;
  hintTestId?: string;
  /** more data attributes for the row (`data-status`) */
  attrs?: Readonly<Record<`data-${string}`, string | undefined>>;
  children?: ReactNode;
}) {
  const find = rowFind(as ? t(as) : (title ?? hint ?? hints?.find(Boolean) ?? undefined), hint ?? hints?.find(Boolean) ?? undefined);
  if (!find.shown) return null;
  const words = (s: string): ReactNode => (find.on ? <Marked text={s} query={find.query} /> : s);
  return (
    <div className="st-row" data-testid={testId} {...attrs} {...(find.on ? { "data-find-row": "" } : {})}>
      <div className="st-k">
        {title && <b>{words(title)}</b>}
        {hint && <span data-testid={hintTestId}>{words(hint)}</span>}
        {hints?.map((h) => h && <span key={h}>{words(h)}</span>)}
      </div>
      {children !== undefined && <div className="st-v">{children}</div>}
    </div>
  );
}
