// The morning brief on Home and in the Manut thread (item 350a, docs/decisions/350a-morning-brief.md): Manut's daily summary
// (item 333b) is one `summary` post in the workspace's update feed, written once a day by the API, masked and capped there.
// Nothing here writes or asks for anything new: the brief is drawn from the feed read the screens already make, so it is
// written once (the API's `summary:<day>` once key), can appear only once (one post id, one card, one message), and a
// helper never sees it, since the API gives a summary post to the owner alone (`AUDIENCE` in apps/api/src/update-store.ts).
//
// Dismissing the card is this device's own business: it keeps the post's id in this device's storage and tells no one.

/** A daily summary as the screens draw it: the post's id, its words (already masked and capped by the API) and when. */
export interface Brief {
  readonly id: string;
  readonly text: string;
  readonly at: number;
}

/** How long the newest summary stays the deck's first card: a day, and an hour more, so the next day's summary (posted at
 *  the same hour, up to 15 minutes late by the run's grace, or an hour off across a clock change) replaces it without a gap,
 *  while a summary the switch has stopped writing does not stay on Home for ever. */
export const BRIEF_FRESH_MS = 25 * 60 * 60 * 1000;

/** The posts a brief is chosen from: any list of a kind, a time, and a summary's words. */
export interface BriefSource {
  readonly id: string;
  readonly kind: string;
  readonly at: number;
  readonly text?: string | null;
}

/** Every summary in a feed read, oldest first, each id once: what the Manut thread draws among its messages. */
export function briefsOf(posts: readonly BriefSource[]): Brief[] {
  const seen = new Set<string>();
  const out: Brief[] = [];
  for (const p of posts) {
    if (p.kind !== "summary" || typeof p.text !== "string" || p.text.trim() === "" || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: p.id, text: p.text, at: p.at });
  }
  return out.toSorted((a, b) => a.at - b.at);
}

/** The card Home shows, or null: the newest summary, while it is fresh (`BRIEF_FRESH_MS`), not dismissed on this device, and
 *  not followed by a skipped post (the budget's line says there is none today, so yesterday's must not stand in for it). A
 *  skipped post is never a card itself: it is a plain line of the feed. */
export function briefCardOf(posts: readonly BriefSource[], now: number, dismissed: ReadonlySet<string> = new Set()): Brief | null {
  const newest = briefsOf(posts).at(-1);
  if (!newest || now - newest.at > BRIEF_FRESH_MS || newest.at - now > BRIEF_FRESH_MS) return null;
  if (posts.some((p) => p.kind === "summary.skipped" && p.at > newest.at)) return null;
  return dismissed.has(newest.id) ? null : newest;
}

/** A message of the lifelong conversation, or a summary drawn among them. */
export type ThreadEntry<M> = { kind: "message"; message: M } | { kind: "brief"; brief: Brief };

/** The conversation with the summaries placed at their times, each once. A summary older than the oldest message read so
 *  far waits until the person reads back to it (`complete` is true once the conversation's first message is read), so it is
 *  never drawn above messages not read yet. With no messages at all, every summary is the conversation. */
export function threadWithBriefs<M extends { at: number }>(messages: readonly M[], briefs: readonly Brief[], complete: boolean): ThreadEntry<M>[] {
  const first = messages[0]?.at;
  const shown = briefs.filter((b) => complete || first === undefined || b.at >= first);
  const out: ThreadEntry<M>[] = [];
  let i = 0;
  for (const message of messages) {
    // A summary written at the same moment as a message goes before it: the summary was there first.
    while (i < shown.length && shown[i]!.at <= message.at) out.push({ kind: "brief", brief: shown[i++]! });
    out.push({ kind: "message", message });
  }
  while (i < shown.length) out.push({ kind: "brief", brief: shown[i++]! });
  return out;
}

/** Where a device keeps what it was told to hide: the browser's storage, or a stand-in in a test. */
export type BriefStorage = Pick<Storage, "getItem" | "setItem">;

const KEY = "manut.brief.dismissed";
/** The ids kept: enough for weeks of daily summaries across a few workspaces, and never a growing list. */
const KEEP = 30;

function storageOf(given?: BriefStorage | null): BriefStorage | null {
  if (given !== undefined) return given;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // A browser that refuses storage (a private window, blocked site data) dismisses for this visit only.
    return null;
  }
}

/** The summaries dismissed on this device. Storage that cannot be read reads as none, so a card is shown rather than lost. */
export function dismissedBriefs(storage?: BriefStorage | null): Set<string> {
  try {
    const raw = storageOf(storage)?.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Keeps a summary dismissed on this device, the newest `KEEP` ids. Returns the set now dismissed, which the screen holds in
 *  its state, so a storage that refuses the write still hides the card until the page is opened again. `held` is that
 *  state: the ids already dismissed on this page, merged in so a refusing storage does not forget the earlier ones. */
export function dismissBrief(id: string, storage?: BriefStorage | null, held: ReadonlySet<string> = new Set()): Set<string> {
  const ids = [...new Set([...dismissedBriefs(storage), ...held])].filter((was) => was !== id);
  ids.push(id);
  const kept = ids.slice(-KEEP);
  try {
    storageOf(storage)?.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Refused: the returned set still hides it for now.
  }
  return new Set(kept);
}
