// Home is the new-chat screen (item 324, the chat-first redesign the owner approved on 4 Dec 2026;
// docs/design/redesign/flows/chat.md, "Start a new chat"): the page the menu's New chat row and ⌘N open, and the place the app
// starts. One column: a greeting by the part of the day and the person's name (the page's h1), which runs on into one or two
// sentences of what the team is doing and what needs the person (HomeNews.tsx, item 382a), one box, whose first chip says who
// gets it (item 382b), and a few starters. Under them, only while there is something to show: the drafts kept for later, the asks
// waiting on the person with Approve where Home may settle one, who is working now, and recent work. Its rules are in home.ts; this
// file draws them.
//
// Home shows only what the store already holds. The box is the chat's own (HomeBox.tsx, item 248), so it adds files and
// names the model as a chat's does. The side menu has the ways to the other pages and the workspace's name; a person who helps
// still reads whose shop they are in, under the greeting.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Banner, EmptyState } from "@manut/ui-kit";
import { firstWords } from "../threads/types";
import { useAfterSend } from "../chat/box/keys";
import { bareText } from "../chat/box/carry";
import { intoChat } from "../app/stash";
import { HomeDrafts } from "./HomeDrafts";
import { HomeBox } from "./HomeBox";
import { HomeNotifyPrompt } from "../settings/NotifyStatus";
import "./home.css";
import "./menuPages.css";
import { t } from "../i18n";
import type { ShopRow } from "../lib/protocol";
import { helpedShop } from "../lib/shops";
import { memberName } from "../lib/lead";
import { askFrom, getStore, isSessionChat, selectAsks, selectSidebarBots, shopName, useStore, viewedShopName, type Actions, type AppState, type Ask } from "../state/store";
import { ALLOW_LABEL, settleApproval } from "../chat/cards/respond";
import { askDisplay, type Display } from "../windows/askDisplay";
import { useAskDisplays } from "../windows/useAskDisplay";
import { useNow } from "../elsewhere/useNow";
import { useConnection } from "../app/connection";
import { rememberHomeFocus } from "./homeFocus";
import { HomeNews } from "./HomeNews";
import { AskLine, age } from "../sidebar/Needs";
import { homeBot } from "../sidebar/menu";
import { SessionFace } from "../sessions/SessionFace";
import { can } from "../runtime";
import { setActiveCharacterId, useActiveCharacter, useCharacters } from "../runtime/characters";
import { Avatar } from "../ui";
import { useMacKit } from "./macKit";
import { useJobList, type JobList } from "./jobList";
import { RecentWorkList, recentRows, type RecentRow } from "./RecentWork";
import { StarterCards, type Starters } from "./StarterCards";
import { greeting } from "./greeting";
import { helloLine, helloStarters } from "./firstHello";
import {
  askLines,
  canApproveHere,
  elapsed,
  actClass,
  HOME_BOX,
  homeAsks,
  recipientOf,
  recipients,
  settledAsks,
  startedHere,
  startersOf,
  type Started,
  workingMembers,
  type DoneHere,
  type RecipientKey,
} from "./home";
import { Icon } from "../ui/icons";

/** One ask as its Needs you row shows it. */
export interface HomeAskRow {
  key: string;
  /** the ask in its card's words: an approval's title, or the question */
  title: string;
  /** the exact action an approval names (its command), as its card shows it; null for a question */
  action: string | null;
  /** the action is shown whole, as its card shows it: a browser write's sentence, never cut or scrolled away */
  whole?: boolean;
  /** who asks: the member's name, or a terminal session's folder and agent */
  who: string;
  /** the shop the ask comes from, when the runtime shows several */
  shop?: string;
  /** how long it has waited ("now", "3m") */
  age: string;
  face: ReactNode;
  /** approved from Home: the settled line's words ("Allowed once"); null while it waits */
  settled: string | null;
  /** offered only where Home may settle the ask itself (home.ts `canApproveHere`) */
  approve?: () => void;
  /** opens the ask's chat with its card in view and focused, as the Needs you page does */
  look: () => void;
  /** an Approve is on its way */
  busy?: boolean;
  /** why the last Approve was not taken */
  error?: string | null;
}

