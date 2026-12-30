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
import type { MobileHomeContext } from "./chatHomeModel";
import { whenText } from "@manut/format";
import type { Brief } from "../../cloud/brief";
import { teamHomeWordsFor } from "../../strings/teamHome";
import { briefCard, deckOf, greetName, leadWith, needsCardOf, needsTarget, partOfDay, type CardGo } from "./model";
import { macSources, type MacExtra } from "./sources";
import { phoneNeedsItems, phoneTeamNews, phoneTeamRows, safeLine } from "./teamHomeModel";

export function PhoneHome({ s, words, machines, chats, multi, settled, now, go, feed, cloudNeeds, cloudUnread = false, brief, openFeed, workspaceContext }: {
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
  /** The requests that wait in a signed-in workspace (item 341e): how many, the first one's words, and the way to them (the
   *  Manut tab, where each is answered). They count in the Needs you card, and Home never says nothing needs the person
   *  while one waits. */
  cloudNeeds?: { count: number; title: string; open: () => void } | null;
  /** The workspace's requests have not been read (failed, or still being read): Home does not say all is clear for them. */
  cloudUnread?: boolean;
  /** The morning brief (item 350a): today's daily summary of a signed-in workspace and how to hide it on this device, or null
   *  when there is none, when the deck is as it was. */
  brief?: { card: Brief; dismiss: () => void } | null;
  /** Where the brief's card goes: Manut's updates, under the deck. */
  openFeed?: () => void;
  /** Workspace-scoped Thai-first Home chat context (UX H01, #1150). */
  workspaceContext?: MobileHomeContext | null;
}) {
  const { userName } = useMobileHost();
  const m = s.mac;
  const teamWords = teamHomeWordsFor(s.locale);
  const formatTime = (ms: number) => whenText(s, new Date(ms).toISOString(), now);
  const needs = needsCardOf(chats);
  const cloud = cloudNeeds && cloudNeeds.count > 0 ? cloudNeeds : null;
  const clear = allClear(machines, chats) && cloud === null && !cloudUnread;
  const lead = brief ? briefCard(brief.card, { title: words["phone.brief"], dismiss: words["phone.briefDismiss"] }, whenText(s, new Date(brief.card.at).toISOString(), now), brief.dismiss, { kind: "feed" }) : null;
  const deck = leadWith(lead, deckOf<MacExtra>(macSources(s, words), { chats, now, multi, extra: { machines } }));
  const teamRows = phoneTeamRows({
    machines,
    chats,
    multi,
    settled,
    now,
    words: teamWords,
    formatTime,
    cloudNeeds: cloud,
    cloudUnread,
    cloudBriefTitle: brief ? words["phone.brief"] : null,
  });
  const totalWaiting = (needs?.count ?? 0) + (cloud?.count ?? 0);
  const teamNews = phoneTeamNews({
    machines,
    chats,
    rows: teamRows,
    settled,
    waitingCount: totalWaiting,
    cloudUnread,
    helping: workspaceContext?.scope.role === "helper",
  });
  const needsSurface = phoneNeedsItems({
    chats,
    cloudNeeds: cloud,
    now,
    words: teamWords,
    formatTime,
  });
  const firstNeed = needsSurface.items[0] ?? null;
  const byId = new Map(chats.map((c) => [`${c.host}\n${c.row.chat}`, c]));
  // A card opens its chat on top of Home with its approval as a sheet again, even one closed before (Back returns here); a
  // chat that has gone from the list since the card was drawn opens nothing.
  const open = (to: NonNullable<CardGo>) => {
    if (to.kind === "more") return go({ kind: "more" });
    if (to.kind === "feed") return openFeed?.();
    if (to.kind === "manut") return cloud ? cloud.open() : go({ kind: "manut" });
    if (to.kind === "needs") return go({ kind: "needs" }, true);
    const chat = byId.get(`${to.place.host}\n${to.place.chat}`);
    if (chat) go({ kind: "chat", place: placeOf(chat) }, true);
  };
  // Route "See all N" to NeedsPage (with Back to Home) when Mac asks overflow visible Mac slots, or to Manut when
  // cloud-only asks overflow so the count on the button always matches what the destination screen shows.
  const seeAllNeeds =
    needsSurface.seeAllCount > 0
      ? needs
        ? () => go({ kind: "needs" }, true)
        : cloud
          ? () => cloud.open()
          : undefined
      : undefined;
  return (
    <HomeScreen
      words={words}
      greeting={words[`phone.${partOfDay(now)}`]}
      name={greetName(userName)}
      needs={
        needs || cloud
          ? {
              count: totalWaiting,
              title: firstNeed?.title ?? safeLine(needs ? needs.oldest.row.title : cloud!.title),
              face: firstNeed?.face ?? null,
              who: firstNeed?.who ?? null,
            }
          : null
      }
      // A Mac's ask opens its chat with its sheet, as before; with only the workspace's waiting, the Manut tab, where they are.
      openNeeds={() => (needs ? open({ kind: "chat", place: needsTarget(needs) }) : cloud?.open())}
      clear={clear}
      deck={deck}
      open={open}
      teamWords={teamWords}
      teamNews={teamNews}
      teamRows={teamRows}
      needsItems={needsSurface.items}
      needsTotal={needsSurface.total}
      needsSeeAllCount={needsSurface.seeAllCount}
      {...(seeAllNeeds ? { onSeeAllNeeds: seeAllNeeds } : {})}
      loading={
        // A phone with no Mac (signed in to the cloud only) has no Mac chats to promise.
        machines.entries.length === 0 ? null : clear && chats.length === 0 ? (
          <p className="hint pf-flat">{m.noChatsBody}</p>
        ) : settled ? null : (
          <Skeleton label={m.loadingChats} lines={["100%", "100%"]} />
        )
      }
      feed={feed}
      foot={<Notify m={m} notify={machines.notify} remote={machines} />}
      {...(workspaceContext !== undefined ? { workspaceContext } : {})}
    />
  );
}
