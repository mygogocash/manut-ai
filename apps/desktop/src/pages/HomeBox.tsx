// Home's ask box (item 248): the chat's own box, not a copy of it. It is the Composer every chat draws (chat/parts/Composer.tsx),
// standing in for no chat: its key is `home` (HOME_BOX), so what is typed in it is kept as any chat's unsent text is
// (app/drafts.ts), and Cmd+S puts it aside in Drafts as written on Home. A person gets here what a chat gives: the +, for
// pictures and files (a message with them goes through the same attach as a chat's), a folder and a teammate for Buddy, the
// model with its effort and the approval level of Buddy's box, up and down to walk what was sent before in any chat
// (chat/box/promptLog.ts), and sending.
//
// What is Home's own. Where a message goes is the mode's (home.ts `askRoute`): Buddy's main chat for Chat, a new thread with Kit
// for Make. Enter does what Settings says (open the chat it started, or stay here) and Cmd+Enter the other
// (chat/box/keys.ts `staysHome`); the box tells which key sent. A chat that does not exist yet, under a member whose box the
// runtime lists, has its model, effort and approval level picked in the box before it exists: those picks are held here and go
// with the first message (the store's `newThreadWith` sets them before that message goes). No mode reaches that since Chat
// went to the main chat (3 Dec 2026), as Kit has no box; the decisions file says why it stays. Words left unsent when the person
// leaves Home or the app closes go to Drafts, as they always did, so the next new chat starts from an empty box.
//
// Make on Connected (item 251f): where the team has no Kit, Make may start a lane on this Mac instead (`route.to === "lane"`).
// That send is the Code page's own start (`startNextLane`) and reaches nothing of the team's, so the box shows no member's
// controls, no teammates and no + for it (a lane is started with words alone), and Send's tooltip says where the lane starts.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Composer } from "../chat/parts/Composer";
import { AgentBoxTools, pickFolder, teammates, useAgentBox } from "../chat/box/AgentBox";
import { chatScope } from "../chat/box/scope";
import { modLabel, staysHome, type AfterSend } from "../chat/box/keys";
import { getDraft, leftOfDraft, onDraftChange, setDraft } from "../app/drafts";
import { stashDraft } from "../app/stash";
import { t } from "../i18n";
import type { Bot } from "../lib/protocol";
import { getStore, useStore, type BoxChange, type OutFile } from "../state/store";
import { folderName } from "../sessions/agents";
import { getSessions } from "../sessions/sessions";
import { startNextLane } from "../code/NextStep";
import { HOME_BOX, liveChoice, MODE_WORDS, newChatBox, sendAsk, type AskRoute, type HomeMode, type Sent } from "./home";

export interface HomeBoxProps {
  mode: HomeMode;
  /** where an ask goes; null while there is nobody to take it */
  route: AskRoute | null;
  /** what Enter does here (Settings › General › Chat box); Cmd+Enter does the other */
  after: AfterSend;
  /** a send begins: the line that said where the last one went is no longer news */
  onBegin?: () => void;
  /** an ask went: where, its words, and whether the person stayed on Home (Cmd+Enter, or Enter when Settings says so) */
  onSent: (sent: Sent, words: string, stay: boolean) => void;
}

