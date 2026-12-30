// The content of the Settings window (the frame is window/SettingsWindow.tsx, item 326; `ui.view === "settings"` draws it over the
// app): a list of its pages beside one reading column, as the design system's SettingsWindow draws it (item 85h drew the page
// it replaced). The list is a tab list in three groups, You (General, Appearance, Shortcuts, Voice), Shop (the team: Bots, one
// page per bot with its Profile, Model and Work; the shop's People; Permission) and App (Updates, Sharing and access, Machines),
// then the developer pages (Terminal, Code, Providers, Computer, Worktrees, Source control, Library, MCP and Skills,
// Workflows, Developer, Report) under one entry, "Under the hood", which opens their list. Which pages a person is shown is
// `window/groups.ts`. Each App page is one entry in pages.ts, with the component that draws it (item 128), so a new page adds
// nothing here. Providers (item 74) is the coding agents with their settings, the person's
// own agents and the accounts, in every mode; the page ids of the two pages it replaced, `agents` and `accounts`, open
// it (`accounts` at its accounts). Pages are `bot:<name>` and the App page names; the page lives in the store
// (`ui.settingsPage`) so the model popover can deep-link to a bot, and a link to a page under the hood opens the hood.
// Oh My Hermes also had Providers (`hermes auth`) and Remote machines (Hermes over SSH) here; both needed its bridge.
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "./settings.css";
import "./settingsU9.css";
import type { SlotProps } from "../features";
import type { Bot, ModelOptions } from "../lib/protocol";
import { getStore, notifyEnabled, notifyErrorsEnabled, setNotifyEnabled, setNotifyErrorsEnabled, useStore } from "../state/store";
import { addToList } from "../addbot/bots";
import { appSounds, setSoundsEnabled, soundsEnabled } from "../lib/sounds";
import { LANG_NAMES, LANGS, t, usePreloadLangs, type Key, type Lang } from "../i18n";
import { Avatar, ModelIcon, SourceIcon } from "../ui";
import { runtimeKind } from "../runtime";
import { shownId } from "../ui/face";
import { Modes, Toggle } from "./window/controls";
import { doneOrFail } from "./window/save";
import { SoundsRows } from "./SoundsRows";
import { NotifyStatus } from "./NotifyStatus";
import { reasoningLabel } from "../chat/model/levels";
import { APP_PAGES, HOOD_PAGES, LIST_ICON, inHood } from "./pages";
import { GROUPS, mayOpen, pagesOf, type Viewer } from "./window/groups";
import { tabKeys } from "./window/tabKeys";
import { setBar, useTasks } from "../tasks/state";
import { DISK_WARN_CHOICES, diskWarn, setDiskWarn } from "../lib/disk";
import { formatQuiet, hideDetails, quietHours, setHideDetails, setQuietHours } from "../lib/outside";
import { isMacPlatform } from "../lib/platform";
import { awakePreference, closeHides, setAwakeEnabled, setCloseHides } from "../lib/power";
import { machineSetting } from "../remote/machine";
import { AvatarEditor, BotFacts, LookLink, NameEditor, PictureActions, placeName, useBotInfo, usePictureEditor } from "./BotIdentity";
import { ShopSettings } from "../onboarding/ShopSettings";
import { PeoplePage, peopleOffered } from "../pages/PeoplePane";
import { ConsentPage, consentOffered } from "../pages/ConsentPane";
import { SecurityPage, securityOffered } from "../pages/SecurityPane";
import { AccountRows, DeleteAccountPage, DELETE_PAGE } from "./DeleteAccount";
import { LocalChatsRows } from "./LocalChatsRows";
import { DataPage } from "./DataPage";
import { PlanPage } from "./PlanPage";
import { WorkspaceDeletePage, WorkspaceRows, WS_DELETE_PAGE } from "./WorkspaceRows";
import { SignInGroup } from "./SignInPanel";
import { ChatgptRows } from "../chatgpt/Chatgpt";
import { setSuggestOn, useSuggestOn } from "../lib/suggest";
import { modLabel, setAfterSend, setFollowUp, useAfterSend, usePickedFollowUp, type AfterSend, type FollowUp } from "../chat/box/keys";
import { QUIET_DAYS, setInbox, useInbox } from "../sidebar/inbox";
import { TITLE_EFFORTS, TITLE_MODELS, setTitleModel, useTitleModel } from "../lib/titleModel";
import { Icon, type IconName } from "../ui/icons";
import { Row } from "./DevRow";
import { choosesPowers, MemberPowers } from "./MemberPowers";
import { SavedRow } from "./window/SavedRow";
import { kept } from "./window/kept";
import { useRowSave } from "./window/rowSave";
import { SEARCH_PAGES } from "./search/entries";
import { searchSettings } from "./search/find";
import { SearchBanner } from "./search/SearchBanner";
import { SearchField } from "./search/SearchField";
import { clearSettingsQuery, scopeTo, useSettingsQuery } from "./search/state";
import { useTidy } from "./search/tidy";

export const slot = "settings";

/** Whether "Under the hood" was left open: a convenience for whoever uses the developer pages, kept on this computer
 *  only. Everyone else finds it closed, which is how it starts. Storage that cannot be read reads as closed. */
export const HOOD_KEY = "manut.settings.hood";
export function hoodRemembered(): boolean {
  try {
    return localStorage.getItem(HOOD_KEY) === "1";
  } catch {
    return false;
  }
}
function rememberHood(open: boolean): void {
  try {
    if (open) localStorage.setItem(HOOD_KEY, "1");
    else localStorage.removeItem(HOOD_KEY);
  } catch {
    // not kept: the hood is only as open as it is now
  }
}

