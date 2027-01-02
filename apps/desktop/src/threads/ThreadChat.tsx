// A thread of a bot in the main column: the chat's own header (title, Bypass/workspace/character marks, Team's work
// when it is a task, and on the right the cost, overlapping faces and "..." menu with in-place rename; item 383c4d),
// timeline and composer, fed by the thread's chat (`fold:<bot>:<thread>`).
import "../chat/chat.css";
import "./threads.css";
import { useRef } from "react";
import { Banner } from "@manut/ui-kit";
import { asksIn, useStore } from "../state/store";
import { Icon } from "../ui/icons";
import type { Bot } from "../lib/protocol";
import { CostLine, WorkspaceModeBadge } from "../chat/parts/Header";
import { Timeline } from "../chat/parts/Timeline";
import { answeringOnSend } from "../chat/parts/Typing";
import { Composer } from "../chat/parts/Composer";
import { promptsOf } from "../chat/parts/promptHistory";
import { Avatar } from "../ui";
import { t } from "../i18n";
import { threadKey } from "./types";
import { kindWord } from "./kind";
import { rowStatus } from "./ThreadTree";
import { ThreadFaces } from "./ThreadFaces";
import { AgentBoxAi, AgentBoxLevel, BuddySkipMark, pickFolder, resumeTeam, stateOf, teammates, useAgentBox } from "../chat/box/AgentBox";
import { chatScope } from "../chat/box/scope";
import { sendWords } from "../chat/box/sendWords";
import { slots } from "../features";
import { answersOnSend, can, runtimeKind } from "../runtime";
import { useCharacters } from "../runtime/characters";
import { startedOrigin, useShowingCache } from "../runtime/link";
import { CharacterPill } from "../chat/parts/CharacterPill";
import { picksTeamModel } from "../chat/model/teamModel";
import { BuddyMayReach } from "../jobs/MayReach";
import { ShowOlderMessages } from "./ShowOlderMessages";
import { useConnection } from "../app/connection";
import { boxLimit } from "../chat/parts/length";
import { ANSWER_FACE } from "../chat/parts/faceSize";
import { AddFromChatBanner } from "../pages/AddFromChatBanner";
import { FreeGeminiPiiCard } from "../chat/keyBox/FreeGeminiPiiCard";
import { NoAiSetupButton } from "../chat/keyBox/NoAiSetupButton";
import { KeyLimitStopCard } from "../chat/keyLimit/KeyLimitStopCard";
import { ChatgptInlineOffer } from "../chatgpt/Chatgpt";
import { RouteStatusBar } from "../chat/RouteStatusBar";
import { LocalChatBanners } from "../chat/LocalChatBanners";
import { LongChatBar } from "../chat/LongChatBar";
import { helpedShop } from "../lib/shops";
import { BUDDY } from "../lib/lead";
import { chatRowActions, renameLineFor } from "../sidebar/chatActions";
import { rowExtra } from "../sidebar/ChatList";
import { MoreButton, useRowMenu } from "../sidebar/RowMenu";
import { threadRowKey, useRowMarks } from "../sidebar/rows";
import { shareLine } from "../sidebar/ShareChat";
import { useChatRename } from "../sidebar/useChatRename";
import { CustomerChoiceCard } from "../chat/CustomerChoiceCard";
import "../chat/chatU3.css";

