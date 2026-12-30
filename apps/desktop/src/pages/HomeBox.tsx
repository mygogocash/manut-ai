// Home's ask box (item 248): the chat's own box, not a copy of it. It is the Composer every chat draws (chat/parts/Composer.tsx),
// standing in for no chat: its key is `home` (HOME_BOX), so what is typed in it is kept as any chat's unsent text is
// (app/drafts.ts), and Cmd+S puts it aside in Drafts as written on Home. A person gets here what a chat gives: the +, for
// pictures and files (a message with them goes through the same attach as a chat's), a folder and a teammate for Buddy, the
// model with its effort and the approval level of Buddy's box, up and down to walk what was sent before in any chat
// (chat/box/promptLog.ts), and sending.
//
// What is Home's own. Where a message goes is who gets it (item 382b, home.ts `recipients`), whom the first chip in the bar names and
// changes (WhoGets.tsx): Manut unless changed. Each thing asked starts a chat of its own (item 383c4b), Manut's too but on a gateway of
// one's own, where it goes to his main chat. Enter does what Settings says (open the chat it started, or stay here) and Cmd+Enter the other
// (chat/box/keys.ts `staysHome`); the box tells which key sent. A chat that does not exist yet, with a member whose box the runtime lists
// (Manut's, in Practice), goes on with the AI picked for them, so one picked here is set in their main chat, which it goes on from. How much
// is asked before anything acts does not go on: a level picked here is held for the next chat with that member, in the workspace shown,
// and goes with its first message (the store's `newThreadWith` sets it before that message goes). Words left unsent when the person leaves
// Home or the app closes go to Drafts, as they always did, so the next new chat starts from an empty box. A workspace's box keeps its own
// words while another workspace is shown (item 361, app/draftScope.ts): switching back finds them where they were left.
//
// Kit on this Mac (item 251f): where the team has no Kit to ask, Kit may be asked as a lane here instead (`route.to === "lane"`).
// That send is the Code page's own start (`startNextLane`) and reaches nothing of the team's, so the box shows no member's
// controls, no teammates and no + for it (a lane is started with words alone), and Send's tooltip says where the lane starts. Files that
// were added for someone else wait in the box with the reason, and the words wait with them.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Composer } from "../chat/parts/Composer";
import { FreeGeminiPiiCard } from "../chat/keyBox/FreeGeminiPiiCard";
import { RouteStatusBar } from "../chat/RouteStatusBar";
import { BUDDY } from "../lib/lead";
import { AgentBoxAi, AgentBoxLevel, pickFolder, resumeTeam, stateOf, teammates, useAgentBox } from "../chat/box/AgentBox";
import { chatScope } from "../chat/box/scope";
import { modLabel, staysHome, type AfterSend } from "../chat/box/keys";
import { dropUnsentWords, getDraft, onDraftChange, setDraft, unsentWordsOf, wordsBack } from "../app/drafts";
import { stashDraft } from "../app/stash";
import { onNewChat } from "../app/newChat";
import { shopOf, useDraftGen } from "../app/draftScope";
import type { Away } from "../app/connection";
import { boxLimit } from "../chat/parts/length";
import { t } from "../i18n";
import type { Bot } from "../lib/protocol";
import { getStore, useStore, type BoxChange, type OutFile } from "../state/store";
import { folderName } from "../sessions/agents";
import { getSessions } from "../sessions/sessions";
import { startNextLane } from "../code/NextStep";
import { HOME_BOX, liveLevel, newChatBox, sendAsk, type Recipient, type RecipientKey, type Sent } from "./home";
import { WhoGets } from "./WhoGets";

export interface HomeBoxProps {
  /** who gets an ask, and so where it goes; null while there is nobody to take it */
  to: Recipient | null;
  /** everyone who can be picked in the bar, `to` among them */
  recipients: readonly Recipient[];
  /** someone was picked in the bar */
  onTo: (key: RecipientKey) => void;
  /** what Enter does here (Settings › General › Chat box); Cmd+Enter does the other */
  after: AfterSend;
  /** No connection (item 324, the flow's Offline; app/connection.ts): the box still takes words, kept as this box's draft, and
   *  Send waits for the connection, with a chip that says so once the app is offline. */
  away?: Away;
  /** Pause everyone holds (HomePaused): the placeholder reminds the person they can draft ahead until they resume. */
  paused?: boolean;
  /** a send begins: the line that said where the last one went is no longer news */
  onBegin?: () => void;
  /** an ask left the box: where to (and what went wrong there, `Sent.refused`), its words, and whether the person stayed on Home (Cmd+Enter, or
   *  Enter when Settings says so). Told only while the workspace the box was opened in is the one shown, with no switch on its way (item 375):
   *  what it started is that workspace's. */
  onSent: (sent: Sent, words: string, stay: boolean) => void;
}