export function HomeBox({ mode, route, after, onBegin, onSent }: HomeBoxProps) {
  const s = useStore();
  const words = MODE_WORDS[mode];
  // the member the ask goes to; none for a lane on this Mac, which is no member's chat
  const team = route && route.to !== "lane" ? route.bot : null;
  const lane = route?.to === "lane" ? route.mac : null;
  const member = team ? s.bots.find((b) => b.name === team) : undefined;
  // Buddy's box (the model, its effort and the approval level), read from its main chat; none for a member whose chat answers
  // through no coding agent of the person's (Kit), which shows no controls here as its own chat shows none
  const box = useAgentBox(team);
  // a new thread has no choices of its own yet: its box is what the agent lists with the picks made here
  const fresh = route?.to === "thread";
  const [picks, setPicks] = useState<BoxChange>({});
  const [sendError, setSendError] = useState<string | null>(null);
  // a send is on its way: its words are going, not left, so leaving Home meanwhile keeps nothing of them as a draft
  const going = useRef(false);
  // an error line goes as soon as the person types again
  const typed = useSyncExternalStore(onDraftChange, () => getDraft(HOME_BOX), () => "");
  useEffect(() => setSendError(null), [typed]);

  // Words left unsent in this box are a new chat's draft: leaving Home, or the app closing, keeps them in Drafts at the top of
  // this page (app/stash.ts), so the next new chat starts from an empty box and nothing typed is lost.
  useEffect(() => {
    const keep = () => {
      if (going.current) return;
      const text = getDraft(HOME_BOX);
      if (!text.trim()) return;
      setDraft(HOME_BOX, "");
      void stashDraft({ text, from: HOME_BOX }).catch(() => undefined);
    };
    window.addEventListener("pagehide", keep);
    return () => {
      window.removeEventListener("pagehide", keep);
      // after the box's own cleanup, which puts the text typed before an up-arrow walk back as the draft (Composer.tsx)
      queueMicrotask(keep);
    };
  }, []);

  /** Send what the box holds where the mode says. A thread that could not be made, or a file that could not be attached, sends
   *  nothing and says false (or throws, for the box to show), so the box keeps the words and the files. */
  const go = async (text: string, files: OutFile[], key: "enter" | "cmd" = "enter"): Promise<boolean> => {
    const sent = text.trim();
    if (!route || going.current || (!sent && !files.length)) return false;
    const stay = staysHome(key, after);
    // what this send takes from the box: the draft as it stands now, to tell it from words typed while the send is on its way
    const drafted = getDraft(HOME_BOX);
    going.current = true;
    onBegin?.();
    setSendError(null);
    const store = getStore();
    // The store reports a failed request only through lastError: clear it, then look after the call, as the model picker does.
    store.dispatch({ type: "error", message: null });
    try {
      // what was picked for a chat not made yet goes with its first message, checked again against what the agent lists now
      const choice = fresh && box ? liveChoice(box, picks) : undefined;
      // a lane is started the way the Code page's box starts one, and nothing of it goes to the team's runtime
      const to = await sendAsk(s, route, sent, stay, { files, choice }, (p) => startNextLane(getSessions(), p));
      if (!to) {
        setSendError(store.getState().lastError || t("card.notTaken"));
        return false;
      }
      // these words went: the box does not hold them when Home is shown again, whether or not the person left for the chat. Words
      // typed while the send was on its way are the next message's and stay (the box itself does the same, Composer.tsx `spend`).
      setDraft(HOME_BOX, leftOfDraft(drafted, getDraft(HOME_BOX)));
      setPicks({});
      onSent(to, sent, stay);
      return true;
    } finally {
      going.current = false;
    }
  };

  const bot: Bot = { name: HOME_BOX, display_name: member?.display_name ?? t("home.title"), is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const shown = box && fresh ? newChatBox(box, picks) : box;
  return (
    <div className="hbox" data-testid="home-box">
      <Composer
        bot={bot}
        running={false}
        offline={false}
        steers={false}
        rows
        autoFocus={false}
        // nobody to take the ask: the box keeps what is typed and Send waits, as the old box did
        canSend={!!route}
        // the box is named for where the ask goes, so each mode's name reaches a screen reader too
        placeholder={t(words.placeholder)}
        label={t(words.title)}
        // a lane opens whichever key sends it, so its tooltip says where it starts and nothing of Cmd+Enter
        sendTitle={
          lane
            ? t("home.sendLane", { folder: folderName(lane.folder), agent: lane.agentWord })
            : t(after === "stay" ? "home.sendStays" : "home.sendOpens", { mod: modLabel() })
        }
        onSend={(text, _how, key) => go(text, [], key)}
        onSendFiles={lane ? undefined : (text, files, _how, key) => go(text, files, key)}
        onStop={() => undefined}
        tools={
          shown && team ? (
            <AgentBoxTools
              bot={team}
              box={shown}
              // the box sits high on the page: its menus open below it, where a chat's open above its box
              side="bottom"
              // for a chat not made yet the pick is kept here; for Buddy's main chat it is set there, as in the chat itself
              onChoose={
                fresh
                  ? async (change) => {
                      setPicks((cur) => ({ ...cur, ...change }));
                      return null;
                    }
                  : undefined
              }
            />
          ) : undefined
        }
        onFolder={box ? pickFolder : undefined}
        mentions={box && team ? teammates(s.bots, team) : undefined}
        // a note or another chat's context made in this shop goes only to this shop's chats (item 97)
        scope={chatScope(HOME_BOX, s.shops.current, null, null)}
        foot={
          sendError ? (
            <p className="err" role="alert" data-testid="home-send-error">
              {t("card.notSent", { error: sendError })}
            </p>
          ) : undefined
        }
      />
    </div>
  );
}
