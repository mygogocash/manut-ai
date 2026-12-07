// Search (items 340 and 348c, Screen 6; the owner's reference is `81b51c29`): a full-screen overlay that raises the keyboard
// at once and docks its pill, with a close button beside it, a hand's width above the keyboard (`--pf-kb`, settings.css), the
// tab bar hidden under it. An empty state sits above the pill until something is typed.
//
// Instant matches from what is already loaded (especially waiting requests) appear at once; after `SEARCH_DEBOUNCE_MS`,
// live full-text queries go to `POST /v1/web/search` (348a, words in the JSON body and never a URL) and every connected Mac's
// `search` RPC (348b), cancelling stale or in-flight work through a generation counter and `AbortController`. Hits from the
// API and Macs are rendered strictly as masked by their source. The query lives in this component's state and nowhere else:
// not in storage, not in the address, not in a log, and it is gone when the overlay closes. Nothing here answers an ask.
import type { SearchHit as MacSearchHit } from "@manut/machine-client";
import { Button } from "@manut/ui-kit";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useCloudSession } from "../cloud/CloudAccount";
import { readCloudSearch, type CloudSearchHit } from "../cloud/search";
import { workspaceOf } from "../cloud/useWorkspaceReads";
import { keepTab } from "../frame/AskSheet";
import { CloseIcon, SearchIcon } from "../frame/icons";
import { fill } from "../strings/frame";
import {
  SEARCH_DEBOUNCE_MS,
  SEARCH_QUERY_MAX,
  SEARCH_RESULT_LIMIT,
  availableScopes,
  cloudScopeFor,
  macWanted,
  mergeSearchResults,
  queryTooLong,
  searchOf,
  type CloudSearchSource,
  type MacSearchSource,
  type SearchGroup,
  type SearchScope,
  type SearchSources,
} from "./model";
import type { SettingsWords } from "./words";
import "./settings.css";

export interface SearchOverlayProps {
  words: SettingsWords;
  sources: SearchSources;
  close: () => void;
}

type CloudErrorKind = "offline" | "failed" | "rate_limited" | "owner_only" | "ended" | "too_long";

const NO_MACS: readonly MacSearchSource[] = [];

