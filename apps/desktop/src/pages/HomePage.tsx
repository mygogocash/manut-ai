// Home is the new-chat screen (item 324, the chat-first redesign the owner approved on 4 Dec 2026;
// docs/design/redesign/flows/chat.md, "Start a new chat"): the page the menu's New chat row and ⌘N open, and the place the app
// starts. One column: a greeting by the part of the day and the person's name (the page's h1), which runs on into one or two
// sentences of what the team is doing and what needs the person (HomeNews.tsx, item 382a), one box, whose first chip says who
// gets it (item 382b), and a few starters. Under them, only while there is something to show: the drafts kept for later, what waits
// for the person and who is at work now (HomeLists.tsx, item 382c), and recent work. Its rules are in home.ts; this file draws them.
//
// Home shows only what the store already holds. The box is the chat's own (HomeBox.tsx, item 248), so it adds files and
// names the model as a chat's does. The side menu has the ways to the other pages and the workspace's name; a person who helps
// still reads whose shop they are in, under the greeting.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Banner, EmptyState } from "@manut/ui-kit";
import "./home.css";
import "./menuPages.css";
import { firstWords } from "../threads/types";
import { useAfterSend } from "../chat/box/keys";
import { bareText } from "../chat/box/carry";
import { intoChat } from "../app/stash";
import { HomeDrafts } from "./HomeDrafts";
import { HomeBox } from "./HomeBox";
import { HomeNotifyPrompt } from "../settings/NotifyStatus";
import { t } from "../i18n";
import type { Bot, ShopRow } from "../lib/protocol";
import { ownOf } from "../lib/safeKey";
import { helpedShop } from "../lib/shops";
import { memberName } from "../lib/lead";
import { chatTarget, getStore, selectSidebarBots, useStore, viewedShopName, type Refusal } from "../state/store";
import { useNow } from "../elsewhere/useNow";
import { useConnection } from "../app/connection";
import { rememberHomeFocus } from "./homeFocus";
import { HomeLists, useRecentWork } from "./HomeLists";
import { HomeNews } from "./HomeNews";
import { useSharedPause } from "./pauseShared";
import { homeBot } from "../sidebar/menu";
import { can } from "../runtime";
import { setActiveCharacterId, useActiveCharacter, useCharacters } from "../runtime/characters";
import { useMacKit } from "./macKit";
import { useJobList } from "./jobList";
import { getJobSourceTarget } from "../canvas/planState";
import { jobSourcesFromChats } from "./tasksProjection";
import { RecentWorkList, recentRows, type RecentRow } from "./RecentWork";
import { StarterCards, type Starters } from "./StarterCards";
import { greeting } from "./greeting";
import { helloLine, helloStarters } from "./firstHello";
import { HOME_BOX, recipientOf, recipients, startedHere, startersOf, type RecipientKey, type Started } from "./home";
import { Avatar } from "../ui";
import { Icon } from "../ui/icons";
import "./homeU2.css";

const PEEK_MAX = 6;

