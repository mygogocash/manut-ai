import "./chat.css";
import "../threads/threads.css";
import { useEffect, useRef, useState } from "react";
import { Banner } from "@manut/ui-kit";
import { asksIn, getStore, useStore } from "../state/store";
import { Icon } from "../ui/icons";
import { Header } from "./parts/Header";
import { Timeline } from "./parts/Timeline";
import { answeringOnSend } from "./parts/Typing";
import { Composer } from "./parts/Composer";
import { promptsOf } from "./parts/promptHistory";
import { wantedJump } from "./parts/jump";
import { t } from "../i18n";
import { answersOnSend, can, runtimeKind } from "../runtime";
import { useShowingCache } from "../runtime/link";
import { olderMessageWords } from "../threads/ShowOlderMessages";
import { OLDER_IDLE, olderPress, type OlderUi } from "../pages/older";
import { BuddyMayReach } from "../jobs/MayReach";
import { AgentBoxAi, AgentBoxLevel, pickFolder, resumeTeam, stateOf, teammates, useAgentBox } from "./box/AgentBox";
import { slots } from "../features";
import { chatScope } from "./box/scope";
import { sendWords } from "./box/sendWords";
import { helpedShop } from "../lib/shops";
import { BUDDY } from "../lib/lead";
import { FirstRunAskCard } from "../onboarding/FirstRunAskCard";
import { ManutSuggestion } from "./suggest/ManutSuggestion";
import { ChatgptInlineOffer } from "../chatgpt/Chatgpt";
import { useConnection } from "../app/connection";
import { boxLimit } from "./parts/length";
import { useStuck } from "./useStuck";
import { AddFromChatBanner } from "../pages/AddFromChatBanner";
import { FreeGeminiPiiCard } from "./keyBox/FreeGeminiPiiCard";
import { NoAiSetupButton } from "./keyBox/NoAiSetupButton";
import { KeyLimitStopCard } from "./keyLimit/KeyLimitStopCard";
import { RouteStatusBar } from "./RouteStatusBar";
import { LocalChatBanners } from "./LocalChatBanners";
import { LongChatBar } from "./LongChatBar";
import { MAIN_BUDDY_CHAT_ID } from "../runtime/localChatLog";
import { useCharacters } from "../runtime/characters";
import { picksTeamModel } from "./model/teamModel";
import { CustomerChoiceCard } from "./CustomerChoiceCard";
import { ThreadChat } from "../threads/ThreadChat";
import "./chatU3.css";

/** The most pages read for one History hit in the main chat, matching `ShowOlderMessages`. */
const MAIN_HIT_PAGES_MAX = 40;

