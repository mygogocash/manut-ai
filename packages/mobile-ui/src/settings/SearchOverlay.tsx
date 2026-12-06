// Search (item 340, Screen 6; the owner's reference is `81b51c29`): a full-screen overlay that raises the keyboard at once and
// docks its pill, with a close button beside it, a hand's width above the keyboard (`--pf-kb`, settings.css), the tab bar
// hidden under it. An empty state sits above the pill until something is typed.
//
// It looks through what is already loaded and asks for nothing (full-text search is item 348): what waits for the person
// first, then chats, then projects. Snippets are masked (`@manut/mask-secrets`, model.ts `searchOf`). The query lives in this
// component's state and nowhere else: not in storage, not in the address, not in a log, and it is gone when the overlay closes.
// A result only opens a page. Nothing here answers an ask: a waiting request opens its chat, where its own buttons are.
import { Button } from "@manut/ui-kit";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { keepTab } from "../frame/AskSheet";
import { CloseIcon, SearchIcon } from "../frame/icons";
import { fill } from "../strings/frame";
import { searchOf, type SearchGroup, type SearchSources } from "./model";
import type { SettingsWords } from "./words";
import "./settings.css";

export interface SearchOverlayProps {
  words: SettingsWords;
  sources: SearchSources;
  close: () => void;
}

export function SearchOverlay({ words: w, sources, close }: SearchOverlayProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const groups = useMemo(() => searchOf(sources, query), [sources, query]);
  const count = groups.reduce((n, g) => n + g.hits.length, 0);
  const typed = query.trim() !== "";
  const name: Record<SearchGroup, string> = { waiting: w["phone.find.waiting"], chats: w["phone.find.chats"], projects: w["phone.find.projects"] };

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

  return (
    <div ref={box} onKeyDown={(e) => keepTab(e, box.current)} className="pm-search" role="dialog" aria-modal="true" aria-label={w["phone.find.search"]} data-testid="search-overlay">
      <div className="pm-results">
        {!typed ? (
          <div className="pm-empty" data-testid="search-empty">
            <span className="pm-empty-icon" aria-hidden="true">
              <SearchIcon />
            </span>
            <p>{w["phone.find.empty"]}</p>
          </div>
        ) : count === 0 ? (
          <p className="pm-empty pm-none" role="status" data-testid="search-none">
            {fill(w["phone.find.none"], { query: query.trim() })}
          </p>
        ) : (
          <>
            <p className="k-vh" role="status">
              {fill(w["phone.find.results"], { count })}
            </p>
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
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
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