/** One member at work as its Working now row shows it. */
export interface WorkingRow {
  name: string;
  displayName: string;
  description: string;
  /** what the running turn says it is doing, or the title of the job that runs; "" when neither says anything */
  status: string;
  /** how long that turn has run ("38s"), when the member's main chat has one */
  elapsed: string | null;
  open: () => void;
}

export interface HomeViewProps {
  /** The page's h1: the part of the day and the person's name (greeting.ts), worked out when the screen opens, so it does
   *  not change mid-session. */
  greeting: string;
  /** What runs on after the greeting in the same lines: what the team is doing and what needs the person (HomeNews.tsx). Left out on the first
   *  chat's hello, which asks its own question; null while another workspace is on its way, when it says nothing and keeps its room. */
  news?: ReactNode;
  /** One quiet line under the greeting: on the first chat after a skipped setup, Manut's question (firstHello.ts). */
  hint?: string;
  /** In-chat chip card directly under `hint` when the person skipped the setup's chip questions (item 329b). */
  firstRunAsk?: ReactNode;
  /** The connection is down: a banner above the greeting says what waits. The box still takes words, and its Send waits (HomeBox.tsx). */
  offline?: boolean;
  /** The server itself is answering with errors (account.md "Server trouble", item 237v): told apart from offline so the
   *  person knows the problem is on Manut AI's side and their team's work is safe. */
  trouble?: boolean;
  /** Optional quiet notification pre-prompt shown only after a background notification tried to ring without OS permission. */
  notifyPrompt?: ReactNode;
  /** Chat is switched off for this person: one sentence and who to ask, in place of the box (the flow's "No permission").
   *  No runtime says so yet, so the app never sets it; the screen is drawn for when one does. */
  chatOff?: { owner: string } | null;
  /** The box (HomeBox.tsx): the chat's own box, with who gets it, its words, files, model and Send, and the reason an ask did not go. */
  box: ReactNode;
  /** The last send that left the person here: one quiet line that says it went, and opens it. With `refused`, what went wrong, the line says
   *  that the words did not go, and opens the chat they stand in. */
  started?: { name: string; words: string; refused?: string; open: () => void } | null;
  /** The starters (StarterCards.tsx): their words, "loading" while they are written, null when there are none. */
  starters: Starters;
  /** a starter was picked: its words go into the box, and nothing is sent until Send */
  onStarter: (words: string) => void;
  /** The drafts kept for later (HomeDrafts.tsx), under the starters; it draws nothing while there are none. */
  drafts?: ReactNode;
  asks: HomeAskRow[];
  /** every open ask, as the menu counts them */
  waiting: number;
  onSeeAll: () => void;
  working: WorkingRow[];
  onSeeTeam: () => void;
  /** the newest jobs the runtime has, each opening its page; the part is not drawn without any */
  recent?: RecentRow[];
  onSeeHistory?: () => void;
  /** The shop shown, when the person only helps there: one quiet line under the greeting says whose shop it is, and who is
   *  working is left out (the team is the owner's, and a helper's session is not told). */
  helped?: Pick<ShopRow, "name" | "owner"> | null;
}

/** The canvas's settled tick, on its 16-unit grid (menuPages.css gives `.ic`). */
function TickGlyph() {
  return <Icon name="check" />;
}

