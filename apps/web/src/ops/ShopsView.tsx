import { useEffect, useMemo, useRef, useState } from "react";
import { useApi, type Shop } from "../api";
import { BrandMark } from "../ui/marks";
import { SearchIcon } from "./console/icons";
import { clockOf, offlineText } from "./console/offline";
import { OneShop } from "./console/OneShop";
import type { ShopPage } from "./console/pages";
import {
  buildRows,
  filterRows,
  heldRow,
  nextSort,
  PAGING_OVER,
  pageOf,
  readingOf,
  sortRows,
  type ShopReading,
  type SortColumn,
  type SortState,
} from "./console/rows";
import { OfflineBanner, ReadBanner } from "./console/screens";
import { ShopCards, ShopsSkeleton, ShopsTable } from "./console/ShopsTable";
import { consoleStrings } from "./console/strings";
import { SKELETON_AFTER_MS, STILL_LOADING_AFTER_MS, useDelayed } from "./console/useDelayed";
import { SEARCH_DEBOUNCE_MS, useDebounced } from "./console/useDebounced";
import { useNarrow } from "./console/useNarrow";
import { newestReadAt, useShopReadings } from "./console/useShopReadings";
import { useLoad } from "./useLoad";
import { isAuthError } from "./words";
import "./console/console.css";

const W = consoleStrings;

const NO_READINGS: ReadonlyMap<string, ShopReading> = new Map();

/// A table of more than 500 shops holds only one page's readings, so it cannot be ordered by what is read: its spend and state
/// columns are not sortable, and a sort left on one of them from before the table grew is not applied.
function sortWithoutReadings(sort: SortState | null): SortState | null {
  return sort && (sort.column === "shop" || sort.column === "plan") ? sort : null;
}

/// A search that has been cleared is applied at once, with no pause, and does not leave its old term behind (`useDebounced`).
const isCleared = (query: string): boolean => query === "";

