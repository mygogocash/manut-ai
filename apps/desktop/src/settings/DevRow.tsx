// The one row of Settings (item 128 drew it once for the pages that had each their own): what it is on the left, what to do on the
// right. Every page, General's and each developer page, draws its rows here.
//
// It is also where the search over Settings reaches a page (item 167i, `search/`): while a query is typed, a row with no line in the
// search index, or whose lines do not hold the query, draws nothing, and the words of the ones that stay are marked. With nothing
// typed, or on a page the search does not cover, it is drawn as it always was.
//
// And it is where a change says what became of it (item 326, window/save.ts): a row given the `save` of its own `useSave` shows a ring
// where its value is while the change is saved, "Saved" for two seconds when it is, and when it could not be saved, "Couldn't save"
// under itself with the reason, the old value back. A row that needs the server and has none to reach says "Offline" in place of its
// value and is not drawn as a control at all, so there is nothing to press and nothing greyed.
import type { ReactNode } from "react";
import { t, type Key } from "../i18n";
import { Marked, rowFind } from "./search/rowFind";
import { SaveMark } from "./window/SaveMark";
import type { SaveView } from "./window/save";

export function Row({
  title,
  hint,
  hints,
  as,
  testId,
  hintId,
  hintTestId,
  attrs,
  save,
  offline,
  children,
}: {
  title?: string;
  hint?: string;
  /** more notes under the name, each its own line; a note that is null is left out (the terminal's rows) */
  hints?: readonly (string | null | undefined)[];
  /** the key of the row's words in the search index (`search/entries.ts`) when its name is not one: a shop's name, a person's */
  as?: Key;
  testId?: string;
  /** Optional id for the hint element so a control such as a radio group can reference it via `aria-describedby`. */
  hintId?: string;
  hintTestId?: string;
  /** more data attributes for the row (`data-status`) */
  attrs?: Readonly<Record<`data-${string}`, string | undefined>>;
  /** how the change made in this row is going (window/save.ts, `useSave().view`) */
  save?: SaveView;
  /** the row needs the server and there is none now: "Offline" stands in place of its value */
  offline?: boolean;
  children?: ReactNode;
}) {
  const find = rowFind(as ? t(as) : (title ?? hint ?? hints?.find(Boolean) ?? undefined), hint ?? hints?.find(Boolean) ?? undefined);
  if (!find.shown) return null;
  const words = (s: string): ReactNode => (find.on ? <Marked text={s} query={find.query} /> : s);
  const failed = save?.phase === "failed" ? save : null;
  return (
    <div className="st-row" data-testid={testId} {...attrs} {...(find.on ? { "data-find-row": "" } : {})}>
      <div className="st-k">
        {title && <b>{words(title)}</b>}
        {hint && (
          <span id={hintId} data-testid={hintTestId}>
            {words(hint)}
          </span>
        )}
        {hints?.map((h) => h && <span key={h}>{words(h)}</span>)}
        {/* the reason is under the row's own name, in red, as the canvas draws it; the old value is already back in the control */}
        {failed && (
          <span className="st-why" role="alert" data-testid="row-why">
            {t("set.saveFailed")} {failed.why ?? t("set.saveTry")}
          </span>
        )}
      </div>
      {(children !== undefined || offline) && (
        <div className="st-v">
          {save && <SaveMark save={save} />}
          {offline ? (
            <span className="st-val st-off" data-testid="row-offline">
              {t("set.offlineValue")}
            </span>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}