/** Show older at the top of a main chat whose runtime pages messages (local chats on this computer, item 400). */
function ShowOlderMainMessages({ bot }: { bot: string }) {
  const s = useStore();
  const [ui, setUi] = useState<OlderUi>(OLDER_IDLE);
  const mounted = useRef(true);
  const btn = useRef<HTMLButtonElement | null>(null);
  const wasFocused = useRef(false);
  const hostTimeline = useRef<HTMLElement | null>(null);
  const press = useRef<(() => Promise<void>) | null>(null);
  press.current ??= olderPress({
    ask: async () => {
      const el = btn.current;
      wasFocused.current = Boolean(el && typeof document !== "undefined" && document.activeElement === el);
      hostTimeline.current = el?.closest<HTMLElement>('[data-testid="timeline"]') ?? null;
      return getStore().actions.chatOlder(bot);
    },
    set: setUi,
    after: () => undefined,
    alive: () => mounted.current,
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const chat = s.chats[bot];
  const hasOlder = Boolean(chat?.older);
  // Reset any prior failed state across `chat.forget`/reopen or session changes so stale error UI never reappears.
  useEffect(() => {
    if (!hasOlder || !chat?.loaded) setUi(OLDER_IDLE);
  }, [bot, chat?.loaded, hasOlder, chat?.sessionId]);
  // When loading the last older page unmounts the focused Show older button, move focus to the timeline instead of body.
  useEffect(() => {
    if (!hasOlder && wasFocused.current) {
      wasFocused.current = false;
      const tl = hostTimeline.current;
      if (tl && tl.isConnected && (document.activeElement === document.body || document.activeElement === null)) {
        tl.focus({ preventScroll: true });
      }
    }
  }, [hasOlder]);
  const pages = useRef({ id: "", n: 0 });
  useEffect(() => {
    const id = wantedJump(bot);
    if (!id || !chat?.loaded || !chat.older || ui.step !== "idle") return;
    if (chat.items.some((it) => it.id === id)) return;
    if (pages.current.id !== id) pages.current = { id, n: 0 };
    if (pages.current.n >= MAIN_HIT_PAGES_MAX) return;
    pages.current.n += 1;
    void press.current?.();
  }, [bot, chat?.loaded, chat?.older, chat?.items, ui.step]);
  if (!hasOlder) return null;
  const words = olderMessageWords(ui);
  const reading = ui.step === "reading";
  return (
    <div className="th-older" data-testid="chat-older" data-state={ui.step} data-find-skip>
      {words.line && (
        <p role={words.alert ? "alert" : "status"} title={words.line} data-testid="chat-older-line">
          {words.line}
        </p>
      )}
      <button
        ref={btn}
        type="button"
        className="th-older-btn"
        aria-disabled={reading || undefined}
        aria-busy={reading || undefined}
        onClick={() => void press.current?.()}
        data-testid="chat-older-show"
      >
        {words.button}
      </button>
    </div>
  );
}

/** The selected bot's one main chat: header, timeline, composer. A chat that answers through the person's own coding
 *  agent (Buddy in Practice) has the chat box's own choices (item 80): the model and its effort and the approval level
 *  in the box, and Add context names a folder, a teammate or an action too. Any other member's model and reasoning are
 *  in the box as well (item 85f): the header names no model, as the Chat board's does not. */
export function Chat() {
  const s = useStore();
  const bot = s.bots.find((b) => b.name === s.selectedBot) ?? null;
  const box = useAgentBox(bot && !s.ui.thread ? bot.name : null);
  const conn = useConnection();
  const showingCache = useShowingCache();
  const stuck = useStuck(!bot && s.conn !== "open");
  const customChars = useCharacters(s.shops?.current ?? "");
  const customMentions = customChars.map((c) => ({ name: c.id, label: c.name }));
  if (!bot) {
    // no team member at all: one line that says so
    const none = s.conn === "open" && s.bots.length === 0;
    return (
      <div className="chat-empty" data-testid="chat-empty">
        {conn.trouble ? (
          // Check trouble before open-state empty branches so a cached unavailable connection still shows server trouble.
          <div className="chat-banner">
            <Banner tone="warn" icon={<Icon name="circle-alert" />} say={t("states.trouble.say")} testId="chat-trouble">
              {t("states.trouble")}
            </Banner>
          </div>
        ) : none ? (
          <span>{t("chat.noBotsHint")}</span>
        ) : s.conn === "open" ? (
          t("chat.pick")
        ) : stuck ? (
          // After about 8 seconds the wait is a plain banner with Try again (docs/design-audit.md, system states), never a forever spinner.
          <div className="chat-stuck" role="alert" data-testid="chat-stuck">
            <span>{t("chat.stuck")}</span>
            <button type="button" className="chat-stuck-act" onClick={() => window.location.reload()} data-testid="chat-stuck-retry">
              {t("failed.retry")}
            </button>
          </div>
        ) : (
          t("chat.connecting")
        )}
      </div>
    );
  }
  // a thread of this bot (sidebar tree): the same parts, fed by the thread's chat
  if (s.ui.thread) return <ThreadChat bot={bot} thread={s.ui.thread} />;
  const chat = s.chats[bot.name];
  const asking = asksIn(s, bot.name).length > 0;
  const helped = helpedShop(s.shops) !== null;
  // the runtime is away (its adapter reconnects by itself): the composer says so and waits, like a bot that is offline, and
  // once the app has been offline a moment a chip in the box says what it holds is kept (app/connection.ts, item 324)
  const away = !conn.open;
  const offline = bot.status === "offline" || away || showingCache;
  const Picker = slots.modelPicker;
  return (
    <>
      <Header bot={bot} />
      <div className="pane" data-pane={bot.name}>
        {conn.trouble && !conn.offline && (
          <div className="chat-banner">
            <Banner tone="warn" icon={<Icon name="circle-alert" />} say={t("states.trouble.say")} testId="chat-trouble">
              {t("states.trouble")}
            </Banner>
          </div>
        )}
        <LocalChatBanners
          botName={bot.name}
          chatId={MAIN_BUDDY_CHAT_ID}
          onNewChat={bot.host || bot.status === "offline" ? undefined : () => void s.newThreadWith(bot.name, "", false)}
        />
        {/* a replay of words already in this chat (Regenerate, Try again) is not the next message the box's "Reply there" chip was set for:
            it goes without the chip, which stays for that message */}
        <Timeline
          bot={bot}
          answersOnSend={answersOnSend()}
          onRegenerate={(text) => void s.sendAway(bot.name, text)}
          onContinue={() => s.sendAway(bot.name, t("ans.continuePrompt"))}
          continueDisabled={chat?.turn ? t("ans.continueBusy") : offline ? t("ans.continueOffline") : undefined}
          onStop={() => void s.interrupt()}
          before={<ShowOlderMainMessages key={bot.name} bot={bot.name} />}
          after={
            <>
              {bot.name === BUDDY && !helped && (
                <>
                  <FirstRunAskCard
                    where="chat"
                    onPickStarter={(words) => getStore().dispatch({ type: "ui.draft", bot: bot.name, text: words })}
                  />
                  <ManutSuggestion running={!!chat?.turn} />
                </>
              )}
              <ChatgptInlineOffer chatKey={bot.name} items={chat?.items} running={!!chat?.turn} />
            </>
          }
        />
        <AddFromChatBanner chatKey={bot.name} items={chat?.items} />
        <NoAiSetupButton botName={bot.name} />
        <FreeGeminiPiiCard chatKey={bot.name} />
        <KeyLimitStopCard chatKey={bot.name} />
        <LongChatBar
          chatKey={bot.name}
          bot={bot}
          running={!!chat?.turn || (answersOnSend() && answeringOnSend(chat))}
          offline={offline}
          helped={helped}
          onStartClean={bot.host || offline ? undefined : () => void s.newThreadWith(bot.name, "", false)}
        />
        {bot.name === BUDDY && !helped && !showingCache && (
          <CustomerChoiceCard shop={s.shops.current} chatKey={bot.name} />
        )}
        <Composer
          routeStatus={(attached) => <RouteStatusBar chatKey={bot.name} bot={bot} toolRequested={attached} />}
          key={bot.name}
          bot={bot}
          running={!!chat?.turn}
          asking={asking}
          offline={bot.status === "offline" || away}
          offlineText={conn.trouble ? t("states.trouble.say") : away ? t("chat.connecting") : undefined}
          away={conn.away}
          maxChars={boxLimit()}
          skills
          // the + menu lists a bot's plugins only when the runtime has any (and a Plugins page to manage them on)
          plugins={can("plugins")}
          history={promptsOf(chat?.items)}
          // words alone go only while the box's own workspace is shown: during a switch, or once another is shown, the box keeps them and
          // says why (item 375). Only what the person typed for whoever the chat is with (`typed`) may be a request that Manut gives to the
          // team (item 383c3c): not a message the box brought other words into, nor words sent again, nor words the app writes
          onSend={(text, how, _key, shop, _settle, typed) => sendWords(s, shop, () => void s.send(text, how, typed))}
          // the box's own workspace goes with it: its files are checked after Send, and a switch meanwhile must not send them to the
          // member of the same name in the workspace shown by then (item 375)
          onSendFiles={(text, files, how, _key, _taken, shop) => s.sendWithFiles(text, files, how, bot.name, shop)}
          // Buddy's own coding agent takes no message mid-answer (buddy_chat.rs refuses a steer); a member's chat does
          steers={!box}
          onStop={() => void s.interrupt()}
          reply={s.replyTo[bot.name] ?? null}
          onClearReply={() => s.setReplyTo(null, bot.name)}
          onNewThread={bot.host || bot.status === "offline" ? undefined : (first) => void s.newThreadWith(bot.name, first, false, { mayGive: true })}
          // a member with no box of its own (once the runtime said so, so Buddy's box does not flash a second model first),
          // on a runtime whose models the person picks: Connected answers with the API's, so its box has no model menu
          tools={box ? <AgentBoxLevel bot={bot.name} box={box} /> : undefined}
          toolsEnd={box ? <AgentBoxAi bot={bot.name} box={box} /> : Picker && (can("models") || picksTeamModel(bot.name, s.shops)) && s.agentBox[bot.name] === null ? <Picker bot={bot} chat={chat} inBox /> : undefined}
          onFolder={box ? pickFolder : undefined}
          mentions={
            box
              ? [
                  ...teammates(s.bots, bot.name, stateOf(s)),
                  ...customMentions,
                ]
              : undefined
          }
          onAddMember={() => s.openAddMember(null)}
          onResumeMember={() => resumeTeam(s)}
          actions={!!box}
          // the box in two rows in every chat (item 324, the design system's Composer): the words across it, the bar under them
          rows
          voice={!!box}
          // a note or another chat's context made in this shop goes only to this shop's chats (item 97)
          scope={chatScope(bot.name, s.shops.current, null, null)}
          // on Connected, the conversations Buddy may ask to reach from here, each only after a card (item 102l-3)
          foot={runtimeKind() === "http" ? <BuddyMayReach chatKey={bot.name} /> : undefined}
        />
      </div>
    </>
  );
}
