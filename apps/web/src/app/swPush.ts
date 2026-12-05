/// What the owner's web app's service worker (sw.ts) does with a push (item 78d, docs/remote-access.md, "Push"), as plain
/// values and functions so they are tested on their own: the one notification it ever shows, and where opening it goes.
///
/// A push from the relay carries nothing: its notification is always the same few words, with no chat, ask, name or
/// count in it, so nothing of the person's work reaches the lock screen or the push service. Opening it opens the Your Mac
/// tab, which connects to the Mac and shows what waits. A workspace push (item 349, below) carries one marker and one
/// count, and nothing more is ever read from any push.
///
/// Only sw.ts imports this file, so the worker stays one script of its own (swRules.ts says why). Its words are the
/// strings table's `mac.pushTitle` (strings.ts), which a test holds them to.

/// The notification's title, and its only words.
export const PUSH_TITLE = "Your Mac needs you";
/// One notification at a time: a newer push replaces the one still shown, and alerts again.
const PUSH_TAG = "manut-mac";
/// Where opening it goes: the app's Your Mac tab.
export const MAC_URL = "/app/#mac";
const PUSH_ICON = "/app/icons/icon-192.png";

/// The options the notification is shown with: no body, no data, nothing from the push. No `badge`: Android draws it as a
/// one-colour shape, and the app's opaque icon would show there as a plain square.
export function pushNotice(): { tag: string; renotify: boolean; icon: string } {
  return { tag: PUSH_TAG, renotify: true, icon: PUSH_ICON };
}

/// Which of the app's open windows opening the notification brings forward: the first under `/app/` on this origin, or
/// none, and a new one opens on the Your Mac tab.
export function windowToOpen(urls: readonly string[], origin: string): number {
  return urls.findIndex((url) => {
    try {
      const at = new URL(url);
      return at.origin === origin && at.pathname.startsWith("/app/");
    } catch {
      return false;
    }
  });
}

/// Since item 349 a push may also come from the workspace in the cloud (apps/api/src/workspace-push.ts), on the same
/// subscription, carrying exactly `{"v":1,"k":"workspace","n":<1 to 99>}`, sealed for this browser so the push service
/// reads none of it. That marker and that count are the only things the worker ever reads from a push: anything else,
/// an empty push included, is the relay's, and shows the Mac's words as before. The workspace's notification is a fixed
/// title and one of two fixed sentences with the count, never a name, a message or an amount, and it carries no action:
/// opening it opens the app on its waiting asks, where each is read whole before anything is decided. Its words are the
/// strings table's `notify.pushTitle`, `notify.pushOne` and `notify.pushMany` (strings.ts), which a test holds them to.
export const WORKSPACE_TITLE = "Manut AI needs you";
export const WORKSPACE_URL = "/app/#needs";
export const WORKSPACE_TAG = "manut-workspace";
export const workspaceBody = (n: number): string => (n === 1 ? "One new thing waits for you." : `${n} new things wait for you.`);

/// The count a workspace push carries, or null for any push that is not exactly one.
export function workspaceCount(text: string | null | undefined): number | null {
  if (typeof text !== "string" || text.length > 64) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(",") !== "k,n,v" || record.v !== 1 || record.k !== "workspace") return null;
  const n = record.n;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 99 ? n : null;
}

/// The notification for a push whose text is `text`: the workspace's when it is exactly a workspace push, else the Mac's.
export function noticeFor(text: string | null | undefined): { title: string; options: Record<string, unknown> } {
  const n = workspaceCount(text);
  if (n === null) return { title: PUSH_TITLE, options: pushNotice() };
  return { title: WORKSPACE_TITLE, options: { tag: WORKSPACE_TAG, renotify: true, icon: PUSH_ICON, body: workspaceBody(n) } };
}

/// Where opening a notification goes, by its tag: the waiting asks for the workspace's, the Your Mac tab for the relay's.
export function urlForTag(tag: string | undefined): string {
  return tag === WORKSPACE_TAG ? WORKSPACE_URL : MAC_URL;
}