export function ThreadChat({ bot, thread }: { bot: Bot; thread: string }) {
  const s = useStore();
  const key = threadKey(bot.name, thread);
  const chat = s.chats[key];
  const row = (s.threads[bot.name] ?? []).find((r) => r.thread === thread);
  const title = row?.title || t("thread.untitled");
  // the connection is away: the box waits as the main chat's does (chat/Chat.tsx), with the same chip once the app is offline
  const conn = useConnection();
  const away = !conn.open;
  // a thread that answers through the person's own coding agent has the chat box's own choices, as its main chat does
  const box = useAgentBox(bot.name, thread);
  // the team's work, which Connected lists beside the chats with Manut, takes no message from here (`task_thread`, runtime/http/host.ts):
  // it offers nothing that goes with one
  const talks = row?.kind !== "task";
  const Picker = slots.modelPicker;
  const characters = useCharacters(s.shops.current ?? "");
  const marks = useRowMarks();
  const offline = useShowingCache();
  const origin = startedOrigin();
  const moreBtn = useRef<HTMLButtonElement>(null);
  const rowKey = threadRowKey(bot.name, thread);
  const working = row ? rowStatus(s, bot.name, row) === "running" : !!chat?.turn;
  const actions = row
    ? chatRowActions({ bot: bot.name, thread, title, kind: row.kind, link: row.link, origin, renameThread: s.renameThread })
    : {};
  const rename = useChatRename({
    key: `${bot.name}:${thread}`,
    title,
    rename: actions.rename,
    offline,
    workspace: s.shops.current,
    returnFocusTo: moreBtn,
  });
  const menu = useRowMenu({
    rowKey,
    kind: "chat",
    mark: marks[rowKey],
    name: title,
    working,
    extra: rowExtra({ ...actions, working }, offline),
    rename: renameLineFor(actions.rename, actions.renameWhy, offline, rename.start),
    share: shareLine(actions.remove, offline),
  });
  const kindLabel = row ? kindWord(row.kind) : null;
  const helped = helpedShop(s.shops) !== null;
  // the thread's chat stands in for a bot in the timeline and composer (its key, the bot's own picture and model)
  const as: Bot = { ...bot, name: key, model: chat?.model || bot.model, running: !!chat?.turn };
  return (
    <>
      <header className="head th-head" data-testid="thread-header">
        {rename.renaming ? (
          <div className="th-rename-wrap">
            <input ref={rename.inputRef} className="th-rename" {...rename.inputProps} />
            {rename.error && (
              <span id={rename.errId} className="th-rename-err" role="alert" data-testid="row-rename-error">
                {rename.error}
              </span>
            )}
          </div>
        ) : (
          <span className="head-title th-head-title" data-testid="thread-title" title={title}>
            {title}
          </span>
        )}
        {/* Bypass on in this thread (item 356), as its main chat's header marks it */}
        <BuddySkipMark box={box} />
        <WorkspaceModeBadge />
        {bot.is_default && talks && <CharacterPill />}
        {/* only the team's work keeps its kind pill now that Recents holds chats alone (item 383c4d) */}
        {row && kindLabel && (
          <span className="th-head-kind" data-testid="thread-kind" data-kind={row.kind}>
            {kindLabel}
          </span>
        )}
        <div className="head-right th-head-right" data-testid="thread-head-right">
          {chat?.spent && <CostLine spent={chat.spent} />}
          <ThreadFaces bot={bot} chatKey={key} sourceLabel={row?.title || bot.display_name} items={chat?.items} />
          <MoreButton name={title} onOpen={menu.open} className="th-more" testId="thread-more" buttonRef={moreBtn} />
          {menu.menu}
        </div>
      </header>
      <div className="pane" data-pane={key} data-testid="thread-chat" data-thread={thread}>
        {conn.trouble && !conn.offline && (
          <div className="chat-banner">
            <Banner tone="warn" icon={<Icon name="circle-alert" />} say={t("states.trouble.say")} testId="chat-trouble">
              {t("states.trouble")}
            </Banner>
          </div>
        )}
        <LocalChatBanners
          botName={bot.name}
          chatId={thread}
          onNewChat={bot.host || bot.status === "offline" ? undefined : () => void s.newThreadWith(bot.name, "", false)}
        />
        <Timeline
          bot={as}
          face={<Avatar bot={bot.name} size={ANSWER_FACE} />}
          connectionNotice={false}
          answersOnSend={answersOnSend()}
          // Regenerate sends the last message again through the same send the box uses, so its approvals are asked as ever (item 302)
          onRegenerate={(text) => void s.threadSend(bot.name, thread, text)}
          onContinue={talks ? () => s.threadSend(bot.name, thread, t("ans.continuePrompt")) : undefined}
          continueDisabled={chat?.turn ? t("ans.continueBusy") : bot.status === "offline" || away || offline ? t("ans.continueOffline") : undefined}
          onStop={() => void s.threadInterrupt(bot.name, thread)}
          // on Connected, a conversation with more than its newest 50 messages starts with Show older (item 102l-6)
          before={<ShowOlderMessages key={key} bot={bot.name} thread={thread} />}
          emptyHint={
            !chat?.turn && (
              <div className="th-empty" data-testid="thread-empty">
                {t("thread.newHint", { name: bot.display_name })}
              </div>
            )
          }
          after={<ChatgptInlineOffer chatKey={key} items={chat?.items} running={!!chat?.turn} />}
        />
        <AddFromChatBanner chatKey={key} items={chat?.items} />
        <NoAiSetupButton botName={bot.name} />
        {bot.name === BUDDY && <FreeGeminiPiiCard chatKey={key} />}
        {bot.name === BUDDY && <KeyLimitStopCard chatKey={key} />}
        <LongChatBar
          chatKey={key}
          bot={bot}
          thread={thread}
          threadRow={row}
          running={!!chat?.turn || (answersOnSend() && answeringOnSend(chat))}
          offline={bot.status === "offline" || away || offline}
          helped={helped}
          onStartClean={bot.host || bot.status === "offline" || away || offline ? undefined : () => void s.newThreadWith(bot.name, "", false)}
        />
        {bot.name === BUDDY && talks && !helped && !(bot.status === "offline" || away || offline) && (
          <CustomerChoiceCard shop={s.shops.current} chatKey={key} />
        )}
        <Composer
          routeStatus={(attached) => <RouteStatusBar chatKey={key} bot={bot} toolRequested={attached} />}
          key={key}
          bot={as}
          running={!!chat?.turn}
          asking={asksIn(s, key).length > 0}
          history={promptsOf(chat?.items)}
          offline={bot.status === "offline" || away}
          offlineText={conn.trouble ? t("states.trouble.say") : away ? t("chat.connecting") : undefined}
          away={conn.away}
          maxChars={boxLimit()}
          // words alone go only while the box's own workspace is shown, as a main chat's (item 375), and may be given out as those (item 383c3c)
          onSend={(text, how, _key, shop, _settle, typed) => sendWords(s, shop, () => void s.threadSend(bot.name, thread, text, how, typed))}
          onStop={() => void s.threadInterrupt(bot.name, thread)}
          // `./chat` (or its old name `./thread`) here opens a sibling thread under the same bot, as it does in the bot's main chat
          onNewThread={bot.host || bot.status === "offline" ? undefined : (first) => void s.newThreadWith(bot.name, first, false, { mayGive: true })}
          // with the workspace the box was opened in, as a main chat's (item 375), where a file goes with a message of any chat (item 383c4a)
          onSendFiles={can("threadFiles") && talks ? (text, files, how, _key, _taken, shop) => s.threadSendWithFiles(bot.name, thread, text, files, how, shop) : undefined}
          // a thread answering through the person's own coding agent takes no message mid-answer, as its main chat
          steers={!box}
          tools={box ? <AgentBoxLevel bot={bot.name} thread={thread} box={box} /> : undefined}
          // the team's own model, which every chat with Manut answers with, is named and picked here as in his main chat (item 383c4a)
          toolsEnd={
            box ? (
              <AgentBoxAi bot={bot.name} thread={thread} box={box} />
            ) : Picker && talks && picksTeamModel(bot.name, s.shops) ? (
              <Picker bot={bot} chat={chat} chatKey={key} inBox />
            ) : undefined
          }
          onFolder={box ? pickFolder : undefined}
          mentions={box ? [...teammates(s.bots, bot.name, stateOf(s)), ...characters.map((c) => ({ name: c.id, label: c.name }))] : undefined}
          onAddMember={() => s.openAddMember(null)}
          onResumeMember={() => resumeTeam(s)}
          actions={!!box}
          // two rows, as in every chat (item 324)
          rows
          voice={!!box}
          // a note or another chat's context made in this shop goes only to this shop's chats (item 97)
          scope={chatScope(key, s.shops.current, null, null)}
          // on Connected, the other conversations Buddy may ask to reach from this one, each only after a card (item 102l-3)
          foot={runtimeKind() === "http" ? <BuddyMayReach chatKey={key} /> : undefined}
        />
      </div>
    </>
  );
}