export function HomeView(p: HomeViewProps) {
  return (
    <section className="mpage nc-page" aria-labelledby="page-home-title" data-testid="page-home">
      <div className="mpage-body" data-arrive-body="home">
        <div className="home nc" data-arrive="home" data-arrive-rows=".rows > li">
          {/* The flow's Offline: the banner sits above the greeting, says what still works, and goes when the connection is back. */}
          {p.offline && (
            <div className="nc-banner">
              <Banner tone="warn" icon={<Icon name="circle-alert" />} say={t("states.offline.say")} testId="nc-offline">
                {t("nc.offline")}
              </Banner>
            </div>
          )}
          {/* Server trouble (account.md, item 237v): shown when Manut AI's own server returns errors rather than the person being
              offline. No status link is drawn until the owner provides an address. */}
          {p.trouble && !p.offline && (
            <div className="nc-banner">
              <Banner tone="warn" icon={<Icon name="circle-alert" />} say={t("states.trouble.say")} testId="nc-trouble">
                {t("states.trouble")}
              </Banner>
            </div>
          )}
          {p.notifyPrompt}
          <div className="nc-hero">
            {/* The greeting is the heading and the news a paragraph, drawn as one running text. The news comes and goes, so its room is kept
                (home.css) and the box under it stays where the hand is. */}
            <div className="nc-say" data-room={p.news !== undefined && !p.helped ? "true" : undefined}>
              <h1 id="page-home-title" className="nc-hi" data-testid="nc-greeting">
                {p.greeting}
              </h1>
              {p.news}
            </div>
            {/* The first chat's one question, when the setup's chips were skipped (pages/firstHello.ts). */}
            {p.hint && (
              <p className="nc-for" data-testid="nc-hello-asks">
                {p.hint}
              </p>
            )}
            {p.firstRunAsk}
            {p.helped?.owner && (
              <p className="nc-for" data-testid="home-shop">
                {t("home.forHelped", { shop: p.helped.name || t("shops.aShop"), owner: p.helped.owner })}
              </p>
            )}
            {p.chatOff ? (
              // The flow's No permission: no box, one sentence and who to ask.
              <div className="nc-off">
                <EmptyState title={t("nc.offTitle")} line={t("nc.offText", { owner: p.chatOff.owner || t("nc.theOwner") })} level={2} testId="nc-chat-off" />
              </div>
            ) : (
              <>
                {/* The chat's own box (item 248); its first chip says who gets the ask (item 382b). */}
                {p.box}
                {/* A send that left the person here says it went, once, and opens what it started (item 95). One that the runtime did not take
                    says so in the chat's own words for it, with the reason first, since that is what is read. The words stand in the chat that
                    Open shows, with Try again. */}
                {p.started && (
                  <p className={p.started.refused === undefined ? "started mo-rise" : "started err"} role={p.started.refused === undefined ? "status" : "alert"} data-testid="home-started">
                    <span className="grow">
                      {p.started.refused === undefined
                        ? t("home.started", { name: p.started.name, words: p.started.words })
                        : [t("ans.didntSend"), p.started.refused, p.started.words].join(" · ")}
                    </span>
                    <button type="button" className="lk" onClick={p.started.open} data-testid="home-started-open">
                      {t("home.open")}
                    </button>
                  </p>
                )}
                <StarterCards cards={p.starters} onPick={p.onStarter} />
              </>
            )}
          </div>
          {p.drafts}

          {/* The asks waiting on the person, only while one does, with Approve where Home may settle it (item 95). */}
          {p.asks.length > 0 && (
            <section className="part" aria-labelledby="home-needs-h" data-testid="home-needs">
            <div className="band">
              <h2 id="home-needs-h">{t("menu.needs")}</h2>
              {p.waiting > 0 ? (
                <button type="button" className="lk" onClick={p.onSeeAll} data-testid="home-see-all">
                  {t("home.seeAll", { n: p.waiting })}
                </button>
              ) : (
                <span>{t("home.nothingWaiting")}</span>
              )}
            </div>
            <ul className="rows">
              {p.asks.map((r, i) =>
                r.settled !== null ? (
                  <li key={r.key} className="rowl" data-ask data-testid="home-settled">
                    <span className="tag ok">
                      <TickGlyph />
                      {r.settled}
                    </span>
                    <span className="grow">
                      {r.action ? (
                        <code className={actClass(r.action, r.whole)}>{r.action}</code>
                      ) : (
                        <span className="l2">
                          <AskLine text={r.title} />
                        </span>
                      )}
                    </span>
                  </li>
                ) : (
                  <li key={r.key} className="rowl" data-ask data-testid="home-need">
                    {r.face}
                    <span className="grow">
                      <span className="l1" id={`home-need-${i}`}>
                        <AskLine text={r.title} />
                      </span>
                      {r.action && <code className={actClass(r.action, r.whole)}>{r.action}</code>}
                      <span className="l2">{[r.who, r.shop, r.age].filter(Boolean).join(" · ")}</span>
                    </span>
                    {/* Approve sends the card's Allow once through the card's own path (respond.ts), and only where
                        the card would show nothing more than this row does. */}
                    {r.approve && (
                      <button type="button" className="btn dark" aria-describedby={`home-need-${i}`} disabled={r.busy} onClick={r.approve} data-testid="home-approve">
                        {t("home.approve")}
                      </button>
                    )}
                    <button type="button" className="btn" aria-describedby={`home-need-${i}`} onClick={r.look} data-testid="home-look">
                      {t("home.look")}
                    </button>
                    {r.error && (
                      <span className="err" role="alert">
                        {t("card.notSent", { error: r.error })}
                      </span>
                    )}
                  </li>
                ),
              )}
            </ul>
          </section>
          )}

          {/* Who is working now, only while someone is, and never for a helper (the team is the owner's). */}
          {!p.helped && p.working.length > 0 && (
            <section className="part" aria-labelledby="home-working-h" data-testid="home-working">
              <div className="band">
                <h2 id="home-working-h">{t("home.working")}</h2>
                <button type="button" className="lk" onClick={p.onSeeTeam} data-testid="home-see-team">
                  {t("home.seeTeam")}
                </button>
              </div>
              <ul className="rows">
                {p.working.map((w) => (
                  <li key={w.name}>
                    <button type="button" className="rowl" onClick={w.open} data-testid="home-worker">
                      <Avatar bot={w.name} size={32} state="work" />
                      <span className="grow">
                        <span className="l1">{w.displayName}</span>
                        {w.description && <span className="l2">{w.description}</span>}
                      </span>
                      {/* The turn's own words, not the canvas's rolling working words: those are made up, these are
                          what the member is doing. */}
                      <span className="think">
                        <span className="dotst run" aria-hidden="true" />
                        <span>{w.status || t("thread.st.running")}</span>
                        {w.elapsed && <span className="when">{w.elapsed}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* The flow's Empty: a new workspace has no Recent work row. */}
          {p.recent && p.recent.length > 0 && (
            <section className="part" aria-labelledby="home-recent-h" data-testid="home-recent">
              <div className="band">
                <h2 id="home-recent-h">{t("home.recent")}</h2>
                {p.onSeeHistory && (
                  <button type="button" className="lk" onClick={p.onSeeHistory} data-testid="home-see-history">
                    {t("home.seeHistory")}
                  </button>
                )}
              </div>
              <RecentWorkList rows={p.recent} />
            </section>
          )}
        </div>
      </div>
    </section>
  );
}

/** An Approve on its way, or why the last one was not taken, by row key. */
export interface RowState {
  busy: boolean;
  error: string | null;
}

const askKey = (a: Pick<Ask, "bot" | "item">) => `${a.bot}:${a.item.id}`;

/** The Needs you rows for the store's open asks and the ones approved here (`done`), each with Look first, and with
 *  Approve where Home may settle the ask itself; Approve hands the ask to `onApprove`. A lane shown in a window of its own has
 *  its ask's buttons there (`display`, windows/askDisplay.ts): its row stays, as the one summary of the ask, with Look first and
 *  no Approve. */
export function needsYouRows(
  s: AppState & Actions,
  done: readonly DoneHere[],
  rows: Readonly<Record<string, RowState>>,
  nowMs: number,
  onApprove: (a: Ask) => void,
  display: (chat: string) => Display = askDisplay,
): HomeAskRow[] {
  return homeAsks(selectAsks(s), settledAsks(s.chats, done)).map((a) => {
    const key = askKey(a);
    const { title, action, whole } = askLines(a.item);
    const state = rows[key];
    const resolved = a.item.kind === "approval" ? a.item.resolved : undefined;
    return {
      key,
      title,
      action,
      ...(whole ? { whole: true } : {}),
      who: askFrom(s, a.bot),
      ...(a.item.kind === "approval" && a.item.shop ? { shop: shopName(s, a.item.shop) } : {}),
      age: age(a.ts, nowMs),
      face: isSessionChat(a.bot) ? <SessionFace chatKey={a.bot} size={32} /> : <Avatar bot={a.bot} size={32} live />,
      settled: a.settled && resolved ? t(ALLOW_LABEL[resolved]) : null,
      ...(!a.settled && display(a.bot) === "main" && canApproveHere(a.item) ? { approve: () => onApprove(a) } : {}),
      look: () => void s.jumpToAsk(a.bot, a.item.id),
      busy: state?.busy ?? false,
      error: state?.error ?? null,
    };
  });
}

/** The Working now rows: the listed members at work, each opening that member's chat, which is their page. `list` is the runtime's jobs
 *  and how the read of them stands (jobList.ts). `live` is false while the connection is gone or a kept copy is on show: who works at this
 *  moment is not known then, so nobody is listed (item 381a). */
export function workingRows(s: AppState & Actions, nowMs: number, list?: Pick<JobList, "jobs" | "read">, live = true): WorkingRow[] {
  if (!live) return [];
  return workingMembers(selectSidebarBots(s), s.chats, selectAsks(s), s.shops.current, list?.jobs, list?.read).map((w) => ({
    name: w.name,
    displayName: w.displayName,
    description: w.description,
    status: w.status,
    elapsed: w.since === null ? null : elapsed(w.since, nowMs),
    open: () => void s.selectBot(w.name),
  }));
}

export function HomePage() {
  const s = useStore();
  // an ask whose lane moved to another window loses Approve here, and gets it back when the lane returns
  useAskDisplays();
  const listed = selectSidebarBots(s);
  const names = listed.map((b) => b.name);
  const home = homeBot(s.bots, names);
  const homeShopId = s.shops.current ?? "";
  const homeChars = useCharacters(homeShopId);
  const homeActiveChar = useActiveCharacter(homeShopId);
  // Where the team has no Kit (Connected's), this Mac's own Kit may be asked instead: a lane here, in the project and with the agent
  // chosen on Code's first visit (item 251f).
  const mac = useMacKit(names.length > 0);
  const everyone = recipients({ lead: s.bots.find((b) => b.name === home) ?? null, listed, characters: homeChars, mac, memberChats: can("memberChats") });
  // Who was picked, in each workspace this visit has shown: another workspace has a team of its own, and its box keeps its own words, so
  // whom they are for is kept with them. The next new chat starts with Manut, or with the character Manut still talks as.
  const [picked, setPicked] = useState<Readonly<Record<string, RecipientKey | null>>>({});
  const to = recipientOf(everyone, picked[homeShopId] ?? null, homeActiveChar?.id ?? null);
  /** Manut and the characters share Manut's own chat, so picking one of them is what that chat goes by (runtime/characters.ts), here as in the side
   *  menu. Anyone else is asked in a chat of their own, and Manut's stays as it is. */
  const pickTo = (key: RecipientKey) => {
    const character = key.startsWith("character:") ? key.slice("character:".length) : null;
    const manuts = key === "manut" || character !== null;
    if (manuts) setActiveCharacterId(homeShopId, character);
    setPicked((cur) => ({ ...cur, [homeShopId]: manuts ? null : key }));
  };
  // A lane opens in front, so only a send to the team can leave the person here with a line to say where it went. The line is the
  // workspace's it was sent in (item 375): it is never drawn on another workspace's Home (`startedHere`), and a switch lets it go.
  const [started, setStarted] = useState<Started | null>(null);
  const startedShown = startedHere(started, s.shops.current ?? null);
  useEffect(() => {
    if (started && !startedShown) setStarted(null);
  }, [started, startedShown]);
  const after = useAfterSend();
  const [done, setDone] = useState<DoneHere[]>([]);
  const [rowStates, setRowStates] = useState<Record<string, RowState>>({});
  const inFlight = useRef(new Set<string>());
  const asks = selectAsks(s);
  // Ages and working times move on while something waits or works.
  const now = useNow(asks.length > 0 || listed.some((b) => b.running || !!s.chats[b.name]?.turn), 5_000);
  const jobList = useJobList();
  const jobs = jobList.jobs;
  const helped = helpedShop(s.shops);
  // The greeting's part of the day is the one the screen opened in: it changes at 05:00, 12:00 and 18:00, never mid-session.
  // The name is read as it stands, so a name the first-run setup takes shows at once.
  const [hour] = useState(() => new Date().getHours());
  // No connection for more than a moment, or the screens show a kept copy (app/connection.ts): connecting, as at the start or
  // between retries, is not offline yet, though the box's Send waits for it
  const conn = useConnection();
  const offline = conn.offline;

  // The first chat after a first run says hello once (firstHello.ts). It is read when the page opens, so a send, or leaving Home,
  // can end it without the page changing under the person's eyes before then.
  const [hello] = useState(() => s.ui.hello);
  useEffect(() => {
    // Ended on leaving Home, on the first send (onBegin below) or when this page is closed.
    return () => getStore().actions.endHello();
  }, []);

  const nameOf = (bot: string) => memberName(s.bots, bot);
  const currentShopId = s.shops.current ?? "local";

  const approve = async (a: Ask) => {
    const key = askKey(a);
    // One answer per ask: a second press while the first is on its way does nothing, as on the card.
    if (inFlight.current.has(key)) return;
    inFlight.current.add(key);
    setRowStates((cur) => ({ ...cur, [key]: { busy: true, error: null } }));
    // The card's own Allow once, through the card's own path: there is one way an approval is settled.
    const error = await settleApproval(getStore(), a.bot, a.item, "once", undefined, { from: "home" });
    inFlight.current.delete(key);
    setRowStates((cur) => ({ ...cur, [key]: { busy: false, error } }));
    if (!error) setDone((cur) => [...cur, { bot: a.bot, id: a.item.id }]);
  };

  return (
    <HomeView
      greeting={hello ? helloLine(s.ui.shop.shop) : greeting(hour, s.ui.shop.person)}
      news={hello ? undefined : s.shops.switching !== null ? null : <HomeNews key={homeShopId} lead={home} list={jobList} helping={!!helped} />}
      offline={offline}
      trouble={conn.trouble}
      notifyPrompt={<HomeNotifyPrompt />}
      box={
        <HomeBox
          to={to}
          recipients={everyone}
          onTo={pickTo}
          after={after}
          away={conn.away}
          onBegin={() => {
            setStarted(null);
            getStore().actions.endHello();
          }}
          // Cmd+Enter left the person here: the box is ready for the next one, and a line says where this one went, in the
          // words the person typed: a note or another chat's context the box carried goes first in the message, and is not
          // what names it (`bareText`, as a thread's title is named)
          onSent={(sent, words, stay) => {
            if (stay && sent.to !== "lane")
              setStarted({ sent, name: to?.name ?? nameOf(sent.bot), words: firstWords(bareText(words) || words), shop: getStore().getState().shops.current ?? null });
          }}
        />
      }
      // a draft taken into Home's box: its words after what the box holds, its files in the box (app/stash.ts)
      drafts={<HomeDrafts s={s} nowMs={now} here={(e) => intoChat(getStore(), HOME_BOX, e)} />}
      started={
        startedShown && {
          name: startedShown.name,
          words: startedShown.words,
          ...(startedShown.sent.refused === undefined ? {} : { refused: startedShown.sent.refused }),
          open: () => {
            const to = startedShown.sent;
            void (to.to === "thread" ? s.openThread(to.bot, to.thread) : s.selectBot(to.bot));
          },
        }
      }
      starters={startersOf(to, { hello: hello ? helloStarters(s.ui.shop) : null, character: homeActiveChar?.soul.starterPrompts ?? [] })}
      // the box takes the words, and the focus with the cursor at their end, as any text the app puts in a chat's box
      onStarter={(words) => getStore().dispatch({ type: "ui.draft", bot: HOME_BOX, text: words })}
      asks={needsYouRows(s, done, rowStates, now, (a) => void approve(a))}
      waiting={asks.length}
      onSeeAll={() => {
        rememberHomeFocus(currentShopId, "home-see-all");
        s.openPage("needs");
      }}
      working={workingRows(s, now, jobList, !offline && !conn.trouble)}
      onSeeTeam={() => s.openPage("team")}
      helped={helped && { ...helped, name: viewedShopName(s) || helped.name }}
      recent={recentRows(jobs, { nameOf, nowMs: now, open: (id) => s.openJob(id) })}
      onSeeHistory={() => {
        rememberHomeFocus(currentShopId, "home-see-history");
        s.openPage("history");
      }}
    />
  );
}