/** "Under the hood" is open when the person left it open, and whenever the page shown is one of its own (a deep link
 *  from the palette or a page's button), so the page's entry is always in sight beside it. Closing it while one of its
 *  pages is shown is allowed: the page stays, and the entry is marked as holding it. */
function useHood(current: string): [boolean, () => void] {
  const [open, setOpen] = useState(() => hoodRemembered() || inHood(current));
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    if (inHood(current) && !open) setOpen(true);
  }
  const toggle = () => {
    rememberHood(!open);
    setOpen(!open);
  };
  return [open, toggle];
}

/** A list entry's icon of the set (item 122: every menu led by an icon), in the entry's own colour. */
const NavIcon = ({ name }: { name: IconName }) => (
  <span className="st-nav-i" aria-hidden="true">
    <Icon name={name} />
  </span>
);

/** The disclosure's chevron, in the canvas's icon style (16px, a 1.4 line). */
const HoodChevron = () => <Icon name="chevron-down" className="st-ic st-hood-ic" />;


const STATUS: Record<string, Key> = { online: "bot.online", offline: "bot.offline", starting: "bot.starting" };
/** A bot's status in words; a status manut does not know stays as the bridge wrote it. */
export const statusText = (status: string) => (isPractice(status) ? t("dev.practice") : STATUS[status] ? t(STATUS[status]) : status);
/** A member of Practice's sample workspace is "online" only in the sense that the sample answers: shown as Connected in green it
 *  read as the Connected mode, which Practice is not (QA of 7 Dec), so it says Practice and its dot is not green. */
const isPractice = (status: string) => status === "online" && runtimeKind() === "mock";
/** The class of a member's status dot: working, or the status, but never `online` (green) in Practice. */
const dotOf = (status: string, live: boolean) => (live ? "working" : isPractice(status) ? "practice" : status);

/** The page a Settings link names: Agents and Accounts are parts of Providers since item 74. */
export const pageOf = (page: string): string => (page === "agents" || page === "accounts" ? "providers" : page);

