import { feedOf, type FeedPost } from "@manut/mobile-ui";
import { useEffect, useState } from "react";
import type { PilotApi, WebShop } from "../api";

/// The morning brief on `/app/` (item 350a, docs/decisions/350a-morning-brief.md): the update feed of the workspace the
/// person owns, read once a sign-in, so Home can show today's daily summary as its first card and the Manut tab can draw
/// each summary at its time. The summary is the API's `summary` post, written once a day and masked and capped there; the
/// API gives it to the owner alone, and a person who owns no workspace has no conversation, so nothing is read for them.
///
/// A failed read shows nothing and is not tried again by itself: the brief is a nicety, and Home and the conversation stand
/// without it. It is read again when the workspace changes or the app opens again.
export function useBriefFeed(api: PilotApi, shops: readonly WebShop[] | null, online: boolean): readonly FeedPost[] {
  // The workspace whose conversation the Manut tab shows (ManutThread.tsx `companionShopOf`), written out here so the app's
  // first load does not take the thread's module, which the shell loads lazily.
  const shop = shops?.find((one) => one.role === "owner" && one.ready) ?? null;
  const [read, setRead] = useState<{ shop: string; posts: readonly FeedPost[] } | null>(null);
  const id = shop?.id ?? null;
  const done = read !== null && read.shop === id;
  useEffect(() => {
    if (!id || !online || done) return;
    let live = true;
    api.webFeed(id).then(
      (answer) => {
        if (!live) return;
        const body = answer.status === 200 && answer.body && typeof answer.body === "object" ? (answer.body as Record<string, unknown>) : null;
        setRead({ shop: id, posts: (body && feedOf(body)?.posts) ?? [] });
      },
      () => {
        // Offline or refused: nothing to show; the next opening reads again.
      },
    );
    return () => {
      live = false;
    };
  }, [api, id, online, done]);
  // Only the read of the workspace shown now: another's posts never show after a switch.
  return read && read.shop === id ? read.posts : [];
}