/** Orders up to six listed team members for the opening-row faces above the ask box, placing the lead (Manut) near the center. */
export function peekMembers(listed: readonly Bot[], lead: string | null): readonly Bot[] {
  const shown = listed.slice(0, PEEK_MAX);
  if (shown.length < 3 || !lead) return shown;
  const idx = shown.findIndex((b) => b.name === lead);
  if (idx < 0) return shown;
  const others = shown.filter((_, i) => i !== idx);
  const mid = Math.floor(others.length / 2);
  return [...others.slice(0, mid), shown[idx], ...others.slice(mid)];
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
  /** Decorative team faces peeking above the ask box on normal and first-run Home (omitted when paused, offline, or helping). */
  peek?: ReactNode;
  /** True on the first chat after first-run setup (HomeFirst), styling the two starter cards prominently. */
  hello?: boolean;
  /** Chat is switched off for this person: one sentence and who to ask, in place of the box (the flow's "No permission").
   *  No runtime says so yet, so the app never sets it; the screen is drawn for when one does. */
  chatOff?: { owner: string } | null;
  /** The box (HomeBox.tsx): the chat's own box, with who gets it, its words, files, model and Send, and the reason an ask did not go. */
  box: ReactNode;
  /** The last send that left the person here: one quiet line that says it went, and opens it. With `refused`, what went wrong, the line says
   *  that the words did not go, or, of one whose answer was lost, that nobody knows, and opens the chat they stand in. */
  started?: { name: string; words: string; refused?: NonNullable<Refusal>; open: () => void } | null;
  /** The starters (StarterCards.tsx): their words, "loading" while they are written, null when there are none. */
  starters: Starters;
  /** a starter was picked: its words go into the box, and nothing is sent until Send */
  onStarter: (words: string) => void;
  /** The drafts kept for later (HomeDrafts.tsx), under the starters; it draws nothing while there are none. */
  drafts?: ReactNode;
  /** What waits for the person and who is at work now (HomeLists.tsx), under the drafts; each is there only while it has something to show. */
  lists?: ReactNode;
  /** Optional offline-available actions shown below the lists when disconnected (HomeOffline). */
  offlineSection?: ReactNode;
  /** the newest jobs that the lists over it do not have, each opening its page; the part is not drawn without any */
  recent?: RecentRow[];
  onSeeHistory?: () => void;
  /** The shop shown, when the person only helps there: one quiet line under the greeting says whose shop it is. */
  helped?: Pick<ShopRow, "name" | "owner"> | null;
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
          <div className="nc-hero" data-hello={p.hello ? "true" : undefined}>
            {/* The greeting is the heading and the news a paragraph, drawn as one running text. The news comes and goes, so its room is kept
                (home.css) and the box under it stays where the hand is. */}
            <div className="nc-say" data-room={p.news !== undefined && !p.helped ? "true" : undefined}>
              <h1 id="page-home-title" className="nc-hi" tabIndex={-1} data-testid="nc-greeting">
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
                {p.peek}
                {/* The chat's own box (item 248); its first chip says who gets the ask (item 382b). */}
                {p.box}
                {/* A send that left the person here says it went, once, and opens what it started (item 95). One that the runtime did not take
                    says so in the chat's own words for it, with the reason first, since that is what is read. One whose answer was lost may
                    have gone, so its own words stand alone, as in its chat. The words stand in the chat that Open shows, with Try again. */}
                {p.started && (
                  <p className={p.started.refused === undefined ? "started mo-rise" : "started err"} role={p.started.refused === undefined ? "status" : "alert"} data-testid="home-started">
                    <span className="grow">
                      {p.started.refused === undefined
                        ? t("home.started", { name: p.started.name, words: p.started.words })
                        : [...(p.started.refused.unsure ? [] : [t("ans.didntSend")]), p.started.refused.error, p.started.words].join(" · ")}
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
          {p.lists}
          {p.offlineSection}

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

export function HomePage() {
  const s = useStore();
  const listed = selectSidebarBots(s);
  const names = listed.map((b) => b.name);
  const home = homeBot(s.bots, names);
  const homeShopId = s.shops.current ?? "";
  const homeChars = useCharacters(homeShopId);
  const homeActiveChar = useActiveCharacter(homeShopId);
  // Where the team has no Kit (Connected's), this Mac's own Kit may be asked instead: a lane here, in the project and with the agent
  // chosen on Code's first visit (item 251f).
  const mac = useMacKit(names.length > 0);
  const everyone = recipients({ lead: s.bots.find((b) => b.name === home) ?? null, listed, characters: homeChars, mac, memberChats: can("memberChats"), ownChats: can("threadFiles") });
  // Who was picked, in each workspace this visit has shown: another workspace has a team of its own, and its box keeps its own words, so
  // whom they are for is kept with them. The next new chat starts with Manut, or with the character Manut still talks as.
  const [picked, setPicked] = useState<Readonly<Record<string, RecipientKey | null>>>({});
  const to = recipientOf(everyone, picked[homeShopId] ?? null, homeActiveChar?.id ?? null);
  /** Whom Manut talks as is one thing for the whole workspace, in every chat with him (runtime/characters.ts), so picking Manut or a character
   *  changes that, here as in the side menu. Picking anyone else leaves it as it is. */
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
  // The drafts' ages move on while the page is open.
  const now = useNow(true, 60_000);
  const jobList = useJobList();
  const helped = helpedShop(s.shops);
  const recent = useRecentWork({ lead: home, list: jobList, helping: !!helped });
  // The greeting's part of the day is the one the screen opened in: it changes at 05:00, 12:00 and 18:00, never mid-session.
  // The name is read as it stands, so a name the first-run setup takes shows at once.
  const [hour] = useState(() => new Date().getHours());
  // No connection for more than a moment, or the screens show a kept copy (app/connection.ts): connecting, as at the start or
  // between retries, is not offline yet, though the box's Send waits for it
  const conn = useConnection();
  const offline = conn.offline;
  const pause = useSharedPause(s.shops.current);
  const paused = !!pause?.paused && !helped;
  const peeked = !paused && !offline && !helped ? peekMembers(listed, home) : [];

  // The first chat after a first run says hello once (firstHello.ts). It is read when the page opens, so a send, or leaving Home,
  // can end it without the page changing under the person's eyes before then.
  const [hello] = useState(() => s.ui.hello);
  useEffect(() => {
    // Ended on leaving Home, on the first send (onBegin below) or when this page is closed.
    return () => getStore().actions.endHello();
  }, []);

  const nameOf = (bot: string) => memberName(s.bots, bot);
  const currentShopId = s.shops.current ?? "local";
  const jobSources = useMemo(
    () => (!helped && s.shops.switching === null ? jobSourcesFromChats(s.chats) : {}),
    [helped, s.shops.switching, s.chats],
  );
  const openRecentJob = (id: string) => {
    if (!helped && s.shops.switching === null) {
      const fromChat = ownOf(jobSources, id);
      const fromPlan = !fromChat ? getJobSourceTarget(currentShopId, id) : null;
      const target = fromChat ?? (fromPlan && !fromPlan.sourceDeleted ? fromPlan.source : null);
      if (target) {
        const parsed = chatTarget(target.chatKey);
        const threadId = target.threadId ?? parsed.session;
        if (threadId) {
          const exists =
            s.bots.some((b) => b.name === parsed.bot) &&
            (s.threads[parsed.bot] ?? []).some((r) => r.thread === threadId) &&
            !s.hiddenThreads?.[target.chatKey];
          if (exists) {
            void s.openThread(parsed.bot, threadId);
            return;
          }
        } else if (s.bots.some((b) => b.name === parsed.bot)) {
          void s.selectBot(parsed.bot);
          return;
        }
      }
    }
    s.openJob(id);
  };

  return (
    <HomeView
      greeting={hello ? helloLine(s.ui.shop.shop) : greeting(hour, s.ui.shop.person)}
      news={hello ? undefined : s.shops.switching !== null ? null : <HomeNews key={homeShopId} lead={home} list={jobList} helping={!!helped} />}
      offline={offline}
      trouble={conn.trouble}
      notifyPrompt={<HomeNotifyPrompt />}
      hello={!!hello}
      peek={
        peeked.length > 0 ? (
          <div className="nc-peek" aria-hidden="true" data-testid="home-peek">
            {peeked.map((b, i) => (
              <span key={b.name} className={`nc-peek-slot nc-peek-slot-${i}`}>
                <Avatar bot={b.name} size={74} />
              </span>
            ))}
          </div>
        ) : undefined
      }
      box={
        <HomeBox
          to={to}
          recipients={everyone}
          onTo={pickTo}
          after={after}
          away={conn.away}
          paused={paused}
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
      lists={s.shops.switching === null && <HomeLists lead={home} list={jobList} helping={!!helped} />}
      offlineSection={
        offline ? (
          <section className="part" aria-labelledby="home-offline-keep-h" data-testid="home-offline-keep">
            <div className="band">
              <h2 id="home-offline-keep-h">{t("home.offlineKeep")}</h2>
            </div>
            <ul className="rows">
              <li className="hrow">
                <span className="nc-offline-sq" aria-hidden="true">
                  <Icon name="message" size={18} />
                </span>
                <span className="grow">
                  <span className="l1">
                    <span className="hsay">{t("home.offlineChats")}</span>
                  </span>
                  <span className="l2">{t("home.offlineChatsSub")}</span>
                </span>
                <button
                  type="button"
                  className="hopen"
                  onClick={() => {
                    rememberHomeFocus(currentShopId, "home-offline-history");
                    s.openPage("history");
                  }}
                  data-testid="home-offline-history"
                >
                  <span className="btn">{t("home.open")}</span>
                </button>
              </li>
            </ul>
          </section>
        ) : undefined
      }
      helped={helped && { ...helped, name: viewedShopName(s) || helped.name }}
      recent={recentRows(recent, { nameOf, nowMs: now, open: openRecentJob })}
      onSeeHistory={() => {
        rememberHomeFocus(currentShopId, "home-see-history");
        s.openPage("history");
      }}
    />
  );
}