/// The Shops page of the redesigned operator console (docs/design/redesign/flows/weblinks.md, "The operator console"): every shop
/// as a table of four facts, its name, its plan (where it stands on the pilot gate), this month's spend, and its state in
/// words, with a search on top; a click on a row opens that shop (one shop: its team, its failed runs, its waiting approvals, its
/// spend, and the one thing an operator may do, pause its team). At phone width the table is a list of cards with the same
/// four facts, and a table of more than 500 shops is shown 50 at a time with the count.
///
/// Nothing here is guessed. The shop list is read by the console's side menu and passed in; the pilot gate gives every plan in
/// one read; and each shop's spend and routines are read by themselves, a few at a time, so a slow shop never holds up another.
/// A part not read yet is a bar (offline, where nothing is on its way, it says that it could not be read), a part that could not be
/// read says so in its own cell and is named in a banner, and a state that is not known says "Checking…" and is never drawn as OK. No
/// customer's message, name or file is read onto this page.
/// While the browser is offline nothing is read and the table is frozen at what it had, with the time of it, and its actions
/// are off.
export function ShopsView({ shops, list, online, onOpen, onRefused }: {
  shops: Shop[] | null;
  /// The shop list's own read, which the console's side menu makes: why it failed, if it did, and when it last read well.
  list: { error: unknown; loadedAt: number | null; reload: () => void };
  online: boolean;
  /// Opens another of the console's pages on a shop.
  onOpen: (tenant: string, page: ShopPage) => void;
  /// The API refused the key: the console draws nothing more.
  onRefused: () => void;
}) {
  const api = useApi();
  const narrow = useNarrow();
  const [query, setQuery] = useState("");
  // Clearing the search shows every shop at once, and the term that was cleared does not come back while the next one is waited for;
  // only typing waits for a pause.
  const applied = useDebounced(query, SEARCH_DEBOUNCE_MS, isCleared);
  const [sort, setSort] = useState<SortState | null>(null);
  const [page, setPage] = useState(1);
  // The page belongs to the search that is applied, not to the one being typed. Typing puts the page back at the first at once, but a Next
  // pressed before the typing has taken effect moves the old results on, and the new ones would open on that page and skip their first
  // fifty. When the applied search changes the page goes back to the first, in the same render, before anything is drawn from it.
  const [pagedFor, setPagedFor] = useState(applied);
  if (pagedFor !== applied) {
    setPagedFor(applied);
    setPage(1);
  }
  const [selected, setSelected] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const returnTo = useRef<string | null>(null);

  const total = shops?.length ?? 0;
  const paged = total > PAGING_OVER;

  // Held while offline, like the shops' own reads: the Plan cells and the gate's banner stay as they were, and the gate is read
  // again when the browser is back.
  // The gate is read afresh when the shop list changes, so its key follows the list; but while offline it keeps the key it had. A shop
  // that leaves the list as the connection drops (a deletion confirmed just then) would otherwise wipe the Plan of every shop that stays,
  // with nothing able to read the gate again until the browser is back.
  const tenantsKey = shops?.map((shop) => shop.tenant).join(",") ?? "";
  const gateKey = useRef(tenantsKey);
  if (online) gateKey.current = tenantsKey;
  const gate = useLoad(shops && shops.length > 0 ? () => api.getGate() : null, `gate:${gateKey.current}`, { hold: !online });
  const gateRead = useMemo(
    () => readingOf({ data: gate.data, error: gate.error, loadedAt: gate.loadedAt }),
    [gate.data, gate.error, gate.loadedAt],
  );

  // Which shops to read: every one, or on a table of more than 500 only the page on screen.
  const wanted = useMemo(() => {
    if (!shops) return [];
    if (!paged) return shops.map((shop) => shop.tenant);
    const plain = sortRows(filterRows(buildRows(shops, gateRead, NO_READINGS), applied), sortWithoutReadings(sort));
    return pageOf(plain, page).items.map((row) => row.tenant);
  }, [shops, paged, gateRead, applied, sort, page]);
  const chosen = selected === null ? null : (shops?.find((shop) => shop.tenant === selected) ?? null);
  const readings = useShopReadings(api, wanted, !online || chosen !== null);

  const rows = useMemo(() => buildRows(shops ?? [], gateRead, readings.byTenant), [shops, gateRead, readings.byTenant]);
  const shownSort = paged ? sortWithoutReadings(sort) : sort;
  const ordered = useMemo(() => sortRows(filterRows(rows, applied), shownSort), [rows, applied, shownSort]);
  const view = paged ? pageOf(ordered, page) : null;
  // A list that shrinks past the page on screen shows its last page, and the page is kept there, in this render, before anything is drawn
  // from it. Left as it was, a list that grew again would send the table back to the page that the operator had not asked for, and the
  // fifty rows on screen would be replaced by the few of a page that was never reached.
  if (view !== null && view.page !== page) setPage(view.page);
  const visible = view ? view.items : ordered;
  // Offline nothing is on its way, so a fact that was never read is not drawn as one that is being read: it says it could not be read,
  // and what was read stays as it was. The rows are held only for drawing, so their order, count and times are the same either way.
  const shown = online ? visible : visible.map(heldRow);
  const sortable: Record<SortColumn, boolean> = { shop: true, plan: true, month: !paged, state: !paged };

  const failures = useMemo(
    () =>
      visible.flatMap((row) => {
        const read = readings.byTenant.get(row.tenant);
        const parts = [
          ...(read?.usage.status === "failed" ? [W.shops.parts.usage] : []),
          ...(read?.routines.status === "failed" ? [W.shops.parts.health] : []),
        ];
        return parts.length > 0 ? [{ name: row.name, parts }] : [];
      }),
    [visible, readings.byTenant],
  );

  // The offline note says when the table on screen was read, so only the rows on screen count: a shop that a search has filtered out may
  // have been read later, and would make the note newer than anything the reader can see.
  const shownReadAt = useMemo(
    () => newestReadAt(readings.byTenant, visible.map((row) => row.tenant)),
    [visible, readings.byTenant],
  );

  const refused = readings.refused || isAuthError(gate.error) || isAuthError(list.error);
  useEffect(() => {
    if (refused) onRefused();
  }, [refused, onRefused]);

  // Back on the table, focus returns to the shop that was open, so a keyboard user is where they were.
  useEffect(() => {
    if (chosen !== null || returnTo.current === null) return;
    const tenant = returnTo.current;
    returnTo.current = null;
    const buttons = root.current?.querySelectorAll<HTMLButtonElement>("button[data-tenant]") ?? [];
    let target: HTMLElement | null | undefined;
    for (const button of buttons) {
      if (button.dataset.tenant === tenant && !button.disabled) target = button;
    }
    // Offline a shop's name is off and cannot take focus, so focus goes to the search, which is on the page whenever a shop was open:
    // a keyboard user is not left on nothing when the shop's page goes.
    (target ?? root.current?.querySelector<HTMLInputElement>("input[type=search]"))?.focus();
  }, [chosen]);

  const loadingList = shops === null && !list.error;
  // Only a read that is on its way is slow. Offline the list is held and nothing is on its way, and the banner says when it will load.
  const showSkeleton = useDelayed(loadingList && online, SKELETON_AFTER_MS);
  const stillLoading = useDelayed(loadingList && online, STILL_LOADING_AFTER_MS);

  function refresh() {
    list.reload();
    gate.reload();
    readings.reload();
  }

  function open(tenant: string) {
    // A shop's page reads three things when it opens, and offline each would only fail: the table is frozen, and says so.
    if (!online) return;
    returnTo.current = tenant;
    setSelected(tenant);
  }

  if (chosen) {
    return (
      <OneShop
        shop={chosen}
        online={online}
        onBack={() => setSelected(null)}
        onOpen={(next) => onOpen(chosen.tenant, next)}
        onRefused={onRefused}
        onReloadShop={list.reload}
        recordStale={Boolean(list.error)}
      />
    );
  }

  const searching = applied.trim() !== "";
  return (
    <>
      <div className="top">
        <h1>{W.shops.title}</h1>
        <div className="acts">
          <button type="button" className="btn ghost" disabled={!online} onClick={refresh}>
            {W.shops.refresh}
          </button>
        </div>
      </div>
      <div className="con-body" ref={root}>
        {online ? null : (
          <OfflineBanner>{offlineText(list.loadedAt, shownReadAt, gateRead.status === "ok" ? gateRead.at : null)}</OfflineBanner>
        )}
        {list.error && !refused ? (
          <ReadBanner tone="err" tryAgain={W.shops.tryAgain} onTryAgain={list.reload} disabled={!online}>
            {W.shops.couldntLoad}
            {list.loadedAt !== null ? ` ${W.shops.lastLoaded(clockOf(list.loadedAt))}` : ""}
          </ReadBanner>
        ) : null}
        {gate.error && !refused ? (
          <ReadBanner tone="warn" tryAgain={W.shops.tryAgain} onTryAgain={gate.reload} disabled={!online}>
            {W.shops.gateFailed}
          </ReadBanner>
        ) : null}
        {failures.length > 0 && !refused ? (
          <ReadBanner tone="warn" tryAgain={W.shops.tryAgain} onTryAgain={readings.reload} disabled={!online}>
            {W.shops.partsFailed(failures)}
          </ReadBanner>
        ) : null}

        {shops && shops.length > 0 ? (
          <>
            <div className="con-search">
              <SearchIcon />
              <input
                type="search"
                className="input"
                aria-label={W.shops.searchLabel}
                placeholder={W.shops.searchLabel}
                autoComplete="off"
                spellCheck={false}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="con-meta" aria-live="polite">
              {view ? W.shops.range(view.from, view.to, view.total) : W.shops.count(ordered.length, total)}
            </div>
          </>
        ) : null}

        {shops === null ? (
          list.error ? null : showSkeleton ? (
            <>
              <ShopsSkeleton narrow={narrow} />
              {stillLoading ? (
                <p className="con-meta" role="status">
                  {W.shops.stillLoading}
                </p>
              ) : null}
            </>
          ) : (
            <div className="con-hold" />
          )
        ) : shops.length === 0 ? (
          <div className="empty">
            <BrandMark size={44} />
            <h3>{W.shops.noShops}</h3>
            <p>{W.shops.noShopsHint}</p>
          </div>
        ) : ordered.length === 0 ? (
          <div className="empty">
            <h3>{W.shops.noMatch(applied.trim())}</h3>
            {searching ? (
              <button
                type="button"
                className="lk"
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
              >
                {W.shops.clear}
              </button>
            ) : null}
          </div>
        ) : narrow ? (
          <ShopCards rows={shown} onOpen={open} canOpen={online} />
        ) : (
          <ShopsTable
            rows={shown}
            canOpen={online}
            sort={shownSort}
            sortable={sortable}
            onSort={(column) => {
              setSort((current) => nextSort(current, column));
              setPage(1);
            }}
            onOpen={open}
          />
        )}

        {view && view.pageCount > 1 ? (
          <nav className="con-pager" aria-label={W.shops.pagesLabel}>
            <button type="button" className="btn" disabled={view.page <= 1} onClick={() => setPage(view.page - 1)}>
              {W.shops.previous}
            </button>
            <span className="grow">{W.shops.pageOf(view.page, view.pageCount)}</span>
            <button type="button" className="btn" disabled={view.page >= view.pageCount} onClick={() => setPage(view.page + 1)}>
              {W.shops.next}
            </button>
          </nav>
        ) : null}
      </div>
    </>
  );
}