/** How many Home boxes are mounted. The shared `HOME_BOX` draft belongs to whichever one is, so a box that was left while its file check
 *  ran must not stash it when the check ends if a new box has taken it over (CodeRabbit, 5 Dec 2026). */
let mountedBoxes = 0;
/** The detach of the one close listener a left box keeps while its words wait in Home's draft. A new box that mounts takes the draft over
 *  and drops it, so two boxes never both answer a close for the one draft (CodeRabbit, 6 Dec 2026, on #506). */
let retained: (() => void) | null = null;

/** Pending approval pick held for a chat not made yet, keyed by workspace and member. */
type HeldPick = { readonly level: string; readonly token: object };
const heldKey = (shop: string, bot: string) => `${shop}\u0000${bot}`;

export function HomeBox({ to, recipients, onTo, after, away = false, paused = false, onBegin, onSent }: HomeBoxProps) {
  const s = useStore();
  const route = to?.route ?? null;
  // the member the ask goes to; none for a lane on this Mac, which is no member's chat
  const team = route && route.to !== "lane" ? route.bot : null;
  const lane = route?.to === "lane" ? route.mac : null;
  const member = team ? s.bots.find((b) => b.name === team) : undefined;
  // who gets the ask, by the name the bar's chip gives them: the box asks "What needs doing?" whoever that is, and is read as "Message
  // Manut". With nobody to take it yet the box names the app.
  const who = to?.name ?? t("home.brand");
  // Buddy's box (the model, its effort and the approval level), read from its main chat; none for a member whose chat answers
  // through no coding agent of the person's (Kit), which shows no controls here as its own chat shows none
  const box = useAgentBox(team);
  // a chat not made yet has no box of its own, so the level picked for it waits here, keyed by workspace and member: a yes to one chat
  // with one member of one workspace's team, never given to another and never lost when another workspace or member picks its own
  const fresh = route?.to === "thread";
  const here = s.shops.current ?? "";
  const [held, setHeld] = useState<Readonly<Record<string, HeldPick>>>({});
  const signOutGen = useDraftGen();
  // A deliberate sign-out clears every workspace's pending approval pick so the next signed-in person starts fresh.
  useEffect(() => setHeld({}), [signOutGen]);
  const pickKey = team ? heldKey(here, team) : null;
  const pick = pickKey ? held[pickKey] : undefined;
  const level = pick?.level;
  const [sendError, setSendError] = useState<string | null>(null);
  // a send is on its way: its words are going, not left, so leaving Home meanwhile keeps nothing of them as a draft
  const going = useRef(false);
  // a send with files is checking them before it hands them here (Composer `onSendingFiles`): its words are not left either
  const checking = useRef(false);
  // what an unmounted box still does when its check ends (see the cleanup of the effect below)
  const afterCheck = useRef<(() => void) | null>(null);
  // an error line goes as soon as the person types again, or picks someone else: it was about who got it
  const typed = useSyncExternalStore(onDraftChange, () => getDraft(HOME_BOX), () => "");
  const toKey = to?.key;
  useEffect(() => setSendError(null), [typed, toKey]);
  // Who is picked at this moment: a send takes a while, and why it failed is no news about somebody picked since. (One that failed because
  // the workspace moved throws, and says so in the box of its own workspace.)
  const pickedNow = useRef(toKey);
  pickedNow.current = toKey;

  // Words left unsent in this box are a new chat's draft: leaving Home, or the app closing, keeps them in Drafts at the top of
  // this page (app/stash.ts), so the next new chat starts from an empty box and nothing typed is lost.
  useEffect(() => {
    const keep = (closing: boolean) => {
      // A send already handed here (`going`) holds these words: none of them are left. A send still checking its files (`checking`)
      // holds them only while the person is leaving Home, where it goes on and may go. A page that closes takes the send with it, and
      // nothing has been given the files yet, so the typed words and the file's words are all that is left of it and go to Drafts.
      if (going.current || (checking.current && !closing)) return;
      // The app closing with a file made by Attach as file in the box: the file goes with the page, so its words go to Drafts in front
      // of what was typed. Home's draft is not in the restart snapshot, so Drafts is where they come back from. Leaving Home takes none
      // of the kept words: the box's own cleanup has put its files' words in the draft already, and any still kept are a send's.
      const unsent = closing ? unsentWordsOf(HOME_BOX) : "";
      const text = unsent ? wordsBack([unsent], getDraft(HOME_BOX)).text : getDraft(HOME_BOX);
      if (closing) dropUnsentWords(HOME_BOX);
      if (!text.trim()) return;
      setDraft(HOME_BOX, "");
      void stashDraft({ text, from: HOME_BOX }).catch(() => undefined);
    };
    let left = false;
    const detach = () => {
      window.removeEventListener("pagehide", closing);
      afterCheck.current = null;
      if (retained === detach) retained = null;
    };
    // A box that has been left and kept its listener has done its job once it has handled a close: the words are in Drafts.
    const closing = () => {
      keep(true);
      if (left) detach();
    };
    // A box left earlier that kept its listener hands the draft to this one, which has its own (`going` here protects it, not there).
    retained?.();
    window.addEventListener("pagehide", closing);
    mountedBoxes += 1;
    return () => {
      mountedBoxes -= 1;
      left = true;
      // A person who left Home while a send was still checking its files has kept nothing in Drafts (the send goes on and may go), so
      // nothing owns those words if the app then closes. This box stays their owner past its unmount: its close listener stays until
      // the check ends. A check that fails puts the words back as Home's draft (Composer `releaseFailed`), as it always did, and a
      // send that went has emptied it. Home's draft is not in the restart snapshot, so while the words a failed check put back are
      // still the draft and no new box holds it, the close listener stays attached: a close after that keeps them in Drafts instead
      // of dropping them (CodeRabbit, 5 Dec 2026). They are not moved to Drafts at the end of the check, they stay Home's draft, where
      // the next Home box finds them. A send that went left nothing, and a new box has its own listener, so those detach.
      if (checking.current) {
        afterCheck.current = () => {
          if (mountedBoxes === 0 && getDraft(HOME_BOX).trim()) {
            // still the draft's keeper: until a new box mounts or a close has been handled
            retained = detach;
            return;
          }
          detach();
        };
      } else {
        detach();
      }
      // after the box's own cleanup, which puts the text typed before an up-arrow walk back as the draft (Composer.tsx)
      queueMicrotask(() => keep(false));
    };
  }, []);

  /** Send what the box holds to who gets it. A thread that could not be made, or a file that could not be attached, sends
   *  nothing and says false (or throws, for the box to show), so the box keeps the words and the files. Words that a chat holds are gone from
   *  here, also when the runtime did not take them (`Sent.refused`): that chat has the way to send them again. `shop`: the workspace the box
   *  was opened in, which the send goes to only while it is still the one shown (item 375). `typed`: the words are only what the person typed,
   *  so they may be a request for the team (item 383c3c). */
  const go = async (text: string, files: OutFile[], key: "enter" | "cmd" = "enter", settle?: () => void, shop?: string, typed = false): Promise<boolean> => {
    const sent = text.trim();
    if (!route || going.current || (!sent && !files.length)) return false;
    const stay = staysHome(key, after);
    going.current = true;
    onBegin?.();
    setSendError(null);
    const store = getStore();
    // The store reports a failed request only through lastError: clear it, then look after the call, as the model picker does.
    store.dispatch({ type: "error", message: null });
    try {
      // the level picked for a chat not made yet goes with its first message, checked again against what the agent lists now
      const approval = fresh && box ? liveLevel(box, level) : undefined;
      const choice = approval === undefined ? undefined : { approval };
      // a lane is started the way the Code page's box starts one, and nothing of it goes to the team's runtime
      const gone = await sendAsk(s, route, sent, stay, { files, choice, shop, mayGive: typed }, (p) => startNextLane(getSessions(), p));
      if (!gone) {
        if (pickedNow.current === toKey) setSendError(store.getState().lastError || t("card.notTaken"));
        return false;
      }
      // These words went: the box does not hold them when Home is shown again, whether or not the person left for the chat. Words typed while
      // the send was on its way are the next message's and stay. The box settles it (Composer.tsx `settle`), and now, since `onSent` may
      // leave this page, whose leave keeps the draft in Drafts: the box takes what it took from itself if it is open, else from the box that
      // opened again, else from the draft it left, and only while nothing has written that draft since, for the workspace it was opened in
      // and not the one shown by now (item 361). A write of the draft made here instead, which the box cannot tell from another's, would
      // leave a box that opened again showing the words that went.
      settle?.();
      // let go only of the pick used by this chat, keeping any newer pick for the next one and every other workspace's or member's
      if (pickKey && pick) {
        setHeld((cur) => {
          if (cur[pickKey] !== pick) return cur;
          const { [pickKey]: _used, ...rest } = cur;
          return rest;
        });
      }
      // A switch since Send was pressed (item 375): the send went in the workspace the box was opened in, and what it started is that
      // workspace's, so this Home neither says where it went nor offers to open it. The words went all the same, and are settled above.
      const moved = shop !== undefined && (store.getState().shops.switching !== null || shopOf(shop) !== shopOf());
      if (!moved) onSent(gone, sent, stay);
      return true;
    } finally {
      going.current = false;
    }
  };

  // ⌘N and ⌘⇧O (item 301, app/newChat.ts): a new chat is this box with the cursor in it, wherever the person was. The box is found by its
  // own wrapper, so a second textarea on the page is never the one that takes it.
  const wrap = useRef<HTMLDivElement>(null);
  const toField = () => wrap.current?.querySelector("textarea")?.focus();
  useEffect(() => onNewChat(toField), []);

  const bot: Bot = { name: HOME_BOX, display_name: who, is_default: false, model: "", provider: "", description: "", status: "online", running: false };
  const shown = box && fresh ? newChatBox(box, level) : box;
  // Buddy's controls: how much it asks stands beside who gets it, and which AI answers beside Send
  const controls = shown &&
    team && {
      bot: team,
      box: shown,
      // the box sits high on the page: its menus open below it, where a chat's open above its box
      side: "bottom" as const,
      // For a chat not made yet the level is held here, and the AI is set in the main chat that it goes on from (the file's head). For the
      // main chat itself both are set there, as in the chat.
      onChoose: fresh
        ? async ({ approval, ...ai }: BoxChange) => {
            if (approval !== undefined) {
              const k = heldKey(here, team);
              setHeld((cur) => ({ ...cur, [k]: { level: approval, token: {} } }));
            }
            return Object.keys(ai).length ? s.setAgentBox(ai, team) : null;
          }
        : undefined,
    };
  return (
    <div className="hbox" data-testid="home-box" ref={wrap}>
      <FreeGeminiPiiCard chatKey={BUDDY} />
      <Composer
        routeStatus={(attached) => <RouteStatusBar chatKey={HOME_BOX} bot={member ?? null} homeRoute={route} toolRequested={attached} />}
        bot={bot}
        running={false}
        offline={false}
        away={away}
        maxChars={boxLimit()}
        steers={false}
        rows
        // ⌘N and the app's start put the cursor here (app/newChat.ts); a page opened another way leaves it where it was
        autoFocus={false}
        // nobody to take the ask: the box keeps what is typed and Send waits, as the old box did
        canSend={!!route}
        // the bar's chip says who gets it, so the words in the empty box ask only what; the field is read as "Message Manut" (the
        // Composer's own name for it)
        placeholder={paused ? t("home.pausedPh") : t("nc.ph")}
        // a lane opens whichever key sends it, so its tooltip says where it starts and nothing of Cmd+Enter
        sendTitle={
          lane
            ? t("home.sendLane", { folder: folderName(lane.folder), agent: lane.agentWord })
            : t(after === "stay" ? "home.sendStays" : "home.sendOpens", { mod: modLabel() })
        }
        onSend={(text, _how, key, shop, settle, typed) => go(text, [], key, settle, shop, typed)}
        onSendFiles={lane ? undefined : (text, files, _how, key, _taken, shop, settle) => go(text, files, key, settle, shop)}
        // files added for someone else, before Kit on this Mac was picked, are never left behind without a word
        filesWait={lane ? t("att.notHere", { name: who }) : undefined}
        onSendingFiles={(on) => {
          checking.current = on;
          // after the Composer's own failure handling, which has put a failed send's words back as the draft
          if (!on) queueMicrotask(() => afterCheck.current?.());
        }}
        onStop={() => undefined}
        tools={
          <>
            <WhoGets
              to={to}
              list={recipients}
              // the words are next: the menu gives its chip the focus back as it closes, and the pick moves it on to the box
              onPick={(key) => {
                onTo(key);
                toField();
              }}
            />
            {controls && <AgentBoxLevel {...controls} />}
          </>
        }
        toolsEnd={controls && <AgentBoxAi {...controls} />}
        onFolder={box ? pickFolder : undefined}
        mentions={box && team ? teammates(s.bots, team, stateOf(s)) : undefined}
        onAddMember={() => s.openPage("team")}
        onResumeMember={() => resumeTeam(s)}
        // a note or another chat's context made in this shop goes only to this shop's chats (item 97)
        scope={chatScope(HOME_BOX, s.shops.current, null, null)}
        // a send that did not go says so in the chat's own words (item 324, the flow's "Didn't send"); the words stay in the box,
        // so its Send is the way to try again
        foot={
          sendError ? (
            <p className="err" role="alert" data-testid="home-send-error">
              {t("ans.didntSend")} · {sendError}
            </p>
          ) : undefined
        }
      />
    </div>
  );
}
