import { feedOf, type FeedPost } from "@manut/mobile-ui";
import { useEffect, useState } from "react";
import type { PilotApi, WebAnswer, WebShop } from "../api";

/// The most pages one read follows. The feed is newest first and the route's page is 50 posts, so ten pages reach back over
/// 500 posts, far more than a day of an owner's workspace; a long feed shows the summaries within them rather than
/// reading for ever.
const MAX_PAGES = 10;

/// The morning brief on `/app/` (item 350a, docs/decisions/350a-morning-brief.md): the update feed of the workspace the
/// person owns, read when a sign-in starts and again with the app's own refresh (every minute in view, and on coming back
/// into view), so Home can show today's daily summary as its first card and the Manut tab can draw each summary at its time.
/// The summary is the API's `summary` post, written once a day and masked and capped there; the API gives it to the owner
/// alone, and a person who owns no workspace has no conversation, so nothing is read for them.
///
/// The summary shares the feed with every other post and the feed's page is 50, so a busy day can push it off the first
/// page, and the thread draws each summary at its time, older ones too: the read follows `next` to the end of the feed or
/// `MAX_PAGES`, whichever comes first (Home still shows only the newest summary, `briefCardOf`). A read that fails on any
/// page, the first or a later one, shows nothing new and keeps what an earlier read held; the next refresh tries again. What was read is dropped when the sign-in ends, so a new sign-in never shows the last one's.
///
/// `refresh` is a number the app raises on each refresh of its own; a change reads again.
export function useBriefFeed(
  api: PilotApi,
  shops: readonly WebShop[] | null,
  online: boolean,
  refresh = 0,
): readonly FeedPost[] {
  // The workspace whose conversation the Manut tab shows (ManutThread.tsx `companionShopOf`), written out here so the app's
  // first load does not take the thread's module, which the shell loads lazily.
  const shop = shops?.find((one) => one.role === "owner" && one.ready) ?? null;
  const [read, setRead] = useState<{ shop: string; posts: readonly FeedPost[] } | null>(null);
  const id = shop?.id ?? null;
  useEffect(() => {
    // Signed out, or no workspace owned: what was read belonged to the sign-in that has ended.
    if (!id) {
      setRead(null);
      return;
    }
    if (!online) return;
    let live = true;
    void (async () => {
      const posts: FeedPost[] = [];
      let before: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        let answer: WebAnswer;
        try {
          answer = await (before === undefined ? api.webFeed(id) : api.webFeed(id, { before }));
        } catch {
          // Offline or refused: nothing more to show; the next refresh reads again.
          return;
        }
        if (!live) return;
        const body = answer.status === 200 && answer.body && typeof answer.body === "object" ? (answer.body as Record<string, unknown>) : null;
        const got = body ? feedOf(body) : null;
        if (!got) {
          // A page that did not read, the first or a later one, leaves what an earlier read held: replacing it with half a
          // feed would drop a summary Home and the thread already showed.
          return;
        }
        posts.push(...got.posts);
        if (got.next === null) break;
        before = got.next;
      }
      setRead({ shop: id, posts });
    })();
    return () => {
      live = false;
    };
  }, [api, id, online, refresh]);
  // Only the read of the workspace shown now: another's posts never show after a switch.
  return read && read.shop === id ? read.posts : [];
}

/// The clock Home's brief card is judged against. It ticks on its own timer and on coming back into view, never on the
/// network refresh, so a summary that turns 25 hours old while the page is offline or idle leaves Home at once (the feed
/// stays, for the Manut tab).
export function useBriefClock(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, everyMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [everyMs]);
  return now;
}