export function SearchOverlay({ words: w, sources, close }: SearchOverlayProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<SearchScope>("all");
  const [retrySeq, setRetrySeq] = useState(0);
  const immediateRef = useRef(false);

  // Live remote search state: cleared immediately on empty query, workspace switch, sign-out or close.
  const [pending, setPending] = useState(false);
  const [cloudHits, setCloudHits] = useState<readonly CloudSearchHit[] | null>(null);
  const [cloudPartial, setCloudPartial] = useState(false);
  const [cloudError, setCloudError] = useState<CloudErrorKind | null>(null);
  const [macResults, setMacResults] = useState<ReadonlyMap<string, readonly MacSearchHit[]>>(() => new Map());
  const [macPartial, setMacPartial] = useState(false);
  const [macFailed, setMacFailed] = useState(false);

  // Discover the active cloud workspace: explicit host prop first (the web shell), else the phone's `CloudSessionProvider`.
  const session = useCloudSession();
  const sessionWorkspace = session && session.account.phase.name === "in" ? workspaceOf(session.account.phase.workspaces) : null;
  const cloud: CloudSearchSource | null = useMemo(() => {
    if (sources.live?.cloud !== undefined) return sources.live.cloud;
    if (!session || !sessionWorkspace) return null;
    const openCloud = sources.live?.openCloud ?? (() => {});
    const check = session.account.check;
    return {
      workspaceId: sessionWorkspace.id,
      workspaceName: sessionWorkspace.name,
      role: sessionWorkspace.role,
      search: async ({ q, scope: cloudScope, limit }, { signal }) => {
        const result = await session.client.search({ workspace: sessionWorkspace.id, q, scope: cloudScope, limit }, { signal });
        return readCloudSearch(result);
      },
      open: openCloud,
      onSessionEnded: () => void check(),
      onOwnerOnly: () => void check(),
    };
  }, [sources.live?.cloud, sources.live?.openCloud, session, sessionWorkspace]);

  const macs = sources.live?.macs ?? NO_MACS;
  const scopes = useMemo(() => availableScopes(sources, cloud ? { role: cloud.role } : null), [sources, cloud]);
  // Enforce the valid scope synchronously on render so a workspace switch from owner to helper never sends an owner-only scope.
  // If the focused scope chip disappeared under a workspace role change, move focus back to the search field rather than dropping it.
  const effectiveScope: SearchScope = scopes.includes(scope) ? scope : "all";
  useEffect(() => {
    if (effectiveScope !== scope) {
      if (box.current && !box.current.contains(document.activeElement)) input.current?.focus();
      setScope(effectiveScope);
    }
  }, [effectiveScope, scope]);

  // Refs hold the latest source callbacks and workspace id so unrelated re-renders never cancel a debounce, while any late
  // completion still verifies it belongs to the current generation and current workspace.
  const cloudRef = useRef<CloudSearchSource | null>(cloud);
  cloudRef.current = cloud;
  const macsRef = useRef<readonly MacSearchSource[]>(macs);
  macsRef.current = macs;
  const workspaceNowRef = useRef<string | null>(cloud?.workspaceId ?? null);
  workspaceNowRef.current = cloud?.workspaceId ?? null;
  const generationRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const cloudKey = cloud ? `${cloud.workspaceId}:${cloud.role}` : "";
  const macsKey = macs.map((m) => `${m.id}:${m.online ? 1 : 0}:${m.search ? 1 : 0}`).join("\n");
  const trimmed = query.trim();
  const typed = trimmed !== "";
  const tooLong = typed && queryTooLong(trimmed);

  // Switching workspaces or signing out drops all prior cloud results at once so nothing from one workspace leaks into another.
  useEffect(() => {
    setCloudHits(null);
    setCloudPartial(false);
    setCloudError(null);
  }, [cloudKey]);

  // Debounced live search over the cloud API and connected Macs with generation + AbortController cancellation.
  useEffect(() => {
    const immediate = immediateRef.current;
    immediateRef.current = false;
    const mine = ++generationRef.current;
    abortRef.current?.abort();
    abortRef.current = null;

    setCloudHits(null);
    setCloudPartial(false);
    setCloudError(null);
    setMacResults(new Map());
    setMacPartial(false);
    setMacFailed(false);

    if (trimmed === "" || tooLong) {
      setPending(false);
      return undefined;
    }

    const activeCloud = cloudRef.current;
    const cScope = activeCloud ? cloudScopeFor(effectiveScope, activeCloud.role) : null;
    const wantCloud = activeCloud !== null && cScope !== null;
    const activeMacs = macWanted(effectiveScope) ? macsRef.current : NO_MACS;
    const liveMacs = activeMacs.filter((m) => m.online && m.search !== null);

    if (!wantCloud && liveMacs.length === 0) {
      setPending(false);
      return undefined;
    }

    setPending(true);
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = () => {
      if (mine !== generationRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      const expectedWorkspace = activeCloud?.workspaceId ?? null;
      let remaining = (wantCloud ? 1 : 0) + liveMacs.length;

      const stillValid = () =>
        mine === generationRef.current && !controller.signal.aborted && workspaceNowRef.current === expectedWorkspace;
      const doneOne = () => {
        remaining -= 1;
        if (remaining <= 0 && stillValid()) setPending(false);
      };

      if (wantCloud && activeCloud && cScope) {
        void activeCloud
          .search({ q: trimmed, scope: cScope, limit: SEARCH_RESULT_LIMIT }, { signal: controller.signal })
          .then((outcome) => {
            if (!stillValid()) return;
            if (outcome.state === "ok") {
              setCloudHits(outcome.answer.hits);
              if (outcome.answer.partial) setCloudPartial(true);
            } else {
              setCloudHits(null);
              setCloudError(outcome.state);
              if (outcome.state === "ended") activeCloud.onSessionEnded?.();
              else if (outcome.state === "owner_only") activeCloud.onOwnerOnly?.();
            }
          })
          .catch(() => {
            if (!stillValid()) return;
            setCloudHits(null);
            setCloudError("failed");
          })
          .finally(doneOne);
      }

      for (const mac of liveMacs) {
        const searchMac = mac.search;
        if (!searchMac) {
          doneOne();
          continue;
        }
        void searchMac(trimmed, SEARCH_RESULT_LIMIT)
          .then((found) => {
            if (!stillValid()) return;
            if (found === null) {
              setMacFailed(true);
            } else {
              setMacResults((prev) => new Map(prev).set(mac.id, found.hits));
              if (found.partial) setMacPartial(true);
            }
          })
          .catch(() => {
            if (!stillValid()) return;
            setMacFailed(true);
          })
          .finally(doneOne);
      }
    };

    if (immediate) run();
    else timer = setTimeout(run, SEARCH_DEBOUNCE_MS);

    return () => {
      if (timer !== undefined) clearTimeout(timer);
      generationRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [trimmed, tooLong, effectiveScope, cloudKey, macsKey, retrySeq]);

  const localGroups = useMemo(() => (tooLong ? [] : searchOf(sources, query)), [sources, query, tooLong]);
  const showWhere = macs.length > 1 || (cloud !== null && macs.length > 0);
  const groups = useMemo(() => {
    if (!typed || tooLong) return [];
    const macHits = macs
      .map((source) => {
        const hits = macResults.get(source.id);
        return hits ? { source, hits } : null;
      })
      .filter((entry): entry is { source: MacSearchSource; hits: readonly MacSearchHit[] } => entry !== null);
    return mergeSearchResults({
      local: localGroups,
      scope: effectiveScope,
      cloud:
        cloud && cloudHits
          ? {
              workspaceId: cloud.workspaceId,
              ...(cloud.workspaceName ? { workspaceName: cloud.workspaceName } : {}),
              hits: cloudHits,
              open: cloud.open,
              inCloudLabel: w["phone.find.inCloud"],
            }
          : null,
      macs: macHits,
      showWhere,
    });
  }, [typed, tooLong, localGroups, effectiveScope, cloud, cloudHits, macs, macResults, showWhere, w]);

  const count = groups.reduce((n, g) => n + g.hits.length, 0);
  const offlineMacsOnly =
    typed && !tooLong && macWanted(effectiveScope) && macs.length > 0 && macs.every((m) => !m.online) && (cloud === null || cloudScopeFor(effectiveScope, cloud.role) === null);
  const isOffline = cloudError === "offline" || offlineMacsOnly;
  const notice: { testId: "search-offline" | "search-error"; text: string; retryable: boolean } | null = !typed || tooLong
    ? null
    : cloudError === "ended"
      ? { testId: "search-error", text: w["phone.find.signedOut"], retryable: false }
      : cloudError === "owner_only"
        ? { testId: "search-error", text: w["phone.find.ownerOnly"], retryable: false }
        : cloudError === "rate_limited"
          ? { testId: "search-error", text: w["phone.find.rateLimited"], retryable: true }
          : cloudError === "too_long"
            ? { testId: "search-error", text: fill(w["phone.find.tooLong"], { max: SEARCH_QUERY_MAX }), retryable: false }
            : isOffline
              ? { testId: "search-offline", text: w["phone.find.offline"], retryable: cloudError === "offline" }
              : cloudError === "failed" || macFailed
                ? { testId: "search-error", text: w["phone.find.failed"], retryable: true }
                : null;
  const partial = (cloudPartial || macPartial) && count > 0;

  const name: Record<SearchGroup, string> = {
    waiting: w["phone.find.waiting"],
    chats: w["phone.find.chats"],
    routines: w["phone.find.routines"],
    memory: w["phone.find.memory"],
    projects: w["phone.find.projects"],
  };
  const scopeLabel: Record<SearchScope, string> = {
    all: w["phone.find.scopeAll"],
    approvals: w["phone.find.scopeWaiting"],
    chat: w["phone.find.chats"],
    routines: w["phone.find.routines"],
    memory: w["phone.find.memory"],
    projects: w["phone.find.projects"],
  };

  // The keyboard comes up at once (the focus goes to the field as the overlay opens), and the focus goes back to where it was
  // when the overlay closes, so a keyboard or a screen reader is not lost.
  useEffect(() => {
    const was = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.current?.focus();
    return () => {
      if (was?.isConnected) was.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [close]);

  const onScopeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (scopes.length < 2) return;
    const current = scopes.indexOf(effectiveScope);
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (current + 1) % scopes.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (current - 1 + scopes.length) % scopes.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = scopes.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setScope(scopes[next]!);
    chipRefs.current[next]?.focus();
  };

  const retry = () => {
    // Move focus back to the search input before the Retry button unmounts so keyboard focus never drops to the document.
    input.current?.focus();
    immediateRef.current = true;
    setRetrySeq((n) => n + 1);
  };

  // One polite status summary so screen readers hear a single announcement per state change.
  const liveStatus = !typed
    ? null
    : tooLong
      ? null
      : count > 0
        ? fill(w["phone.find.results"], { count })
        : pending
          ? w["phone.find.searching"]
          : notice
            ? notice.text
            : null;

  return (
    <div
      ref={box}
      onKeyDown={(e) => keepTab(e, box.current)}
      className="pm-search"
      role="dialog"
      aria-modal="true"
      aria-label={w["phone.find.search"]}
      data-testid="search-overlay"
    >
      {scopes.length >= 2 && (
        <div
          className="pm-scopes"
          role="radiogroup"
          aria-label={w["phone.find.scope"]}
          onKeyDown={onScopeKeyDown}
          data-testid="search-scopes"
        >
          {scopes.map((one, idx) => {
            const active = one === effectiveScope;
            return (
              <button
                key={one}
                ref={(el) => {
                  chipRefs.current[idx] = el;
                }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                className="pm-chip"
                onClick={() => setScope(one)}
                data-testid={`search-scope-${one}`}
              >
                {scopeLabel[one]}
              </button>
            );
          })}
        </div>
      )}
      <div className="pm-results">
        {!typed ? (
          <div className="pm-empty" data-testid="search-empty">
            <span className="pm-empty-icon" aria-hidden="true">
              <SearchIcon />
            </span>
            <p>{w["phone.find.empty"]}</p>
          </div>
        ) : tooLong ? (
          <p className="pm-empty pm-none" role="status" data-testid="search-too-long">
            {fill(w["phone.find.tooLong"], { max: SEARCH_QUERY_MAX })}
          </p>
        ) : count === 0 && !pending && !notice ? (
          <p className="pm-empty pm-none" role="status" data-testid="search-none">
            {fill(w["phone.find.none"], { query: trimmed })}
          </p>
        ) : (
          <>
            {liveStatus !== null && (
              <p className="k-vh" role="status">
                {liveStatus}
              </p>
            )}
            {groups.map((g) => (
              <section key={g.group} className="pm-section" aria-labelledby={`${id}-${g.group}`}>
                <h3 className="pm-heading" id={`${id}-${g.group}`}>
                  {name[g.group]}
                </h3>
                <ul className="pm-group" data-testid={`search-${g.group}`}>
                  {g.hits.map((hit) => (
                    <li className="pm-li" key={hit.id}>
                      <button
                        type="button"
                        className="pm-row pm-press pm-hit"
                        onClick={() => {
                          hit.open();
                          close();
                        }}
                      >
                        <span className="pm-hit-text">
                          <span className="pm-label">{hit.title}</span>
                          {hit.snippet !== null && <span className="pm-hint">{hit.snippet}</span>}
                          {hit.meta !== undefined && <span className="pm-hit-meta">{hit.meta}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {pending && (
              <div className="pm-status-card" data-testid="search-loading">
                <p>{w["phone.find.searching"]}</p>
              </div>
            )}
            {notice && (
              <div className="pm-status-card" data-testid={notice.testId}>
                <p>{notice.text}</p>
                {notice.retryable && (
                  <button type="button" className="pm-retry" onClick={retry} data-testid="search-retry">
                    {w["phone.find.retry"]}
                  </button>
                )}
              </div>
            )}
            {partial && (
              <p className="pm-partial" data-testid="search-partial">
                {w["phone.find.partial"]}
              </p>
            )}
          </>
        )}
      </div>
      <form
        className="pm-dock"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        <label className="pm-field">
          <span className="pm-field-icon" aria-hidden="true">
            <SearchIcon />
          </span>
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            className="pm-input"
            placeholder={w["phone.find.search"]}
            aria-label={w["phone.find.search"]}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="search-input"
          />
        </label>
        <Button kind="icon" label={w["phone.find.close"]} className="ps-round" onClick={close} testId="search-close">
          <CloseIcon />
        </Button>
      </form>
    </div>
  );
}
