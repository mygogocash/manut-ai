// The conversations History lists for the folders brought over (item 101e): the newest of each agent across all of them, read by
// the shell from the agents' own files (past_chats.rs `recent`, read-only). Each opens and continues as the + menu's past
// conversations do (sessions.ts `continuePast`). The last answer is kept for this run of the app, so History shows it at once
// when it opens again while the shell reads afresh.
import { useEffect, useState } from "react";
import { useFolderPrefs } from "../sessions/folders";
import { getHost, type PastChat, type SessionHost } from "../sessions/host";
import { historyFolders, useImportRecord } from "./offer";

/** Conversations History lists of each agent at most. */
export const HISTORY_PER_AGENT = 30;

/** Conversations of each agent History's search reads the messages of (item 302b), newest first. The shell's own cap is 3,000 and the
 *  first read of that many took about a second on this Mac (docs/decisions/302b-history-deep-search.md); 500 keeps a first search
 *  short; a conversation beyond the newest 500 of its agent is not listed for the search at all. */
export const PAST_SEARCH_PER_AGENT = 500;

const AGENTS = ["claude", "codex"] as const;

export interface BroughtOver {
  /** newest first */
  chats: PastChat[];
  /** an agent has more than History lists */
  more: boolean;
  /** the agents whose read failed: a failed read is not an empty list, so a caller keeps what it already knows of them */
  failed: readonly PastChat["agent"][];
}

const NONE: BroughtOver = { chats: [], more: false, failed: [] };
let kept: { key: string; got: BroughtOver } | null = null;

/** The shell's answers for each agent, one more than listed asked so `more` is known: History's rows. A failed read leaves that
 *  agent's rows out. */
export async function readBroughtOver(host: Pick<SessionHost, "pastRecent">, folders: readonly string[], per = HISTORY_PER_AGENT): Promise<BroughtOver> {
  if (!folders.length || !host.pastRecent) return NONE;
  const failed: PastChat["agent"][] = [];
  const lists = await Promise.all(
    AGENTS.map((a) =>
      host.pastRecent!(a, [...folders], per + 1).catch(() => {
        failed.push(a);
        return [] as PastChat[];
      }),
    ),
  );
  const chats = lists.flatMap((l) => l.slice(0, per)).sort((a, b) => b.at - a.at);
  return { chats, more: lists.some((l) => l.length > per), failed };
}

export function useBroughtOver(host: Pick<SessionHost, "pastRecent"> = getHost()): BroughtOver {
  const rec = useImportRecord();
  const prefs = useFolderPrefs();
  const folders = historyFolders(rec, prefs);
  const key = folders.join("\n");
  const [got, setGot] = useState<BroughtOver>(() => (kept && kept.key === key ? kept.got : NONE));
  useEffect(() => {
    let live = true;
    if (!key) {
      setGot(NONE);
      return;
    }
    void readBroughtOver(host, key.split("\n")).then((g) => {
      kept = { key, got: g };
      if (live) setGot(g);
    });
    return () => {
      live = false;
    };
  }, [key, host]);
  return key ? got : NONE;
}

const NO_PAST: PastChat[] = [];
let keptSearch: { key: string; got: { chats: PastChat[]; failed: readonly PastChat["agent"][] } } | null = null;

/** What the search's larger list holds: its conversations, the agents whose read failed, and whether the list is still being read. */
export interface PastForSearch {
  chats: PastChat[];
  failed: readonly PastChat["agent"][];
  loading: boolean;
}

const NO_FAILED: readonly PastChat["agent"][] = [];
const NO_SEARCH: PastForSearch = { chats: NO_PAST, failed: NO_FAILED, loading: false };

/** The conversations the search reads the messages of: up to PAST_SEARCH_PER_AGENT of each agent, listed only once words are typed
 *  (`active`), so an empty box reads nothing. Kept for this run of the app per folder set, and a late answer for folders that
 *  changed meanwhile is dropped. ``loading` is true from the first typed word until a read for these folders lands in this run of the search, even when an earlier
 *  search's answer is kept and shown meanwhile. */
export function usePastForSearch(active: boolean, host: Pick<SessionHost, "pastRecent"> = getHost()): PastForSearch {
  const rec = useImportRecord();
  const prefs = useFolderPrefs();
  const key = historyFolders(rec, prefs).join("\n");
  const [got, setGot] = useState<{ key: string; chats: PastChat[]; failed: readonly PastChat["agent"][] } | null>(() => (keptSearch ? { key: keptSearch.key, chats: keptSearch.got.chats, failed: keptSearch.got.failed } : null));
  // the folder set whose read has landed in this run of the search; the kept answer of an earlier search is shown meanwhile, but is
  // not final, because conversations may have come since
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !key) return;
    let live = true;
    setFresh(null);
    void readBroughtOver(host, key.split("\n"), PAST_SEARCH_PER_AGENT).then((g) => {
      keptSearch = { key, got: { chats: g.chats, failed: g.failed } };
      if (live) {
        setGot({ key, chats: g.chats, failed: g.failed });
        setFresh(key);
      }
    });
    return () => {
      live = false;
    };
  }, [active, key, host]);
  // a list read for other folders is never shown for these
  if (!active || !key) return NO_SEARCH;
  return pastForSearchState(got, fresh, key);
}

/** What the hook returns for `key` (pure, so it is tested): another folder set's list is never shown, and a list for these folders
 *  is still `loading` until a read of this run lands (`fresh`), so a kept empty answer does not look final. */
export function pastForSearchState(got: { key: string; chats: PastChat[]; failed: readonly PastChat["agent"][] } | null, fresh: string | null, key: string): PastForSearch {
  if (got?.key !== key) return { chats: NO_PAST, failed: NO_FAILED, loading: true };
  return { chats: got.chats, failed: got.failed, loading: fresh !== key };
}

/** The note under History's list: "newest" says each agent shows only its newest HISTORY_PER_AGENT; "partial" says that, with words
 *  typed, an agent's larger read failed so older chats of it are left out of the search (the other agent's list may be longer, so
 *  the note does not say 30 of each); none says nothing is left out that the person could not see, except that when no agent has more
 *  than its normal list (`more` is false) and an agent's larger read failed too, nothing is said, since the normal list is then the
 *  most that is known and may itself be missing that agent's chats. */
export function pastNote(more: boolean, typed: boolean, found: Pick<PastForSearch, "loading" | "failed">): "none" | "newest" | "partial" {
  if (!more) return "none";
  if (!typed || found.loading) return "newest";
  return found.failed.length > 0 ? "partial" : "none";
}

/** The conversations the page searches and shows for typed words: the larger list for each agent whose read worked, and that
 *  agent's own rows from History's list where its larger read failed (a failed read is not "there are none"). */
export function searchedPast(normal: readonly PastChat[], found: PastForSearch): PastChat[] {
  // while the read is pending, a kept answer of an earlier search may be older than the normal list, so neither replaces the other
  if (found.loading) {
    const seen = new Set(normal.map((c) => `${c.agent}:${c.id}`));
    return [...normal, ...found.chats.filter((c) => !seen.has(`${c.agent}:${c.id}`))].sort((a, b) => b.at - a.at);
  }
  const failed = new Set(found.failed);
  if (!failed.size) return found.chats;
  return [...found.chats, ...normal.filter((c) => failed.has(c.agent))].sort((a, b) => b.at - a.at);
}
