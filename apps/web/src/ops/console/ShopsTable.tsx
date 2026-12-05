import type { MouseEvent } from "react";
import { PlanCell, SpendCell, StateCell } from "./cells";
import { SortIcon } from "./icons";
import type { Row, SortColumn, SortState } from "./rows";
import { consoleStrings } from "./strings";
import "./console.css";

const W = consoleStrings.shops;

const COLUMNS: { column: SortColumn; label: string }[] = [
  { column: "shop", label: W.columns.shop },
  { column: "plan", label: W.columns.plan },
  { column: "month", label: W.columns.month },
  { column: "state", label: W.columns.state },
];

/// A click that ends a drag across the row's text is a selection, not a choice of the shop. A key's click (`detail` 0) is
/// always a choice.
function isSelecting(event: MouseEvent): boolean {
  return event.detail > 0 && (window.getSelection()?.toString() ?? "") !== "";
}

function SelfServe() {
  return (
    <div className="con-tags">
      <span className="tag" title={W.selfServeHelp}>
        {W.selfServe}
      </span>
    </div>
  );
}

/// The shops as a real table: a row header for each shop's name, which is also the one button that opens it, so the keyboard has
/// one stop in a row while a click anywhere in the row does the same. Sortable column headers carry `aria-sort` (`none` until
/// sorted) over a button, which is how a screen reader is told they sort.
export function ShopsTable({ rows, sort, sortable, onSort, onOpen, canOpen = true }: {
  rows: readonly Row[];
  sort: SortState | null;
  sortable: Readonly<Record<SortColumn, boolean>>;
  onSort: (column: SortColumn) => void;
  onOpen: (tenant: string) => void;
  /// False while offline: a shop's page is read when it opens, so it cannot be opened, by its name or by a click in its row.
  canOpen?: boolean;
}) {
  return (
    <div className="tblw con-tbl">
      <table className="con-table" aria-label={W.tableLabel}>
        <thead>
          <tr>
            {COLUMNS.map(({ column, label }) => (
              <th
                key={column}
                scope="col"
                aria-sort={sortable[column] ? (sort?.column === column ? sort.direction : "none") : undefined}
              >
                {sortable[column] ? (
                  <button type="button" className="srt" onClick={() => onSort(column)}>
                    {label}
                    <SortIcon />
                  </button>
                ) : (
                  label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.tenant}
              className={canOpen ? "con-row" : "con-row con-off"}
              onClick={(event) => {
                if (canOpen && !isSelecting(event)) onOpen(row.tenant);
              }}
            >
              <th scope="row">
                <button type="button" className="con-name" data-tenant={row.tenant} disabled={!canOpen}>
                  {row.name}
                </button>
                {row.selfServe ? <SelfServe /> : null}
              </th>
              <td>
                <PlanCell plan={row.plan} />
              </td>
              <td>
                <SpendCell spend={row.spend} />
              </td>
              <td>
                <StateCell state={row.state} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/// The same shops, with the same four facts, as a real list of cards, for a phone. Each card's name is the one button that opens
/// it, stretched over the whole card by the stylesheet.
export function ShopCards({ rows, onOpen, canOpen = true }: {
  rows: readonly Row[];
  onOpen: (tenant: string) => void;
  /// False while offline, as for the table: a shop's page is read when it opens.
  canOpen?: boolean;
}) {
  return (
    <ul className="con-cards" aria-label={W.tableLabel}>
      {rows.map((row) => (
        <li key={row.tenant} className={canOpen ? "con-card" : "con-card con-off"}>
          <button type="button" className="con-name" data-tenant={row.tenant} disabled={!canOpen} onClick={() => onOpen(row.tenant)}>
            {row.name}
          </button>
          {row.selfServe ? <SelfServe /> : null}
          <dl className="con-facts">
            <div>
              <dt>{W.columns.plan}</dt>
              <dd>
                <PlanCell plan={row.plan} />
              </dd>
            </div>
            <div>
              <dt>{W.columns.month}</dt>
              <dd>
                <SpendCell spend={row.spend} />
              </dd>
            </div>
            <div>
              <dt>{W.columns.state}</dt>
              <dd>
                <StateCell state={row.state} />
              </dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

/// What the table's place holds while the shop list is being read, once that has taken 0.2 s: the table's own header and rows of
/// bars in its shape, or on a phone a few cards of bars in theirs. It is announced once, as "Loading shops", and the bars are
/// hidden from a screen reader.
export function ShopsSkeleton({ rows = 4, narrow = false }: { rows?: number; narrow?: boolean }) {
  if (narrow) {
    // The loaded page is a list of cards at this width, so the place holder is too. A table's four columns of fixed-width bars
    // are wider than a phone, and would run off its right edge for as long as the read takes.
    return (
      <div role="status">
        <span className="vh">{W.loading}</span>
        <ul className="con-cards" aria-hidden="true">
          {Array.from({ length: Math.min(rows, 3) }, (_, index) => (
            <li key={index} className="con-card">
              <span className="skel con-skel wide" />
              <dl className="con-facts">
                {[W.columns.plan, W.columns.month, W.columns.state].map((label) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <span className="skel con-skel" />
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="tblw con-tbl" role="status">
      <span className="vh">{W.loading}</span>
      <table className="con-table" aria-hidden="true">
        <thead>
          <tr>
            {COLUMNS.map(({ column, label }) => (
              <th key={column} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, index) => (
            <tr key={index}>
              {COLUMNS.map(({ column }) => (
                <td key={column}>
                  <span className="skel con-skel wide" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
