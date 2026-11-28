// How a row of Settings takes part in the search (item 167i): whether it is shown, and its words with the query's marked. `Row`
// (../DevRow.tsx) is the one place that draws a row, so a page needs nothing of its own. Nothing here is a hook: a view that draws
// rows is still a plain function a test can call and walk (the recipe of EmailSignIn.test.tsx), and a row reads the query and the
// page as it is drawn (state.ts says why that is enough).
import { Fragment, type ReactNode } from "react";
import { rowShown } from "./find";
import { getSettingsQuery, scopeNow } from "./state";
import { markRuns, searching } from "./words";

export interface RowFind {
  /** a search is on and this row is on a page it covers */
  readonly on: boolean;
  readonly shown: boolean;
  readonly query: string;
}

/** Whether the row named `id` (its name as drawn, with its note `hint` as drawn) is shown now, and the query to mark its words by. */
export function rowFind(id: string | undefined, hint?: string): RowFind {
  const page = scopeNow();
  const query = getSettingsQuery();
  if (!page || !searching(query)) return { on: false, shown: true, query: "" };
  return { on: true, shown: id !== undefined && rowShown(page, id, query, hint), query };
}

/** `text` with the query's words marked. Plain text when nothing is marked, so a page with no search on is drawn as it was. */
export function Marked({ text, query }: { text: string; query: string }): ReactNode {
  if (!query) return text;
  const runs = markRuns(text, query);
  if (runs.length === 1 && !runs[0]!.mark) return text;
  return (
    <>
      {runs.map((r, i) =>
        r.mark ? (
          <mark key={i} className="st-mark">
            {r.text}
          </mark>
        ) : (
          <Fragment key={i}>{r.text}</Fragment>
        ),
      )}
    </>
  );
}