export default function Settings({ page }: SlotProps["settings"]) {
  const s = useStore();
  const botName = page.startsWith("bot:") ? page.slice(4) : null;
  const bot = botName ? s.bots.find((b) => b.name === botName) : undefined;
  const asked = pageOf(page);
  // Permission is the owner's: it is listed, and opens, only while the switcher shows a shop the person owns (ConsentPane.tsx).
  const consent = consentOffered(s.shops.list.find((r) => r.id === s.shops.current) ?? null);
  // Security, each helper's devices, is the owner's too, listed and opened only at a shop the person owns (item 237k).
  const security = securityOffered(s.shops.list.find((r) => r.id === s.shops.current) ?? null);
  // Which pages are the person's (window/groups.ts): Permission and Security are the owner's and People is where the runtime has them, and a link to
  // a page that is not theirs opens General, as a page the list does not know always did.
  const who: Viewer = { people: peopleOffered(), consent, security };
  // A member's page is kept only while the member is there: a remembered or linked `bot:<name>` of one who was removed has no tab to mark and
  // no page of its own, so it opens General (mayOpen cannot say, as it does not know the members).
  const current = bot && mayOpen(`bot:${bot.name}`, who) ? `bot:${bot.name}` : asked.startsWith("bot:") ? "general" : asked === DELETE_PAGE || asked === WS_DELETE_PAGE || mayOpen(asked, who) ? asked : "general";
  const [hood, toggleHood] = useHood(current);
  // Delete account and Delete workspace are General's own pages, reached from their rows: General stays marked in the list while
  // either shows.
  const marked = current === DELETE_PAGE || current === WS_DELETE_PAGE ? "general" : current;
  // An App page is drawn by the component its entry in pages.ts names; General has none and is drawn here.
  const View = APP_PAGES.find((p) => p.id === current)?.view;

  // The search over every page's rows (item 167i): the list keeps the pages that have a result, each with its count, and the page
  // shown keeps the rows that match. A page the search does not cover (a team member's, the shop's people) has no result to show.
  const query = useSettingsQuery();
  // The search does not read the language itself, but the words it searches are the language's, so a new language searches again.
  // The workspace's rows are searched only while it is one the person owns, so a switch finds them again (or no more).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const found = useMemo(() => searchSettings(query), [query, s.ui.lang, s.shops.list, s.shops.current, s.shops.switching]);
  const covered = SEARCH_PAGES[current] ? current : null;
  // the rows drawn below read it (state.ts): set as the page is drawn, so a row knows its page the moment it draws
  scopeTo(covered);
  const whole = !!covered && found.whole.has(covered);
  const body = useRef<HTMLDivElement>(null);
  useTidy(body, found.active && !!covered && !whole);
  // a search changes what the page is, so the page is looked at from its top: a column the person had scrolled would show the middle
  // of the matches. A row no longer asks about a page once Settings is left (state.ts)
  useEffect(() => {
    // not returned: where a web view's scrollTo gives back a promise, an effect must return nothing but a clean-up
    body.current?.scrollTo?.({ top: 0 });
  }, [query]);
  useEffect(() => () => scopeTo(null), []);
  // When Settings resolves lazily inside an already-mounted SettingsWindow, SettingsWindow focused its own dialog box
  // while the tab list was still loading. Move focus onto the selected tab once mounted so arrow keys work right away,
  // without stealing focus if a sub-page or the user has already focused another control inside the window.
  useEffect(() => {
    const win = document.querySelector<HTMLElement>('[data-testid="settings-window"]');
    if (win && document.activeElement === win) {
      win.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
  }, []);
  const sought = useRef<string | null>(null);
  const was = useRef(marked);
  useEffect(() => {
    const moved = was.current !== marked;
    was.current = marked;
    if (!found.active || found.total === 0 || found.counts[marked]) return;
    // someone went to a page with no result on purpose (the palette, a link): the search gives way to where they went
    if (moved && sought.current !== marked) {
      clearSettingsQuery();
      return;
    }
    sought.current = found.pages[0]!;
    s.openSettings(found.pages[0]);
    // `s` is the store's state, new at every change; the page and the results are what this follows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, marked]);
  // The page's name over it. Three pages and the team's members head themselves (their own title, and their picture and name), so the
  // window adds none there; Permission is named as the list names it.
  const own = current.startsWith("bot:") || current === "bots" || current === "people" || current === DELETE_PAGE || current === WS_DELETE_PAGE;
  const title = own
    ? null
    : current === "consent"
      ? t("consent.nav")
      : current === "security"
        ? t("people.sec.nav")
        : current === "plan"
          ? t("set.plan")
          : current === "data"
            ? t("set.data")
            : t(APP_PAGES.find((p) => p.id === current)?.label ?? "set.general");
  const shown = (id: string) => !found.active || !!found.counts[id];
  const count = (id: string) => found.active && <span className="st-count">{found.counts[id]}</span>;
  // The list (window/groups.ts): each group's pages the person is shown. While a search is on only the pages with a result stay, and the
  // shop's own pages (the team, its people) are not covered by it, so they leave; the team's members follow "All members".
  const groups = GROUPS.map((g) => ({ ...g, ids: pagesOf(g.id, who).filter(shown) })).filter((g) => g.ids.length > 0);
  const hoodPages = HOOD_PAGES.filter((p) => shown(p.id));
  const hoodShown = found.active || hood;
  const listed = [
    ...groups.flatMap((g) => g.ids.flatMap((id) => (id === "bots" ? ["bots", ...s.bots.map((b) => `bot:${b.name}`)] : [id]))),
    ...(hoodShown ? hoodPages.map((p) => p.id) : []),
  ];
  // the list is one stop of the Tab key: the page that is open, or the first entry when the open page is not in the list
  const stop = listed.includes(marked) ? marked : (listed[0] ?? marked);
  const entry = (id: string, icon: React.ReactNode, label: string, extra?: React.ReactNode) => (
    <NavItem key={id} id={id} current={marked} stop={stop} onPick={s.openSettings}>
      {icon}
      <span className="st-nav-n">{label}</span>
      {extra}
    </NavItem>
  );
  const entryOf = (id: string): React.ReactNode => {
    if (id === "bots")
      return [
        entry("bots", <NavIcon name={LIST_ICON.bots} />, t("set.allBotsNav"), <span className="st-count">{s.bots.length}</span>),
        ...s.bots.map((b) => entry(`bot:${b.name}`, <Avatar bot={b.name} size={18} />, b.display_name)),
      ];
    if (id === "people") return entry(id, <NavIcon name={LIST_ICON.people} />, t("set.people"));
    if (id === "consent") return entry(id, <NavIcon name={LIST_ICON.consent} />, t("consent.nav"));
    if (id === "security") return entry(id, <NavIcon name={LIST_ICON.security} />, t("people.sec.nav"));
    if (id === "plan") return entry(id, <NavIcon name={LIST_ICON.plan} />, t("set.plan"));
    if (id === "data") return entry(id, <NavIcon name={LIST_ICON.data} />, t("set.data"));
    const p = APP_PAGES.find((x) => x.id === id);
    return p ? entry(id, <NavIcon name={p.icon} />, t(p.label), count(id)) : null;
  };

  return (
    <div className="st" data-testid="settings-view">
      <nav className="st-nav" aria-label={t("set.sections")}>
        <SearchField />
        {/* a tab list: the arrow keys move among the entries and the page follows (the WAI-ARIA tabs pattern, as the flow's last block says) */}
        <div className="st-tabs" role="tablist" aria-orientation="vertical" aria-label={t("set.sections")} onKeyDown={tabKeys}>
          {groups.map((g) => (
            <div key={g.id} role="group" aria-labelledby={`st-g-${g.id}`} className="st-gnav" data-testid={`settings-group-${g.id}`}>
              <div className="st-gl" id={`st-g-${g.id}`}>
                {t(g.label)}
              </div>
              {g.ids.map(entryOf)}
            </div>
          ))}
        </div>
        {hoodPages.length > 0 && (
          <button
            type="button"
            className={`st-hood${!hoodShown && inHood(current) ? " holds" : ""}`}
            aria-expanded={hoodShown}
            aria-controls="st-hood-list"
            // while a search is on the list shows the pages that have a result, the hood's among them: there is nothing to open or
            // shut, and a press must not change what the hood is remembered as for the next visit
            aria-disabled={found.active || undefined}
            onClick={found.active ? undefined : toggleHood}
            data-testid="settings-hood"
          >
            <NavIcon name={LIST_ICON.hood} />
            <span className="st-nav-n">{t("set.hood")}</span>
            <HoodChevron />
          </button>
        )}
        {hoodShown && hoodPages.length > 0 && (
          <div className="st-hood-list" id="st-hood-list" role="tablist" aria-orientation="vertical" aria-label={t("set.hood")} onKeyDown={tabKeys} data-testid="settings-hood-list">
            {hoodPages.map((p) => entry(p.id, <NavIcon name={p.icon} />, t(p.label), count(p.id)))}
          </div>
        )}
      </nav>
      <div className="st-main">
        {/* the page's name over it, as the drawing has it; the team, its members, the people and Delete account head themselves */}
        {title && (
          <div className="st-head">
            <h2 className="st-h" data-testid="settings-title">
              {title}
            </h2>
          </div>
        )}
        <div
          className="st-body"
          ref={body}
          role="tabpanel"
          id="settings-panel"
          aria-labelledby={`settings-tab-${current.replace(":", "-")}`}
          data-testid={`settings-page-${current.replace(":", "-")}`}
          data-find={found.active ? (whole ? "whole" : "rows") : undefined}
        >
          {found.active && <SearchBanner query={query} total={found.total} />}
          {!found.active && inHood(current) && (
            <div className="st-u9-ban" data-testid="settings-hood-banner">
              <span className="st-u9-ban-i" aria-hidden="true">
                <Icon name="info" />
              </span>
              <div className="st-u9-ban-copy">
                <span>{t("set.hoodBanner")}</span>
              </div>
            </div>
          )}
          {/* keyed by the page, so each page's content comes in once, quietly, as it opens (settings.css); with nothing found there is no page to open */}
          {found.active && found.total === 0 ? null : (
            <Fragment key={current}>
              {bot && current === `bot:${bot.name}` ? (
                <BotPage bot={bot} />
              ) : current === "bots" ? (
                <BotsPage />
              ) : current === "people" ? (
                <PeoplePage />
              ) : current === "consent" ? (
                <ConsentPage />
              ) : current === "security" ? (
                <SecurityPage />
              ) : current === "plan" ? (
                <PlanPage />
              ) : current === "data" ? (
                <DataPage />
              ) : current === DELETE_PAGE ? (
                <DeleteAccountPage />
              ) : current === WS_DELETE_PAGE ? (
                <WorkspaceDeletePage />
              ) : View ? (
                <View page={page} />
              ) : (
                <GeneralPage />
              )}
            </Fragment>
          )}
        </div>
      </div>
    </div>
  );
}

/** One entry of the list: a tab. The page that is open is the selected one and the list's one stop of the Tab key (`stop`), so the
 *  arrow keys move among the others (window/tabKeys.ts). `aria-current` stays beside `aria-selected`: the browser specs and the
 *  palette's deep links read the page that is open from it. */
function NavItem({
  id,
  current,
  stop,
  onPick,
  children,
}: {
  id: string;
  current: string;
  stop: string;
  onPick: (id: string) => void;
  children: React.ReactNode;
}) {
  const on = id === current;
  const key = id.replace(":", "-");
  return (
    <button
      type="button"
      role="tab"
      id={`settings-tab-${key}`}
      className={on ? "on" : undefined}
      aria-selected={on}
      aria-current={on ? "page" : undefined}
      aria-controls="settings-panel"
      tabIndex={id === stop ? 0 : -1}
      onClick={() => onPick(id)}
      data-testid={`settings-nav-${key}`}
    >
      {children}
    </button>
  );
}

const Value = ({ children, mono }: { children: React.ReactNode; mono?: boolean }) => (
  <span className={`st-val${mono ? " mono" : ""}`}>{children}</span>
);

function providerName(opts: ModelOptions | undefined, slug: string): string {
  return opts?.providers.find((p) => p.slug === slug)?.name ?? slug;
}

function BotPage({ bot }: { bot: Bot }) {
  const s = useStore();
  const chat = s.chats[bot.name];
  const opts = s.models[bot.name];
  const routines = s.routines[bot.name];
  const model = chat?.model || opts?.current.model || bot.model;
  const provider = chat?.provider || opts?.current.provider || bot.provider;
  const reasoning = chat?.reasoning || opts?.current.reasoning || "";
  const offline = bot.status === "offline";
  const info = useBotInfo(bot);
  const picture = usePictureEditor(bot);
  const live = (bot.running || !!chat?.turn) && !offline;

  useEffect(() => {
    if (offline) return;
    if (!s.models[bot.name]) void s.loadModels(bot.name);
    if (!s.routines[bot.name]) void s.loadRoutines(bot.name);
    // fetch once per bot page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.name, offline]);

  return (
    <div className="st-page">
      <div className="be-head" data-testid="bot-head">
        <AvatarEditor bot={bot} ed={picture} />
        <div className="be-id">
          <NameEditor bot={bot} />
          <span className="be-sub">
            <i className={`st-dot ${dotOf(bot.status, live)}`} aria-hidden="true" />
            {live ? t("bot.working") : statusText(bot.status)}
          </span>
          {bot.description && <p className="be-desc">{bot.description}</p>}
          <div className="be-acts">
            <button type="button" className="st-btn" onClick={() => void s.selectBot(bot.name)} data-testid="bot-open-chat">
              {t("set.openChat")}
            </button>
            <PictureActions ed={picture} />
            <LookLink bot={bot} />
          </div>
        </div>
      </div>
      <BotFacts info={info} />

      <div className="st-gh">{t("set.profile")}</div>
      <div className="st-grp">
        <Row title={t("set.profileId")} hint={bot.is_default ? t("set.profileDefault") : t("set.profileHere")}>
          <Value mono>{shownId(bot.name)}</Value>
        </Row>
      </div>

      <div className="st-gh">{t("set.model")}</div>
      <div className="st-grp">
        <Row title={t("set.model")} hint={t("set.modelHint")}>
          <Value>
            {model || "—"}
            {provider && <small>{providerName(opts, provider)}</small>}
          </Value>
        </Row>
        <Row title={t("set.reasoning")} hint={t("set.reasoningHint")}>
          <Value>{reasoning ? reasoningLabel(reasoning) : "—"}</Value>
        </Row>
        <Row title={t("set.change")} hint={t("set.changeHint")}>
          <button type="button" className="st-btn" onClick={() => void s.selectBot(bot.name)} disabled={offline}>
            {t("set.changeInChat")}
          </button>
        </Row>
      </div>

      <div className="st-gh">{t("set.work")}</div>
      <div className="st-grp">
        <Row title={t("set.mainChat")} hint={t("set.mainChatHint")}>
          <Value>
            {chat?.loaded ? (chat.messages.length === 1 ? t("set.messages1") : t("set.messages", { n: chat.messages.length })) : "—"}
          </Value>
        </Row>
        <Row title={t("set.routines")} hint={t("set.routinesHint")}>
          <Value>
            {(() => {
              const n = routines?.length ?? info?.routines;
              return n === undefined ? "—" : n === 1 ? t("set.routine1") : t("set.routinesN", { n });
            })()}
          </Value>
        </Row>
        <Row title={t("set.askBefore")} hint={t("set.askBeforeHint")}>
          <Value>{t("set.inHermes")}</Value>
        </Row>
        <Row title={t("set.useComputer")} hint={t("set.useComputerHint")}>
          <Value>
            <span className="st-soon">{t("set.soon")}</span>
          </Value>
        </Row>
      </div>
      {choosesPowers(bot.name) && <MemberPowers member={bot.name} name={bot.display_name} />}
    </div>
  );
}

/** Every bot at a glance: picture, name, status, what it is doing and where it works. It lists every profile on
 *  this computer (management, not the sidebar list); each card says whether the bot is in the sidebar, or adds it. */
function BotsPage() {
  const s = useStore();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const bots = needle
    ? s.bots.filter((b) =>
        [b.display_name, b.name, b.description, b.model].some((t) => (t ?? "").toLowerCase().includes(needle)),
      )
    : s.bots;
  const online = s.bots.filter((b) => b.status === "online").length;
  const working = s.bots.filter((b) => b.running || !!s.chats[b.name]?.turn).length;
  return (
    <div className="st-page st-wide">
      <div className="bots-h">
        <div>
          <b>{t("set.bots")}</b>
          <span>
            {s.bots.length === 1 ? t("set.botsCount1", { online }) : t("set.botsCount", { n: s.bots.length, online })}
            {working > 0 && t("set.botsWorking", { n: working })}
          </span>
        </div>
        <input
          type="search"
          className="bots-q"
          placeholder={t("set.findBot")}
          aria-label={t("set.findBot")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          data-testid="bots-search"
        />
      </div>
      <div className="bots-grid" data-testid="bots-grid">
        {bots.map((b) => (
          <BotCard key={b.name} bot={b} />
        ))}
        {needle && bots.length === 0 && <div className="bots-empty">{t("set.noBotMatch", { q: q.trim() })}</div>}
      </div>
    </div>
  );
}

function BotCard({ bot }: { bot: Bot }) {
  const s = useStore();
  const info = useBotInfo(bot);
  const places = info ? Object.entries(info.places).slice(0, 3) : [];
  const live = bot.running || !!s.chats[bot.name]?.turn;
  const listed = (s.ui.roster ?? []).includes(bot.name);
  return (
    <div className="bot-card-w">
    <button
      type="button"
      className="bot-card"
      onClick={() => s.openSettings(`bot:${bot.name}`)}
      data-testid={`bot-card-${bot.name}`}
    >
      <span className="bc-top">
        <Avatar bot={bot.name} size={40} />
        <span className="bc-id">
          <b>{bot.display_name}</b>
          <span>
            <i className={`st-dot ${dotOf(bot.status, live)}`} aria-hidden="true" />
            {live ? t("bot.working") : statusText(bot.status)}
            {shownId(bot.name) !== bot.display_name.toLowerCase() && <code>{shownId(bot.name)}</code>}
          </span>
        </span>
      </span>
      {bot.description && <span className="bc-desc">{bot.description}</span>}
      <span className="bc-foot">
        <span className="bc-model">
          <ModelIcon model={bot.model} provider={bot.provider} size={11} />
          {bot.model || "—"}
        </span>
        {places.map(([src, n]) => (
          <span key={src} className="bc-place" title={t("set.placeSessions", { n, place: placeName(src) })}>
            <SourceIcon source={src} size={11} />
            {n}
          </span>
        ))}
      </span>
    </button>
      {listed ? (
        <span className="bc-list in" data-testid={`bot-inlist-${bot.name}`}>
          {t("set.inList")}
        </span>
      ) : (
        <button
          type="button"
          className="bc-list"
          onClick={() => void addToList(getStore(), bot.name, { open: false })}
          aria-label={t("ab.addOf", { name: bot.display_name })}
          data-testid={`bot-addlist-${bot.name}`}
        >
          {t("set.addToList")}
        </button>
      )}
    </div>
  );
}

// The preferences below are kept on this computer by writers that drop a storage that refuses them, and are read back from it, so each is
// made with `kept` (window/kept.ts): a choice the storage did not keep is "Couldn't save" and the control stays on what is kept, where
// it said "Saved" for a change that was gone at the next start (CodeRabbit on #478).
function NotifySeg() {
  const [on, setOn] = useState(notifyEnabled());
  // An on/off setting is a toggle, never a two-way segment (item 307).
  return <Toggle on={on} label={t("set.notify")} onChange={(v) => kept(() => setNotifyEnabled(v), notifyEnabled, v, setOn)} testId="notify-seg" />;
}

function NotifyErrorsSeg() {
  const [on, setOn] = useState(notifyErrorsEnabled());
  return <Toggle on={on} label={t("set.notifyErrors")} onChange={(v) => kept(() => setNotifyErrorsEnabled(v), notifyErrorsEnabled, v, setOn)} testId="notify-errors-seg" />;
}

/** "Hide details": a notification shows no names, amounts or customers, only how many requests need you. Off by default. */
export function HideDetailsView({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <Toggle on={on} label={t("out.hideDetails")} onChange={onChange} testId="set-hide-details" />;
}

export function HideDetailsToggle() {
  const [on, setOn] = useState(hideDetails());
  return <HideDetailsView on={on} onChange={(v) => kept(() => setHideDetails(v), hideDetails, v, setOn)} />;
}

/** A start and an end, as two time fields. An emptied field says nothing: the hours stay as they were. */
export function QuietHoursView({ start, end, onStart, onEnd }: { start: string; end: string; onStart: (v: string) => void; onEnd: (v: string) => void }) {
  return (
    <span className="st-pair" data-testid="set-quiet">
      <input type="time" className="dev-in st-time" aria-label={t("out.quietStart")} value={start} onChange={(e) => e.target.value && onStart(e.target.value)} data-testid="set-quiet-start" />
      <span aria-hidden="true">{t("out.quietTo")}</span>
      <input type="time" className="dev-in st-time" aria-label={t("out.quietEnd")} value={end} onChange={(e) => e.target.value && onEnd(e.target.value)} data-testid="set-quiet-end" />
    </span>
  );
}

export function QuietHoursInputs() {
  const [hours, setHours] = useState(quietHours());
  const run = useRowSave();
  const save = (next: { start: string; end: string }) => run(() => kept(() => setQuietHours(next), () => formatQuiet(quietHours()), formatQuiet(next), () => setHours(quietHours())));
  return <QuietHoursView start={hours.start} end={hours.end} onStart={(start) => save({ ...hours, start })} onEnd={(end) => save({ ...hours, end })} />;
}

/** The two choices about what the app shows outside its window, as the canvas's rows. */
export function OutsideRows() {
  return (
    <>
      <SavedRow title={t("out.hideDetails")} hint={t("out.hideDetailsHint")}>
        <HideDetailsToggle />
      </SavedRow>
      <SavedRow title={t("out.quiet")} hint={t("out.quietHint")}>
        <QuietHoursInputs />
      </SavedRow>
    </>
  );
}

/** Under the notification choices: what quiet hours still let through, which clock they follow, and what the lock screen
 *  does, which the app cannot see (macOS hides previews there by itself, so Hide details cannot be keyed to it). */
export function OutsideNotes() {
  return (
    <>
      <div className="st-note">{t("out.quietAlerts")}</div>
      <div className="st-note">{t("out.quietZone")}</div>
      <div className="st-note">{t("out.lockNote")}</div>
    </>
  );
}

function SoundsSeg() {
  const [on, setOn] = useState(soundsEnabled());
  return (
    <span className="st-pair">
      <button type="button" className="st-btn" disabled={!on} onClick={() => appSounds().preview()} data-testid="sounds-play">
        {t("sounds.play")}
      </button>
      <Toggle on={on} label={t("sounds.title")} onChange={(v) => kept(() => setSoundsEnabled(v), soundsEnabled, v, setOn)} testId="sounds-seg" />
    </span>
  );
}

/** Settings › General: warn below 5/10/20/50 GB of free disk space, or not at all (src/lib/disk.ts). */
function DiskWarnSeg() {
  const [v, setV] = useState(diskWarn());
  return (
    <Modes
      label={t("disk.setting")}
      value={String(v)}
      options={DISK_WARN_CHOICES.map((n) => ({ value: String(n), label: n ? t("disk.gb", { n }) : t("set.off") }))}
      onChange={(x) => kept(() => setDiskWarn(Number(x)), diskWarn, Number(x), setV)}
      testId="set-disk-warn"
    />
  );
}

function TasksBarToggle() {
  const tk = useTasks();
  return <Toggle on={tk.bar} label={t("tasks.barSetting")} onChange={setBar} testId="set-tasks-bar" />;
}

function CloseSeg({ machine }: { machine: boolean }) {
  const [hide, setHide] = useState(closeHides());
  return (
    <Modes
      label={t("win.close")}
      value={machine || hide ? "tray" : "quit"}
      disabled={machine}
      options={[
        { value: "tray", label: t("win.closeTray") },
        { value: "quit", label: t("win.closeQuit") },
      ]}
      onChange={(v) => kept(() => setCloseHides(v === "tray"), closeHides, v === "tray", setHide)}
      testId="window-close-seg"
    />
  );
}

function AwakeToggle({ machine }: { machine: boolean }) {
  const [on, setOn] = useState(awakePreference());
  return (
    <Toggle
      on={machine || on}
      disabled={machine}
      label={t("awake.title")}
      onChange={(v) => kept(() => setAwakeEnabled(v), awakePreference, v, setOn)}
      testId="set-awake"
    />
  );
}

/** Settings › General › Suggested next message (lib/suggest.ts): off until the person turns it on, since each suggestion is an extra
 *  request on their own plan. */
function SuggestToggle() {
  const on = useSuggestOn();
  return <Toggle on={on} label={t("suggest.title")} onChange={setSuggestOn} testId="set-suggest" />;
}

/** Settings › General › Recent chats › Working group (item 94, sidebar/inbox.ts): off until the person turns it on. */
function WorkingToggle() {
  const inbox = useInbox();
  return <Toggle on={inbox.working} label={t("inbox.working")} onChange={(working) => setInbox({ working })} testId="set-working" />;
}

/** Settings › General › Side menu › Done after quiet days (item 94): 3 days by default, Off turns it off. */
function QuietDaysSeg() {
  const inbox = useInbox();
  return (
    <Modes
      label={t("inbox.quiet")}
      value={String(inbox.quietDays)}
      options={QUIET_DAYS.map((n) => ({ value: String(n), label: n === 0 ? t("set.off") : n === 1 ? t("inbox.day1") : t("inbox.days", { n }) }))}
      onChange={(v) => setInbox({ quietDays: Number(v) })}
      testId="set-quiet-days"
    />
  );
}

/** Settings › General › Side menu › Done when its pull request merges (item 94): on by default. */
function MergedToggle() {
  const inbox = useInbox();
  return <Toggle on={inbox.merged} label={t("inbox.merged")} onChange={(merged) => setInbox({ merged })} testId="set-settle-merged" />;
}

/** The model that writes titles: a select that reports its change to its row (window/rowSave.ts). */
function TitleModelSelect() {
  const m = useTitleModel();
  const run = useRowSave();
  return (
    <select className="dev-in" value={m.model} aria-label={t("titles.model")} onChange={(e) => run(() => setTitleModel({ model: e.currentTarget.value as (typeof TITLE_MODELS)[number] }))} data-testid="set-titles-model">
      {TITLE_MODELS.map((v) => (
        <option key={v} value={v}>
          {t(`titles.model.${v || "default"}` as Key)}
        </option>
      ))}
    </select>
  );
}

/** The effort it writes them with: the same. */
function TitleEffortSelect() {
  const m = useTitleModel();
  const run = useRowSave();
  return (
    <select className="dev-in" value={m.effort} aria-label={t("titles.effort")} onChange={(e) => run(() => setTitleModel({ effort: e.currentTarget.value as (typeof TITLE_EFFORTS)[number] }))} data-testid="set-titles-effort">
      {TITLE_EFFORTS.map((v) => (
        <option key={v} value={v}>
          {t(`titles.effort.${v || "default"}` as Key)}
        </option>
      ))}
    </select>
  );
}

/** Settings › General › Titles and words (lib/titleModel.ts, item 96): off until the person turns it on, since each title is an extra
 *  request on their own plan; the model and the effort that write them. */
export function TitlesRows() {
  const m = useTitleModel();
  return (
    <>
      <div className="st-gh">{t("titles.group")}</div>
      <div className="st-grp" data-testid="set-titles">
        <SavedRow title={t("titles.on.title")} hint={t("titles.on.hint")}>
          <Toggle on={m.on} label={t("titles.on.title")} onChange={(on) => setTitleModel({ on })} testId="set-titles-on" />
        </SavedRow>
        <Row title={t("titles.reads")} hint={t("titles.reads.hint")} />
        <SavedRow title={t("titles.model")} hint={t("titles.model.hint")}>
          <TitleModelSelect />
        </SavedRow>
        <SavedRow title={t("titles.effort")}>
          <TitleEffortSelect />
        </SavedRow>
        <Row title={t("suggest.agents")} hint={t("titles.agentsHint")}>
          <Value>{t("suggest.agentsValue")}</Value>
        </Row>
      </div>
    </>
  );
}

/** Settings › General › Chat box › After sending from Home (item 95): what Enter does there; Cmd+Enter does the other. */
function AfterSendSeg() {
  const v = useAfterSend();
  return (
    <Modes
      label={t("box.after")}
      value={v}
      options={[
        { value: "open", label: t("box.afterOpen") },
        { value: "stay", label: t("box.afterStay") },
      ]}
      onChange={(x) => setAfterSend(x as AfterSend)}
      testId="set-after-send"
    />
  );
}

/** Settings › General › Chat box › While an answer is running (item 95): what Enter does with a message typed then. "Usual" is
 *  where it starts and changes nothing: a team member takes it in now and a coding chat waits, as each did before the choice. */
function FollowUpSeg() {
  const v = usePickedFollowUp();
  return (
    <Modes
      label={t("box.follow")}
      value={v ?? "usual"}
      options={[
        { value: "usual", label: t("box.followUsual") },
        { value: "queue", label: t("box.followQueue") },
        { value: "steer", label: t("box.followSteer") },
      ]}
      onChange={(x) => setFollowUp(x === "usual" ? null : (x as FollowUp))}
      testId="set-follow-up"
    />
  );
}

function GeneralPage() {
  const s = useStore();
  usePreloadLangs();
  const setting = machineSetting();
  const machine = useSyncExternalStore(setting.subscribe, setting.snapshot, setting.snapshot).status?.on === true;
  const h = s.hello;
  return (
    <div className="st-page">
      {/* The first-run setup again, on Your shop: the only place the person and the shop are changed. */}
      <ShopSettings shop={s.ui.shop} onSetUp={s.openFirstRun} />
      {/* The workspace the person owns: its name, renamed here, and deleting it by a mailed link (item 237u). */}
      <WorkspaceRows />
      {/* Practice or Connected in an owner's words, and signing in: the same EmailSignIn as the first run's Welcome and
          Developer's (item 231, SignInPanel.tsx), above the account it opens and below the shop it is for. */}
      <SignInGroup />
      {/* The account, and deleting it (item 124, App Review 5.1.1(v)): where the "You" row leads, so it is easy to find. */}
      <AccountRows />
      {/* Chats saved on this computer (item 400): removes every file in ~/.manut/chats and its sealing key. */}
      <LocalChatsRows />
      {/* Bringing over from ChatGPT (item 311): its chats into History, and what it remembers into what the team knows. */}
      <ChatgptRows />
      <div className="st-grp st-grp-lang">
        <SavedRow title={t("lang.title")} hint={t("lang.hint")}>
          <Modes
            label={t("lang.title")}
            value={s.ui.lang}
            onChange={(v) => doneOrFail(s.setLanguage(v as Lang))}
            options={LANGS.map((l) => ({ value: l, label: LANG_NAMES[l] }))}
            testId="language"
          />
        </SavedRow>
      </div>
      <div className="st-gh">{t("set.notifications")}</div>
      <div className="st-grp">
        <SavedRow title={t("set.notify")} hint={t("set.notifyHint")}>
          <NotifySeg />
        </SavedRow>
        <NotifyStatus />
        <SavedRow title={t("set.notifyErrors")} hint={t("set.notifyErrorsHint")}>
          <NotifyErrorsSeg />
        </SavedRow>
        <OutsideRows />
        <SavedRow title={t("disk.setting")} hint={t("disk.settingHint")}>
          <DiskWarnSeg />
        </SavedRow>
      </div>
      <OutsideNotes />
      {/* The sounds (item 131): the app's quiet sounds, then GoSpark's chimes with their own switches */}
      <div className="st-gh">{t("sounds.group")}</div>
      <div className="st-grp" data-testid="set-sounds">
        <SavedRow title={t("sounds.title")} hint={t("sounds.hint")}>
          <SoundsSeg />
        </SavedRow>
        <SoundsRows />
      </div>
      {/* The chat box's keys (item 95), beside its other choices: each has the default nobody needs to change. */}
      <div className="st-gh">{t("box.group")}</div>
      <div className="st-grp" data-testid="set-box">
        <SavedRow title={t("box.after")} hint={t("box.afterHint", { mod: modLabel() })}>
          <AfterSendSeg />
        </SavedRow>
        <SavedRow title={t("box.follow")} hint={t("box.followHint", { mod: modLabel() })}>
          <FollowUpSeg />
        </SavedRow>
      </div>
      <div className="st-gh">{t("suggest.group")}</div>
      <div className="st-grp">
        <SavedRow title={t("suggest.title")} hint={t("suggest.hintCost")}>
          <SuggestToggle />
        </SavedRow>
        <Row title={t("suggest.agents")} hint={t("suggest.agentsHint")}>
          <Value>{t("suggest.agentsValue")}</Value>
        </Row>
      </div>
      {/* the side menu's own choices (item 94), with the menu's other one, the tasks bar */}
      <div className="st-gh">{t("inbox.group")}</div>
      <div className="st-grp" data-testid="set-inbox">
        <SavedRow title={t("inbox.working")} hint={t("inbox.workingHint")}>
          <WorkingToggle />
        </SavedRow>
        <SavedRow title={t("inbox.quiet")} hint={t("inbox.quietHint")}>
          <QuietDaysSeg />
        </SavedRow>
        <SavedRow title={t("inbox.merged")} hint={t("inbox.mergedHint")}>
          <MergedToggle />
        </SavedRow>
        <SavedRow title={t("tasks.barSetting")} hint={t("tasks.barSettingHint")}>
          <TasksBarToggle />
        </SavedRow>
      </div>
      <TitlesRows />
      <div className="st-gh">{t("set.system")}</div>
      <div className="st-grp" data-testid="set-system">
        <SavedRow title={t("win.close")} hint={t(machine ? "machine.general" : isMacPlatform() ? "win.closeHint" : "win.closeHintOther")}>
          <CloseSeg machine={machine} />
        </SavedRow>
        <SavedRow title={t("awake.title")} hint={t(machine ? "machine.general" : "awake.hint")}>
          <AwakeToggle machine={machine} />
        </SavedRow>
      </div>
      <div className="st-gh">{t("set.runtime")}</div>
      <div className="st-grp">
        <Row title={t("set.connection")} hint={h?.bridge === "mock" ? t("set.testBridge") : undefined}>
          <Value>
            <i className={`st-dot ${s.conn === "open" ? "online" : "offline"}`} aria-hidden="true" />
            {s.conn === "open" ? t("bot.online") : s.conn === "connecting" ? t("bot.connecting") : t("bot.offline")}
          </Value>
        </Row>
      </div>
    </div>
  );
}
