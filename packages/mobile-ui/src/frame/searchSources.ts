// What Search looks through on the phone (item 340): only what the frame already holds, so searching sends nothing. What waits
// for the person comes first, then the other chats, then the projects of the paired Macs. A chat's words are searched only
// for the one chat a Mac has open now; the others are found by their titles until full-text search (item 348) exists.
import type { Machines } from "@manut/machine-client";
import type { SearchItem, SearchSources } from "../settings/model";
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
      open: () => go({ kind: opts.canStart ? "new" : "more" }),
    }));
  });
  return { waiting: waiting.map((c) => item(c, true)), chats: rest.map((c) => item(c, false)), projects };
}
