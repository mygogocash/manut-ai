// Home is the new-chat screen (item 324, the chat-first redesign the owner approved on 4 Dec 2026;
// docs/design/redesign/flows/chat.md, "Start a new chat"): the page the menu's New chat row and ⌘N open, and the place the app
// starts. One column: a greeting by the part of the day and the person's name (the page's h1), which runs on into one or two
// sentences of what the team is doing and what needs the person (HomeNews.tsx, item 382a), the strip that picks between
// talking (Chat) and making something (Make with Kit), the box, and three starter cards. Under them, only while there is
// something to show: the drafts kept for later, the asks waiting on the person with Approve where Home may settle one, who is
// working now, and recent work. Its rules are in home.ts; this file draws them.
//
// Home shows only what the store already holds. The box is the chat's own (HomeBox.tsx, item 248), so it adds files and
// names the model as a chat's does. The side menu has the ways to the other pages and the workspace's name; a person who helps
// still reads whose shop they are in, under the greeting.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Banner, EmptyState, Segmented } from "@manut/ui-kit";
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
import { lookOf } from "@manut/faces";
import { requestOpenStudio, setActiveCharacterId, useActiveCharacter, useCharacters } from "../runtime/characters";
import { Avatar, DrawnFace } from "../ui";
import { useMacKit } from "./macKit";
import { useJobList, type JobList } from "./jobList";
import { RecentWorkList, recentRows, type RecentRow } from "./RecentWork";
import { StarterCards, type Starters } from "./StarterCards";
import { greeting } from "./greeting";
import { helloLine, helloStarters } from "./firstHello";
import {
  askLines,
  askRoute,
  canApproveHere,
  elapsed,
  FIRST_MODE,
  actClass,
  HOME_BOX,
  homeAsks,
  kitOf,
  MODE_WORDS,
  modeLabel,
  offeredModes,
  settledAsks,
  startedHere,
  type Started,
  workingMembers,
  type DoneHere,
  type HomeMode,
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
  /** Optional compact custom character selector pills rendered above the composer box. */
  characterBar?: ReactNode;
  /** In-chat chip card directly under `hint` when the person skipped the setup's chip questions (item 329b). */
  firstRunAsk?: ReactNode;
  mode: HomeMode;
  /** the modes the team can take (home.ts `offeredModes`): the strip shows only when there is a choice */
  modes: readonly HomeMode[];
  onMode: (mode: HomeMode) => void;
  /** Kit's name as the team calls Kit, for the strip's "Make with Kit" */
  kit?: string;
  /** The connection is down: a banner above the greeting says what waits, and Make, which needs the connection, is off with the
   *  reason. The box still takes words (HomeBox.tsx). */
  offline?: boolean;
  /** The server itself is answering with errors (account.md "Server trouble", item 237v): told apart from offline so the
   *  person knows the problem is on Manut AI's side and their team's work is safe. */
  trouble?: boolean;
  /** Optional quiet notification pre-prompt shown only after a background notification tried to ring without OS permission. */
  notifyPrompt?: ReactNode;
  /** Chat is switched off for this person: one sentence and who to ask, in place of the box (the flow's "No permission").
   *  No runtime says so yet, so the app never sets it; the screen is drawn for when one does. */
  chatOff?: { owner: string } | null;
  /** The box (HomeBox.tsx): the chat's own box, with its words, files, model and Send, and the reason an ask did not go. */
  box: ReactNode;
  /** The last send that left the person here: one quiet line that says it went, and opens it. */
  started?: { name: string; words: string; open: () => void } | null;
  /** The starter cards (StarterCards.tsx): their words, "loading" while they are written, null when there are none. */
  starters: Starters;
  /** a starter card was picked: its words go into the box, and nothing is sent until Send */
  onStarter: (words: string) => void;
  /** The drafts kept for later (HomeDrafts.tsx), under the cards; it draws nothing while there are none. */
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
  // the strip's segments, Make off with the reason while there is no connection or the server is having trouble
  const options = useMemo(
    () =>
      p.modes.map((m) => ({
        value: m,
        label: modeLabel(m, p.kit ?? "Kit"),
        ...(m === "make" && (p.offline || p.trouble) ? { disabled: true, why: p.trouble ? t("nc.troubleWait") : t("nc.needsNet") } : {}),
      })),
    [p.modes, p.kit, p.offline, p.trouble],
  );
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
                {/* The strip: a radio group moved with the arrow keys, over the box; only when the team can take both. */}
                {p.modes.length > 1 && (
                  <Segmented label={t("nc.strip")} value={p.mode} options={options} onChange={(v) => p.onMode(v as HomeMode)} testId="nc-strip" className="nc-strip" />
                )}
                {p.characterBar}
                {/* The chat's own box (item 248); its words say who takes the ask. */}
                {p.box}
                {/* A send that left the person here says it went, once, and opens what it started (item 95). */}
                {p.started && (
                  <p className="started mo-rise" role="status" data-testid="home-started">
                    <span className="grow">{t("home.started", { name: p.started.name, words: p.started.words })}</span>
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
  const kit = kitOf(names);
  // Where the team has no Kit (Connected's), this Mac's own Kit may take Make instead: a lane here, in the project and with the
  // agent chosen on Code's first visit (item 251f). A team's Kit is asked first, so Practice's Make is as it was.
  const mac = useMacKit(names.length > 0);
  const modes = offeredModes(kit, mac);
  const [picked, setPicked] = useState<HomeMode>(FIRST_MODE);
  // A mode that is no longer offered (Kit left the team, or the agent signed out) gives way to the first one.
  const mode = modes.includes(picked) ? picked : FIRST_MODE;
  // A lane opens in front, so only a send to the team can leave the person here with a line to say where it went. The line is the
  // workspace's it was sent in (item 375): it is never drawn on another workspace's Home (`startedHere`), and a switch lets it go.
  const [started, setStarted] = useState<Started | null>(null);
  const startedShown = startedHere(started, s.shops.current ?? null);
  useEffect(() => {
    if (started && !startedShown) setStarted(null);
  }, [started, startedShown]);
  const after = useAfterSend();
  const [done, setDone] = useState<DoneHere[]>([]);
  const homeShopId = s.shops.current ?? "";
  const homeChars = useCharacters(homeShopId);
  const homeActiveChar = useActiveCharacter(homeShopId);
  const characterBar =
    homeChars.length > 0 ? (
      <div className="home-char-bar" data-testid="home-char-pill">
        <button
          type="button"
          className="home-char-pill"
          aria-pressed={!homeActiveChar}
          onClick={() => setActiveCharacterId(homeShopId, null)}
        >
          <span>{t("char.selectorDefault")}</span>
        </button>
        {homeChars.map((c) => (
          <button
            key={c.id}
            type="button"
            className="home-char-pill"
            aria-pressed={homeActiveChar?.id === c.id}
            onClick={() => setActiveCharacterId(homeShopId, c.id)}
          >
            <DrawnFace look={lookOf(c.look)} size={16} label="" />
            <span>{c.name}</span>
          </button>
        ))}
        <button
          type="button"
          className="home-char-pill"
          onClick={() => {
            requestOpenStudio(homeActiveChar?.id ?? null);
            s.openPage("team");
          }}
        >
          <span>{t("char.new")}</span>
        </button>
      </div>
    ) : undefined;
  const [rowStates, setRowStates] = useState<Record<string, RowState>>({});
  const inFlight = useRef(new Set<string>());
  const asks = selectAsks(s);
  // Ages and working times move on while something waits or works.
  const now = useNow(asks.length > 0 || listed.some((b) => b.running || !!s.chats[b.name]?.turn), 5_000);
  const route = askRoute(mode, home, kit, mac);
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
  const charStarters = homeActiveChar?.soul.starterPrompts ?? [];
  const starterList = hello
    ? helloStarters(s.ui.shop)
    : charStarters.length > 0
      ? charStarters.slice(0, 3)
      : MODE_WORDS[mode].starters.map((k) => t(k));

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
      mode={mode}
      modes={modes}
      // The focus stays on the mode just chosen, so a keyboard can move on through the strip; a starter card, which puts words
      // in the box, takes the focus there instead.
      onMode={setPicked}
      kit={kit ? nameOf(kit) : undefined}
      offline={offline}
      trouble={conn.trouble}
      characterBar={characterBar}
      notifyPrompt={<HomeNotifyPrompt />}
      box={
        <HomeBox
          mode={mode}
          route={route}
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
            if (stay && sent.to !== "lane") setStarted({ sent, words: firstWords(bareText(words) || words), shop: getStore().getState().shops.current ?? null });
          }}
        />
      }
      // a draft taken into Home's box: its words after what the box holds, its files in the box (app/stash.ts)
      drafts={<HomeDrafts s={s} nowMs={now} here={(e) => intoChat(getStore(), HOME_BOX, e)} />}
      started={
        startedShown && {
          name: nameOf(startedShown.sent.bot),
          words: startedShown.words,
          open: () => {
            const to = startedShown.sent;
            void (to.to === "thread" ? s.openThread(to.bot, to.thread) : s.selectBot(to.bot));
          },
        }
      }
      starters={starterList}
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
