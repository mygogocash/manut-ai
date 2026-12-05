// The deck's sources today (item 337): what the Macs are working on, what a Mac that is away or being reached says (the notes
// the greeting page showed), and the latest chats that are done (the greeting page's recent chats, which in Practice mode
// are the pretend Mac's own suggestions). Each is one function from what exists now to cards; item 333's morning brief and
// item 350 add theirs to `macSources`' list without touching these.
//
// A card here says something or opens a chat or More. None answers an ask: the chats that wait are the Needs you card's, not
// the deck's.
import { whenText } from "@manut/format";
import type { Machines } from "@manut/machine-client";
import { fill, type FrameWords, type MobileStrings } from "../../strings/frame";
import type { PhoneChat } from "../../frame/model";
import type { CardSource, HomeCard } from "./model";

/** What the Mac sources read besides the chats. */
export interface MacExtra {
  readonly machines: Machines;
}

const placeOf = (c: PhoneChat) => ({ host: c.host, chat: c.row.chat });
const keyOf = (c: PhoneChat) => `${c.host}\n${c.row.chat}`;

function chatCard(s: MobileStrings, words: FrameWords, source: string, chat: PhoneChat, multi: boolean, now: number): HomeCard {
  const m = s.mac;
  const where = multi && chat.machine ? `${fill(words["phone.onMachine"], { machine: chat.machine })} · ` : "";
  return {
    id: `${source}:${keyOf(chat)}`,
    source,
    title: chat.row.title,
    line: `${where}${m.updated(whenText(s, new Date(chat.row.updatedAt * 1000).toISOString(), now))}`,
    tag: { text: m.states[chat.row.state], tone: chat.row.state === "working" ? "work" : chat.row.state === "done" ? "ok" : "wait" },
    go: { kind: "chat", place: placeOf(chat) },
  };
}

/** The chats being worked on, on each Mac, newest first. */
export const workingSource = (s: MobileStrings, words: FrameWords): CardSource<MacExtra> => ({ chats, multi, now }) =>
  chats.filter((c) => c.row.state === "working").map((c) => chatCard(s, words, "working", c, multi, now));

/** The latest chats that are done, three at most: where a person picks up after the team finished. */
export const recentSource = (s: MobileStrings, words: FrameWords, count = 3): CardSource<MacExtra> => ({ chats, multi, now }) =>
  chats.filter((c) => c.row.state === "done").slice(0, count).map((c) => chatCard(s, words, "recent", c, multi, now));

/** What each Mac that is not connected says, as `MacNotes` did (frame/Pages.tsx): one card for the Macs being checked, one for
 *  an unavailable relay, and one per Mac that is forgotten, being reached or away, in the Mac's own words. A forgotten Mac's
 *  card opens More, where it can be removed. Nothing for a Mac that is connected. */
export const noteSource = (s: MobileStrings): CardSource<MacExtra> => ({ multi, extra }) => {
  const m = s.mac;
  const out: HomeCard[] = [];
  let checking = false, unavailable = false;
  for (const { id, remote } of extra.machines.entries) {
    const view = remote.view;
    if (view.phase === "checking" && !checking) {
      checking = true;
      out.push({ id: "note:checking", source: "note", title: m.checking, go: null });
    } else if (view.phase === "unavailable" && !unavailable) {
      unavailable = true;
      out.push({ id: "note:unavailable", source: "note", title: m.unavailableTitle, line: m.unavailableBody, go: null });
    }
    if (view.phase !== "paired" || view.link === "live") continue;
    const name = multi ? `${view.machine?.status.name ?? m.machine}: ` : "";
    if (view.forgotten) out.push({ id: `note:forgotten:${id}`, source: "note", title: `${name}${m.forgottenTitle}`, go: { kind: "more" } });
    else if (view.link === "connecting" && view.down === null) out.push({ id: `note:reaching:${id}`, source: "note", title: `${name}${m.reaching}`, go: null });
    else out.push({ id: `note:down:${id}`, source: "note", title: `${name}${m.down(view.down ?? "lost", null)}`, go: null });
  }
  return out;
};

/** The sources of the phone's Home today, in the order a deck reads them: a Mac needing attention first, then the work in
 *  hand, then what finished. */
export const macSources = (s: MobileStrings, words: FrameWords): CardSource<MacExtra>[] => [noteSource(s), workingSource(s, words), recentSource(s, words)];
