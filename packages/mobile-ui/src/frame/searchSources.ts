// What Search looks through on the phone (items 340 and 348c): instant local matches from what the frame already holds,
// paired with live Mac remote-channel `search` (item 348b) and navigation handlers for cloud search hits (item 348a) so
// `SearchOverlay` reads the phone's `CloudSessionProvider` without modifying `PhoneFrame.tsx`. What waits for the person
// comes first, then chats, then projects; nothing here ever answers an ask.
import type { Machines } from "@manut/machine-client";
import type { CloudSearchOpens } from "../cloud/search";
import type { MacSearchSource, SearchItem, SearchSources } from "../settings/model";
import { placeOf, type Page } from "./Drawer";
import type { PhoneChat } from "./model";

export function searchSourcesOf(machines: Machines, chats: readonly PhoneChat[], opts: { multi: boolean; canStart: boolean; go: (page: Page, again?: boolean) => void }): SearchSources {
  const { go } = opts;
  const words = (chat: PhoneChat): string | undefined => {
    const view = machines.entries.find((e) => e.id === chat.host)?.remote.view;
    const open = view?.phase === "paired" ? view.open : null;
    return open && open.view.chat === chat.row.chat ? open.view.messages.map((message) => message.text).join("\n") : undefined;
  };
  const item = (chat: PhoneChat, again: boolean): SearchItem => {
    const text = words(chat);
    return {
      id: `${chat.host}\n${chat.row.chat}`,
      title: chat.row.title,
      ...(text === undefined ? {} : { text }),
      ...(opts.multi && chat.machine ? { meta: chat.machine } : {}),
      dedupeKey: `${again ? "mac-waiting" : "mac-chat"}:${chat.host}\n${chat.row.chat}`,
      // A waiting request opens its chat with the request's own sheet up again (Pages.tsx, `go(.., true)`): the request is
      // answered there, by its own buttons, and never from a result.
      open: () => go({ kind: "chat", place: placeOf(chat) }, again),
    };
  };
  const waiting = chats.filter((c) => c.row.state === "needs_you");
  const rest = chats.filter((c) => c.row.state !== "needs_you");
  const projects: SearchItem[] = machines.entries.flatMap((entry) => {
    const view = entry.remote.view;
    if (view.phase !== "paired") return [];
    const machine = view.machine?.status.name;
    return view.projects.map((project): SearchItem => ({
      id: `${entry.id}\n${project.id}`,
      title: project.name,
      ...(opts.multi && machine ? { meta: machine } : {}),
      open: () => go({ kind: opts.canStart ? "new" : "mac" }),
    }));
  });
  const macs: MacSearchSource[] = machines.entries.map((entry) => {
    const view = entry.remote.view;
    const paired = view.phase === "paired" ? view : null;
    const name = paired?.machine?.status.name;
    const chatTitles = new Map<string, string>();
    for (const row of paired?.chats ?? []) chatTitles.set(row.chat, row.title);
    if (paired?.open) chatTitles.set(paired.open.view.chat, paired.open.view.title);
    const online = paired !== null && paired.link === "live";
    const canSearch = entry.remote.may("search");
    return {
      id: entry.id,
      ...(name ? { name } : {}),
      online,
      chatTitles,
      search: canSearch ? (q, limit, scope) => entry.remote.search(q, { limit, ...(scope ? { scope } : {}) }) : null,
      open: (chat, isWaiting) => go({ kind: "chat", place: { host: entry.id, chat } }, isWaiting),
    };
  });
  const openCloud = (opens: CloudSearchOpens) => {
    // Cloud threads open directly on `CloudChatPage` with Back; approvals and workspace items open the Manut tab, where
    // waiting approvals render their own buttons and settle strictly once through approval-core.
    if (opens.kind === "thread") go({ kind: "cloud", thread: opens.threadId }, true);
    else go({ kind: "manut" });
  };
  return {
    waiting: waiting.map((c) => item(c, true)),
    chats: rest.map((c) => item(c, false)),
    projects,
    live: { macs, openCloud },
  };
}
