// Home as the phone's frame draws it (item 337): the screen fed from the Macs. The frame owns the one list of Macs
// (`useMachines`) and where the person is; this takes what it is handed, makes the deck from the sources, and says where a
// card goes. Nothing here answers an ask: the Needs you card opens its chat, where the sheet is.
import type { Machines } from "@manut/machine-client";
import { Skeleton } from "@manut/ui-kit";
import type { ReactNode } from "react";
import { useMobileHost } from "../../host";
import { Notify } from "../../mac/Notify";
import type { Page } from "../../frame/Drawer";
import { placeOf } from "../../frame/Drawer";
import { allClear, type PhoneChat } from "../../frame/model";
import type { FrameWords, MobileStrings } from "../../strings/frame";
import { HomeScreen } from "./HomeScreen";
import { deckOf, greetName, needsCardOf, needsTarget, partOfDay, type CardGo } from "./model";
import { macSources, type MacExtra } from "./sources";

export function PhoneHome({ s, words, machines, chats, multi, settled, now, go, feed }: {
  s: MobileStrings;
  words: FrameWords;
  machines: Machines;
  chats: readonly PhoneChat[];
  multi: boolean;
  /** Every Mac has said which chats it has (model.ts `listsSettled`). */
  settled: boolean;
  now: number;
  go: (page: Page, again?: boolean) => void;
  /** Manut's updates for a signed-in workspace (item 341e), drawn under the deck. */
  feed?: ReactNode;
}) {
  const { userName } = useMobileHost();
  const m = s.mac;
  const needs = needsCardOf(chats);
  const clear = allClear(machines, chats);
  const deck = deckOf<MacExtra>(macSources(s, words), { chats, now, multi, extra: { machines } });
  const byId = new Map(chats.map((c) => [`${c.host}\n${c.row.chat}`, c]));
  // A card opens its chat on top of Home with its approval as a sheet again, even one closed before (Back returns here); a
  // chat that has gone from the list since the card was drawn opens nothing.
  const open = (to: NonNullable<CardGo>) => {
    if (to.kind === "more") return go({ kind: "more" });
    const chat = byId.get(`${to.place.host}\n${to.place.chat}`);
    if (chat) go({ kind: "chat", place: placeOf(chat) }, true);
  };
  return (
    <HomeScreen
      words={words}
      greeting={words[`phone.${partOfDay(now)}`]}
      name={greetName(userName)}
      needs={needs ? { count: needs.count, title: needs.oldest.row.title } : null}
      openNeeds={() => needs && open({ kind: "chat", place: needsTarget(needs) })}
      clear={clear}
      deck={deck}
      open={open}
      loading={
        clear && chats.length === 0 ? (
          <p className="hint pf-flat">{m.noChatsBody}</p>
        ) : settled ? null : (
          <Skeleton label={m.loadingChats} lines={["100%", "100%"]} />
        )
      }
      feed={feed}
      foot={<Notify m={m} notify={machines.notify} remote={machines} />}
    />
  );
}
