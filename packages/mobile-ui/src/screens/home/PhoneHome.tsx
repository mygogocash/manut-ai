// Home as the phone's frame draws it (item 337): the screen fed from the Macs. The frame owns the one list of Macs
// (`useMachines`) and where the person is; this takes what it is handed, makes the deck from the sources, and says where a
// card goes. Nothing here answers an ask: the Needs you card opens its chat, where the sheet is.
import type { Machines } from "@manut/machine-client";
import { Skeleton } from "@manut/ui-kit";
import { useMobileHost } from "../../host";
import { Notify } from "../../mac/Notify";
import type { Page } from "../../frame/Drawer";
import { placeOf } from "../../frame/Drawer";
import { allClear, type PhoneChat } from "../../frame/model";
import type { FrameWords, MobileStrings } from "../../strings/frame";
import { HomeScreen } from "./HomeScreen";
import { deckOf, greetName, needsCardOf, partOfDay } from "./model";
import { macSources, type MacExtra } from "./sources";

export function PhoneHome({ s, words, machines, chats, multi, settled, now, go }: {
  s: MobileStrings;
  words: FrameWords;
  machines: Machines;
  chats: readonly PhoneChat[];
  multi: boolean;
  /** Every Mac has said which chats it has (model.ts `listsSettled`). */
  settled: boolean;
  now: number;
  go: (page: Page, again?: boolean) => void;
}) {
  const { userName } = useMobileHost();
  const m = s.mac;
  const needs = needsCardOf(chats);
  const clear = allClear(machines, chats);
  const deck = deckOf<MacExtra>(macSources(s, words), { chats, now, multi, extra: { machines } });
  const byId = new Map(chats.map((c) => [`${c.host}\n${c.row.chat}`, c]));
  return (
    <HomeScreen
      words={words}
      greeting={words[`phone.${partOfDay(now)}`]}
      name={greetName(userName)}
      needs={needs}
      clear={clear}
      deck={deck}
      // A card opens its chat on top of Home with its approval as a sheet again, even one closed before (Back returns here); a
      // chat that has gone from the list since the card was drawn opens nothing.
      open={(to) => {
        if (to.kind === "more") return go({ kind: "more" });
        const chat = byId.get(`${to.place.host}\n${to.place.chat}`);
        if (chat) go({ kind: "chat", place: placeOf(chat) }, true);
      }}
      loading={
        clear && chats.length === 0 ? (
          <p className="hint pf-flat">{m.noChatsBody}</p>
        ) : settled ? null : (
          <Skeleton label={m.loadingChats} lines={["100%", "100%"]} />
        )
      }
      foot={<Notify m={m} notify={machines.notify} remote={machines} />}
    />
  );
}
